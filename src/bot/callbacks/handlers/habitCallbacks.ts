import { InlineKeyboard } from 'grammy';
import { BotContext } from '../../../types/index.js';
import { serializeCallback } from '../../../utils/callback.js';
import { safeEditMessage, safeAnswerCallback } from '../../../utils/telegram.js';
import { findOrCreateUser } from '../../../services/userService.js';
import { markHabit, type MarkMode, setHabitTimesPerDay, deleteHabit, graduateHabit, getHabitById, getUserHabitsWithTodayStatus, getUserHabitsWithDateStatus, getHabitReminders, removeHabitReminder } from '../../../services/habitService.js';
import { buildHabitDetailsView, buildHabitRemindersView, buildTimesPerDayView } from '../../views/habitViews.js';
import { trackEvent } from '../../../services/analyticsService.js';
import { showHabitsList } from '../../commands/habits.js';
import { createEveningChecklistKeyboard, createDeleteConfirmKeyboard, createHabitCreatedKeyboard, createGraduateConfirmKeyboard, createGraduatedKeyboard } from '../../keyboards/index.js';
import { getGraduatedHabitSummary } from '../../../services/statsService.js';
import { formatDayProgress, formatScheduleText, formatTimesPerDay } from '../../../utils/format.js';
import { escapeMarkdown } from '../../../utils/telegram.js';
import { prisma } from '../../../db/index.js';
import { formatYMDUtc, getTodayDate, DEFAULT_TIMEZONE_OFFSET } from '../../../utils/date.js';
import { detectAndSendMilestones } from '../../../services/streak/milestoneDelivery.js';
import { tryEarnFreezes, refundFreeze } from '../../../services/streak/freezeService.js';
import { buildEveningReminder } from '../../../services/reminder/textBuilder.js';
import {
  calculateOverallStreak,
  type StreakHabit,
  type StreakHabitLog,
  type StreakFreezeUsage,
} from '../../../services/streak/calculator.js';
import {
  FREEZE_EARNED_NOTIFICATION,
  FREEZE_EARNED_SUFFIX_ONE,
  FREEZE_EARNED_SUFFIX_TWO,
} from '../../../data/reminderTexts.js';
import { pickDeterministic, renderTemplate } from '../../../services/streak/textSelector.js';
import { logError } from '../../../utils/log.js';

/**
 * Переключает статус выполнения привычки
 */
export const handleHabitToggle = async (
  ctx: BotContext,
  habitId: number,
  source?: 'evening_reminder' | 'habit_reminder' | 'habit_reminder_undo' | 'habit_created',
  date?: string
): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);

  if (!habit || habit.userId !== user.id) {
    await ctx.answerCallbackQuery('❌ Привычка не найдена');
    return;
  }

  const timezoneOffset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
  const todayDate = getTodayDate(timezoneOffset);
  // Отметка из reminder'а (evening или per-habit) засчитывается на дату
  // отправки ИМЕННО ЭТОГО сообщения, а не на текущий день. Берём
  // `message.date` (Unix UTC от Telegram) — встроенная мета, не упёрлись бы
  // в 64-байтный лимит callback_data. Срабатывает только если юзер сам не
  // передал date (чтобы явный backdating через weekly calendar не перебивался).
  let effectiveDate = date;
  const fromHabitReminder = source === 'habit_reminder' || source === 'habit_reminder_undo';
  if (!effectiveDate && (source === 'evening_reminder' || fromHabitReminder)) {
    const msgDateSec = ctx.callbackQuery?.message?.date;
    if (msgDateSec) {
      effectiveDate = formatYMDUtc(new Date(msgDateSec * 1000 + timezoneOffset * 60000));
    }
  }
  const targetDate = effectiveDate ?? todayDate;
  // Кнопки старых сообщений: отметки удалённой привычки застывают в момент
  // удаления, переключать их нельзя ни за какой день.
  if (!habit.isActive) {
    await safeAnswerCallback(ctx, habit.graduated ? '🏆 Привычка внедрена' : '🗑 Привычка удалена');
    return;
  }
  // «✅ Выполнено» в персональном напоминании только добавляет отметку: за день
  // может прийти несколько напоминаний, и кнопка в одном из них не должна
  // снимать отметку, поставленную в другом. Снимает — «↩️ Отменить».
  const mode: MarkMode =
    source === 'habit_reminder' ? 'add' : source === 'habit_reminder_undo' ? 'remove' : 'cycle';
  const mark = await markHabit({
    habitId,
    timesPerDay: habit.timesPerDay,
    date: targetDate,
    mode,
    updateId: ctx.update.update_id,
  });
  const newStatus = mark.completed;
  const progress = formatDayProgress(mark.count, mark.target);
  const statusText = !mark.changed
    ? mark.completed ? '✅ Уже отмечено' : mark.count > 0 ? `☑️ Отмечено ${progress}` : '⬜ Отметок нет'
    : mark.completed
      ? '✅ Выполнено!'
      : mark.count > 0
        ? mode === 'remove' ? `↩️ Отменено: ${progress}` : `☑️ Отмечено ${progress}`
        : mark.target > 1 ? `⬜ Отметки сброшены: ${progress}` : '⬜ Отменено';

  // Первая отметка дня делает день активным (общий стрик, график), полная —
  // двигает стрик привычки. Для одного раза в день это одно и то же нажатие.
  const becameMarked = mark.previousCount === 0 && mark.count > 0;
  const becameCompleted = mark.completed && !mark.wasCompleted;
  // Повторная доставка: бот мог упасть между записью отметки и начислениями.
  // Они повторяемы без вреда, поэтому доводим до конца.
  const resumed = mark.repeated && mark.count > 0;

  // Check-in — первая отметка привычки за день, как и раньше с одной отметкой.
  if (becameMarked) {
    void trackEvent(user.id, 'checkin', { habitId, source: source ?? 'habit_list' });
  }

  await safeAnswerCallback(ctx, statusText);

  // Streak-machinery: milestone delivery + freeze refund + freeze earn.
  const streakSideEffects =
    becameMarked || becameCompleted || resumed
      ? processStreakSideEffects(
          ctx,
          user.id,
          user.telegramId,
          habitId,
          targetDate,
          todayDate,
          user.freezeEnabled,
          mark.completed && (becameCompleted || resumed)
        )
      : undefined;

  if (fromHabitReminder) {
    const safeName = escapeMarkdown(habit.name);
    const doneText = newStatus
      ? `✅ *${habit.emoji} ${safeName}* — выполнено!`
      : mark.count > 0
        ? `☑️ *${habit.emoji} ${safeName}* — отмечено ${progress}`
        : `⏰ Пришло время: *${habit.emoji} ${safeName}*`;

    const toggleKeyboard = new InlineKeyboard();
    if (mark.count > 0) {
      toggleKeyboard.text(
        '↩️ Отменить',
        serializeCallback({ type: 'habit_toggle', habitId, source: 'habit_reminder_undo' })
      );
    }
    if (!newStatus) {
      toggleKeyboard.text(
        mark.count > 0 ? '✅ Ещё раз' : '✅ Выполнено',
        serializeCallback({ type: 'habit_toggle', habitId, source: 'habit_reminder' })
      );
    }
    if (mark.count > 0) {
      toggleKeyboard
        .row()
        .text('📝 Мои привычки', serializeCallback({ type: 'habits_list' }));
    }

    await safeEditMessage(ctx, doneText, {
      parse_mode: 'Markdown',
      reply_markup: toggleKeyboard,
    });
    return;
  }

  if (source === 'habit_created') {
    const scheduleText = formatScheduleText(habit);
    const footerText = mark.count > 0 ? 'Отличное начало! 🔥' : 'Сегодня как раз нужно выполнить — отметь первый раз! ⬇️';
    const message = `✅ *Привычка добавлена!*\n\n${habit.emoji} ${escapeMarkdown(habit.name)}\n📅 ${scheduleText}\n\n${footerText}`;

    await safeEditMessage(ctx, message, {
      parse_mode: 'Markdown',
      reply_markup: createHabitCreatedKeyboard(habitId, {
        timesPerDay: habit.timesPerDay,
        today: { emoji: habit.emoji, count: mark.count, target: mark.target },
      }),
    });
    return;
  }

  if (source === 'evening_reminder') {
    const asOfDate = effectiveDate ?? todayDate;
    if (asOfDate !== todayDate) {
      // Backdated клик (юзер кликнул старый evening reminder из истории чата).
      // Полноценный buildEveningReminder с trigger'ами и overlay'ами опирается
      // на сегодня (perfect-week ahead, near-milestone и т.п.) — на старый
      // день эти проверки некорректны. Поэтому собираем минимальный чеклист
      // прямо на asOfDate, чтобы иконки в списке отражали фактическое
      // состояние того дня.
      const habits = await getUserHabitsWithDateStatus(user.id, asOfDate);
      const dueHabits = habits.filter((h) => h.isDueToday);
      const [, monthStr, dayStr] = asOfDate.split('-');
      let backdatedMsg = `🌙 *Чеклист за ${dayStr}.${monthStr}*\n\n`;
      backdatedMsg += 'Отметь выполненные привычки:\n\n';
      for (const h of dueHabits) {
        const status = h.completedToday ? '✅' : '⬜';
        const dayProgress = formatDayProgress(h.doneCount, h.targetToday);
        backdatedMsg += `${status} ${h.emoji} ${escapeMarkdown(h.name)}${dayProgress ? ` ${dayProgress}` : ''}\n`;
      }
      await safeEditMessage(ctx, backdatedMsg, {
        parse_mode: 'Markdown',
        reply_markup: createEveningChecklistKeyboard(dueHabits),
      });
      return;
    }

    // В чеклисте может быть строка с остатком заморозок, а отметка могла
    // начислить новую — пересобираем после её записи.
    await streakSideEffects;

    const habits = await getUserHabitsWithTodayStatus(user.id, timezoneOffset);
    const todayHabits = habits.filter((h) => h.isDueToday);

    // Используем общий сборщик — тогда trigger'ы / overlay'и / варьируемые
    // intro работают и здесь, а не только при первичной отправке reminder'а.
    const message = await buildEveningReminder(user.id, timezoneOffset, todayHabits);

    await safeEditMessage(ctx, message, {
      parse_mode: 'Markdown',
      reply_markup: createEveningChecklistKeyboard(todayHabits),
    });
    return;
  }

  await showHabitsList(ctx, date);
};

/**
 * Side-effects после успешной отметки привычки:
 * - refund freeze если backdated день был frozen
 * - milestone-поздравления (per-habit + overall streak)
 * - earn freeze если overall streak достиг очередного 5-day чекпоинта
 *
 * Порядок важен: refund сначала меняет state (freezeCount++, FreezeUsage
 * удаляется), затем пересчёт стрика читает уже обновлённое состояние. Если
 * вызывать в обратном порядке — earn/milestone могли бы триггериться на
 * "старом" свежем стрике и пропустить retroactive milestone от backdated.
 *
 * Fire-and-forget из основного callback'а — ошибки логируются, не блокируют UX.
 */
const processStreakSideEffects = async (
  ctx: BotContext,
  userId: number,
  telegramId: bigint,
  habitId: number,
  targetDate: string,
  todayDate: string,
  freezeEnabled: boolean,
  dayCompleted: boolean
): Promise<void> => {
  try {
    // Refund freeze, если отметка не на сегодня и этот день был покрыт
    // freeze'ом. refundFreeze идемпотентен — no-op если FreezeUsage не было
    // (так что для будущих дат это безопасно).
    if (targetDate !== todayDate) {
      await refundFreeze(userId, targetDate);
    }

    // Earn-freeze считаем на todayDate (не targetDate) намеренно: freeze
    // выдаётся за «сегодняшний» стрик, чтобы backdated отметка не выдала
    // freeze за давний пройденный milestone. Milestone-уведомление наоборот
    // идёт на targetDate (см. detectAndSendMilestones ниже).
    const [habits, logs, freezeUsages] = await Promise.all([
      prisma.habit.findMany({ where: { userId } }),
      prisma.habitLog.findMany({
        where: { habit: { userId } },
        select: { habitId: true, date: true, completed: true, count: true, target: true },
      }),
      prisma.freezeUsage.findMany({
        where: { userId },
        select: { date: true },
      }),
    ]);

    const streakHabits: StreakHabit[] = habits;
    const streakLogs: StreakHabitLog[] = logs;
    const streakFreezes: StreakFreezeUsage[] = freezeUsages;

    const overallStreak = calculateOverallStreak(
      streakHabits,
      streakLogs,
      streakFreezes,
      todayDate
    );

    // Заморозки копятся в фоне всегда (чтобы при обратном включении был запас),
    // но если юзер их выключил — не шлём уведомление о начислении.
    const earnResult = await tryEarnFreezes(userId, overallStreak);
    if (earnResult.kind === 'earned' && freezeEnabled) {
      const seed = `${userId}:${todayDate}:freeze_earned:${earnResult.newCount}`;
      const variant = pickDeterministic(FREEZE_EARNED_NOTIFICATION, seed);
      const suffix = earnResult.newCount === 2 ? FREEZE_EARNED_SUFFIX_TWO : FREEZE_EARNED_SUFFIX_ONE;
      const text = renderTemplate(variant.text, { suffix });
      try {
        // Plain text — без parse_mode, чтобы не упасть если в будущем в шаблон
        // добавят непарный * или _.
        await ctx.api.sendMessage(telegramId.toString(), text);
      } catch (err) {
        logError('[freeze] failed to send earned notification:', err);
      }
    }

    // Milestone detection — считаем стрик НА targetDate (не todayDate), чтобы
    // backdated отметка тригерила milestone именно того дня. Если юзер
    // отметил за вчера, стрик считается на вчера; если за сегодня (или
    // без указания даты) targetDate=todayDate, поведение прежнее.
    await detectAndSendMilestones(ctx.api, telegramId, userId, habitId, targetDate, {
      perHabit: dayCompleted,
    });
  } catch (err) {
    logError('[streak] processStreakSideEffects failed:', err);
  }
};

/**
 * Показывает подтверждение удаления
 */
export const handleHabitDeletePrompt = async (ctx: BotContext, habitId: number): Promise<void> => {
  const habit = await getHabitById(habitId);

  if (!habit) {
    await ctx.answerCallbackQuery('❌ Привычка не найдена');
    return;
  }

  await ctx.answerCallbackQuery();

  const message = `
🗑 *Удаление привычки*

Ты уверен, что хочешь удалить привычку "${habit.emoji} ${escapeMarkdown(habit.name)}"?

Это действие нельзя отменить.
  `.trim();

  await ctx.editMessageText(message, {
    parse_mode: 'Markdown',
    reply_markup: createDeleteConfirmKeyboard(habitId),
  });
};

/**
 * Подтверждает удаление привычки
 */
export const handleHabitConfirmDelete = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);

  if (!habit || habit.userId !== user.id) {
    await ctx.answerCallbackQuery('❌ Привычка не найдена');
    return;
  }

  const deleted = await deleteHabit(habitId, user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET);
  if (deleted) void trackEvent(user.id, 'habit_delete', { habitId });
  // Подтверждение из старого сообщения, а привычку уже внедрили — она такой и остаётся.
  await ctx.answerCallbackQuery(!deleted && habit.graduated ? '🏆 Привычка внедрена' : '🗑 Привычка удалена');
  await showHabitsList(ctx);
};

/** «выполнение» в нужной форме для числа. */
const pluralCompletions = (n: number): string => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'выполнение';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'выполнения';
  return 'выполнений';
};

/**
 * Спрашивает подтверждение «привычка внедрена»
 */
export const handleHabitGraduatePrompt = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);
  if (!habit || habit.userId !== user.id || !habit.isActive) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return;
  }

  await safeAnswerCallback(ctx);
  const message = [
    '🏆 *Привычка внедрена?*',
    '',
    `${habit.emoji} *${escapeMarkdown(habit.name)}* уйдёт из списка и напоминаний: отмечать её больше не нужно. Выполнения и серии останутся в статистике.`,
  ].join('\n');
  await safeEditMessage(ctx, message, {
    parse_mode: 'Markdown',
    reply_markup: createGraduateConfirmKeyboard(habitId),
  });
};

/**
 * Завершает привычку как внедрённую и поздравляет
 */
export const handleHabitConfirmGraduate = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const done = await graduateHabit(habitId, user.id, user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET);
  const summary = await getGraduatedHabitSummary(habitId, user.id);
  if (!summary) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return;
  }
  if (done) void trackEvent(user.id, 'habit_graduate', { habitId, days: summary.days });

  await safeAnswerCallback(ctx, '🏆 Поздравляю!');
  const lines = [`🏆 *${summary.emoji} ${escapeMarkdown(summary.name)} — внедрена!*`, ''];
  lines.push(
    `За ${summary.days} дн.: ${summary.totalCompleted} ${pluralCompletions(summary.totalCompleted)}, лучшая серия — ${summary.maxStreak} дн.`,
    ''
  );
  lines.push('Теперь это часть твоего дня, отмечать её больше не нужно. История остаётся в статистике. Так держать! 💪');
  await safeEditMessage(ctx, lines.join('\n'), {
    parse_mode: 'Markdown',
    reply_markup: createGraduatedKeyboard(),
  });
};

/**
 * Показывает детали привычки
 */
export const handleHabitDetails = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);

  if (!habit || habit.userId !== user.id || !habit.isActive) {
    await ctx.answerCallbackQuery('❌ Привычка не найдена');
    return;
  }

  await ctx.answerCallbackQuery();
  const reminders = await getHabitReminders(habitId);
  const view = buildHabitDetailsView(habit, reminders.map((r) => r.time));
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/**
 * Перерисовывает сообщение экраном напоминаний привычки, а если их не
 * осталось — экраном деталей.
 */
const renderHabitReminders = async (
  ctx: BotContext,
  habit: Parameters<typeof buildHabitDetailsView>[0]
): Promise<void> => {
  const reminders = await getHabitReminders(habit.id);
  const view = reminders.length > 0
    ? buildHabitRemindersView(habit, reminders)
    : buildHabitDetailsView(habit, []);
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/**
 * Показывает экран «сколько раз в день»
 */
export const handleHabitTimes = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);
  if (!habit || habit.userId !== user.id || !habit.isActive) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return;
  }

  await safeAnswerCallback(ctx);
  const view = buildTimesPerDayView(habit);
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/**
 * Меняет «сколько раз в день» и возвращает к деталям привычки
 */
export const handleHabitTimesSet = async (ctx: BotContext, habitId: number, times: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  // Тот же пояс по умолчанию, что у отметок (handleHabitToggle), — иначе
  // без настроенного пояса пересчитался бы не тот день.
  const result = await setHabitTimesPerDay(habitId, user.id, times, user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET);
  const habit = result.kind === 'ok' ? await getHabitById(habitId) : null;
  if (result.kind !== 'ok' || !habit) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return;
  }
  if (result.becameCompleted) {
    void processStreakSideEffects(
      ctx,
      user.id,
      user.telegramId,
      habitId,
      result.today,
      result.today,
      user.freezeEnabled,
      true
    );
  }

  await safeAnswerCallback(ctx, habit.timesPerDay > 1 ? `🔁 Теперь ${formatTimesPerDay(habit.timesPerDay)}` : '🔁 Теперь раз в день');
  const reminders = await getHabitReminders(habitId);
  const view = buildHabitDetailsView(habit, reminders.map((r) => r.time));
  await safeEditMessage(ctx, view.text, { parse_mode: 'Markdown', reply_markup: view.keyboard });
};

/**
 * Показывает список напоминаний привычки
 */
export const handleHabitReminders = async (ctx: BotContext, habitId: number): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habit = await getHabitById(habitId);

  if (!habit || habit.userId !== user.id || !habit.isActive) {
    await safeAnswerCallback(ctx, '❌ Привычка не найдена');
    return;
  }

  await safeAnswerCallback(ctx);
  await renderHabitReminders(ctx, habit);
};

/**
 * Убирает одно напоминание привычки и перерисовывает список
 */
export const handleHabitReminderDelete = async (
  ctx: BotContext,
  reminderId: number,
  shownTime?: string
): Promise<void> => {
  const telegramId = ctx.from?.id;
  if (!telegramId) return;

  const user = await findOrCreateUser(telegramId);
  const habitId = await removeHabitReminder(reminderId, user.id, shownTime);
  if (habitId === null) {
    await safeAnswerCallback(ctx, '❌ Напоминание уже изменено, открой список заново');
    return;
  }

  await safeAnswerCallback(ctx, '🔕 Напоминание убрано');
  const habit = await getHabitById(habitId);
  if (habit) await renderHabitReminders(ctx, habit);
};
