import { BotContext } from '../../types/index.js';
import { parseCallback } from '../../utils/callback.js';
import { safeAnswerCallback } from '../../utils/telegram.js';
import { showHabitsList } from '../commands/habits.js';
import { showStats } from '../commands/stats.js';
import { showWeekly, getPrevWeekStart, getNextWeekStart } from '../commands/weekly.js';
import { showSettings } from '../commands/settings.js';
import { handleHelp } from '../commands/help.js';
import { handleHabitToggle, handleHabitDeletePrompt, handleHabitConfirmDelete, handleHabitGraduatePrompt, handleHabitConfirmGraduate, handleHabitTimes, handleHabitTimesSet, handleHabitDetails, handleHabitReminders, handleHabitReminderDelete } from './handlers/habitCallbacks.js';
import { handleSettingsCallback } from './handlers/settingsCallbacks.js';
import { getHabitReminders } from '../../services/habitService.js';
import { showMainMenu } from './handlers/navigationCallbacks.js';
import { handlePiggy, handlePiggyTake, handleHabitReward, handleHabitRewardSet, handleHabitSleep, handleHabitSleepSet } from './handlers/piggyCallbacks.js';
import { CANCEL_CONVERSATION_CB, closeCancelledPrompt } from '../conversations/cancelHelper.js';

/**
 * Главный обработчик всех callback запросов (тонкий роутер)
 */
export const handleCallback = async (ctx: BotContext): Promise<void> => {
  const data = ctx.callbackQuery?.data;

  if (!data) {
    await ctx.answerCallbackQuery();
    return;
  }

  // Игнорируем callbacks для conversation (emoji, frequency, weekdays)
  if (
    data.startsWith('emoji:') ||
    data.startsWith('freqtype:') ||
    data.startsWith('weekday:') ||
    data.startsWith('weekdays:')
  ) {
    return; // conversation обработает
  }

  // Кнопка «❌ Отмена» из conversation. Обычно ловится внутри активного
  // conversation. Если докатилась до этого роутера — значит conversation
  // уже закрылся (рестарт бота, истёк, race): отменять нечего, но кнопка
  // должна отработать так же — тост и убрать сообщение с вопросом.
  if (data === CANCEL_CONVERSATION_CB) {
    await closeCancelledPrompt(ctx);
    return;
  }

  // Settings callbacks
  if (data.startsWith('settings:')) {
    await handleSettingsCallback(ctx, data);
    return;
  }

  const action = parseCallback(data);

  if (!action) {
    await ctx.answerCallbackQuery('❓ Неизвестное действие');
    return;
  }

  try {
    switch (action.type) {
      case 'habits_list':
        await showHabitsList(ctx);
        await ctx.answerCallbackQuery();
        break;

      case 'habit_add':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('addHabit');
        break;

      case 'habits_day':
        await showHabitsList(ctx, action.date);
        await ctx.answerCallbackQuery();
        break;

      case 'habit_toggle':
        await handleHabitToggle(ctx, action.habitId, action.source, action.date);
        break;

      case 'habit_details':
        await handleHabitDetails(ctx, action.habitId);
        break;

      case 'habit_rename':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('renameHabit');
        break;

      case 'habit_times':
        await handleHabitTimes(ctx, action.habitId);
        break;

      case 'habit_reward':
        await handleHabitReward(ctx, action.habitId);
        break;

      case 'habit_reward_set':
        await handleHabitRewardSet(ctx, action.habitId, action.amount);
        break;

      case 'habit_sleep':
        await handleHabitSleep(ctx, action.habitId);
        break;

      case 'habit_sleep_set':
        await handleHabitSleepSet(ctx, action.habitId, action.time);
        break;

      case 'piggy':
        await handlePiggy(ctx);
        break;

      case 'piggy_take':
        await handlePiggyTake(ctx, action.amount);
        break;

      case 'piggy_take_custom':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('piggyTake');
        break;

      case 'piggy_goal':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('piggyGoal');
        break;

      case 'habit_times_set':
        await handleHabitTimesSet(ctx, action.habitId, action.times);
        break;

      case 'habit_emoji':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('changeHabitEmoji');
        break;

      case 'habit_delete':
        await handleHabitDeletePrompt(ctx, action.habitId);
        break;

      case 'habit_confirm_delete':
        await handleHabitConfirmDelete(ctx, action.habitId);
        break;

      case 'habit_graduate':
        await handleHabitGraduatePrompt(ctx, action.habitId);
        break;

      case 'habit_confirm_graduate':
        await handleHabitConfirmGraduate(ctx, action.habitId);
        break;

      case 'habit_reminder_add':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('setHabitReminder');
        break;

      case 'habit_reminder_set':
        // Кнопки из старых сообщений («Изменить время: 09:00»): если напоминания
        // уже есть, показываем их список, а не добавляем ещё одно.
        if ((await getHabitReminders(action.habitId)).length > 0) {
          await handleHabitReminders(ctx, action.habitId);
        } else {
          await ctx.answerCallbackQuery();
          await ctx.conversation.enter('setHabitReminder');
        }
        break;

      case 'habit_reminders':
        await handleHabitReminders(ctx, action.habitId);
        break;

      case 'habit_reminder_change':
        await ctx.answerCallbackQuery();
        await ctx.conversation.enter('changeHabitReminder');
        break;

      case 'habit_reminder_delete':
        await handleHabitReminderDelete(ctx, action.reminderId, action.time);
        break;

      case 'stats':
        await showStats(ctx);
        await ctx.answerCallbackQuery();
        break;

      case 'weekly_show':
        await showWeekly(ctx, action.weekStart);
        await ctx.answerCallbackQuery();
        break;

      case 'weekly_prev':
        await showWeekly(ctx, getPrevWeekStart(action.weekStart));
        await ctx.answerCallbackQuery();
        break;

      case 'weekly_next':
        await showWeekly(ctx, getNextWeekStart(action.weekStart));
        await ctx.answerCallbackQuery();
        break;

      case 'settings':
        await showSettings(ctx);
        await ctx.answerCallbackQuery();
        break;

      case 'help':
        await handleHelp(ctx);
        await ctx.answerCallbackQuery();
        break;

      case 'back_to_menu':
        await showMainMenu(ctx);
        await ctx.answerCallbackQuery();
        break;

      case 'analytics':
        // analytics обрабатывается в админ-боте; в основном боте — silent ignore
        await ctx.answerCallbackQuery();
        break;

      case 'noop':
        await ctx.answerCallbackQuery();
        break;

      case 'save_day':
        await ctx.answerCallbackQuery('✅ Сохранено!');
        await showMainMenu(ctx);
        break;

      default:
        await ctx.answerCallbackQuery();
    }
  } catch (error) {
    console.error('Ошибка обработки callback:', error);
    await safeAnswerCallback(ctx, '❌ Произошла ошибка');
  }
};
