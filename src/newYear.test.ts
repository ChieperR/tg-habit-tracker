import { removeTestDb } from './testing/testDb.js';
import { inspect } from 'node:util';
import { BotError, HttpError } from 'grammy';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from './db/index.js';
import { createFakeBot, FAKE_TOKEN } from './testing/fakeBot.js';
import { autoApplyFreezesForMissedDays } from './services/reminder/scheduler.js';
import { getWeeklyData } from './services/weeklyService.js';
import { getUserHabitsWithDateStatus, getUserHabitsWithTodayStatus } from './services/habitService.js';

const TG = 700;
const MSK = 180;
/** Момент по Москве; сервер при этом живёт в UTC. */
const msk = (s: string): Date => new Date(`${s}:00+03:00`);
const setNow = (s: string): void => {
  vi.setSystemTime(msk(s));
};
const text = (calls: { method: string; payload: Record<string, unknown> }[], method: string): string[] =>
  calls.filter((c) => c.method === method).map((c) => String(c.payload.text ?? ''));

const addUser = (data: { freezeCount?: number; freezeEnabled?: boolean } = {}) =>
  prisma.user.create({ data: { telegramId: BigInt(TG), timezoneOffset: MSK, ...data } });
const addHabit = (userId: number, createdAt: string, extra: Record<string, unknown> = {}) =>
  prisma.habit.create({
    data: { userId, name: 'Бег', emoji: '🏃', createdAt: msk(createdAt), ...extra },
  });
const mark = (habitId: number, ...dates: string[]) =>
  prisma.habitLog.createMany({ data: dates.map((date) => ({ habitId, date, completed: true })) });
const completed = async (habitId: number): Promise<string[]> =>
  (await prisma.habitLog.findMany({ where: { habitId, completed: true }, orderBy: { date: 'asc' } })).map((l) => l.date);
const frozen = async (userId: number): Promise<string[]> =>
  (await prisma.freezeUsage.findMany({ where: { userId } })).map((f) => f.date);
const freezeCount = async (userId: number): Promise<number> =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).freezeCount;

beforeEach(async () => {
  await prisma.user.deleteMany();
  await prisma.processedUpdate.deleteMany();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(async () => {
  await prisma.$disconnect();
  removeTestDb();
});

it('сервер в UTC: в 00:10 1 января по Москве у процесса ещё 31 декабря', () => {
  setNow('2027-01-01T00:10');
  expect(new Date().getDate()).toBe(31);
});

describe('повторная доставка нажатия после перезапуска', () => {
  it('отметка 31 декабря остаётся, когда то же нажатие приходит ещё раз уже 1 января', async () => {
    setNow('2026-12-31T23:59');
    const user = await addUser();
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    await createFakeBot(TG).press(500, `h:tog:${habit.id}:er`);
    expect(await completed(habit.id)).toEqual(['2026-12-31']);

    const sentAt = Math.floor(Date.now() / 1000);
    setNow('2027-01-01T00:02');
    await createFakeBot(TG).press(500, `h:tog:${habit.id}:er`, { date: sentAt });
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
  });

  it('новое нажатие той же кнопки по-прежнему снимает отметку', async () => {
    setNow('2026-12-31T20:00');
    const user = await addUser();
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    const { press } = createFakeBot(TG);
    await press(500, `h:tog:${habit.id}:er`);
    await press(501, `h:tog:${habit.id}:er`);
    expect(await completed(habit.id)).toEqual([]);
  });
});

describe('журнал', () => {
  const fetchError = (): Error =>
    new Error(`request to https://api.telegram.org/bot${FAKE_TOKEN}/sendMessage failed, reason: getaddrinfo EAI_AGAIN`);
  const logged = async (run: () => Promise<unknown>): Promise<string> => {
    const spies = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
    for (const s of spies) s.mockImplementation(() => undefined);
    await run();
    return spies.flatMap((s) => s.mock.calls).map((args) => args.map((a) => (typeof a === 'string' ? a : inspect(a))).join(' ')).join('\n');
  };

  it('ошибка в обработчике нажатия печатается без токена и адреса', async () => {
    const user = await addUser();
    await addHabit(user.id, '2026-12-01T12:00');
    const out = await logged(() =>
      createFakeBot(TG, (c) => {
        if (c.method === 'editMessageText') throw new HttpError("Network request for 'editMessageText' failed!", fetchError());
      }).press(500, 'h:list')
    );
    expect(out).toContain('EAI_AGAIN');
    expect(out).not.toContain(FAKE_TOKEN);
  });

  it('bot.catch печатает причину без токена и контекста', async () => {
    const user = await addUser();
    await addHabit(user.id, '2026-12-01T12:00');
    const { bot, press } = createFakeBot(TG, () => {
      throw new HttpError('Network request failed!', fetchError());
    });
    const out = await logged(async () => {
      const err = await press(500, 'settings:morning_time').then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(BotError);
      await bot.errorHandler(err as BotError<never>);
    });
    expect(out).toContain('EAI_AGAIN');
    expect(out).not.toContain(FAKE_TOKEN);
    expect(out).not.toContain('callback_query');
  });
});
