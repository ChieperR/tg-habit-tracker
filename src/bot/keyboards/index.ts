import { InlineKeyboard } from 'grammy';
import { differenceInDays, parse } from 'date-fns';
import { HabitWithTodayStatus } from '../../types/index.js';
import { serializeCallback } from '../../utils/callback.js';
import { formatDayLabel, getPrevDate, getNextDate } from '../../utils/date.js';
import { formatDayProgress, formatRub } from '../../utils/format.js';

/**
 * Клавиатуры для бота
 * @module bot/keyboards
 */

/**
 * Создаёт главное меню бота
 * @returns Inline клавиатура главного меню
 */
export const createMainMenuKeyboard = (): InlineKeyboard => {
  return new InlineKeyboard()
    .text('📝 Мои привычки', serializeCallback({ type: 'habits_list' }))
    .text('➕ Добавить', serializeCallback({ type: 'habit_add' }))
    .row()
    .text('📊 Статистика', serializeCallback({ type: 'stats' }))
    .text('📖 Справка', serializeCallback({ type: 'help' }))
    .row()
    .text('⚙️ Настройки', serializeCallback({ type: 'settings' }));
};

/** Максимальное количество дней назад для навигации */
const MAX_DAYS_BACK = 7;

/**
 * Создаёт клавиатуру со списком привычек и навигацией по дням
 * @param habits - Массив привычек со статусом
 * @param viewDate - Просматриваемая дата (YYYY-MM-DD)
 * @param todayDate - Сегодняшняя дата (YYYY-MM-DD)
 * @returns Inline клавиатура
 */
export const createHabitsListKeyboard = (
  habits: HabitWithTodayStatus[],
  viewDate: string,
  todayDate: string
): InlineKeyboard => {
  const isToday = viewDate === todayDate;
  const keyboard = new InlineKeyboard();

  for (const habit of habits) {
    const status = habit.completedToday ? '✅' : '⬜';
    const dueIndicator = habit.isDueToday ? '' : ' 💤';
    const progress = formatDayProgress(habit.doneCount, habit.targetToday);

    keyboard.text(
      `${status} ${habit.emoji}${progress ? ` ${progress}` : ''}${dueIndicator}`,
      serializeCallback({
        type: 'habit_toggle',
        habitId: habit.id,
        date: isToday ? undefined : viewDate,
      })
    );

    if (isToday) {
      keyboard.text('⚙️', serializeCallback({ type: 'habit_details', habitId: habit.id }));
    }
    keyboard.row();
  }

  if (isToday) {
    keyboard.text('➕ Добавить привычку', serializeCallback({ type: 'habit_add' })).row();
  }

  const viewDateObj = parse(viewDate, 'yyyy-MM-dd', new Date());
  const todayDateObj = parse(todayDate, 'yyyy-MM-dd', new Date());
  const daysBack = differenceInDays(todayDateObj, viewDateObj);

  if (isToday) {
    const prevDate = getPrevDate(viewDate);
    keyboard.text(`« Вчера`, serializeCallback({ type: 'habits_day', date: prevDate })).row();
  } else if (daysBack === 1) {
    if (daysBack < MAX_DAYS_BACK) {
      const prevDate = getPrevDate(viewDate);
      const prevLabel = formatDayLabel(prevDate, todayDate);
      keyboard.text(`« ${prevLabel}`, serializeCallback({ type: 'habits_day', date: prevDate }));
    }
    keyboard.text(`Сегодня »`, serializeCallback({ type: 'habits_list' })).row();
  } else {
    if (daysBack < MAX_DAYS_BACK) {
      const prevDate = getPrevDate(viewDate);
      const prevLabel = formatDayLabel(prevDate, todayDate);
      keyboard.text(`« ${prevLabel}`, serializeCallback({ type: 'habits_day', date: prevDate }));
    }
    keyboard.text(`📅 Сегодня`, serializeCallback({ type: 'habits_list' }));
    const nextDate = getNextDate(viewDate);
    const nextLabel = formatDayLabel(nextDate, todayDate);
    keyboard.text(`${nextLabel} »`, serializeCallback({ type: 'habits_day', date: nextDate })).row();
  }

  keyboard.text('◀️ Назад', serializeCallback({ type: 'back_to_menu' }));

  return keyboard;
};

/**
 * Создаёт клавиатуру подтверждения удаления
 * @param habitId - ID привычки для удаления
 * @returns Inline клавиатура
 */
export const createDeleteConfirmKeyboard = (habitId: number): InlineKeyboard => {
  return new InlineKeyboard()
    .text('✅ Да, удалить', serializeCallback({ type: 'habit_confirm_delete', habitId }))
    .text('❌ Отмена', serializeCallback({ type: 'habits_list' }));
};

/**
 * Клавиатура выбора «сколько раз в день»: 1…max, текущее отмечено.
 * @param habitId - ID привычки
 * @param current - Текущее число раз
 * @param max - Максимум
 * @returns Inline клавиатура
 */
export const createTimesPerDayKeyboard = (habitId: number, current: number, max: number): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  for (let n = 1; n <= max; n++) {
    keyboard.text(n === current ? `✅ ${n}` : String(n), serializeCallback({ type: 'habit_times_set', habitId, times: n }));
  }
  return keyboard.row().text('◀️ Назад', serializeCallback({ type: 'habit_details', habitId }));
};

/**
 * Клавиатура подтверждения «привычка внедрена»
 * @param habitId - ID привычки
 * @returns Inline клавиатура
 */
export const createGraduateConfirmKeyboard = (habitId: number): InlineKeyboard => {
  return new InlineKeyboard()
    .text('🏆 Да, внедрена', serializeCallback({ type: 'habit_confirm_graduate', habitId }))
    .text('❌ Отмена', serializeCallback({ type: 'habit_details', habitId }));
};

/**
 * Клавиатура под поздравлением с внедрённой привычкой
 * @returns Inline клавиатура
 */
export const createGraduatedKeyboard = (): InlineKeyboard => {
  return new InlineKeyboard()
    .text('📝 Мои привычки', serializeCallback({ type: 'habits_list' }))
    .text('📊 Статистика', serializeCallback({ type: 'stats' }));
};

/**
 * Создаёт клавиатуру для вечернего чек-листа
 * @param habits - Массив привычек на сегодня
 * @returns Inline клавиатура
 */
export const createEveningChecklistKeyboard = (habits: HabitWithTodayStatus[]): InlineKeyboard => {
  const keyboard = new InlineKeyboard();

  for (const habit of habits) {
    const status = habit.completedToday ? '✅' : '⬜';
    const progress = formatDayProgress(habit.doneCount, habit.targetToday);
    // На кнопке только статус, эмодзи и прогресс дня, полное название уже в тексте сообщения
    keyboard
      .text(
        `${status} ${habit.emoji}${progress ? ` ${progress}` : ''}`,
        serializeCallback({ type: 'habit_toggle', habitId: habit.id, source: 'evening_reminder' })
      )
      .row();
  }

  keyboard.text('💾 Готово', serializeCallback({ type: 'back_to_menu' }));

  return keyboard;
};

/**
 * Параметры для клавиатуры настроек
 */
export type SettingsKeyboardParams = {
  morningTime: string;
  eveningTime: string;
  morningEnabled: boolean;
  eveningEnabled: boolean;
  freezeEnabled: boolean;
  timezoneOffset: number | null;
};

/**
 * Создаёт клавиатуру настроек
 * @param params - Параметры настроек
 * @returns Inline клавиатура
 */
export const createSettingsKeyboard = (params: SettingsKeyboardParams): InlineKeyboard => {
  const { morningTime, eveningTime, morningEnabled, eveningEnabled, freezeEnabled, timezoneOffset } =
    params;

  const morningStatus = morningEnabled ? '🔔' : '🔕';
  const eveningStatus = eveningEnabled ? '🔔' : '🔕';
  const freezeStatus = '🧊';
  const tzDisplay = timezoneOffset !== null
    ? `UTC${timezoneOffset >= 0 ? '+' : ''}${timezoneOffset / 60}`
    : 'не указан';

  return new InlineKeyboard()
    .text(`${morningStatus} Утро: ${morningTime}`, 'settings:morning_toggle')
    .text('✏️', 'settings:morning_time')
    .row()
    .text(`${eveningStatus} Вечер: ${eveningTime}`, 'settings:evening_toggle')
    .text('✏️', 'settings:evening_time')
    .row()
    .text(
      `${freezeStatus} Заморозки: ${freezeEnabled ? 'вкл' : 'выкл'}`,
      'settings:freeze_toggle'
    )
    .row()
    .text(`🌍 Часовой пояс: ${tzDisplay}`, 'settings:timezone')
    .row()
    .text('◀️ Назад', serializeCallback({ type: 'back_to_menu' }));
};

/**
 * Создаёт клавиатуру статистики
 * @returns Inline клавиатура
 */
export const createStatsKeyboard = (): InlineKeyboard => {
  return new InlineKeyboard()
    .text('📅 Неделя', serializeCallback({ type: 'weekly_show' }))
    .row()
    .text('◀️ Назад', serializeCallback({ type: 'back_to_menu' }));
};

/**
 * Создаёт клавиатуру недельной статистики (пагинация по неделям)
 * @param weekStartMonday - Понедельник текущей отображаемой недели (YYYY-MM-DD)
 * @returns Inline клавиатура
 */
export const createWeeklyKeyboard = (weekStartMonday: string): InlineKeyboard => {
  return new InlineKeyboard()
    .text('◀ Пред', serializeCallback({ type: 'weekly_prev', weekStart: weekStartMonday }))
    .text('След ▶', serializeCallback({ type: 'weekly_next', weekStart: weekStartMonday }))
    .row()
    .text('◀️ Назад', serializeCallback({ type: 'stats' }));
};

/**
 * Создаёт клавиатуру выбора типа частоты
 * @returns Inline клавиатура
 */
export const createFrequencyTypeKeyboard = (): InlineKeyboard => {
  return new InlineKeyboard()
    .text('📅 Ежедневно', 'freqtype:daily')
    .row()
    .text('🔄 Раз в N дней', 'freqtype:interval')
    .row()
    .text('📆 Определённые дни недели', 'freqtype:weekdays')
    .row()
    .text('❌ Отмена', serializeCallback({ type: 'back_to_menu' }));
};

/**
 * Выбор «сколько раз в день» при создании привычки: 1…max, текущее отмечено.
 * @param current - Выбранное сейчас число раз
 * @param max - Максимум
 * @returns Inline клавиатура
 */
export const createNewHabitTimesKeyboard = (current: number, max: number): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  for (let n = 1; n <= max; n++) {
    keyboard.text(n === current ? `✅ ${n}` : String(n), `freqtype:times:${n}`);
  }
  return keyboard.row().text('◀️ Назад', 'freqtype:menu');
};

/** Названия дней недели */
const WEEKDAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/**
 * Создаёт клавиатуру выбора дней недели
 * @param selectedDays - Массив выбранных дней (0-6, где 0=Вс)
 * @returns Inline клавиатура
 */
export const createWeekdaysKeyboard = (selectedDays: number[]): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  
  // Первый ряд: Пн-Чт (1-4)
  for (let day = 1; day <= 4; day++) {
    const isSelected = selectedDays.includes(day);
    const label = isSelected ? `✅ ${WEEKDAY_NAMES[day]}` : `⬜ ${WEEKDAY_NAMES[day]}`;
    keyboard.text(label, `weekday:${day}`);
  }
  keyboard.row();
  
  // Второй ряд: Пт-Вс (5, 6, 0)
  for (const day of [5, 6, 0]) {
    const isSelected = selectedDays.includes(day);
    const label = isSelected ? `✅ ${WEEKDAY_NAMES[day]}` : `⬜ ${WEEKDAY_NAMES[day]}`;
    keyboard.text(label, `weekday:${day}`);
  }
  keyboard.row();
  
  keyboard
    .text('💾 Готово', 'weekdays:done')
    .row()
    .text('❌ Отмена', serializeCallback({ type: 'back_to_menu' }));

  return keyboard;
};

/**
 * Параметры для клавиатуры деталей привычки
 */
export type HabitDetailsKeyboardParams = {
  habitId: number;
  /** Сколько у привычки персональных напоминаний */
  reminderCount: number;
  /** Сколько раз в день нужно выполнять */
  timesPerDay: number;
  /** Награда в копилку за выполненный день */
  reward?: number | null;
  /** Отмечать по сну с часов: уснул до этого времени */
  sleepBefore?: string | null;
  /** У юзера подключены часы — показывать кнопку сна */
  sleepLinked?: boolean;
};

/**
 * Создаёт клавиатуру деталей привычки (напоминания, название и эмодзи, завершение, удаление)
 * @param params - Параметры привычки
 * @returns Inline клавиатура
 */
export const createHabitDetailsKeyboard = (params: HabitDetailsKeyboardParams): InlineKeyboard => {
  const { habitId, reminderCount, timesPerDay, reward, sleepBefore, sleepLinked } = params;
  const keyboard = new InlineKeyboard();

  if (reminderCount > 0) {
    keyboard
      .text('⏰ Изменить напоминания', serializeCallback({ type: 'habit_reminders', habitId }))
      .row();
  } else {
    keyboard
      .text('⏰ Установить напоминание', serializeCallback({ type: 'habit_reminder_add', habitId }))
      .row();
  }

  keyboard
    .text(`🔁 Раз в день: ${timesPerDay}`, serializeCallback({ type: 'habit_times', habitId }))
    .row()
    .text(reward ? `🐷 Награда: ${formatRub(reward)}` : '🐷 Награда в копилку', serializeCallback({ type: 'habit_reward', habitId }))
    .row();
  if (sleepLinked) {
    keyboard
      .text(sleepBefore ? `🌙 По часам: до ${sleepBefore}` : '🌙 Отмечать по часам', serializeCallback({ type: 'habit_sleep', habitId }))
      .row();
  }
  keyboard
    .text('✏️ Переименовать', serializeCallback({ type: 'habit_rename', habitId }))
    .text('🎨 Сменить эмодзи', serializeCallback({ type: 'habit_emoji', habitId }))
    .row()
    .text('🏆 Привычка внедрена', serializeCallback({ type: 'habit_graduate', habitId }))
    .row()
    .text('🗑 Удалить привычку', serializeCallback({ type: 'habit_delete', habitId }))
    .row()
    .text('◀️ Назад', serializeCallback({ type: 'habits_list' }));

  return keyboard;
};

/**
 * Клавиатура списка напоминаний привычки: на каждое время — изменить и
 * убрать, ниже — добавить (пока не достигнут лимит) и назад к привычке.
 * @param habitId - ID привычки
 * @param reminders - Напоминания по возрастанию времени
 * @param maxReminders - Лимит напоминаний на привычку
 * @returns Inline клавиатура
 */
export const createHabitRemindersKeyboard = (
  habitId: number,
  reminders: { id: number; time: string }[],
  maxReminders: number
): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  for (const r of reminders) {
    keyboard
      .text(`✏️ ${r.time}`, serializeCallback({ type: 'habit_reminder_change', reminderId: r.id }))
      .text('🔕 Убрать', serializeCallback({ type: 'habit_reminder_delete', reminderId: r.id, time: r.time }))
      .row();
  }
  if (reminders.length < maxReminders) {
    keyboard.text('➕ Добавить время', serializeCallback({ type: 'habit_reminder_add', habitId })).row();
  }
  keyboard.text('◀️ Назад', serializeCallback({ type: 'habit_details', habitId }));
  return keyboard;
};

/**
 * Создаёт клавиатуру после создания привычки (с опцией напоминания)
 * @param habitId - ID созданной привычки
 * @param opts.timesPerDay - Сколько раз в день у привычки
 * @param opts.today - Кнопка первой отметки, если привычка сегодня по расписанию
 * @returns Inline клавиатура
 */
export const createHabitCreatedKeyboard = (
  habitId: number,
  opts: { timesPerDay: number; today?: { emoji: string; count: number; target: number } }
): InlineKeyboard => {
  const kb = new InlineKeyboard();
  if (opts.today) {
    const { emoji, count, target } = opts.today;
    const status = count >= target ? '✅' : count > 0 ? '☑️' : '⬜';
    const progress = formatDayProgress(count, target);
    kb.text(
      `${status} ${emoji}${progress ? ` ${progress}` : ''}`,
      serializeCallback({ type: 'habit_toggle', habitId, source: 'habit_created' })
    );
    kb.row();
  }
  kb.text(
    opts.timesPerDay > 1 ? '⏰ Добавить напоминания' : '⏰ Добавить напоминание',
    serializeCallback({ type: 'habit_reminder_add', habitId })
  );
  kb.row();
  kb.text('📝 К привычкам', serializeCallback({ type: 'habits_list' }));
  return kb;
};

/**
 * Создаёт клавиатуру выбора эмодзи
 * @param cancelCallback - callback_data кнопки «Отмена» (по умолчанию — в главное меню)
 * @returns Inline клавиатура
 */
export const createEmojiKeyboard = (
  cancelCallback: string = serializeCallback({ type: 'back_to_menu' })
): InlineKeyboard => {
  return new InlineKeyboard()
    .text('💪', 'emoji:💪')
    .text('📚', 'emoji:📚')
    .text('🏃', 'emoji:🏃')
    .text('🧘', 'emoji:🧘')
    .text('💧', 'emoji:💧')
    .row()
    .text('🍎', 'emoji:🍎')
    .text('😴', 'emoji:😴')
    .text('✍️', 'emoji:✍️')
    .text('🎯', 'emoji:🎯')
    .text('🐜', 'emoji:🐜')
    .row()
    .text('✨', 'emoji:✨')
    .text('🌱', 'emoji:🌱')
    .text('💊', 'emoji:💊')
    .text('🧹', 'emoji:🧹')
    .text('📱', 'emoji:📱')
    .row()
    .text('❌ Отмена', cancelCallback);
};

/** Суммы награды на выбор */
export const REWARD_CHOICES = [50, 100, 200, 300, 400, 500, 1000];

/**
 * Клавиатура выбора награды привычки
 * @param habitId - ID привычки
 * @param current - Текущая награда (null — без награды)
 * @returns Inline клавиатура
 */
export const createHabitRewardKeyboard = (habitId: number, current: number | null): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  REWARD_CHOICES.forEach((n, i) => {
    const label = n === current ? `✅ ${formatRub(n)}` : formatRub(n);
    keyboard.text(label, serializeCallback({ type: 'habit_reward_set', habitId, amount: n }));
    if (i % 4 === 3) keyboard.row();
  });
  keyboard.row();
  if (current) keyboard.text('🚫 Без награды', serializeCallback({ type: 'habit_reward_set', habitId, amount: 0 })).row();
  return keyboard
    .text('🐷 Копилка', serializeCallback({ type: 'piggy' }))
    .text('◀️ Назад', serializeCallback({ type: 'habit_details', habitId }));
};

/** Пороги «уснул до» на выбор */
export const SLEEP_CHOICES = ['23:00', '23:30', '00:00', '00:30', '01:00', '01:30'];

/**
 * Клавиатура выбора порога «уснул до»
 * @param habitId - ID привычки
 * @param current - Текущий порог (null — отмечать вручную)
 * @returns Inline клавиатура
 */
export const createHabitSleepKeyboard = (habitId: number, current: string | null): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  SLEEP_CHOICES.forEach((t, i) => {
    keyboard.text(t === current ? `✅ ${t}` : t, serializeCallback({ type: 'habit_sleep_set', habitId, time: t }));
    if (i % 3 === 2) keyboard.row();
  });
  if (current) keyboard.text('✋ Отмечать вручную', serializeCallback({ type: 'habit_sleep_set', habitId, time: null })).row();
  return keyboard.text('◀️ Назад', serializeCallback({ type: 'habit_details', habitId }));
};

/**
 * Клавиатура экрана копилки
 * @param balance - Сколько в копилке
 * @param hasGoal - Цель задана
 * @returns Inline клавиатура
 */
export const createPiggyKeyboard = (balance: number, hasGoal: boolean): InlineKeyboard => {
  const keyboard = new InlineKeyboard();
  if (balance > 0) keyboard.text('💸 Забрал', serializeCallback({ type: 'piggy_take' }));
  keyboard.text(hasGoal ? '🎯 Сменить цель' : '🎯 Задать цель', serializeCallback({ type: 'piggy_goal' }));
  return keyboard.row().text('◀️ В меню', serializeCallback({ type: 'back_to_menu' }));
};

/**
 * Клавиатура «Забрал»: всё или другую сумму
 * @param balance - Сколько в копилке
 * @returns Inline клавиатура
 */
export const createPiggyTakeKeyboard = (balance: number): InlineKeyboard =>
  new InlineKeyboard()
    .text(`Всё – ${formatRub(balance)}`, serializeCallback({ type: 'piggy_take', amount: balance }))
    .row()
    .text('✏️ Другую сумму', serializeCallback({ type: 'piggy_take_custom' }))
    .row()
    .text('◀️ Назад', serializeCallback({ type: 'piggy' }));

/**
 * Кнопка под сообщением о награде: открыть копилку
 * @returns Inline клавиатура
 */
export const createOpenPiggyKeyboard = (): InlineKeyboard =>
  new InlineKeyboard().text('🐷 Копилка', serializeCallback({ type: 'piggy' }));
