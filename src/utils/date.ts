/**
 * Утилиты для работы с датами
 * @module utils/date
 */

import {
  format,
  subDays,
  addDays,
  differenceInDays,
  getDay,
  parse,
} from 'date-fns';

/**
 * Дефолтный часовой пояс в минутах (UTC+3, Москва) — используется когда
 * у юзера ещё не настроен timezoneOffset.
 */
export const DEFAULT_TIMEZONE_OFFSET = 180;

/**
 * Возвращает Date, у которого UTC-аксессоры (getUTCHours, getUTCDate, ...)
 * показывают локальное время юзера. Не зависит от часового пояса процесса.
 *
 * Контракт всего файла: «время юзера» читаем только через `.getUTC*()`
 * методы возвращённой Date. Никаких `.getHours()` / `.getDate()` /
 * date-fns `format()` на этом объекте — они интерпретируют Date в
 * локальной TZ процесса и сломаются на не-UTC хосте.
 *
 * @param timezoneOffset - Смещение часового пояса в минутах от UTC
 * @returns Date, UTC-поля которого равны локальному времени юзера
 */
export const getNowInTimezone = (timezoneOffset: number = DEFAULT_TIMEZONE_OFFSET): Date => {
  return new Date(Date.now() + timezoneOffset * 60000);
};

/**
 * Форматирует Date как YYYY-MM-DD через UTC-аксессоры.
 * Используется на Date, у которой UTC-поля = время юзера (см. getNowInTimezone).
 */
export const formatYMDUtc = (d: Date): string => {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

/**
 * Минут с начала суток в timezone юзера (0..1439). UTC-аксессоры на
 * сдвинутой Date — TZ-нейтрально, не зависит от часового пояса процесса.
 *
 * Используется и при настройке персональных напоминаний (`addHabitReminders`),
 * и в scheduler'е — чтобы оба тракта совпадали посимвольно.
 *
 * @param timezoneOffset - Смещение часового пояса юзера в минутах от UTC
 * @returns Минут с полуночи (0..1439)
 */
export const getCurrentMinutesInTimezone = (
  timezoneOffset: number = DEFAULT_TIMEZONE_OFFSET
): number => {
  const d = getNowInTimezone(timezoneOffset);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/**
 * Получает текущую дату в формате YYYY-MM-DD в часовом поясе пользователя
 * @param timezoneOffset - Смещение часового пояса в минутах от UTC
 * @returns Строка даты в формате YYYY-MM-DD
 */
export const getTodayDate = (timezoneOffset: number = DEFAULT_TIMEZONE_OFFSET): string => {
  return formatYMDUtc(getNowInTimezone(timezoneOffset));
};

/**
 * Календарный день момента времени в часовом поясе юзера
 * @param at - Момент времени
 * @param timezoneOffset - Смещение часового пояса в минутах от UTC
 * @returns Дата YYYY-MM-DD
 */
export const getLocalDate = (at: Date, timezoneOffset: number): string =>
  formatYMDUtc(new Date(at.getTime() + timezoneOffset * 60000));

/**
 * День, с которого привычка существует
 * @param habit - Привычка: сохранённый день создания или, если его нет, createdAt
 * @returns Дата YYYY-MM-DD
 */
export const getCreatedDate = (habit: { createdAt: Date; createdDate: string | null }): string =>
  habit.createdDate ?? getLocalDate(habit.createdAt, DEFAULT_TIMEZONE_OFFSET);

/**
 * Настоящая ли это дата календаря в виде YYYY-MM-DD (2026-12-32 и 2027-02-30 — нет)
 * @param value - Строка из кнопки
 */
export const isCalendarDate = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && formatYMDUtc(new Date(`${value}T00:00:00Z`)) === value;

/**
 * Получает дату N дней назад в часовом поясе пользователя
 * @param days - Количество дней назад
 * @param timezoneOffset - Смещение часового пояса
 * @returns Строка даты в формате YYYY-MM-DD
 */
export const getDateDaysAgo = (
  days: number,
  timezoneOffset: number = DEFAULT_TIMEZONE_OFFSET
): string => {
  return formatYMDUtc(new Date(Date.now() + timezoneOffset * 60000 - days * 86400000));
};

/**
 * Парсит время из строки HH:MM
 * @param timeStr - Время в формате HH:MM
 * @returns Объект с часами и минутами
 */
export const parseTime = (timeStr: string): { hours: number; minutes: number } => {
  const [hoursStr, minutesStr] = timeStr.split(':');
  return { 
    hours: parseInt(hoursStr ?? '0', 10), 
    minutes: parseInt(minutesStr ?? '0', 10) 
  };
};

/**
 * Форматирует время в строку HH:MM
 * @param hours - Часы
 * @param minutes - Минуты
 * @returns Строка времени в формате HH:MM
 */
export const formatTime = (hours: number, minutes: number): string => {
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
};

/**
 * Получает день недели для даты (0 = Вс, 1 = Пн, ..., 6 = Сб)
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @returns Номер дня недели
 */
export const getDayOfWeek = (dateStr: string): number => {
  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  return getDay(date);
};

/**
 * Параметры для проверки, нужно ли выполнять привычку
 */
export type HabitDueParams = {
  frequencyType: 'daily' | 'interval' | 'weekdays';
  frequencyDays: number;
  weekdays: string | null;
  lastCompletedDate: string | null;
  todayDate: string;
};

/**
 * Проверяет, нужно ли выполнять привычку сегодня
 * @param params - Параметры привычки
 * @returns true если привычку нужно выполнить сегодня
 */
export const isHabitDueToday = (params: HabitDueParams): boolean => {
  const { frequencyType, frequencyDays, weekdays, lastCompletedDate, todayDate } = params;

  switch (frequencyType) {
    case 'daily':
      return true;

    case 'interval': {
      if (!lastCompletedDate) {
        return true;
      }

      const lastDate = parse(lastCompletedDate, 'yyyy-MM-dd', new Date());
      const today = parse(todayDate, 'yyyy-MM-dd', new Date());
      const diffDays = differenceInDays(today, lastDate);

      return diffDays >= frequencyDays;
    }

    case 'weekdays': {
      if (!weekdays) {
        return false;
      }

      const todayDayOfWeek = getDayOfWeek(todayDate);
      const allowedDays = weekdays.split(',').map(Number);
      
      return allowedDays.includes(todayDayOfWeek);
    }

    default:
      return true;
  }
};

/** Названия дней недели для отображения */
const WEEKDAY_DISPLAY = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

/**
 * Возвращает название ближайшего дня для weekdays-привычки.
 * Только для weekdays — daily и interval всегда due today при создании.
 */
export const getNextDueDay = (weekdays: string, todayDate: string): string => {
  const today = parse(todayDate, 'yyyy-MM-dd', new Date());
  const todayDow = getDay(today);
  const allowedDays = weekdays.split(',').map(Number);

  for (let offset = 1; offset <= 7; offset++) {
    const dow = (todayDow + offset) % 7;
    if (allowedDays.includes(dow)) {
      return WEEKDAY_DISPLAY[dow]!;
    }
  }

  return WEEKDAY_DISPLAY[(todayDow + 1) % 7]!; // fallback
};

/**
 * Получает список дат за последние N дней
 * @param days - Количество дней
 * @param timezoneOffset - Смещение часового пояса
 * @returns Массив дат в формате YYYY-MM-DD (от старых к новым)
 */
export const getLastNDays = (days: number, timezoneOffset: number = 180): string[] => {
  const result: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    result.push(getDateDaysAgo(i, timezoneOffset));
  }
  return result;
};

/**
 * Форматирует дату для отображения пользователю
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @returns Человекочитаемая дата
 */
export const formatDateForDisplay = (dateStr: string): string => {
  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  return format(date, 'd MMMM', { locale: undefined }); // Можно добавить ru locale
};

/**
 * Параметры для проверки, была ли привычка запланирована на дату
 */
export type HabitDueOnDateParams = {
  frequencyType: 'daily' | 'interval' | 'weekdays';
  frequencyDays: number;
  weekdays: string | null;
  /** Дни, когда привычка выполнена полностью (YYYY-MM-DD, порядок любой) */
  completedDates: Iterable<string>;
  /** Проверяемая дата (YYYY-MM-DD) */
  dateStr: string;
};

/**
 * Была ли привычка запланирована на дату — тем же правилом, что список и
 * напоминания (isHabitDueToday) в тот день. «Раз в N дней» считается от
 * последнего выполнения перед датой: просроченная привычка нужна каждый день,
 * пока не выполнена. День, когда её выполнили (в том числе раньше срока), — её
 * день: от него идёт следующий отсчёт.
 * @param params - Параметры привычки и дата
 * @returns true если в этот день привычка должна была быть выполнена
 */
export const isHabitDueOnDate = (params: HabitDueOnDateParams): boolean => {
  const { completedDates, dateStr, ...schedule } = params;
  let lastCompletedDate: string | null = null;
  if (schedule.frequencyType === 'interval') {
    for (const date of completedDates) {
      if (date === dateStr) return true;
      if (date < dateStr && (lastCompletedDate === null || date > lastCompletedDate)) lastCompletedDate = date;
    }
  }
  return isHabitDueToday({ ...schedule, lastCompletedDate, todayDate: dateStr });
};

/**
 * Возвращает понедельник текущей (или смещённой) недели в часовом поясе пользователя
 * @param timezoneOffset - Смещение в минутах
 * @param offsetWeeks - Смещение в неделях (0 = текущая, -1 = прошлая, 1 = следующая)
 * @returns Дата понедельника в формате YYYY-MM-DD
 */
export const getWeekStartMonday = (
  timezoneOffset: number = 180,
  offsetWeeks: number = 0
): string => {
  const now = getNowInTimezone(timezoneOffset);
  const todayDow = now.getUTCDay(); // 0=Вс, 1=Пн, ..., 6=Сб
  const daysSinceMonday = (todayDow + 6) % 7; // Пн → 0, Вт → 1, ..., Вс → 6
  const totalDaysOffset = -daysSinceMonday + offsetWeeks * 7;
  return formatYMDUtc(
    new Date(Date.now() + timezoneOffset * 60000 + totalDaysOffset * 86400000)
  );
};

const MONTH_NAMES_RU = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAY_NAMES_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/**
 * Форматирует дату для заголовка сообщения с привычками
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @param todayDate - Сегодняшняя дата в формате YYYY-MM-DD
 * @returns «Сегодня, 25 фев» / «Вчера, 24 фев» / «23 фев, Ср»
 */
export const formatDayHeader = (dateStr: string, todayDate: string): string => {
  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  const day = date.getDate();
  const month = MONTH_NAMES_RU[date.getMonth()];

  if (dateStr === todayDate) return `Сегодня, ${day} ${month}`;

  const today = parse(todayDate, 'yyyy-MM-dd', new Date());
  const diff = differenceInDays(today, date);

  if (diff === 1) return `Вчера, ${day} ${month}`;

  const weekday = WEEKDAY_NAMES_RU[getDay(date)];
  return `${day} ${month}, ${weekday}`;
};

/**
 * Короткая метка дня для кнопок навигации
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @param todayDate - Сегодняшняя дата в формате YYYY-MM-DD
 * @returns «Сегодня» / «Вчера» / «23 фев»
 */
export const formatDayLabel = (dateStr: string, todayDate: string): string => {
  if (dateStr === todayDate) return 'Сегодня';

  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  const today = parse(todayDate, 'yyyy-MM-dd', new Date());
  const diff = differenceInDays(today, date);

  if (diff === 1) return 'Вчера';

  const day = date.getDate();
  const month = MONTH_NAMES_RU[date.getMonth()];
  return `${day} ${month}`;
};

/**
 * Возвращает предыдущую дату
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @returns Предыдущий день в формате YYYY-MM-DD
 */
export const getPrevDate = (dateStr: string): string => {
  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  return format(subDays(date, 1), 'yyyy-MM-dd');
};

/**
 * Возвращает следующую дату
 * @param dateStr - Дата в формате YYYY-MM-DD
 * @returns Следующий день в формате YYYY-MM-DD
 */
export const getNextDate = (dateStr: string): string => {
  const date = parse(dateStr, 'yyyy-MM-dd', new Date());
  return format(addDays(date, 1), 'yyyy-MM-dd');
};
