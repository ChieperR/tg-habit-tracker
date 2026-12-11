import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Bot } from 'grammy';
import type { BotContext } from '../types/index.js';

const mocks = vi.hoisted(() => ({
  checkAndSendReminders: vi.fn(async () => {}),
  checkAndSendHabitReminders: vi.fn(async () => {}),
  takeDailySnapshot: vi.fn(async () => {}),
  getDailyReport: vi.fn(async () => ({
    date: '2026-12-10',
    dau: 2,
    newUsers: 0,
    totalUsers: 330,
    totalCheckins: 5,
    retentionD7: 0,
  })),
  sendAdminMessage: vi.fn(async () => {}),
}));

vi.mock('../services/reminderService.js', () => ({
  checkAndSendReminders: mocks.checkAndSendReminders,
  checkAndSendHabitReminders: mocks.checkAndSendHabitReminders,
  resetBlockedTracking: vi.fn(),
  autoApplyFreezesForMissedDays: vi.fn(async () => {}),
}));
vi.mock('../services/analyticsService.js', () => ({
  takeDailySnapshot: mocks.takeDailySnapshot,
  getDailyReport: mocks.getDailyReport,
}));
vi.mock('../services/feedbackTransport.js', () => ({ sendAdminMessage: mocks.sendAdminMessage }));

import { startScheduler, stopScheduler } from './cron.js';

const useSchedulerClock = (now: string): void => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'hrtime'],
    now: new Date(now),
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
};

describe('startScheduler', () => {
  afterEach(() => {
    stopScheduler();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('минутная проверка не теряется, если секундный опрос перескочил через :00', async () => {
    useSchedulerClock('2026-11-29T16:17:59.990Z');
    startScheduler({} as Bot<BotContext>);

    // Опрос запоздал на 20 мс: следующий раз часы уже 16:18:01.010, секунда :00 не застана.
    vi.setSystemTime(new Date('2026-11-29T16:17:59.990Z').getTime() + 20);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(1);
  });

  // Опрос в 00:05:00.500 запускает задачу, а следующий в 00:05:01.500 перепроверяет
  // прошлую секунду (00:05:00.500) и снова видит в ней несработавший запуск.
  it('ночной отчёт уходит админу один раз, а не повторно через секунду', async () => {
    useSchedulerClock('2026-12-11T00:04:59.500Z');
    startScheduler({} as Bot<BotContext>);

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.takeDailySnapshot).toHaveBeenCalledTimes(1);
    expect(mocks.sendAdminMessage).toHaveBeenCalledTimes(1);
  });

  it('минутная проверка: в ту же минуту второй раз не запускается, в следующую – запускается', async () => {
    useSchedulerClock('2026-12-11T09:59:59.500Z');
    startScheduler({} as Bot<BotContext>);

    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.checkAndSendHabitReminders).toHaveBeenCalledTimes(2);
  });
});
