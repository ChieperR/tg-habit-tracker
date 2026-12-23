/**
 * Логика заморозок стрика: earn/spend/refund.
 *
 * **Правила:**
 * - Стартовый запас: 0
 * - Earn: +1 за каждые 5 дней overall-стрика (checkpoint: 5, 10, 15, ...)
 * - Max в инвентаре: 2 (на cap'е новый earn не доставляет уведомление, не
 *   инкрементирует, но обновляет checkpoint чтобы следующий earn ждал нового
 *   roll'а по 5)
 * - Spend (auto): при пропуске вчерашнего due-дня в утреннем cron'е
 * - Refund: при backdating ранее замороженного дня
 *
 * @module services/streak/freezeService
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../db/index.js';
import { DEFAULT_TIMEZONE_OFFSET, getPrevDate, getTodayDate } from '../../utils/date.js';
import { shouldAutoApplyFreeze } from './calculator.js';

/** Максимум заморозок в инвентаре. */
export const FREEZE_CAP = 2;

/** Интервал в днях overall-стрика для earn'а одной заморозки. */
export const FREEZE_EARN_INTERVAL_DAYS = 5;

/** Результат вызова `tryEarnFreezes`. */
export type EarnResult =
  | { kind: 'earned'; newCount: number }
  | { kind: 'cap_reached'; currentCount: number }
  | { kind: 'no_earn' };

/**
 * Получает количество freeze в инвентаре юзера.
 */
export const getFreezeCount = async (userId: number): Promise<number> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { freezeCount: true },
  });
  return user?.freezeCount ?? 0;
};

/**
 * Пытается начислить freeze на основании текущего overall-стрика юзера.
 *
 * Логика:
 * - Если overall стрик пересек очередной checkpoint (lastFreezeEarnStreakDay +
 *   FREEZE_EARN_INTERVAL_DAYS), пытаемся начислить.
 * - Если на cap'е (freezeCount >= FREEZE_CAP) — checkpoint обновляется (чтобы
 *   ждать следующего roll'а), но инкремента и уведомления нет.
 * - Иначе freezeCount++ и checkpoint обновляется до текущего стрика.
 *
 * Должна вызываться после успешного habit_toggle, когда overall streak
 * пересчитан и зафиксирован.
 *
 * @param userId ID юзера в БД
 * @param currentOverallStreak Текущий overall стрик (после новой отметки)
 * @returns Результат с типом 'earned' / 'cap_reached' / 'no_earn'
 */
export const tryEarnFreezes = async (
  userId: number,
  currentOverallStreak: number
): Promise<EarnResult> => {
  // Всё read-modify-write в одной транзакции, чтобы избежать race condition
  // между параллельными callback'ами/cron'ом (SQLite single-writer обычно
  // защищает, но Prisma может interleave на JS-уровне).
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { freezeCount: true, lastFreezeEarnStreakDay: true },
    });
    if (!user) return { kind: 'no_earn' } as EarnResult;

    // ВАЖНО: НЕ сбрасываем checkpoint при `currentOverallStreak < lastFreezeEarnStreakDay`.
    // Раньше тут был reset, но он триггерился при ЛЮБОМ пересчёте overall streak
    // (например при удалении привычки, при unmark backdated отметки), что приводило
    // к выдаче freeze дважды за один и тот же milestone. Реальный сброс checkpoint
    // делается только в `settleMissedYesterday`, когда юзер реально
    // пропустил день без покрытия freeze.
    const effectiveCheckpoint = user.lastFreezeEarnStreakDay;

    const nextCheckpoint = effectiveCheckpoint + FREEZE_EARN_INTERVAL_DAYS;
    if (currentOverallStreak < nextCheckpoint) {
      return { kind: 'no_earn' } as EarnResult;
    }

    // Последний достигнутый checkpoint (кратный 5 и не выше текущего streak'а).
    const achievedCheckpoint =
      Math.floor(currentOverallStreak / FREEZE_EARN_INTERVAL_DAYS) * FREEZE_EARN_INTERVAL_DAYS;

    if (user.freezeCount >= FREEZE_CAP) {
      // На cap'е — обновляем checkpoint без инкремента и без уведомления.
      await tx.user.update({
        where: { id: userId },
        data: { lastFreezeEarnStreakDay: achievedCheckpoint },
      });
      return { kind: 'cap_reached', currentCount: user.freezeCount } as EarnResult;
    }

    const newCount = user.freezeCount + 1;
    await tx.user.update({
      where: { id: userId },
      data: {
        freezeCount: newCount,
        lastFreezeEarnStreakDay: achievedCheckpoint,
      },
    });
    return { kind: 'earned', newCount } as EarnResult;
  });
};

/** Что записать за вчерашний пропуск: потратить заморозку или сбросить earn-checkpoint. */
type MissedDayAction = { kind: 'spend'; date: string } | { kind: 'reset' };

/**
 * Решает, что записать за вчерашний пропуск юзера.
 * @param db Клиент базы или транзакция
 * @param userId ID юзера в БД
 * @returns null — вчера не пропущено или записывать нечего
 */
const getMissedDayAction = async (
  db: Prisma.TransactionClient,
  userId: number
): Promise<MissedDayAction | null> => {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      timezoneOffset: true,
      freezeEnabled: true,
      freezeCount: true,
      lastFreezeEarnStreakDay: true,
      habits: {
        select: {
          id: true,
          frequencyType: true,
          frequencyDays: true,
          weekdays: true,
          createdAt: true,
          createdDate: true,
          isActive: true,
          deletedDate: true,
          logs: { select: { habitId: true, date: true, completed: true, count: true } },
        },
      },
      freezeUsages: { select: { date: true } },
    },
  });
  if (!user) return null;
  const todayDate = getTodayDate(user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET);
  const logs = user.habits.flatMap((h) => h.logs);
  if (!shouldAutoApplyFreeze(user.habits, logs, user.freezeUsages, todayDate)) return null;

  if (user.freezeEnabled && user.freezeCount > 0) return { kind: 'spend', date: getPrevDate(todayDate) };
  return user.lastFreezeEarnStreakDay > 0 ? { kind: 'reset' } : null;
};

/**
 * Закрывает вчерашний пропуск юзера: тратит заморозку, а если её нет или она
 * выключена — сбрасывает earn-checkpoint, чтобы после обрыва стрика заморозку
 * можно было заработать снова.
 *
 * Решение принимается заново внутри транзакции: юзер мог отметить вчерашний
 * день, выключить заморозки или сменить пояс, пока шёл обход остальных.
 *
 * Транзакция открывается, только когда есть что записать. Prisma начинает её с
 * BEGIN IMMEDIATE, то есть занимает SQLite на запись даже ради чтения. Две
 * параллельные записи, которые ждут базу, занимают все потоки движка (их
 * столько же, сколько ядер), и транзакция не может закрыться до таймаута.
 *
 * @param userId ID юзера в БД
 */
export const settleMissedYesterday = async (userId: number): Promise<void> => {
  if (!(await getMissedDayAction(prisma, userId))) return;

  await prisma.$transaction(async (tx) => {
    const action = await getMissedDayAction(tx, userId);
    if (action?.kind === 'spend') {
      await tx.user.update({ where: { id: userId }, data: { freezeCount: { decrement: 1 } } });
      await tx.freezeUsage.create({ data: { userId, date: action.date, reason: 'auto_miss' } });
    } else if (action?.kind === 'reset') {
      await tx.user.update({ where: { id: userId }, data: { lastFreezeEarnStreakDay: 0 } });
    }
  });
};

/**
 * Возвращает заморозку, если день был ею закрыт: удаляет FreezeUsage и
 * пополняет запас (не выше FREEZE_CAP). Вызывается в транзакции отметки.
 */
export const refundFreeze = async (tx: Prisma.TransactionClient, userId: number, date: string): Promise<void> => {
  const { count } = await tx.freezeUsage.deleteMany({ where: { userId, date } });
  if (count === 0) return;
  // На cap'е заморозка не возвращается, но день всё равно становится обычным.
  await tx.user.updateMany({
    where: { id: userId, freezeCount: { lt: FREEZE_CAP } },
    data: { freezeCount: { increment: 1 } },
  });
};

/**
 * Получает все FreezeUsage записи юзера. Для использования в calculator.
 */
export const getUserFreezeUsages = async (
  userId: number
): Promise<{ date: string }[]> => {
  return prisma.freezeUsage.findMany({
    where: { userId },
    select: { date: true },
  });
};
