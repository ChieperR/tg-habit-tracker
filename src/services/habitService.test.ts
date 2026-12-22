import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHabit, deleteHabit, nextMarkCount } from './habitService.js';

const calls = vi.hoisted(() => ({ updateMany: [] as unknown[], create: [] as Array<{ data: { timesPerDay: number } }> }));

vi.mock('../db/index.js', () => ({
  prisma: {
    habit: {
      updateMany: async (args: unknown) => {
        calls.updateMany.push(args);
        return { count: 1 };
      },
      create: async (args: { data: { timesPerDay: number } }) => {
        calls.create.push(args);
        return args.data;
      },
    },
  },
}));

describe('createHabit', () => {
  it('сколько раз в день: по умолчанию 1, больше максимума не бывает', async () => {
    calls.create.length = 0;
    const base = { name: 'Таблетки', emoji: '💊', frequencyType: 'daily' as const, timezoneOffset: 180, userId: 1 };
    await createHabit(base);
    await createHabit({ ...base, timesPerDay: 2 });
    await createHabit({ ...base, timesPerDay: 9 });
    expect(calls.create.map((c) => c.data.timesPerDay)).toEqual([1, 2, 5]);
  });
});

describe('deleteHabit', () => {
  beforeEach(() => {
    calls.updateMany.length = 0;
    vi.useFakeTimers();
    // 22:30 UTC = уже следующий день в UTC+3
    vi.setSystemTime(new Date('2026-01-14T22:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('пишет день удаления в часовом поясе юзера и не трогает уже удалённую', async () => {
    expect(await deleteHabit(7, 180)).toBe(true);
    expect(calls.updateMany).toEqual([
      { where: { id: 7, isActive: true }, data: { isActive: false, deletedDate: '2026-01-15' } },
    ]);
  });
});

describe('nextMarkCount', () => {
  it('cycle: +1 до полного дня, потом сброс; при одном разе — прежнее отметить/снять', () => {
    expect([0, 1, 2].map((c) => nextMarkCount(c, 2, 'cycle'))).toEqual([1, 2, 0]);
    expect([0, 1].map((c) => nextMarkCount(c, 1, 'cycle'))).toEqual([1, 0]);
  });

  it('add не выходит за target, remove не уходит ниже нуля', () => {
    expect(nextMarkCount(2, 2, 'add')).toBe(2);
    // Цель снизили ниже уже поставленных отметок — добавление их не срезает.
    expect(nextMarkCount(3, 2, 'add')).toBe(3);
    expect(nextMarkCount(1, 2, 'add')).toBe(2);
    expect(nextMarkCount(0, 2, 'remove')).toBe(0);
    expect(nextMarkCount(2, 2, 'remove')).toBe(1);
  });
});
