import { formatDayProgress } from '../../utils/format.js';
import { BotContext, HabitWithTodayStatus } from '../../types/index.js';
import { findOrCreateUser } from '../../services/userService.js';
import { getUserHabitsWithTodayStatus, getUserHabitsWithDateStatus } from '../../services/habitService.js';
import { createHabitsListKeyboard, createMainMenuKeyboard } from '../keyboards/index.js';
import { safeEditMessage, escapeMarkdown } from '../../utils/telegram.js';
import { getTodayDate, formatDayHeader, DEFAULT_TIMEZONE_OFFSET } from '../../utils/date.js';
import { getChangelogBanner } from '../../changelog.js';
import { trackEvent } from '../../services/analyticsService.js';

/**
 * Собирает текст сообщения со списком привычек
 * @param habits - Привычки со статусом
 * @param dateLabel - Форматированная метка дня для заголовка
 * @param isToday - Просматривается ли сегодняшний день
 * @param user - Объект с lastSeenChangelog для баннера changelog
 * @returns Текст сообщения в Markdown
 */
const buildHabitsMessage = (
  habits: HabitWithTodayStatus[],
  dateLabel: string,
  isToday: boolean,
  user: { lastSeenChangelog: number; timezoneOffset?: number | null }
): string => {
  let message = `📝 *Мои привычки — ${dateLabel}*\n\n`;

  if (isToday) {
    message += '💤 — не нужно выполнять сегодня\n';
  } else {
    message += '💤 — не нужно было выполнять\n';
  }
  message += '✅ — выполнено | ⬜ — не выполнено\n\n';

  if (habits.length > 0) {
    for (const habit of habits) {
      const status = habit.completedToday ? '✅' : '⬜';
      const dueIndicator = habit.isDueToday ? '' : ' 💤';
      const [firstTime] = habit.reminderTimes;
      const moreTimes = habit.reminderTimes.length > 1 ? ` +${habit.reminderTimes.length - 1}` : '';
      const reminderIndicator = firstTime ? `  ⏰ ${firstTime}${moreTimes}` : '';
      const progress = formatDayProgress(habit.doneCount, habit.targetToday);
      message += `${status} ${habit.emoji} ${escapeMarkdown(habit.name)}${progress ? ` ${progress}` : ''}${dueIndicator}${reminderIndicator}\n`;
    }
    message += '\n';
  }

  message += 'Нажми на кнопку, чтобы отметить выполнение:';

  const banner = getChangelogBanner(user, user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET);
  if (banner) {
    message += banner;
  }

  return message;
};

/**
 * Обработчик команды /habits — всегда показывает сегодня
 * @param ctx - Контекст бота
 */
export const handleHabits = async (ctx: BotContext): Promise<void> => {
  const telegramId = ctx.from?.id;

  if (!telegramId) {
    await ctx.reply('❌ Не удалось определить пользователя');
    return;
  }

  const user = await findOrCreateUser(telegramId);
  ctx.session.dbUserId = user.id;

  const timezoneOffset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
  const todayDate = getTodayDate(timezoneOffset);
  const habits = await getUserHabitsWithTodayStatus(user.id, timezoneOffset);
  void trackEvent(user.id, 'view_habits');

  if (habits.length === 0) {
    await ctx.reply(
      '📝 *Мои привычки*\n\nУ тебя пока нет привычек.\nДобавь первую! ✨',
      {
        parse_mode: 'Markdown',
        reply_markup: createMainMenuKeyboard(),
      }
    );
    return;
  }

  const dateLabel = formatDayHeader(todayDate, todayDate);
  const message = buildHabitsMessage(habits, dateLabel, true, user);

  await ctx.reply(message, {
    parse_mode: 'Markdown',
    reply_markup: createHabitsListKeyboard(habits, todayDate, todayDate),
  });
};

/**
 * Показывает список привычек (для callback). Поддерживает просмотр за любую дату.
 * @param ctx - Контекст бота
 * @param date - Дата в формате YYYY-MM-DD; если не передана — показывает сегодня
 */
export const showHabitsList = async (ctx: BotContext, date?: string): Promise<void> => {
  const telegramId = ctx.from?.id;

  if (!telegramId) {
    return;
  }

  const user = await findOrCreateUser(telegramId);
  const timezoneOffset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
  const todayDate = getTodayDate(timezoneOffset);
  const viewDate = date ?? todayDate;
  const isToday = viewDate === todayDate;

  const habits = isToday
    ? await getUserHabitsWithTodayStatus(user.id, timezoneOffset)
    : await getUserHabitsWithDateStatus(user.id, viewDate);

  if (habits.length === 0) {
    await safeEditMessage(
      ctx,
      '📝 *Мои привычки*\n\nУ тебя пока нет привычек.\nДобавь первую! ✨',
      {
        parse_mode: 'Markdown',
        reply_markup: createMainMenuKeyboard(),
      }
    );
    return;
  }

  const dateLabel = formatDayHeader(viewDate, todayDate);
  const message = buildHabitsMessage(habits, dateLabel, isToday, user);

  await safeEditMessage(ctx, message, {
    parse_mode: 'Markdown',
    reply_markup: createHabitsListKeyboard(habits, viewDate, todayDate),
  });
};
