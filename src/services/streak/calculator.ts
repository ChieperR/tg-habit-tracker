/**
 * Pure-функции для расчёта стриков и связанных показателей.
 *
 * **Определения:**
 * - Per-habit streak — последовательность due-дней этой привычки, закрытых
 *   completion log'ом ИЛИ freeze'ом. Non-due дни не считаются (счётчик замирает).
 *   Freeze общий на юзера, поэтому только продлевает серию, начатую настоящей
 *   отметкой этой привычки: серия из одних freeze'ов = 0.
 * - Overall (activity) streak — последовательность дней, в каждый из которых
 *   хотя бы одна due-привычка закрыта ИЛИ день покрыт freeze. Дни без due-привычек
 *   не ломают стрик, но и не наращивают его (нейтральные).
 * - Perfect day — все due-привычки этого дня закрыты completion log'ом (freeze
 *   НЕ считается perfect).
 *
 * Функции pure: принимают данные как аргументы (logs/freezes/habits), не зовут
 * БД. Это даёт легкость тестирования.
 *
 * @module services/streak/calculator
 */

import { differenceInDays, format, parse, subDays } from 'date-fns';
import { getCreatedDate, isHabitDueOnDate } from '../../utils/date.js';

/**
 * Минимальная форма привычки, нужная для расчётов стрика.
 * Не привязано к Prisma-типу — pure-функции принимают plain objects.
 */
export type StreakHabit = {
  id: number;
  frequencyType: string;
  frequencyDays: number;
  weekdays: string | null;
  createdAt: Date;
  /** День создания в поясе юзера (YYYY-MM-DD), см. getCreatedDate. */
  createdDate: string | null;
  isActive: boolean;
  /** День удаления (YYYY-MM-DD), null у активных. */
  deletedDate: string | null;
};

/** Минимальная форма HabitLog для расчётов. */
export type StreakHabitLog = {
  habitId: number;
  date: string;
  /** День выполнен полностью (все отметки дня) */
  completed: boolean;
  /** Сколько отметок за день; у привычки на несколько раз может быть > 0 при completed = false */
  count?: number;
};

/**
 * Есть ли у дня хоть одна отметка. Для общего стрика активности, пропусков и
 * автозаморозки этого достаточно; стрик привычки растёт только от полного дня.
 */
export const isMarked = (log: StreakHabitLog): boolean => log.completed || (log.count ?? 0) > 0;

/** Минимальная форма FreezeUsage (нужна только дата). */
export type StreakFreezeUsage = {
  date: string;
};

/**
 * Возвращает effective «дата начала жизни» привычки для streak-расчётов.
 *
 * Если у привычки есть completion log'и с датой раньше дня создания
 * (юзер backdate'нул через weekly calendar), считаем что фактически привычка
 * существовала с того раннего completion'а — иначе streak-логика
 * проигнорирует backdated дни.
 */
export const getEffectiveStartDate = (habit: StreakHabit, logs: StreakHabitLog[]): string => {
  const habitCreatedDate = getCreatedDate(habit);
  const ownCompleted = logs.filter((l) => l.habitId === habit.id && isMarked(l));
  if (ownCompleted.length === 0) return habitCreatedDate;
  let earliest = ownCompleted[0]!.date;
  for (const l of ownCompleted) {
    if (l.date < earliest) earliest = l.date;
  }
  return earliest < habitCreatedDate ? earliest : habitCreatedDate;
};

/**
 * Была ли привычка в списке юзера в этот день: активная — всегда, удалённая —
 * до дня удаления (с этого дня её due-дни уже ничего не требуют). Удаление не
 * меняет прошлое: до удаления пропуски такой привычки остаются пропусками.
 */
export const habitExistsOn = (habit: StreakHabit, dateStr: string): boolean =>
  habit.isActive || (habit.deletedDate !== null && dateStr < habit.deletedDate);

/**
 * Возвращает referenceDate для habit (для interval-расписания).
 * Это дата первого completion (если есть), иначе дата создания привычки.
 */
const getHabitReferenceDate = (habit: StreakHabit, logs: StreakHabitLog[]): string => {
  const habitLogs = logs.filter((l) => l.habitId === habit.id && l.completed);
  if (habitLogs.length === 0) {
    return getCreatedDate(habit);
  }
  const sorted = [...habitLogs].sort((a, b) => a.date.localeCompare(b.date));
  return sorted[0]!.date;
};

/**
 * Проверяет была ли привычка due в указанную дату.
 *
 * **Performance:** для горячих циклов передавать `referenceDate` явно, чтобы не
 * пересчитывать его на каждой итерации (см. calculatePerHabitStreak и
 * calculateOverallStreak — они precompute reference перед loop).
 */
export const isHabitDue = (
  habit: StreakHabit,
  dateStr: string,
  logs: StreakHabitLog[],
  referenceDate?: string,
  effectiveStartDate?: string
): boolean => {
  // Нижняя граница «существования» привычки. По умолчанию — день создания.
  // Per-habit calculator'ы передают effectiveStartDate (`min(день создания, earliest_completed)`),
  // чтобы backdated completion дни до создания тоже считались due.
  const lowerBound = effectiveStartDate ?? getCreatedDate(habit);
  if (dateStr < lowerBound) return false;

  return isHabitDueOnDate({
    frequencyType: habit.frequencyType as 'daily' | 'interval' | 'weekdays',
    frequencyDays: habit.frequencyDays,
    weekdays: habit.weekdays,
    referenceDate: referenceDate ?? getHabitReferenceDate(habit, logs),
    dateStr,
  });
};

/** Опции для расчёта стрика. */
export type StreakOptions = {
  /** Максимальная глубина поиска вглубь от endDate. */
  maxDays?: number;
  /**
   * Если true — первая итерация (endDate) не обрывает стрик, даже если это
   * due-день без completion и без freeze. Используется UI «текущего стрика»:
   * пока день ещё не закончен, показываем «вчерашний» стрик, а не 0.
   * Для milestone/earn-freeze/triggers использовать false (строгая семантика).
   */
  lenientToday?: boolean;
};

/**
 * Рассчитывает per-habit streak (на конец указанной даты включительно).
 *
 * Логика: идём назад от endDate, на каждой due-дате проверяем completion log
 * или freeze. Если ни того ни другого — streak обрывается. Non-due дни
 * пропускаем без учёта. Freeze-дни засчитываются, только если ниже них до
 * обрыва есть completion этой привычки.
 *
 * С `lenientToday: true` первая итерация (endDate) не обрывает стрик —
 * эквивалентно `max(strict(today), strict(yesterday))` за один проход. Если
 * endDate non-due (например выходной у weekdays-привычки), grace не
 * переносится на следующий встреченный due-день.
 */
export const calculatePerHabitStreak = (
  habit: StreakHabit,
  logs: StreakHabitLog[],
  freezeUsages: StreakFreezeUsage[],
  endDate: string,
  options: StreakOptions = {}
): number => {
  if (!habit.isActive) return 0;
  const { maxDays = 365, lenientToday = false } = options;

  const completedDates = new Set(
    logs.filter((l) => l.habitId === habit.id && l.completed).map((l) => l.date)
  );
  const partialDates = new Set(
    logs.filter((l) => l.habitId === habit.id && !l.completed && isMarked(l)).map((l) => l.date)
  );
  const frozenDates = new Set(freezeUsages.map((f) => f.date));

  const startDate = getEffectiveStartDate(habit, logs);
  const referenceDate = getHabitReferenceDate(habit, logs);
  let streak = 0;
  let pendingFrozen = 0;
  const cursor = parse(endDate, 'yyyy-MM-dd', new Date());

  let i = 0;
  for (; i < maxDays; i++) {
    const cursorStr = format(cursor, 'yyyy-MM-dd');
    if (cursorStr < startDate) break;

    if (isHabitDue(habit, cursorStr, logs, referenceDate, startDate)) {
      if (completedDates.has(cursorStr)) {
        streak += pendingFrozen + 1;
        pendingFrozen = 0;
      } else if (frozenDates.has(cursorStr)) {
        pendingFrozen++;
      } else if (partialDates.has(cursorStr)) {
        // Часть отметок дня: стрик держится, но не растёт.
      } else if (lenientToday && i === 0) {
        // Open period: пропускаем только endDate, дальше обрыв строгий.
      } else {
        break;
      }
    }

    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  // Глубина поиска кончилась без обрыва: что ниже, неизвестно, freeze-дни не отбрасываем.
  return i === maxDays ? streak + pendingFrozen : streak;
};

/**
 * Рассчитывает максимальный per-habit streak за всю историю привычки.
 *
 * Идём от начала привычки до endDate, день за днём. Для каждой due-даты
 * проверяем completion log или freeze. Если есть — текущий run++. Если нет —
 * фиксируем max(maxStreak, currentRun) и обнуляем run. Non-due дни не меняют
 * счётчик (так же как в calculatePerHabitStreak). Freeze не начинает run, а
 * только продлевает уже начатый completion'ом.
 */
export const calculatePerHabitMaxStreak = (
  habit: StreakHabit,
  logs: StreakHabitLog[],
  freezeUsages: StreakFreezeUsage[],
  endDate: string
): number => {
  if (!habit.isActive) return 0;

  const completedDates = new Set(
    logs.filter((l) => l.habitId === habit.id && l.completed).map((l) => l.date)
  );
  const partialDates = new Set(
    logs.filter((l) => l.habitId === habit.id && !l.completed && isMarked(l)).map((l) => l.date)
  );
  const frozenDates = new Set(freezeUsages.map((f) => f.date));

  const startDate = getEffectiveStartDate(habit, logs);
  const referenceDate = getHabitReferenceDate(habit, logs);

  let maxStreak = 0;
  let currentRun = 0;
  const cursor = parse(startDate, 'yyyy-MM-dd', new Date());

  while (true) {
    const cursorStr = format(cursor, 'yyyy-MM-dd');
    if (cursorStr > endDate) break;
    if (isHabitDue(habit, cursorStr, logs, referenceDate, startDate)) {
      if (completedDates.has(cursorStr) || (currentRun > 0 && frozenDates.has(cursorStr))) {
        currentRun++;
        if (currentRun > maxStreak) maxStreak = currentRun;
      } else if (!partialDates.has(cursorStr)) {
        currentRun = 0;
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return maxStreak;
};

/**
 * Рассчитывает overall (activity) streak — последовательность дней с активностью.
 *
 * Активный день = хотя бы одна due-привычка закрыта completion log'ом ИЛИ день
 * покрыт freeze. Дни без due-привычек (например все привычки на будни, а сейчас
 * выходной) НЕ считаются активными и НЕ ломают стрик (нейтральные — счётчик
 * замирает).
 *
 * Логика: идём назад от endDate, на каждом дне:
 * - если день покрыт freeze → активный, streak++
 * - иначе если есть due-привычки и хотя бы одна закрыта → активный, streak++
 * - иначе если есть due-привычки и ни одна не закрыта → streak обрывается
 * - иначе (нет due-привычек) → нейтрально, не наращиваем но и не ломаем
 *
 * С `lenientToday: true` первая итерация (endDate) с active due, но без
 * completion и freeze, не обрывает стрик — для UI «текущего стрика».
 */
export const calculateOverallStreak = (
  habits: StreakHabit[],
  logs: StreakHabitLog[],
  freezeUsages: StreakFreezeUsage[],
  endDate: string,
  options: StreakOptions = {}
): number => {
  // Overall streak считаем по ВСЕМ habits юзера, включая удалённые: удаление
  // не меняет прошлые дни ни в плюс, ни в минус (см. habitExistsOn).
  if (habits.length === 0) return 0;
  const { maxDays = 365, lenientToday = false } = options;

  const completedDates = new Set(logs.filter(isMarked).map((l) => l.date));
  const frozenDates = new Set(freezeUsages.map((f) => f.date));

  // Precompute effective start dates для каждой привычки. Если у привычки
  // есть backdated completion до дня создания, эффективное начало смещается
  // назад — иначе overall streak не учтёт backdated дни.
  const startDates = new Map(
    habits.map((h) => [h.id, getEffectiveStartDate(h, logs)] as const)
  );
  const earliestStart = habits.reduce(
    (min, h) => {
      const d = startDates.get(h.id)!;
      return d < min ? d : min;
    },
    endDate
  );

  // Precompute reference dates для каждой привычки — не пересчитываем на
  // каждой итерации loop'а.
  const referenceDates = new Map(
    habits.map((h) => [h.id, getHabitReferenceDate(h, logs)] as const)
  );

  let streak = 0;
  let cursor = endDate;

  for (let i = 0; i < maxDays; i++) {
    if (cursor < earliestStart) break;

    if (frozenDates.has(cursor)) {
      streak++;
    } else {
      // Due — привычки, которые в этот день были в списке (удалённые — до дня
      // удаления). Любая отметка дня, в том числе удалённой привычки, делает
      // день активным.
      const anyDue = habits.some(
        (h) =>
          habitExistsOn(h, cursor) &&
          isHabitDue(h, cursor, logs, referenceDates.get(h.id), startDates.get(h.id))
      );
      if (completedDates.has(cursor)) {
        streak++;
      } else if (!anyDue) {
        // Нейтральный день: due нет, счётчик замирает.
      } else if (lenientToday && i === 0) {
        // Open period: пропускаем endDate без обрыва. Применимо только к
        // UI «текущего стрика»; для milestone/earn-freeze/triggers
        // вызывать со строгим (lenientToday=false).
      } else {
        break;
      }
    }

    cursor = format(subDays(parse(cursor, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd');
  }

  return streak;
};

/**
 * Проверяет был ли день perfect (все due-привычки этого дня completed,
 * не frozen — freeze НЕ считается perfect).
 */
export const isPerfectDay = (
  habits: StreakHabit[],
  logs: StreakHabitLog[],
  dateStr: string
): boolean => {
  const dueHabits = habits.filter((h) => habitExistsOn(h, dateStr) && isHabitDue(h, dateStr, logs));
  if (dueHabits.length === 0) return false;

  const completedSet = new Set(
    logs.filter((l) => l.date === dateStr && l.completed).map((l) => l.habitId)
  );
  return dueHabits.every((h) => completedSet.has(h.id));
};

/**
 * Считает количество дней подряд назад от yesterdayDate, где были due-привычки,
 * но нет ни одной отметки (любой привычки, в том числе удалённой) и день не
 * покрыт freeze — то есть дней, которые обрывают overall streak. Останавливается
 * на первом дне с отметкой / freeze / без due-привычек (нейтральный день не
 * считается missed, иначе счётчик завышается).
 *
 * Используется для определения bucket'а (missed_1/3/few/week/long).
 *
 * @returns Число missed дней подряд (0 если вчера была активность или freeze).
 */
export const countConsecutiveMissedDays = (
  habits: StreakHabit[],
  logs: StreakHabitLog[],
  freezeUsages: StreakFreezeUsage[],
  todayDate: string,
  maxDays: number = 60
): number => {
  const completedDates = new Set(logs.filter(isMarked).map((l) => l.date));
  const frozenDates = new Set(freezeUsages.map((f) => f.date));

  let missed = 0;
  let cursor = format(subDays(parse(todayDate, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd');

  for (let i = 0; i < maxDays; i++) {
    if (frozenDates.has(cursor)) break;

    // Любая отметка дня (в том числе удалённой привычки) делает его активным —
    // как в calculateOverallStreak.
    if (completedDates.has(cursor)) break;
    // Нейтральный день (нет due) — останавливаемся.
    if (!habits.some((h) => habitExistsOn(h, cursor) && isHabitDue(h, cursor, logs))) break;

    missed++;
    cursor = format(subDays(parse(cursor, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd');
  }

  return missed;
};

/**
 * Считает сколько дней подряд (включая сегодня) конкретная привычка не выполнена
 * на due-днях. Используется для habit_missed_1_day / habit_missed_N_days
 * детекции в per-habit reminder'е.
 *
 * @returns 0 если на последнем due-дне привычка выполнена; иначе количество
 * подряд пропущенных due-дней (минимум 1).
 */
export const countHabitConsecutiveMissedDueDays = (
  habit: StreakHabit,
  logs: StreakHabitLog[],
  todayDate: string,
  maxDays: number = 60
): number => {
  if (!habit.isActive) return 0;

  // День с частью отметок — не пропуск.
  const completedDates = new Set(
    logs.filter((l) => l.habitId === habit.id && isMarked(l)).map((l) => l.date)
  );
  const startDate = getEffectiveStartDate(habit, logs);

  let missed = 0;
  let cursor = todayDate;

  for (let i = 0; i < maxDays; i++) {
    if (cursor < startDate) break;

    if (isHabitDue(habit, cursor, logs, undefined, startDate)) {
      if (completedDates.has(cursor)) break;
      missed++;
    }
    cursor = format(subDays(parse(cursor, 'yyyy-MM-dd', new Date()), 1), 'yyyy-MM-dd');
  }

  return missed;
};

/**
 * Нужно ли применять freeze в утреннем cron'е: вчера были due-привычки, но нет
 * ни одной отметки (любой привычки, в том числе удалённой) и нет freeze.
 */
export const shouldAutoApplyFreeze = (
  habits: StreakHabit[],
  logs: StreakHabitLog[],
  freezeUsages: StreakFreezeUsage[],
  todayDate: string
): boolean => {
  const yesterday = format(
    subDays(parse(todayDate, 'yyyy-MM-dd', new Date()), 1),
    'yyyy-MM-dd'
  );
  const dueYesterday = habits.filter((h) => habitExistsOn(h, yesterday) && isHabitDue(h, yesterday, logs));
  if (dueYesterday.length === 0) return false;

  const frozenDates = new Set(freezeUsages.map((f) => f.date));
  if (frozenDates.has(yesterday)) return false;

  // Отметка любой привычки, в том числе удалённой, уже держит стрик за этот
  // день (см. calculateOverallStreak) — заморозка не нужна.
  return !logs.some((l) => l.date === yesterday && isMarked(l));
};

/**
 * Проверяет: если сегодня все due-привычки будут выполнены, получится ли
 * perfect-неделя (7 perfect days подряд, включая сегодня)?
 *
 * За последние 6 дней (yesterday до 6-days-ago) должны быть все perfect.
 * Freeze дни НЕ считаются perfect, потому что freeze != completion.
 *
 * @returns true если включение сегодня в perfect-streak даст ровно 7 дней.
 */
export const isPerfectWeekAhead = (
  habits: StreakHabit[],
  logs: StreakHabitLog[],
  todayDate: string
): boolean => {
  // Сегодня ещё должно быть not-yet-perfect (если уже perfect — overlay не нужен).
  const todayDue = habits.filter((h) => habitExistsOn(h, todayDate) && isHabitDue(h, todayDate, logs));
  if (todayDue.length === 0) return false; // нет due сегодня — не получится 7-day perfect

  const todayCompletedSet = new Set(
    logs.filter((l) => l.date === todayDate && l.completed).map((l) => l.habitId)
  );
  const todayAlreadyPerfect = todayDue.every((h) => todayCompletedSet.has(h.id));
  if (todayAlreadyPerfect) return false; // уже perfect, overlay смысла нет

  // Прошлые 6 дней должны быть либо perfect, либо нейтральные (без due).
  // Чтобы получился 7-day streak — хотя бы один из 6 предыдущих perfect + 5+ перфектов или нейтралов в сумме.
  // Простой строгий вариант: все 6 предыдущих дней либо perfect либо без due, и есть как минимум 6 due-дней
  // в 7-day окне (включая сегодня). Это сложно — упростим: 6 предыдущих должны быть perfect-если-имели-due.
  for (let i = 1; i <= 6; i++) {
    const dateStr = format(subDays(parse(todayDate, 'yyyy-MM-dd', new Date()), i), 'yyyy-MM-dd');
    const dueOnDate = habits.filter((h) => habitExistsOn(h, dateStr) && isHabitDue(h, dateStr, logs));
    if (dueOnDate.length === 0) continue; // нейтральный — пропускаем
    const perfect = isPerfectDay(habits, logs, dateStr);
    if (!perfect) return false;
  }

  return true;
};

/**
 * Близок ли стрик к milestone'у. Возвращает milestone-значение если current+1
 * совпадает с одним из milestone'ов, иначе null.
 *
 * @param current Текущее значение стрика (на конец вчера).
 * @param milestones Список milestone-значений (например [3, 5, 10, 15, 30]).
 */
export const findNearMilestone = (current: number, milestones: number[]): number | null => {
  const next = current + 1;
  return milestones.includes(next) ? next : null;
};
