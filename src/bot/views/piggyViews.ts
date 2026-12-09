import { createHabitRewardKeyboard, createHabitSleepKeyboard, createPiggyKeyboard } from '../keyboards/index.js';
import { formatRub, progressBar } from '../../utils/format.js';
import { escapeMarkdown } from '../../utils/telegram.js';
import type { HabitView } from './habitViews.js';

/**
 * Экраны копилки: сама копилка, награда привычки, отметка по сну с часов.
 * @module bot/views/piggyViews
 */

/** Данные экрана копилки */
export type PiggyViewData = {
  balance: number;
  goalName: string | null;
  goalAmount: number | null;
  /** Привычки с наградой */
  habits: { emoji: string; name: string; reward: number }[];
};

/**
 * Строки про цель: название, полоска, сколько осталось.
 * @param balance - Сколько в копилке
 * @param goalName - На что копит
 * @param goalAmount - Сколько стоит
 */
export const formatGoalLines = (balance: number, goalName: string | null, goalAmount: number | null): string[] => {
  if (!goalName || !goalAmount) return [];
  const pct = Math.min(Math.floor((balance / goalAmount) * 100), 100);
  const lines = [
    `🎯 ${escapeMarkdown(goalName)} – ${formatRub(goalAmount)}`,
    `${progressBar(balance, goalAmount)} ${pct}%`,
  ];
  lines.push(balance >= goalAmount ? '🎉 Хватает, можно брать!' : `Осталось ${formatRub(goalAmount - balance)}`);
  return lines;
};

/**
 * Экран копилки
 * @param data - Сумма, цель и привычки с наградой
 */
export const buildPiggyView = (data: PiggyViewData): HabitView => {
  const lines = ['🐷 *Копилка*', '', `*${formatRub(data.balance)}*`];
  const goal = formatGoalLines(data.balance, data.goalName, data.goalAmount);
  if (goal.length > 0) lines.push(...goal);
  else lines.push('', 'Задай цель – будет видно, сколько осталось.');
  lines.push('');
  if (data.habits.length > 0) {
    lines.push('За что капает:');
    for (const h of data.habits) lines.push(`${h.emoji} ${escapeMarkdown(h.name)} – ${formatRub(h.reward)} за день`);
  } else {
    lines.push('Награду за привычку ставь в её настройках: 📝 Мои привычки → ⚙️ → 🐷 Награда.');
  }
  lines.push('', 'Деньги бот не переводит: сколько накопилось, переводишь себе сам, когда захочешь, и жмёшь «Забрал».');
  return { text: lines.join('\n'), keyboard: createPiggyKeyboard(data.balance, goal.length > 0) };
};

/**
 * Экран награды привычки
 * @param habit - Привычка
 */
export const buildHabitRewardView = (habit: { id: number; emoji: string; name: string; reward: number | null }): HabitView => ({
  text: [
    `🐷 *Награда: ${habit.emoji} ${escapeMarkdown(habit.name)}*`,
    '',
    'За каждый выполненный день в копилку падает эта сумма. Снимешь выполнение – сумма за тот день уйдёт обратно.',
  ].join('\n'),
  keyboard: createHabitRewardKeyboard(habit.id, habit.reward),
});

/**
 * Экран «отмечать по часам»
 * @param habit - Привычка
 */
export const buildHabitSleepView = (habit: { id: number; emoji: string; name: string; sleepBefore: string | null }): HabitView => ({
  text: [
    `🌙 *По часам: ${habit.emoji} ${escapeMarkdown(habit.name)}*`,
    '',
    'Бот сам отметит привычку, если часы покажут, что ты уснул не позже выбранного времени. Засчитывается за вечер, когда лёг: уснул в 00:20 – выполнено за вчера.',
    '',
    'Сон приходит, когда часы синхронизируются с телефоном после пробуждения.',
  ].join('\n'),
  keyboard: createHabitSleepKeyboard(habit.id, habit.sleepBefore),
});
