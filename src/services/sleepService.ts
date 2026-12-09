/**
 * Сон с часов (мост Health Connect): по каждой ночи — когда уснул, и
 * автоотметка привычек с `sleepBefore`, если уснул не позже этого времени.
 * @module services/sleepService
 */

import { randomBytes } from 'node:crypto';
import { prisma } from '../db/index.js';
import { DEFAULT_TIMEZONE_OFFSET, formatYMDUtc, getTodayDate, getDateDaysAgo, parseTime } from '../utils/date.js';
import { markHabit } from './habitService.js';

/** Сессия сна от моста */
export type SleepSessionInput = {
  start: Date;
  end: Date;
  /** Когда уснул (первая фаза сна) */
  asleep: Date;
};

/** Ночь: вечер, к которому относится, и когда уснул */
export type Night = { date: string; asleepAt: Date };

/** Разрыв, при котором две сессии считаются одним сном (проснулся среди ночи) */
const MERGE_GAP_MS = 60 * 60 * 1000;

/**
 * Pure: разбивает сессии на ночи. Сессии с разрывом до часа склеиваются в один
 * сон; ночь относится к вечеру, когда лёг: начало с 12:00 дня D до 12:00 дня D+1
 * в поясе юзера → D. Если за ночь несколько снов — берётся самый длинный.
 */
export const groupNights = (sessions: SleepSessionInput[], timezoneOffset: number): Night[] => {
  const sorted = [...sessions]
    .filter((s) => s.end.getTime() > s.start.getTime())
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const blocks: { start: Date; end: Date; asleep: Date }[] = [];
  for (const s of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && s.start.getTime() - last.end.getTime() <= MERGE_GAP_MS) {
      if (s.end > last.end) last.end = s.end;
      continue;
    }
    blocks.push({ start: s.start, end: s.end, asleep: s.asleep });
  }
  const best = new Map<string, { asleep: Date; length: number }>();
  for (const b of blocks) {
    const local = new Date(b.start.getTime() + timezoneOffset * 60000 - 12 * 3600000);
    const date = formatYMDUtc(local);
    const length = b.end.getTime() - b.start.getTime();
    const cur = best.get(date);
    if (!cur || length > cur.length) best.set(date, { asleep: b.asleep, length });
  }
  return [...best.entries()]
    .map(([date, v]) => ({ date, asleepAt: v.asleep }))
    .sort((a, b) => a.date.localeCompare(b.date));
};

/**
 * Pure: уснул ли вовремя. Порог раньше полудня относится к следующему дню
 * («00:30» — ночь после вечера D), с полудня — к самому дню D («23:30»).
 */
export const asleepInTime = (night: Night, before: string, timezoneOffset: number): boolean => {
  const { hours, minutes } = parseTime(before);
  const [y = 0, m = 1, d = 1] = night.date.split('-').map(Number);
  const dayShift = hours < 12 ? 1 : 0;
  const limitUtc = Date.UTC(y, m - 1, d + dayShift, hours, minutes) - timezoneOffset * 60000;
  return night.asleepAt.getTime() <= limitUtc;
};

/** Отметка, поставленная по сну, — для сообщения юзеру */
export type SleepMark = {
  habitId: number;
  name: string;
  emoji: string;
  date: string;
  asleepAt: Date;
  reward: number;
};

/** Сколько дней назад ночь ещё отмечается автоматически */
const AUTO_MARK_DAYS = 2;

/**
 * Сохраняет ночи юзера и отмечает привычки «по сну». Ночь отмечается один раз —
 * когда впервые пришла вовремя, поэтому снятую вручную отметку следующий синк не
 * вернёт. Отмечаются только последние ночи и не раньше дня создания привычки.
 */
export const applySleep = async (
  userId: number,
  sessions: SleepSessionInput[],
  timezoneOffset: number = DEFAULT_TIMEZONE_OFFSET
): Promise<SleepMark[]> => {
  const nights = groupNights(sessions, timezoneOffset);
  const habits = await prisma.habit.findMany({
    where: { userId, isActive: true, sleepBefore: { not: null } },
  });
  const today = getTodayDate(timezoneOffset);
  const oldest = getDateDaysAgo(AUTO_MARK_DAYS, timezoneOffset);
  const marks: SleepMark[] = [];

  for (const night of nights) {
    // Сегодняшняя ночь ещё не закончилась: дневной сон перебил бы ночной
    if (night.date >= today) continue;
    const prev = await prisma.sleepNight.findUnique({
      where: { userId_date: { userId, date: night.date } },
    });
    if (prev && prev.asleepAt.getTime() === night.asleepAt.getTime()) continue;
    await prisma.sleepNight.upsert({
      where: { userId_date: { userId, date: night.date } },
      create: { userId, date: night.date, asleepAt: night.asleepAt },
      update: { asleepAt: night.asleepAt },
    });
    if (night.date < oldest) continue;

    for (const h of habits) {
      const before = h.sleepBefore as string;
      if (!asleepInTime(night, before, timezoneOffset)) continue;
      if (prev && asleepInTime({ date: prev.date, asleepAt: prev.asleepAt }, before, timezoneOffset)) continue;
      const created = formatYMDUtc(new Date(h.createdAt.getTime() + timezoneOffset * 60000));
      if (night.date < created) continue;
      const res = await markHabit(h.id, h.timesPerDay, timezoneOffset, night.date, 'add');
      if (!res.changed) continue;
      marks.push({
        habitId: h.id,
        name: h.name,
        emoji: h.emoji,
        date: night.date,
        asleepAt: night.asleepAt,
        reward: res.reward ?? 0,
      });
    }
  }
  return marks;
};

/** Юзер по токену моста */
export const findUserBySleepToken = async (
  token: string
): Promise<{ id: number; telegramId: bigint; timezoneOffset: number | null } | null> =>
  prisma.user.findFirst({
    where: { sleepToken: token },
    select: { id: true, telegramId: true, timezoneOffset: true },
  });

/** Выдаёт юзеру токен моста (старый перестаёт работать) */
export const issueSleepToken = async (userId: number): Promise<string> => {
  const token = randomBytes(18).toString('base64url');
  await prisma.user.update({ where: { id: userId }, data: { sleepToken: token } });
  return token;
};
