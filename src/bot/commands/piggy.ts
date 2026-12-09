import { BotContext } from '../../types/index.js';
import { findOrCreateUser } from '../../services/userService.js';
import { issueSleepToken } from '../../services/sleepService.js';
import { loadPiggyView } from '../callbacks/handlers/piggyCallbacks.js';
import { buildPiggyView } from '../views/piggyViews.js';

/**
 * /piggy — копилка; /watch — токен моста с часами (сон из Health Connect).
 * @module bot/commands/piggy
 */

/** /piggy */
export const handlePiggyCommand = async (ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  const user = await findOrCreateUser(telegramId);
  const view = buildPiggyView(await loadPiggyView(user));
  await ctx.reply(view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/** /watch — выдаёт новый токен моста, старый перестаёт работать */
export const handleWatchCommand = async (ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;
  if (ctx.chat?.type !== 'private') {
    await ctx.reply('⌚ Токен выдаю только в личке с ботом.');
    return;
  }
  const user = await findOrCreateUser(telegramId);
  const token = await issueSleepToken(user.id);
  await ctx.reply(
    [
      '⌚ *Сон с часов*',
      '',
      'Вставь этот токен в приложение-мост на телефоне, поле «Токен трекера привычек»:',
      `\`${token}\``,
      '',
      'Потом в настройках привычки появится кнопка «🌙 Отмечать по часам». Новый /watch выдаёт новый токен, старый перестаёт работать.',
    ].join('\n'),
    { parse_mode: 'Markdown' }
  );
};
