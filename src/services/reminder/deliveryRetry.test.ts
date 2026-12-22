import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GrammyError, HttpError } from 'grammy';
import type { Bot } from 'grammy';
import type { BotContext } from '../../types/index.js';
import { checkAndSendHabitReminders } from './scheduler.js';
import { settleDelivery } from './delivery.js';
import { sendMorningReminder, sendEveningReminder } from './senders.js';

const state = vi.hoisted(() => ({
  updateMany: [] as unknown[],
  events: [] as unknown[],
}));

vi.mock('../../db/index.js', () => ({
  prisma: {
    habitLog: { findFirst: async () => null },
    habitReminder: {
      updateMany: async (args: unknown) => {
        state.updateMany.push(args);
        return { count: 1 };
      },
    },
  },
}));
vi.mock('../habitService.js', () => ({
  getHabitsWithReminders: async () => [
    {
      id: 562,
      userId: 7,
      name: 'Бег',
      emoji: '🏃',
      frequencyType: 'daily',
      frequencyDays: 1,
      weekdays: null,
      createdAt: new Date('2026-01-01T00:00:00Z'), createdDate: null,
      isActive: true,
      deletedDate: null,
      user: { telegramId: 100n, timezoneOffset: 180 },
      // 00:00 уже наступило в любой момент суток.
      reminders: [{ id: 1, time: '00:00', lastSentDate: null }],
    },
  ],
  getHabitLog: async () => null,
  getTodayHabits: async () => [{ id: 1, name: 'Бег', emoji: '🏃' }],
  getUserHabitsWithTodayStatus: async () => [{ id: 1, name: 'Бег', emoji: '🏃', isDueToday: true }],
}));
vi.mock('./textBuilder.js', () => ({
  buildPerHabitReminder: async () => 'текст',
  buildMorningReminder: async () => 'утро',
  buildEveningReminder: async () => 'вечер',
}));
vi.mock('../../changelog.js', () => ({ getChangelogBanner: () => null }));
vi.mock('../analyticsService.js', () => ({
  trackEvent: async (...args: unknown[]) => {
    state.events.push(args);
  },
}));


const networkError = (): HttpError =>
  new HttpError(
    "Network request for 'sendMessage' failed!",
    new Error('getaddrinfo EAI_AGAIN api.telegram.org')
  );
const apiError = (description: string, code = 400, retryAfter?: number): GrammyError =>
  new GrammyError(
    `Call to 'sendMessage' failed! (${code}: ${description})`,
    { ok: false, error_code: code, description, ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}) },
    'sendMessage',
    {}
  );

const botFailingWith = (error: unknown): Bot<BotContext> =>
  ({ api: { sendMessage: async () => { throw error; } } }) as unknown as Bot<BotContext>;

describe('персональное напоминание: сбой отправки', () => {
  beforeEach(() => {
    settleDelivery('habit:562');
    state.updateMany.length = 0;
    state.events.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('сетевая ошибка — время не помечается отправленным, следующий тик повторит', async () => {
    await checkAndSendHabitReminders(botFailingWith(networkError()));
    expect(state.updateMany).toEqual([]);
  });

  it('таймаут запроса (grammY кидает обычный Error) — тоже повтор', async () => {
    await checkAndSendHabitReminders(botFailingWith(new Error("Request to 'sendMessage' timed out after 500 seconds")));
    expect(state.updateMany).toEqual([]);
  });

  it('ответ Telegram с ошибкой (400) — время помечается, чтобы не слать каждую минуту', async () => {
    await checkAndSendHabitReminders(botFailingWith(apiError("Bad Request: can't parse entities")));
    expect(state.updateMany).toHaveLength(1);
  });

  it('юзер заблокировал бота — время помечается', async () => {
    await checkAndSendHabitReminders(botFailingWith(apiError('Forbidden: bot was blocked by the user', 403)));
    expect(state.updateMany).toHaveLength(1);
  });

  describe('временный ответ Telegram вечером 31 декабря', () => {
    const at = (time: string): void => {
      vi.setSystemTime(new Date(`${time}:00+03:00`));
    };
    /** Бот, который отвечает ошибкой, пока её не снимут; считает попытки. */
    const flaky = (error: unknown): { bot: Bot<BotContext>; attempts: () => number; recover: () => void } => {
      let failing = true;
      let attempts = 0;
      const sendMessage = async (): Promise<unknown> => {
        attempts++;
        if (failing) throw error;
        return {};
      };
      return {
        bot: { api: { sendMessage } } as unknown as Bot<BotContext>,
        attempts: () => attempts,
        recover: () => { failing = false; },
      };
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      at('2026-12-31T21:00');
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('429 — не раньше, чем просит Telegram, и потом доходит', async () => {
      const { bot, attempts, recover } = flaky(apiError('Too Many Requests: retry after 150', 429, 150));
      await checkAndSendHabitReminders(bot);
      expect(state.updateMany).toEqual([]);
      recover();
      at('2026-12-31T21:02');
      await checkAndSendHabitReminders(bot);
      expect(attempts()).toBe(1);
      at('2026-12-31T21:03');
      await checkAndSendHabitReminders(bot);
      expect(attempts()).toBe(2);
      expect(state.updateMany).toHaveLength(1);
      expect(state.events).toHaveLength(1);
    });

    it('502 — повтор через минуту, дальше всё реже', async () => {
      const { bot, attempts } = flaky(apiError('Bad Gateway', 502));
      const triedAt: number[] = [];
      for (let minute = 0; minute < 50; minute++) {
        at(`2026-12-31T21:${String(minute).padStart(2, '0')}`);
        const before = attempts();
        await checkAndSendHabitReminders(bot);
        if (attempts() > before) triedAt.push(minute);
      }
      expect(triedAt).toEqual([0, 1, 3, 7, 15, 30, 45]);
      expect(state.updateMany).toEqual([]);
    });

    it('502 перед полуночью — последняя попытка в 23:59, пауза не съедает её', async () => {
      const { bot, attempts, recover } = flaky(apiError('Bad Gateway', 502));
      for (const time of ['23:55', '23:56', '23:58']) {
        at(`2026-12-31T${time}`);
        await checkAndSendHabitReminders(bot);
      }
      expect(attempts()).toBe(3);
      recover();
      at('2026-12-31T23:59');
      await checkAndSendHabitReminders(bot);
      expect(attempts()).toBe(4);
      expect(state.updateMany).toHaveLength(1);
    });

    it('с новым днём паузы начинаются заново', async () => {
      const { bot, attempts } = flaky(apiError('Bad Gateway', 502));
      for (const time of ['23:40', '23:41', '23:43', '23:47', '23:55']) {
        at(`2026-12-31T${time}`);
        await checkAndSendHabitReminders(bot);
      }
      const before = attempts();
      const triedAt: number[] = [];
      for (let minute = 0; minute < 8; minute++) {
        at(`2027-01-01T00:0${minute}`);
        const count = attempts();
        await checkAndSendHabitReminders(bot);
        if (attempts() > count) triedAt.push(minute);
      }
      expect(before).toBe(5);
      expect(triedAt).toEqual([0, 1, 3, 7]);
    });

    it('срок от Telegram соблюдается и в 23:59', async () => {
      const { bot, attempts } = flaky(apiError('Too Many Requests: retry after 600', 429, 600));
      at('2026-12-31T23:55');
      await checkAndSendHabitReminders(bot);
      at('2026-12-31T23:59');
      await checkAndSendHabitReminders(bot);
      expect(attempts()).toBe(1);
    });
  });

  it('успешная отправка — время помечается', async () => {
    const bot = { api: { sendMessage: async () => ({}) } } as unknown as Bot<BotContext>;
    await checkAndSendHabitReminders(bot);
    expect(state.updateMany).toHaveLength(1);
  });
});

describe('утреннее и вечернее напоминание: сбой отправки', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('сетевая ошибка — false: день не помечается, cron повторит', async () => {
    expect(await sendMorningReminder(botFailingWith(networkError()), 100n, 7, 180)).toBe(false);
    expect(await sendEveningReminder(botFailingWith(networkError()), 100n, 7, 180)).toBe(false);
  });

  it.each([[429, 'Too Many Requests: retry after 5'], [500, 'Internal Server Error'], [502, 'Bad Gateway']])(
    'временный ответ Telegram %i — false: день не помечается',
    async (code, description) => {
      expect(await sendMorningReminder(botFailingWith(apiError(description, code)), 100n, 7, 180)).toBe(false);
      expect(await sendEveningReminder(botFailingWith(apiError(description, code)), 100n, 7, 180)).toBe(false);
    }
  );

  it('ответ Telegram с ошибкой — true: день помечается, без повтора каждую минуту', async () => {
    expect(await sendMorningReminder(botFailingWith(apiError("Bad Request: can't parse entities")), 100n, 7, 180)).toBe(true);
    expect(await sendEveningReminder(botFailingWith(apiError('Forbidden: bot was blocked by the user', 403)), 100n, 7, 180)).toBe(true);
  });
});
