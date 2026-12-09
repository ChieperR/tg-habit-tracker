import { BotContext, BotConversation } from '../../types/index.js';
import { findOrCreateUser } from '../../services/userService.js';
import { getPiggyBalance, setPiggyGoal, withdrawPiggy } from '../../services/piggyService.js';
import { loadPiggyView } from '../callbacks/handlers/piggyCallbacks.js';
import { buildPiggyView } from '../views/piggyViews.js';
import { formatRub } from '../../utils/format.js';
import { cancelConversationKeyboard, waitTextOrCancel } from './cancelHelper.js';

/**
 * Диалоги копилки: цель и «Забрал» на свою сумму.
 * @module bot/conversations/piggy
 */

/** Наибольшая сумма цели и списания */
const MAX_AMOUNT = 100_000_000;

/**
 * Pure: сумма из текста — «15000», «15 000 ₽», «15к».
 * @returns Рубли или null
 */
export const parseAmount = (text: string): number | null => {
  const m = text.replace(/\s/g, '').match(/^(\d+(?:[.,]\d+)?)(к|k|тыс\.?)?(₽|р\.?|руб\.?)?$/i);
  if (!m || !m[1]) return null;
  const n = parseFloat(m[1].replace(',', '.')) * (m[2] ? 1000 : 1);
  const r = Math.round(n);
  return r > 0 && r <= MAX_AMOUNT ? r : null;
};

/**
 * Pure: цель из одной строки — название и цена в конце: «Наушники 15000».
 * @returns Название и цена или null
 */
export const parseGoal = (text: string): { name: string; amount: number } | null => {
  const m = text.trim().match(/^(.*?)[\s–—:-]+(\d[\d\s]*(?:[.,]\d+)?\s*(?:к|k|тыс\.?)?\s*(?:₽|р\.?|руб\.?)?)$/i);
  if (!m || !m[1] || !m[2]) return null;
  const name = m[1].trim().slice(0, 60);
  const amount = parseAmount(m[2]);
  if (!name || amount === null) return null;
  return { name, amount };
};

/** Цель копилки: «на что и сколько» одной строкой */
export const piggyGoalConversation = async (conversation: BotConversation, ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  await ctx.reply('🎯 На что копишь? Напиши название и цену, например: *Наушники 15000*', {
    parse_mode: 'Markdown',
    reply_markup: cancelConversationKeyboard(),
  });
  while (true) {
    const input = await waitTextOrCancel(conversation);
    if (input === null) return;
    const goal = parseGoal(input);
    if (!goal) {
      await ctx.reply('❌ Не понял цену. Напиши название и сумму в конце: *Наушники 15000*', {
        parse_mode: 'Markdown',
        reply_markup: cancelConversationKeyboard(),
      });
      continue;
    }
    const user = await conversation.external(() => findOrCreateUser(telegramId));
    await conversation.external(() => setPiggyGoal(user.id, goal));
    const data = await conversation.external(() =>
      loadPiggyView({ id: user.id, piggyGoalName: goal.name, piggyGoalAmount: goal.amount })
    );
    const view = buildPiggyView(data);
    await ctx.reply(view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
    return;
  }
};

/** «Забрал» на свою сумму */
export const piggyTakeConversation = async (conversation: BotConversation, ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  const user = await conversation.external(() => findOrCreateUser(telegramId));
  const balance = await conversation.external(() => getPiggyBalance(user.id));
  await ctx.reply(`💸 Сколько забрал? В копилке ${formatRub(balance)}.`, {
    reply_markup: cancelConversationKeyboard(),
  });
  while (true) {
    const input = await waitTextOrCancel(conversation);
    if (input === null) return;
    const amount = parseAmount(input);
    if (amount === null) {
      await ctx.reply('❌ Напиши сумму числом, например 1500', { reply_markup: cancelConversationKeyboard() });
      continue;
    }
    await conversation.external(() => withdrawPiggy(user.id, amount));
    const data = await conversation.external(async () => loadPiggyView(await findOrCreateUser(telegramId)));
    const view = buildPiggyView(data);
    await ctx.reply(view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
    return;
  }
};
