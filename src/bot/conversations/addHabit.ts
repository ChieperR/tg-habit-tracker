import { BotContext, BotConversation, FrequencyType } from '../../types/index.js';
import { findOrCreateUser } from '../../services/userService.js';
import { trackEvent } from '../../services/analyticsService.js';
import { createMainMenuKeyboard, createFrequencyTypeKeyboard, createNewHabitTimesKeyboard, createEmojiKeyboard, createWeekdaysKeyboard, createHabitCreatedKeyboard } from '../keyboards/index.js';
import { serializeCallback } from '../../utils/callback.js';
import { isHabitDueToday, getTodayDate, getNextDueDay } from '../../utils/date.js';
import { formatScheduleText, formatTimesPerDay } from '../../utils/format.js';
import { createHabit, MAX_TIMES_PER_DAY } from '../../services/habitService.js';
import { cancelConversationKeyboard, waitTextOrCancel } from './cancelHelper.js';
import { validateHabitName, parseHabitEmoji } from '../../utils/validation.js';

/**
 * Диалог добавления новой привычки
 * @module bot/conversations/addHabit
 */

/** Названия дней недели для отображения */
const WEEKDAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/**
 * Conversation для добавления привычки
 * @param conversation - Объект диалога
 * @param ctx - Контекст бота
 */
export const addHabitConversation = async (
  conversation: BotConversation,
  ctx: BotContext
): Promise<void> => {
  const telegramId = ctx.from?.id;

  if (!telegramId) {
    await ctx.reply('❌ Не удалось определить пользователя');
    return;
  }

  const user = await conversation.external(() => findOrCreateUser(telegramId));

  // ===== Шаг 1: Название привычки =====
  await ctx.reply(
    '✨ *Добавление новой привычки*\n\nВведи название привычки:',
    { parse_mode: 'Markdown', reply_markup: cancelConversationKeyboard() }
  );

  let habitName: string;
  while (true) {
    const nameInput = await waitTextOrCancel(conversation);
    if (nameInput === null) return;
    const validated = validateHabitName(nameInput);
    if ('error' in validated) {
      await ctx.reply(`❌ ${validated.error} Введи ещё раз:`, {
        reply_markup: cancelConversationKeyboard(),
      });
      continue;
    }
    habitName = validated.name;
    break;
  }

  // ===== Шаг 2: Выбор эмодзи =====
  await ctx.reply(
    `📝 Привычка: *${habitName}*\n\nВыбери эмодзи или отправь свой:`,
    {
      parse_mode: 'Markdown',
      reply_markup: createEmojiKeyboard(),
    }
  );

  let emoji = '✨';
  
  // Ждём либо callback (выбор из списка), либо текст (свой эмодзи)
  const emojiCtx = await conversation.wait();
  
  if (emojiCtx.callbackQuery?.data) {
    const emojiData = emojiCtx.callbackQuery.data;
    
    if (emojiData === serializeCallback({ type: 'back_to_menu' })) {
      await emojiCtx.answerCallbackQuery('❌ Отменено');
      await emojiCtx.editMessageText('🏠 *Главное меню*\n\nВыбери действие:', {
        parse_mode: 'Markdown',
        reply_markup: createMainMenuKeyboard(),
      });
      return;
    }
    
    if (emojiData.startsWith('emoji:')) {
      emoji = emojiData.slice(6);
      await emojiCtx.answerCallbackQuery(`Выбрано: ${emoji}`);
    }
  } else if (emojiCtx.message?.text) {
    const inputEmoji = parseHabitEmoji(emojiCtx.message.text);
    if (inputEmoji) {
      emoji = inputEmoji;
    }
    // Если не эмодзи — используем дефолтный
  }

  // ===== Шаг 3: Выбор типа частоты (и, по желанию, сколько раз в день) =====
  let timesPerDay = 1;
  const frequencyText = (): string =>
    `${emoji} *${habitName}*${timesPerDay > 1 ? `\n🔁 ${formatTimesPerDay(timesPerDay)}` : ''}\n\nКак часто выполнять?`;

  await ctx.reply(frequencyText(), {
    parse_mode: 'Markdown',
    reply_markup: createFrequencyTypeKeyboard(timesPerDay),
  });

  let freqTypeResponse = await conversation.waitFor('callback_query:data');
  let freqTypeData = freqTypeResponse.callbackQuery.data;
  while (freqTypeData.startsWith('freqtype:times') || freqTypeData === 'freqtype:menu') {
    if (freqTypeData === 'freqtype:times') {
      await freqTypeResponse.answerCallbackQuery();
      await freqTypeResponse.editMessageText(
        `${emoji} *${habitName}*\n\n🔁 *Сколько раз в день?*\nНапример, таблетки утром и вечером: это 2. Каждое нажатие ✅ добавляет одну отметку, прогресс виден как 1/2.`,
        { parse_mode: 'Markdown', reply_markup: createNewHabitTimesKeyboard(timesPerDay, MAX_TIMES_PER_DAY) }
      );
    } else {
      const picked = parseInt(freqTypeData.slice('freqtype:times:'.length), 10);
      if (picked >= 1 && picked <= MAX_TIMES_PER_DAY) {
        timesPerDay = picked;
        await freqTypeResponse.answerCallbackQuery(picked > 1 ? `🔁 ${formatTimesPerDay(picked)}` : '🔁 Раз в день');
      } else {
        await freqTypeResponse.answerCallbackQuery();
      }
      await freqTypeResponse.editMessageText(frequencyText(), {
        parse_mode: 'Markdown',
        reply_markup: createFrequencyTypeKeyboard(timesPerDay),
      });
    }
    freqTypeResponse = await conversation.waitFor('callback_query:data');
    freqTypeData = freqTypeResponse.callbackQuery.data;
  }

  if (freqTypeData === serializeCallback({ type: 'back_to_menu' })) {
    await freqTypeResponse.answerCallbackQuery('❌ Отменено');
    await freqTypeResponse.editMessageText('🏠 *Главное меню*\n\nВыбери действие:', {
      parse_mode: 'Markdown',
      reply_markup: createMainMenuKeyboard(),
    });
    return;
  }

  let frequencyType: FrequencyType = 'daily';
  let frequencyDays = 1;
  let weekdays: string | undefined;

  if (freqTypeData === 'freqtype:daily') {
    frequencyType = 'daily';
    await freqTypeResponse.answerCallbackQuery('📅 Ежедневно');
    
  } else if (freqTypeData === 'freqtype:interval') {
    frequencyType = 'interval';
    await freqTypeResponse.answerCallbackQuery('🔄 Раз в N дней');
    
    // Спрашиваем количество дней
    await freqTypeResponse.editMessageText(
      `${emoji} *${habitName}*\n\nВведи число дней (например: 3):`,
      { parse_mode: 'Markdown', reply_markup: cancelConversationKeyboard() }
    );

    const daysText = await waitTextOrCancel(conversation);
    if (daysText === null) {
      return;
    }
    const daysInput = parseInt(daysText, 10);

    if (isNaN(daysInput) || daysInput < 1 || daysInput > 365) {
      frequencyDays = 1; // Дефолт если ввели ерунду
    } else {
      frequencyDays = daysInput;
    }
    
  } else if (freqTypeData === 'freqtype:weekdays') {
    frequencyType = 'weekdays';
    await freqTypeResponse.answerCallbackQuery('📆 Дни недели');
    
    // Выбор дней недели
    const selectedDays: number[] = [];
    
    await freqTypeResponse.editMessageText(
      `${emoji} *${habitName}*\n\nВыбери дни недели:`,
      {
        parse_mode: 'Markdown',
        reply_markup: createWeekdaysKeyboard(selectedDays),
      }
    );
    
    // Цикл выбора дней
    while (true) {
      const dayResponse = await conversation.waitFor('callback_query:data');
      const dayData = dayResponse.callbackQuery.data;
      
      if (dayData === serializeCallback({ type: 'back_to_menu' })) {
        await dayResponse.answerCallbackQuery('❌ Отменено');
        await dayResponse.editMessageText('🏠 *Главное меню*\n\nВыбери действие:', {
          parse_mode: 'Markdown',
          reply_markup: createMainMenuKeyboard(),
        });
        return;
      }
      
      if (dayData === 'weekdays:done') {
        if (selectedDays.length === 0) {
          await dayResponse.answerCallbackQuery('⚠️ Выбери хотя бы один день');
          continue;
        }
        await dayResponse.answerCallbackQuery('✅ Дни выбраны');
        break;
      }
      
      if (dayData.startsWith('weekday:')) {
        const day = parseInt(dayData.slice(8), 10);
        const idx = selectedDays.indexOf(day);
        
        if (idx === -1) {
          selectedDays.push(day);
          await dayResponse.answerCallbackQuery(`✅ ${WEEKDAY_NAMES[day]}`);
        } else {
          selectedDays.splice(idx, 1);
          await dayResponse.answerCallbackQuery(`⬜ ${WEEKDAY_NAMES[day]}`);
        }
        
        // Обновляем клавиатуру
        await dayResponse.editMessageText(
          `${emoji} *${habitName}*\n\nВыбери дни недели:`,
          {
            parse_mode: 'Markdown',
            reply_markup: createWeekdaysKeyboard(selectedDays),
          }
        );
      }
    }
    
    weekdays = selectedDays.join(',');
  }

  // ===== Создаём привычку =====
  const newHabit = await conversation.external(() =>
    createHabit({
      name: habitName,
      emoji,
      frequencyType,
      frequencyDays,
      weekdays,
      timesPerDay,
      userId: user.id,
    })
  );

  // Трекаем создание привычки (внутри external, чтобы не дублировать при replay)
  await conversation.external(async () => {
    await trackEvent(user.id, 'habit_create', { habitId: newHabit.id });
  });

  const scheduleText = formatScheduleText({ frequencyType, frequencyDays, weekdays: weekdays ?? null, timesPerDay: newHabit.timesPerDay });
  const timezoneOffset = user.timezoneOffset ?? 180;
  const todayDate = await conversation.external(() => getTodayDate(timezoneOffset));

  const dueToday = isHabitDueToday({
    frequencyType,
    frequencyDays,
    weekdays: weekdays ?? null,
    lastCompletedDate: null,
    todayDate,
  });

  let message = `✅ *Привычка добавлена!*\n\n${emoji} ${habitName}\n📅 ${scheduleText}`;

  if (dueToday) {
    message += '\n\nСегодня как раз нужно выполнить — отметь первый раз! ⬇️';
  } else {
    const nextDay = getNextDueDay(weekdays!, todayDate);
    message += `\n\nБлижайший день: *${nextDay}*`;
  }

  await ctx.reply(message, {
    parse_mode: 'Markdown',
    reply_markup: createHabitCreatedKeyboard(newHabit.id, {
      timesPerDay: newHabit.timesPerDay,
      today: dueToday ? { emoji, count: 0, target: newHabit.timesPerDay } : undefined,
    }),
  });
};
