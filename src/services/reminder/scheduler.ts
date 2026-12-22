import { Bot, InlineKeyboard } from 'grammy';
import { prisma } from '../../db/index.js';
import { BotContext } from '../../types/index.js';
import { getHabitsWithReminders, getHabitLog } from '../habitService.js';
import { getUsersForMorningReminder, getUsersForEveningReminder } from '../userService.js';
import {
  parseTime,
  getTodayDate,
  isHabitDueToday,
  getCurrentMinutesInTimezone,
  DEFAULT_TIMEZONE_OFFSET,
  getPrevDate,
} from '../../utils/date.js';
import { serializeCallback } from '../../utils/callback.js';
import { trackEvent } from '../analyticsService.js';
import { sendMorningReminder, sendEveningReminder } from './senders.js';
import { handleDeliveryError, isNetworkError } from './delivery.js';
import { buildPerHabitReminder } from './textBuilder.js';
import { nowInTimezone, pickPendingSlots } from './habitReminderSlots.js';
import { formatDayProgress } from '../../utils/format.js';
import { shouldAutoApplyFreeze, type StreakHabit, type StreakHabitLog, type StreakFreezeUsage } from '../streak/calculator.js';
import { autoSpendFreeze } from '../streak/freezeService.js';
import { hideSecrets, logError } from '../../utils/log.js';

/**
 * Проверяет и отправляет утренние/вечерние напоминания всем пользователям.
 * Отправляет напоминание если: текущее время >= запланированного и сегодня ещё не отправляли.
 */
export const checkAndSendReminders = async (
  bot: Bot<BotContext>,
  type: 'morning' | 'evening'
): Promise<void> => {
  const users = type === 'morning'
    ? await getUsersForMorningReminder()
    : await getUsersForEveningReminder();

  for (const user of users) {
    const timezoneOffset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
    const todayDate = getTodayDate(timezoneOffset);

    // Проверяем, отправляли ли уже сегодня
    const lastReminderDate = type === 'morning'
      ? user.lastMorningReminderDate
      : user.lastEveningReminderDate;

    if (lastReminderDate === todayDate) {
      continue;
    }

    const { hours: targetHours, minutes: targetMinutes } = parseTime(
      type === 'morning' ? user.morningTime : user.eveningTime
    );

    const currentTimeInMinutes = getCurrentMinutesInTimezone(timezoneOffset);
    const targetTimeInMinutes = targetHours * 60 + targetMinutes;

    if (currentTimeInMinutes >= targetTimeInMinutes) {
      if (type === 'morning') {
        const sent = await sendMorningReminder(bot, user.telegramId, user.id, timezoneOffset, user.lastSeenChangelog);
        if (sent) {
          await prisma.user.update({
            where: { id: user.id },
            data: { lastMorningReminderDate: todayDate },
          });
          void trackEvent(user.id, 'reminder_sent', { type: 'morning' });
        }
      } else {
        const sent = await sendEveningReminder(bot, user.telegramId, user.id, timezoneOffset, user.lastSeenChangelog);
        if (sent) {
          await prisma.user.update({
            where: { id: user.id },
            data: { lastEveningReminderDate: todayDate },
          });
          void trackEvent(user.id, 'reminder_sent', { type: 'evening' });
        }
      }
    }
  }
};

/**
 * Проверяет и отправляет персональные напоминания привычек.
 * У привычки может быть несколько времён: каждое срабатывает раз в день, если
 * привычка сегодня по расписанию и ещё не отмечена. Если наступило сразу
 * несколько времён (бот лежал), уходит одно сообщение, все они помечаются.
 * При сетевой ошибке времена не помечаются — следующий тик повторит отправку.
 */
export const checkAndSendHabitReminders = async (
  bot: Bot<BotContext>
): Promise<void> => {
  const habits = await getHabitsWithReminders();

  for (const habit of habits) {
    const timezoneOffset = habit.user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
    const { today: todayDate, minutes: nowMinutes } = nowInTimezone(timezoneOffset);
    const pending = pickPendingSlots(habit.reminders, nowMinutes, todayDate);
    if (pending.length === 0) continue;

    const lastCompletedLog = await prisma.habitLog.findFirst({
      where: { habitId: habit.id, completed: true },
      orderBy: { date: 'desc' },
    });

    const isDue = isHabitDueToday({
      frequencyType: habit.frequencyType as 'daily' | 'interval' | 'weekdays',
      frequencyDays: habit.frequencyDays,
      weekdays: habit.weekdays,
      lastCompletedDate: lastCompletedLog?.date ?? null,
      todayDate,
    });

    if (!isDue) continue;

    const todayLog = await getHabitLog(habit.id, todayDate);
    if (todayLog?.completed) continue;

    const slotTime = pending[pending.length - 1]!.time;
    const message = await buildPerHabitReminder(
      habit.userId,
      timezoneOffset,
      {
        id: habit.id,
        // Привычка на несколько раз в день: в напоминании виден прогресс дня.
        name:
          habit.timesPerDay > 1
            ? `${habit.name} (${formatDayProgress(todayLog?.count ?? 0, todayLog?.target ?? habit.timesPerDay)})`
            : habit.name,
        emoji: habit.emoji,
        frequencyType: habit.frequencyType,
        frequencyDays: habit.frequencyDays,
        weekdays: habit.weekdays,
        createdAt: habit.createdAt,
        isActive: habit.isActive,
        deletedDate: habit.deletedDate,
      },
      habit.reminders.length > 1 ? slotTime : undefined
    );
    const keyboard = new InlineKeyboard()
      .text('✅ Выполнено', serializeCallback({ type: 'habit_toggle', habitId: habit.id, source: 'habit_reminder' }));

    try {
      await bot.api.sendMessage(habit.user.telegramId.toString(), message, {
        parse_mode: 'Markdown',
        reply_markup: keyboard,
      });
      void trackEvent(habit.userId, 'reminder_sent', { type: 'habit', habitId: habit.id, time: slotTime });
    } catch (error) {
      if (isNetworkError(error)) {
        console.warn(`[reminder] Сеть недоступна, напоминание привычки ${habit.id} повторю на следующем тике: ${hideSecrets((error as Error).message)}`);
        continue;
      }
      const handled = handleDeliveryError(error, habit.user.telegramId, habit.userId);
      if (!handled) {
        logError(`[reminder] Ошибка напоминания привычки ${habit.id} для ${habit.user.telegramId}:`, error);
      }
    }

    // Сверяем и время: если юзер перенёс напоминание, пока шла рассылка,
    // новое время не должно оказаться «уже отправленным».
    await prisma.habitReminder.updateMany({
      where: { OR: pending.map((r) => ({ id: r.id, time: r.time })) },
      data: { lastSentDate: todayDate },
    });
  }
};

/**
 * Утренняя проверка freeze: для всех юзеров с активными привычками,
 * у которых вчера были due-привычки и ни одна не выполнена и день не покрыт
 * freeze, и в инвентаре есть freeze — автоматически списываем freeze.
 *
 * Идемпотентна: благодаря unique constraint `[userId, date]` на FreezeUsage,
 * повторный вызов на тот же день ничего не делает.
 *
 * Вызывается из cron раз в день, в утреннее окно (например 04:00..05:00).
 */
export const autoApplyFreezesForMissedDays = async (): Promise<void> => {
  // Один запрос на всех юзеров с активными привычками — habits/logs/freezes
  // выбираются через include, группируются в памяти. Здесь же сбрасываем
  // lastFreezeEarnStreakDay для юзеров, у которых стрик сломался (даже без
  // freeze в инвентаре) — иначе после восстановления через backdating новый
  // цикл из 5 дней не даст freeze (см. ревью пункт A).
  // Плюс юзеры, удалившие привычку за последние дни: вчера она ещё была в
  // списке, и пропуск по ней покрывается заморозкой как обычный.
  const recentDeletionFrom = getPrevDate(getPrevDate(getTodayDate(0)));
  const users = await prisma.user.findMany({
    where: {
      habits: {
        some: { OR: [{ isActive: true }, { deletedDate: { gte: recentDeletionFrom } }] },
      },
    },
    select: {
      id: true,
      timezoneOffset: true,
      freezeEnabled: true,
      freezeCount: true,
      lastFreezeEarnStreakDay: true,
      habits: {
        select: {
          id: true,
          frequencyType: true,
          frequencyDays: true,
          weekdays: true,
          createdAt: true,
          isActive: true,
          deletedDate: true,
          logs: {
            select: { habitId: true, date: true, completed: true, count: true, target: true },
          },
        },
      },
      freezeUsages: {
        select: { date: true },
      },
    },
  });

  for (const user of users) {
    const timezoneOffset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
    const todayDate = getTodayDate(timezoneOffset);

    const streakHabits: StreakHabit[] = user.habits.map((h) => ({
      id: h.id,
      frequencyType: h.frequencyType,
      frequencyDays: h.frequencyDays,
      weekdays: h.weekdays,
      createdAt: h.createdAt,
      isActive: h.isActive,
      deletedDate: h.deletedDate,
    }));
    const streakLogs: StreakHabitLog[] = user.habits.flatMap((h) => h.logs);
    const streakFreezes: StreakFreezeUsage[] = user.freezeUsages;

    const willMiss = shouldAutoApplyFreeze(streakHabits, streakLogs, streakFreezes, todayDate);

    if (willMiss) {
      // Заморозка тратится только если юзер её не выключил. При выключенной
      // заморозке пропуск честно обрывает стрик (заморозки копятся в фоне через
      // earn, но не спендятся), поэтому падаем в ветку сброса checkpoint.
      if (user.freezeEnabled && user.freezeCount > 0) {
        const yesterdayStr = getPrevDate(todayDate);
        await autoSpendFreeze(user.id, yesterdayStr).catch((err) => {
          logError(`[freeze-cron] Ошибка списания freeze для юзера ${user.id}:`, err);
        });
      } else if (user.lastFreezeEarnStreakDay > 0) {
        // Стрик сломан без покрытия freeze'ом — сбрасываем earn-checkpoint,
        // чтобы юзер при возвращении мог снова заработать freeze.
        await prisma.user
          .update({
            where: { id: user.id },
            data: { lastFreezeEarnStreakDay: 0 },
          })
          .catch((err) => {
            logError(`[freeze-cron] Ошибка сброса checkpoint для юзера ${user.id}:`, err);
          });
      }
    }
  }
};

/**
 * Получает время следующего напоминания для пользователя
 */
export const getNextReminderTime = async (
  userId: number,
  type: 'morning' | 'evening'
): Promise<string | null> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      morningTime: true,
      eveningTime: true,
      morningEnabled: true,
      eveningEnabled: true,
    },
  });

  if (!user) {
    return null;
  }

  if (type === 'morning' && !user.morningEnabled) {
    return null;
  }

  if (type === 'evening' && !user.eveningEnabled) {
    return null;
  }

  return type === 'morning' ? user.morningTime : user.eveningTime;
};
