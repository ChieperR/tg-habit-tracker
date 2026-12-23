import { removeTestDb } from './testing/testDb.js';
import { inspect } from 'node:util';
import { BotError, HttpError } from 'grammy';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from './db/index.js';
import { createFakeBot, FAKE_TOKEN } from './testing/fakeBot.js';
import { autoApplyFreezesForMissedDays, checkAndSendHabitReminders } from './services/reminder/scheduler.js';
import { getWeeklyData } from './services/weeklyService.js';
import { createHabit, getUserHabitsWithDateStatus, getUserHabitsWithTodayStatus, markHabit } from './services/habitService.js';
import { settleMissedYesterday } from './services/streak/freezeService.js';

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

describe('заморозка за день, который уже отмечен', () => {
  it('отметка 31 декабря пришла, пока планировщик обходил других юзеров', async () => {
    setNow('2027-01-01T00:05');
    const user = await addUser({ freezeCount: 1 });
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    const findMany = prisma.user.findMany.bind(prisma.user);
    vi.spyOn(prisma.user, 'findMany').mockImplementationOnce((async (args: Parameters<typeof findMany>[0]) => {
      const stale = await findMany(args);
      await mark(habit.id, '2026-12-31');
      return stale;
    }) as never);
    await autoApplyFreezesForMissedDays();
    expect(await frozen(user.id)).toEqual([]);
    expect(await freezeCount(user.id)).toBe(1);
  });

  it('заморозки выключили, пока шёл обход', async () => {
    setNow('2027-01-01T00:05');
    const user = await addUser({ freezeCount: 1 });
    await addHabit(user.id, '2026-12-01T12:00');
    const findMany = prisma.user.findMany.bind(prisma.user);
    vi.spyOn(prisma.user, 'findMany').mockImplementationOnce((async (args: Parameters<typeof findMany>[0]) => {
      const stale = await findMany(args);
      await prisma.user.update({ where: { id: user.id }, data: { freezeEnabled: false } });
      return stale;
    }) as never);
    await autoApplyFreezesForMissedDays();
    expect(await freezeCount(user.id)).toBe(1);
  });

  it('сменили пояс, пока шёл обход: 31 декабря ещё не кончилось, заморозка цела', async () => {
    setNow('2027-01-01T00:05');
    const user = await addUser({ freezeCount: 1 });
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    await mark(habit.id, '2026-12-30');
    const findMany = prisma.user.findMany.bind(prisma.user);
    vi.spyOn(prisma.user, 'findMany').mockImplementationOnce((async (args: Parameters<typeof findMany>[0]) => {
      const stale = await findMany(args);
      await prisma.user.update({ where: { id: user.id }, data: { timezoneOffset: 0 } });
      return stale;
    }) as never);
    await autoApplyFreezesForMissedDays();
    expect(await frozen(user.id)).toEqual([]);
    expect(await freezeCount(user.id)).toBe(1);
  });

  it('отметка пришла между проверкой и списанием: день отмечен, заморозка цела', async () => {
    setNow('2027-01-01T00:05');
    const user = await addUser({ freezeCount: 1 });
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    const transaction = prisma.$transaction.bind(prisma);
    const opened = vi.spyOn(prisma, '$transaction').mockImplementationOnce((async (run: Parameters<typeof transaction>[0]) => {
      await mark(habit.id, '2026-12-31');
      return transaction(run);
    }) as never);
    await autoApplyFreezesForMissedDays();
    expect(opened).toHaveBeenCalledOnce();
    expect(await frozen(user.id)).toEqual([]);
    expect(await freezeCount(user.id)).toBe(1);
  });

  it('отметка и списание одновременно: день отмечен, заморозка цела', async () => {
    setNow('2027-01-01T00:05');
    const user = await addUser({ freezeCount: 1 });
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    for (let i = 0; i < 10; i++) {
      await prisma.habitLog.deleteMany();
      await prisma.freezeUsage.deleteMany();
      await prisma.user.update({ where: { id: user.id }, data: { freezeCount: 1 } });
      const cron = (): Promise<unknown> => settleMissedYesterday(user.id);
      const tap = (): Promise<unknown> =>
        markHabit({ habitId: habit.id, userId: user.id, timesPerDay: 1, date: '2026-12-31', updateId: 600 + i });
      await Promise.all(i % 2 ? [cron(), tap()] : [tap(), cron()]);
      expect(await completed(habit.id)).toEqual(['2026-12-31']);
      expect(await frozen(user.id)).toEqual([]);
      expect(await freezeCount(user.id)).toBe(1);
    }
  }, 20_000);

  it('ответ на нажатие не дошёл — заморозка за 31 декабря всё равно возвращается', async () => {
    setNow('2027-01-01T10:00');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = await addUser({ freezeCount: 0 });
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    await prisma.freezeUsage.create({ data: { userId: user.id, date: '2026-12-31' } });
    const { press, calls } = createFakeBot(TG, (c) => {
      if (c.method === 'answerCallbackQuery') throw new Error('socket hang up');
    });
    await press(500, `h:tog:${habit.id}:2026-12-31`).catch(() => undefined);
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
    expect(await frozen(user.id)).toEqual([]);
    expect(await freezeCount(user.id)).toBe(1);
    expect(text(calls, 'editMessageText').length).toBe(1);
  });
});

describe('ежечасный обход не занимает базу на запись без нужды', () => {
  it.each([
    ['вчера пропущено, но заморозок и checkpoint нет', { freezeCount: 0 }, false],
    ['вчера пропущено, заморозки выключены, checkpoint нет', { freezeCount: 1, freezeEnabled: false }, false],
    ['вчера отмечено', { freezeCount: 1 }, true],
  ])('%s — транзакция не открывается', async (_name, data, marked) => {
    setNow('2027-01-01T04:00');
    const user = await addUser(data);
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    if (marked) await mark(habit.id, '2026-12-31');
    const opened = vi.spyOn(prisma, '$transaction');
    await autoApplyFreezesForMissedDays();
    expect(opened).not.toHaveBeenCalled();
    expect(await freezeCount(user.id)).toBe(data.freezeCount);
  });

  it('пропущено, заморозок нет, checkpoint есть — сбрасывается', async () => {
    setNow('2027-01-01T04:00');
    const user = await addUser({ freezeCount: 0 });
    await addHabit(user.id, '2026-12-01T12:00');
    await prisma.user.update({ where: { id: user.id }, data: { lastFreezeEarnStreakDay: 5 } });
    await autoApplyFreezesForMissedDays();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lastFreezeEarnStreakDay).toBe(0);
  });
});

describe('привычка, созданная 1 января сразу после полуночи', () => {
  it('не тратит заморозку за 31 декабря и не считает его пропуском', async () => {
    setNow('2027-01-01T01:00');
    const user = await addUser({ freezeCount: 1 });
    await addHabit(user.id, '2027-01-01T00:30');
    await autoApplyFreezesForMissedDays();
    expect(await freezeCount(user.id)).toBe(1);
    const { rows } = await getWeeklyData(user.id, '2026-12-28', MSK);
    expect(rows[0]!.states.slice(0, 4)).toEqual(['off', 'off', 'off', 'off']);
    const [yesterday] = await getUserHabitsWithDateStatus(user.id, '2026-12-31');
    expect(yesterday!.isDueToday).toBe(false);
  });
});

describe('день создания привычки', () => {
  it('сохраняется по поясу юзера, а не сервера', async () => {
    setNow('2027-01-01T00:30');
    const user = await addUser();
    const input = { name: 'Бег', emoji: '🏃', frequencyType: 'daily' as const, userId: user.id };
    expect((await createHabit({ ...input, timezoneOffset: MSK })).createdDate).toBe('2027-01-01');
    expect((await createHabit({ ...input, timezoneOffset: -300 })).createdDate).toBe('2026-12-31');
  });
});

describe('раз в три дня: выполнено 25-го, пропущено 28-е, выполнено 29-го', () => {
  const setup = async (freezes = 1) => {
    const user = await addUser({ freezeCount: freezes });
    const habit = await addHabit(user.id, '2026-12-25T12:00', { frequencyType: 'interval', frequencyDays: 3 });
    await mark(habit.id, '2026-12-25', '2026-12-29');
    return { user, habit };
  };

  it('31 декабря — выходной и в списке, и в календаре, заморозка цела', async () => {
    setNow('2026-12-31T12:00');
    const { user } = await setup();
    expect((await getUserHabitsWithTodayStatus(user.id, MSK))[0]!.isDueToday).toBe(false);

    setNow('2027-01-01T01:00');
    await autoApplyFreezesForMissedDays();
    expect(await freezeCount(user.id)).toBe(1);
    expect((await getUserHabitsWithTodayStatus(user.id, MSK))[0]!.isDueToday).toBe(true);
    expect((await getUserHabitsWithDateStatus(user.id, '2026-12-31'))[0]!.isDueToday).toBe(false);
    const { rows } = await getWeeklyData(user.id, '2026-12-28', MSK);
    expect(rows[0]!.states).toEqual(['missed', 'done', 'off', 'off', 'missed', 'future', 'future']);
  });

  it('не выполнена 1 января — 2 января заморозка тратится за 1 января', async () => {
    setNow('2027-01-02T01:00');
    const { user } = await setup();
    await autoApplyFreezesForMissedDays();
    expect(await frozen(user.id)).toEqual(['2027-01-01']);
  });
});

describe('персональное напоминание после смены пояса', () => {
  it('выполнение, записанное за 1 января, не отменяет напоминание 31 декабря', async () => {
    setNow('2027-01-01T01:00');
    const user = await addUser();
    const habit = await addHabit(user.id, '2026-12-25T12:00', { frequencyType: 'interval', frequencyDays: 3 });
    await mark(habit.id, '2026-12-28', '2027-01-01');
    await prisma.habitReminder.create({ data: { habitId: habit.id, time: '20:00' } });
    await prisma.user.update({ where: { id: user.id }, data: { timezoneOffset: 0 } });
    const { bot, calls } = createFakeBot(TG);
    await checkAndSendHabitReminders(bot);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
  });

  it('за день до создания привычки напоминание не приходит', async () => {
    setNow('2027-01-01T01:00');
    const user = await addUser();
    const habit = await addHabit(user.id, '2027-01-01T00:10', { createdDate: '2027-01-01' });
    await prisma.habitReminder.create({ data: { habitId: habit.id, time: '20:00' } });
    await prisma.user.update({ where: { id: user.id }, data: { timezoneOffset: 0 } });
    const { bot, calls } = createFakeBot(TG);
    await checkAndSendHabitReminders(bot);
    expect(calls.filter((c) => c.method === 'sendMessage')).toEqual([]);
  });
});

describe('список за 31 декабря, кнопку нажали после полуночи', () => {
  const buttons = (call: { payload: Record<string, unknown> }): string[] =>
    (call.payload.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard
      .flat()
      .map((b) => b.callback_data);
  const setup = async () => {
    setNow('2026-12-31T23:50');
    const user = await addUser();
    const habit = await addHabit(user.id, '2026-12-01T12:00');
    const fake = createFakeBot(TG);
    return { user, habit, ...fake };
  };

  it('отмечается 31 декабря, как написано в сообщении', async () => {
    const { habit, press, calls } = await setup();
    await press(500, 'h:list');
    const shown = calls.find((c) => c.method === 'editMessageText')!;
    expect(shown.payload.text).toContain('Сегодня, 31 дек');
    const button = buttons(shown).find((d) => d.startsWith('h:tog:'))!;
    setNow('2027-01-01T00:10');
    await press(501, button, { text: String(shown.payload.text) });
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
    expect(text(calls, 'editMessageText').at(-1)).toContain('Вчера, 31 дек');
  });

  it('старая кнопка без даты ничего не отмечает, а показывает сегодняшний список', async () => {
    const { habit, press, calls } = await setup();
    const shownAt = Math.floor(Date.now() / 1000);
    setNow('2027-01-01T00:10');
    await press(500, `h:tog:${habit.id}`, { date: shownAt - 86_400, edit_date: shownAt });
    expect(await completed(habit.id)).toEqual([]);
    expect(text(calls, 'editMessageText').at(-1)).toContain('Сегодня, 1 янв');
  });

  it('старая кнопка без даты под сегодняшним списком работает как раньше', async () => {
    const { habit, press } = await setup();
    const shownAt = Math.floor(Date.now() / 1000);
    await press(500, `h:tog:${habit.id}`, { date: shownAt - 5 * 86_400, edit_date: shownAt });
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
  });

  it('старая кнопка без даты под прошлогодним списком того же числа ничего не отмечает', async () => {
    const { habit, press } = await setup();
    const yearAgo = Math.floor(msk('2025-12-31T20:00').getTime() / 1000);
    await press(500, `h:tog:${habit.id}`, { date: yearAgo, text: '📝 Мои привычки — Сегодня, 31 дек' });
    expect(await completed(habit.id)).toEqual([]);
  });

  it('несуществующее число не записывается', async () => {
    const { habit, press } = await setup();
    setNow('2027-01-01T00:10');
    await press(500, `h:tog:${habit.id}:2026-12-32`);
    expect(await prisma.habitLog.count()).toBe(0);
  });

  it('вечерний чеклист: полночь наступила, пока записывалась отметка, — остаётся чеклист за 31 декабря', async () => {
    const { user, habit, press, calls } = await setup();
    await prisma.habit.update({ where: { id: habit.id }, data: { frequencyType: 'weekdays', weekdays: '4' } });
    const findMany = prisma.freezeUsage.findMany.bind(prisma.freezeUsage);
    vi.spyOn(prisma.freezeUsage, 'findMany').mockImplementationOnce((async (args: Parameters<typeof findMany>[0]) => {
      setNow('2027-01-01T00:00');
      return findMany(args);
    }) as never);
    const sentAt = Math.floor(msk('2026-12-31T21:00').getTime() / 1000);
    await press(500, `h:tog:${habit.id}:er`, { date: sentAt });
    expect(user.id).toBe(habit.userId);
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
    expect(text(calls, 'editMessageText').at(-1)).toContain('Чеклист за 31.12');
    expect(text(calls, 'editMessageText').at(-1)).toContain('✅ 🏃 Бег');
  });

  it('кнопка под «Привычка добавлена» отмечает день, когда привычку добавили', async () => {
    const { habit, press } = await setup();
    const sentAt = Math.floor(Date.now() / 1000);
    setNow('2027-01-01T00:10');
    await press(500, `h:tog:${habit.id}:hc`, { date: sentAt });
    expect(await completed(habit.id)).toEqual(['2026-12-31']);
  });

  it.each([
    ['старше семи дней', '2026-12-24'],
    ['из будущего', '2027-01-02'],
  ])('дата %s не записывается', async (_name, date) => {
    const { habit, press } = await setup();
    setNow('2027-01-01T00:10');
    await press(500, `h:tog:${habit.id}:${date}`);
    expect(await completed(habit.id)).toEqual([]);
  });

  it('ровно семь дней назад отметить можно', async () => {
    const { habit, press } = await setup();
    setNow('2027-01-01T00:10');
    await press(500, `h:tog:${habit.id}:2026-12-25`);
    expect(await completed(habit.id)).toEqual(['2026-12-25']);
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
