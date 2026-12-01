import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Bot } from 'grammy';
import type { BotContext } from '../types/index.js';

const mocks = vi.hoisted(() => ({
  checkAndSendReminders: vi.fn(async () => {}),
  checkAndSendHabitReminders: vi.fn(async () => {}),
}));

vi.mock('../services/reminderService.js', () => ({
  checkAndSendReminders: mocks.checkAndSendReminders,
  checkAndSendHabitReminders: mocks.checkAndSendHabitReminders,
  resetBlockedTracking: vi.fn(),
  autoApplyFreezesForMissedDays: vi.fn(async () => {}),
}));
vi.mock('../services/analyticsService.js', () => ({ takeDailySnapshot: vi.fn(), getDailyReport: vi.fn() }));
vi.mock('../services/feedbackTransport.js', () => ({ sendAdminMessage: vi.fn() }));

import { startScheduler, stopScheduler } from './cron.js';

describe('startScheduler', () => {
  afterEach(() => {
    stopScheduler();
    vi.useRealTimers();
  });

  it('минутная проверка не теряется, если секундный опрос перескочил через :00', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'Date', 'hrtime'],
      now: new Date('2026-11-29T16:17:59.990Z'),
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    startScheduler({} as Bot<BotContext>);

    // Опрос запоздал на 20 мс: следующий раз часы уже 16:18:01.010, секунда :00 не застана.
    vi.setSystemTime(new Date('2026-11-29T16:17:59.990Z').getTime() + 20);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(1);
  });
});
