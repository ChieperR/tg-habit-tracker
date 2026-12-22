import { describe, it, expect } from 'vitest';
import { parse } from 'date-fns';
import {
  evaluateMorningTrigger,
  evaluateEveningTrigger,
  evaluatePerHabitTrigger,
  type EvaluatorContext,
} from './triggerEvaluator.js';
import type { StreakHabit, StreakHabitLog, StreakFreezeUsage } from './calculator.js';

const toDate = (s: string): Date => parse(s, 'yyyy-MM-dd', new Date());

const daily = (id: number, createdAt: string, isActive = true): StreakHabit => ({
  id,
  frequencyType: 'daily',
  frequencyDays: 1,
  weekdays: null,
  createdAt: toDate(createdAt), createdDate: null,
  isActive,
  deletedDate: null,
});

const log = (habitId: number, date: string, completed = true): StreakHabitLog => ({ habitId, date, completed });
const freeze = (date: string): StreakFreezeUsage => ({ date });

const ctxOf = (over: Partial<EvaluatorContext>): EvaluatorContext => ({
  habits: [],
  logs: [],
  freezeUsages: [],
  todayDate: '2026-01-10',
  currentFreezeCount: 0,
  morningEnabled: true,
  ...over,
});

describe('evaluatePerHabitTrigger', () => {
  const h = daily(1, '2026-01-01');

  it('вчера на due-дне выполнено → normal', () => {
    expect(evaluatePerHabitTrigger(h, [log(1, '2026-01-09')], '2026-01-10')).toBe('normal');
  });

  it('вчера пропущено → habit_missed_1_day', () => {
    expect(evaluatePerHabitTrigger(h, [log(1, '2026-01-08')], '2026-01-10')).toBe('habit_missed_1_day');
  });

  it('два дня пропущено → habit_missed_n_days', () => {
    expect(evaluatePerHabitTrigger(h, [log(1, '2026-01-07')], '2026-01-10')).toBe('habit_missed_n_days');
  });
});

describe('evaluateMorningTrigger', () => {
  it('freeze вчера → normal + overlay freeze_used', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      freezeUsages: [freeze('2026-01-09')],
      currentFreezeCount: 2,
    });
    const result = evaluateMorningTrigger(ctx);
    expect(result.replacing).toBe('normal');
    expect(result.overlays).toContainEqual({ kind: 'freeze_used', remainingCount: 2 });
  });

  it('пропущенные дни дают missed-bucket', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-07')], // 01-09, 01-08 пропущены
    });
    expect(evaluateMorningTrigger(ctx).replacing).toBe('missed_2_days');
  });

  it('normal + near_milestone_overall когда стрик в шаге от рубежа', () => {
    // overall стрик на вчера = 2 → near 3 (OVERALL_MILESTONES содержит 3)
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-08'), log(1, '2026-01-09')],
    });
    const result = evaluateMorningTrigger(ctx);
    expect(result.replacing).toBe('normal');
    expect(result.overlays).toContainEqual({ kind: 'near_milestone_overall', milestone: 3 });
  });

  it('perfect_week_ahead overlay когда 6 дней подряд perfect', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [
        log(1, '2026-01-04'), log(1, '2026-01-05'), log(1, '2026-01-06'),
        log(1, '2026-01-07'), log(1, '2026-01-08'), log(1, '2026-01-09'),
      ],
    });
    const result = evaluateMorningTrigger(ctx);
    expect(result.overlays).toContainEqual({ kind: 'perfect_week_ahead' });
  });
});

describe('evaluateEveningTrigger', () => {
  it('все due сегодня выполнены → all_completed', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-10')],
    });
    expect(evaluateEveningTrigger(ctx).replacing).toBe('all_completed');
  });

  it('не все выполнены, вчера ок → normal', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-09')], // сегодня не отмечено
    });
    expect(evaluateEveningTrigger(ctx).replacing).toBe('normal');
  });

  it('утро включено → freeze_used вечером не повторяется', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      freezeUsages: [freeze('2026-01-09')],
      currentFreezeCount: 1,
    });
    const result = evaluateEveningTrigger(ctx);
    expect(result.replacing).toBe('normal');
    expect(result.overlays.some((o) => o.kind === 'freeze_used')).toBe(false);
  });

  it('утро выключено → freeze_used вечером первой строкой', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-08')], // 01-09 закрыт заморозкой, стрик на вчера = 2 → near 3
      freezeUsages: [freeze('2026-01-09')],
      currentFreezeCount: 0,
      morningEnabled: false,
    });
    const result = evaluateEveningTrigger(ctx);
    expect(result.replacing).toBe('normal');
    expect(result.overlays[0]).toEqual({ kind: 'freeze_used', remainingCount: 0 });
    expect(result.overlays).toContainEqual({ kind: 'near_milestone_overall', milestone: 3 });
  });

  it('утро выключено, всё сегодня выполнено → all_completed + freeze_used', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-10')],
      freezeUsages: [freeze('2026-01-09')],
      currentFreezeCount: 1,
      morningEnabled: false,
    });
    expect(evaluateEveningTrigger(ctx)).toEqual({
      replacing: 'all_completed',
      overlays: [{ kind: 'freeze_used', remainingCount: 1 }],
    });
  });

  it('утро выключено, заморозка была позавчера → freeze_used нет', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-09')],
      freezeUsages: [freeze('2026-01-08')],
      morningEnabled: false,
    });
    expect(evaluateEveningTrigger(ctx).overlays.some((o) => o.kind === 'freeze_used')).toBe(false);
  });

  it('пропущенные дни → missed-bucket', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-06')], // 01-09,08,07 пропущены = 3
    });
    expect(evaluateEveningTrigger(ctx).replacing).toBe('missed_3_days');
  });

  it('заморозки не дают near_milestone привычкам, которые давно не отмечались', () => {
    const logs: StreakHabitLog[] = [log(62, '2026-08-02'), log(146, '2026-10-06')];
    for (let d = 1; d <= 25; d++) logs.push(log(1, `2026-11-${String(d).padStart(2, '0')}`));
    const ctx = ctxOf({
      habits: [daily(1, '2026-06-01'), daily(62, '2026-02-01'), daily(146, '2026-03-01')],
      logs,
      freezeUsages: [freeze('2026-11-26'), freeze('2026-11-27')],
      todayDate: '2026-11-28',
    });
    const result = evaluateEveningTrigger(ctx);
    expect(result.replacing).toBe('normal');
    expect(result.overlays.some((o) => o.kind === 'near_milestone_habit' || o.kind === 'near_milestone_habit_summary')).toBe(false);
  });

  it('заморозка после отметки продлевает стрик привычки до near_milestone', () => {
    const ctx = ctxOf({
      habits: [daily(1, '2026-01-01')],
      logs: [log(1, '2026-01-08')],
      freezeUsages: [freeze('2026-01-09')],
    });
    expect(evaluateEveningTrigger(ctx).overlays).toContainEqual(
      expect.objectContaining({ kind: 'near_milestone_habit', milestone: 3 })
    );
  });
});
