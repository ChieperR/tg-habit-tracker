import { Bot, session } from 'grammy';
import { conversations, createConversation } from '@grammyjs/conversations';
import { BotContext, SessionData } from '../types/index.js';
import { handleStart } from './commands/start.js';
import { handleHelp } from './commands/help.js';
import { handleHabits } from './commands/habits.js';
import { handleStats } from './commands/stats.js';
import { handleSettings } from './commands/settings.js';
import { handleDaily } from './commands/daily.js';
import { handleChangelog } from './commands/changelog.js';
import { handleFeedback } from './commands/feedback.js';
import { handlePiggyCommand, handleWatchCommand } from './commands/piggy.js';
import { handleCallback } from './callbacks/index.js';
import { handleTimezoneInput } from './handlers/timezoneInput.js';
import {
  addHabitConversation,
  renameHabitConversation,
  changeHabitEmojiConversation,
  feedbackConversation,
  setMorningTimeConversation,
  setEveningTimeConversation,
  setTimezoneConversation,
  setHabitReminderConversation,
  changeHabitReminderConversation,
  piggyGoalConversation,
  piggyTakeConversation,
} from './conversations/index.js';

/**
 * Создаёт и настраивает бота
 * @module bot
 */

/**
 * Начальные данные сессии
 * @returns Пустой объект сессии
 */
const initialSessionData = (): SessionData => ({});

/**
 * Создаёт инстанс бота с настроенными обработчиками
 * @param token - Токен бота от BotFather
 * @returns Настроенный инстанс бота
 */
export const createBot = (token: string): Bot<BotContext> => {
  const bot = new Bot<BotContext>(token);

  // Фильтр устаревших сообщений: если бот лежал и при старте получает лавину
  // накопленных updates, всё что старше 5 минут — silent ignore. Callback'и
  // не фильтруем — они идемпотентны и несут дату действия в callback_data,
  // повторная обработка не ломает данные.
  bot.use(async (ctx, next) => {
    const msgDate = ctx.message?.date;
    if (msgDate && Date.now() / 1000 - msgDate > 300) {
      return;
    }
    await next();
  });

  // Middleware: сессии
  bot.use(session({ initial: initialSessionData }));

  // Middleware: conversations
  bot.use(conversations());
  bot.use(createConversation(addHabitConversation, 'addHabit'));
  bot.use(createConversation(renameHabitConversation, 'renameHabit'));
  bot.use(createConversation(changeHabitEmojiConversation, 'changeHabitEmoji'));
  bot.use(createConversation(feedbackConversation, 'feedback'));
  bot.use(createConversation(setMorningTimeConversation, 'setMorningTime'));
  bot.use(createConversation(setEveningTimeConversation, 'setEveningTime'));
  bot.use(createConversation(setTimezoneConversation, 'setTimezone'));
  bot.use(createConversation(setHabitReminderConversation, 'setHabitReminder'));
  bot.use(createConversation(changeHabitReminderConversation, 'changeHabitReminder'));
  bot.use(createConversation(piggyGoalConversation, 'piggyGoal'));
  bot.use(createConversation(piggyTakeConversation, 'piggyTake'));

  // Команды
  bot.command('start', handleStart);
  bot.command('help', handleHelp);
  bot.command('habits', handleHabits);
  bot.command('stats', handleStats);
  bot.command('settings', handleSettings);
  bot.command('feedback', handleFeedback);
  bot.command('piggy', handlePiggyCommand);

  // Токен моста с часами: не в меню, нужен только тем, у кого стоит мост
  bot.command('watch', handleWatchCommand);

  // Changelog (не в setMyCommands — доступна только через баннер)
  bot.command('changelog', handleChangelog);

  // DEV команды (только в режиме разработки)
  if (process.env.NODE_ENV === 'development' || process.env.DEV === 'true') {
    bot.command('daily', handleDaily);
    console.log('🔧 DEV режим: команда /daily доступна');
  }

  // Ожидание ввода часового пояса (после /start без timezone)
  bot.on('message', async (ctx, next) => {
    const handled = await handleTimezoneInput(ctx);
    if (!handled) {
      await next();
    }
  });

  // Callback queries
  bot.on('callback_query:data', handleCallback);

  // Обработка ошибок
  bot.catch((err) => {
    console.error('Ошибка бота:', err);
  });

  return bot;
};

/**
 * Устанавливает команды бота в меню Telegram
 * @param bot - Инстанс бота
 */
export const setCommands = async (bot: Bot<BotContext>): Promise<void> => {
  await bot.api.setMyCommands([
    { command: 'start', description: '🏠 Главное меню' },
    { command: 'habits', description: '📝 Мои привычки' },
    { command: 'stats', description: '📊 Статистика' },
    { command: 'piggy', description: '🐷 Копилка' },
    { command: 'settings', description: '⚙️ Настройки' },
    { command: 'feedback', description: '💬 Оставить фидбэк' },
    { command: 'help', description: '📖 Справка' },
  ]);
};
