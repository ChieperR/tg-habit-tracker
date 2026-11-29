import { describe, it, expect } from 'vitest';
import type { InlineKeyboard } from 'grammy';
import { createFrequencyTypeKeyboard, createNewHabitTimesKeyboard, createHabitCreatedKeyboard } from './index.js';

const buttons = (kb: InlineKeyboard): Array<[string, string]> =>
  kb.inline_keyboard.flat().map((b) => [b.text, 'callback_data' in b ? b.callback_data ?? '' : '']);

describe('создание привычки: сколько раз в день', () => {
  it('на шаге частоты одна необязательная кнопка, остальное как раньше', () => {
    expect(buttons(createFrequencyTypeKeyboard()).map(([t]) => t)).toEqual([
      '📅 Ежедневно',
      '🔄 Раз в N дней',
      '📆 Определённые дни недели',
      '🔁 Несколько раз в день',
      '❌ Отмена',
    ]);
    expect(buttons(createFrequencyTypeKeyboard(2))).toContainEqual(['🔁 2 раза в день · изменить', 'freqtype:times']);
  });

  it('выбор числа: текущее отмечено, «Назад» возвращает к частоте', () => {
    expect(buttons(createNewHabitTimesKeyboard(2, 5))).toEqual([
      ['1', 'freqtype:times:1'],
      ['✅ 2', 'freqtype:times:2'],
      ['3', 'freqtype:times:3'],
      ['4', 'freqtype:times:4'],
      ['5', 'freqtype:times:5'],
      ['◀️ Назад', 'freqtype:menu'],
    ]);
  });

  it('после создания: первая отметка с прогрессом дня, напоминания во множественном числе', () => {
    const labels = (count: number): string[] =>
      buttons(createHabitCreatedKeyboard(7, { timesPerDay: 2, today: { emoji: '💊', count, target: 2 } })).map(([t]) => t);
    expect(labels(0)).toEqual(['⬜ 💊 0/2', '⏰ Добавить напоминания', '📝 К привычкам']);
    expect(labels(1)[0]).toBe('☑️ 💊 1/2');
    expect(labels(2)[0]).toBe('✅ 💊 2/2');
  });

  it('обычная привычка: как раньше', () => {
    const labels = (count: number): string[] =>
      buttons(createHabitCreatedKeyboard(7, { timesPerDay: 1, today: { emoji: '🏃', count, target: 1 } })).map(([t]) => t);
    expect(labels(0)).toEqual(['⬜ 🏃', '⏰ Добавить напоминание', '📝 К привычкам']);
    expect(labels(1)[0]).toBe('✅ 🏃');
    expect(buttons(createHabitCreatedKeyboard(7, { timesPerDay: 1 })).map(([t]) => t)).toEqual([
      '⏰ Добавить напоминание',
      '📝 К привычкам',
    ]);
  });
});
