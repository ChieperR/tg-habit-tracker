import { BotContext } from '../../../types/index.js';
import { safeAnswerCallback, safeEditMessage } from '../../../utils/telegram.js';
import { findOrCreateUser } from '../../../services/userService.js';
import { getHabitById, getHabitReminders } from '../../../services/habitService.js';
import { getPiggyBalance, setHabitReward, withdrawPiggy } from '../../../services/piggyService.js';
import { prisma } from '../../../db/index.js';
import { buildHabitDetailsView } from '../../views/habitViews.js';
import { buildHabitRewardView, buildHabitSleepView, buildPiggyView, type PiggyViewData } from '../../views/piggyViews.js';
import { createPiggyTakeKeyboard } from '../../keyboards/index.js';
import { formatRub } from '../../../utils/format.js';
import { SLEEP_CHOICES, REWARD_CHOICES } from '../../keyboards/index.js';

/**
 * Обработчики копилки: экран, «Забрал», награда привычки, отметка по часам.
 * @module bot/callbacks/handlers/piggyCallbacks
 */

/**
 * Данные экрана копилки юзера
 * @param user - Юзер
 */
export const loadPiggyView = async (user: {
  id: number;
  piggyGoalName: string | null;
  piggyGoalAmount: number | null;
}): Promise<PiggyViewData> => {
  const [balance, habits] = await Promise.all([
    getPiggyBalance(user.id),
    prisma.habit.findMany({
      where: { userId: user.id, isActive: true, reward: { gt: 0 } },
      select: { emoji: true, name: true, reward: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    balance,
    goalName: user.piggyGoalName,
    goalAmount: user.piggyGoalAmount,
    habits: habits.map((h) => ({ emoji: h.emoji, name: h.name, reward: h.reward ?? 0 })),
  };
};

/** Экран копилки (правит сообщение) */
export const handlePiggy = async (ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  const user = await findOrCreateUser(telegramId);
  await safeAnswerCallback(ctx);
  const view = buildPiggyView(await loadPiggyView(user));
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/** «Забрал»: без суммы — выбор, с суммой — списание */
export const handlePiggyTake = async (ctx: BotContext, amount?: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  const user = await findOrCreateUser(telegramId);
  const balance = await getPiggyBalance(user.id);
  if (balance <= 0) {
    await safeAnswerCallback(ctx, '🐷 Копилка пустая');
    return;
  }
  if (amount === undefined) {
    await safeAnswerCallback(ctx);
    await safeEditMessage(ctx, `💸 *Сколько забрал?*\n\nВ копилке ${formatRub(balance)}.`, {
      parse_mode: 'Markdown',
      reply_markup: createPiggyTakeKeyboard(balance),
    });
    return;
  }
  const left = await withdrawPiggy(user.id, amount);
  await safeAnswerCallback(ctx, `💸 Забрал ${formatRub(balance - left)}`);
  const view = buildPiggyView(await loadPiggyView(user));
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/** Привычка юзера или null (с тостом) */
const ownHabit = async (ctx: BotContext, habitId: number) => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return null;
  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);
  if (!habit || habit.userId !== user.id || !habit.isActive) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return null;
  }
  return { user, habit };
};

/** Экран награды привычки */
export const handleHabitReward = async (ctx: BotContext, habitId: number): Promise<void> => {
  const found = await ownHabit(ctx, habitId);
  if (!found) return;
  await safeAnswerCallback(ctx);
  const view = buildHabitRewardView(found.habit);
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/** Ставит награду (0 — без награды) и возвращает к деталям */
export const handleHabitRewardSet = async (ctx: BotContext, habitId: number, amount: number): Promise<void> => {
  const found = await ownHabit(ctx, habitId);
  if (!found) return;
  if (amount !== 0 && !REWARD_CHOICES.includes(amount)) {
    await safeAnswerCallback(ctx, '❓ Неизвестная сумма');
    return;
  }
  await setHabitReward(habitId, amount > 0 ? amount : null);
  await safeAnswerCallback(ctx, amount > 0 ? `🐷 ${formatRub(amount)} за день` : '🐷 Без награды');
  await showDetails(ctx, habitId, found.user.sleepToken !== null);
};

/** Экран «отмечать по часам» */
export const handleHabitSleep = async (ctx: BotContext, habitId: number): Promise<void> => {
  const found = await ownHabit(ctx, habitId);
  if (!found) return;
  await safeAnswerCallback(ctx);
  const view = buildHabitSleepView(found.habit);
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/** Ставит порог «уснул до» (null — вручную) и возвращает к деталям */
export const handleHabitSleepSet = async (ctx: BotContext, habitId: number, time: string | null): Promise<void> => {
  const found = await ownHabit(ctx, habitId);
  if (!found) return;
  if (time !== null && !SLEEP_CHOICES.includes(time)) {
    await safeAnswerCallback(ctx, '❓ Неизвестное время');
    return;
  }
  await prisma.habit.update({ where: { id: habitId }, data: { sleepBefore: time } });
  await safeAnswerCallback(ctx, time ? `🌙 Уснул до ${time} – отмечу сам` : '✋ Отмечаешь вручную');
  await showDetails(ctx, habitId, found.user.sleepToken !== null);
};

const showDetails = async (ctx: BotContext, habitId: number, sleepLinked: boolean): Promise<void> => {
  const habit = await getHabitById(habitId);
  if (!habit) return;
  const reminders = await getHabitReminders(habitId);
  const view = buildHabitDetailsView(habit, reminders.map((r) => r.time), sleepLinked);
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};
