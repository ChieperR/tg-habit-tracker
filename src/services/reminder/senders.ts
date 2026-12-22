import { Bot } from 'grammy';
import { BotContext, HabitWithTodayStatus } from '../../types/index.js';
import { getTodayHabits, getUserHabitsWithTodayStatus } from '../habitService.js';
import { createMainMenuKeyboard, createEveningChecklistKeyboard } from '../../bot/keyboards/index.js';
import { getChangelogBanner } from '../../changelog.js';
import { handleDeliveryError, isTemporaryError, postponeDelivery, reminderKey, settleDelivery } from './delivery.js';
import { formatScheduleText } from '../../utils/format.js';
import { getTodayDate } from '../../utils/date.js';
import { buildMorningReminder, buildEveningReminder } from './textBuilder.js';
import { logError } from '../../utils/log.js';

/**
 * Решает, считать ли напоминание отправленным после сбоя. Временный сбой —
 * нет (false): cron повторит, когда подойдёт срок. Окончательный ответ
 * Telegram (блок, 400 и т.п.) — да (true): повтор ничего не изменит,
 * lastReminderDate обновится.
 */
const reportDeliveryFailure = (
  error: unknown,
  telegramId: bigint,
  userId: number,
  kind: 'morning' | 'evening',
  timezoneOffset: number
): boolean => {
  const key = reminderKey(kind, userId);
  if (isTemporaryError(error)) {
    postponeDelivery(key, getTodayDate(timezoneOffset), error);
    return false;
  }
  settleDelivery(key);
  if (!handleDeliveryError(error, telegramId, userId)) {
    logError(`[reminder] Ошибка отправки ${key} для ${telegramId}:`, error);
  }
  return true;
};

/**
 * Отправляет утреннее напоминание пользователю
 * @returns true если отправлено или Telegram окончательно отказал, false при временном сбое (будет повтор)
 */
export const sendMorningReminder = async (
  bot: Bot<BotContext>,
  telegramId: bigint,
  userId: number,
  timezoneOffset: number,
  lastSeenChangelog: number = 0
): Promise<boolean> => {
  const todayHabits = await getTodayHabits(userId, timezoneOffset);

  if (todayHabits.length === 0) {
    return false;
  }

  let message = await buildMorningReminder(userId, timezoneOffset, todayHabits, (habit) =>
    formatScheduleText(habit)
  );

  const banner = getChangelogBanner({ lastSeenChangelog }, timezoneOffset);
  if (banner) {
    message += banner;
  }

  try {
    await bot.api.sendMessage(telegramId.toString(), message, {
      parse_mode: 'Markdown',
      reply_markup: createMainMenuKeyboard(),
    });
    settleDelivery(reminderKey('morning', userId));
    return true;
  } catch (error) {
    return reportDeliveryFailure(error, telegramId, userId, 'morning', timezoneOffset);
  }
};

/**
 * Отправляет вечернее напоминание пользователю
 * @returns true если отправлено или Telegram окончательно отказал, false при временном сбое (будет повтор)
 */
export const sendEveningReminder = async (
  bot: Bot<BotContext>,
  telegramId: bigint,
  userId: number,
  timezoneOffset: number,
  lastSeenChangelog: number = 0
): Promise<boolean> => {
  const habits = await getUserHabitsWithTodayStatus(userId, timezoneOffset);
  const todayHabits: HabitWithTodayStatus[] = habits.filter((h) => h.isDueToday);

  if (todayHabits.length === 0) {
    return false;
  }

  let message = await buildEveningReminder(userId, timezoneOffset, todayHabits);

  const banner = getChangelogBanner({ lastSeenChangelog }, timezoneOffset);
  if (banner) {
    message += banner;
  }

  try {
    await bot.api.sendMessage(telegramId.toString(), message, {
      parse_mode: 'Markdown',
      reply_markup: createEveningChecklistKeyboard(todayHabits),
    });
    settleDelivery(reminderKey('evening', userId));
    return true;
  } catch (error) {
    return reportDeliveryFailure(error, telegramId, userId, 'evening', timezoneOffset);
  }
};
