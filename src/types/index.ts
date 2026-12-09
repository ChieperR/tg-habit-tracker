import { Context, SessionFlavor } from 'grammy';
import { type Conversation, type ConversationFlavor } from '@grammyjs/conversations';

/**
 * Данные сессии пользователя
 * @description Хранит временные данные между запросами
 */
export type SessionData = {
  /** ID пользователя в нашей БД */
  dbUserId?: number;
  /** Ожидаем от пользователя геолокацию или ввод часового пояса */
  awaitingTimezone?: boolean;
};

/** Базовый контекст с сессией */
type BaseContext = Context & SessionFlavor<SessionData>;

/**
 * Контекст бота с поддержкой сессий и диалогов
 * @description Расширенный контекст grammY с нашими данными
 */
export type BotContext = BaseContext & ConversationFlavor<BaseContext>;

/**
 * Тип Conversation для нашего контекста
 */
export type BotConversation = Conversation<BotContext, BotContext>;

/**
 * Тип частоты выполнения привычки
 */
export type FrequencyType = 'daily' | 'interval' | 'weekdays';

/**
 * Тип для создания новой привычки
 */
export type CreateHabitInput = {
  /** Название привычки */
  name: string;
  /** Эмодзи */
  emoji: string;
  /** Тип частоты */
  frequencyType: FrequencyType;
  /** Интервал в днях (для interval) */
  frequencyDays?: number;
  /** Дни недели (для weekdays), например "1,3,5" */
  weekdays?: string;
  /** Сколько раз в день (по умолчанию 1) */
  timesPerDay?: number;
  /** ID пользователя в БД */
  userId: number;
};

/**
 * Привычка с информацией о сегодняшнем выполнении
 */
export type HabitWithTodayStatus = {
  id: number;
  name: string;
  emoji: string;
  frequencyType: FrequencyType;
  frequencyDays: number;
  weekdays: string | null;
  /** Выполнена ли сегодня */
  completedToday: boolean;
  /** Нужно ли выполнять сегодня (по расписанию) */
  isDueToday: boolean;
  /** Сколько раз в день нужно выполнять */
  timesPerDay: number;
  /** Сколько отметок за день уже есть */
  doneCount: number;
  /** Сколько отметок нужно за этот день (у дня с отметками — из лога) */
  targetToday: number;
  /** Времена персональных напоминаний (HH:MM) по возрастанию */
  reminderTimes: string[];
};

/**
 * Статистика привычки
 */
export type HabitStats = {
  /** ID привычки */
  habitId: number;
  /** Название */
  name: string;
  /** Эмодзи */
  emoji: string;
  /** Всего выполнений */
  totalCompleted: number;
  /** Текущий streak (дней подряд) */
  currentStreak: number;
  /** Максимальный streak */
  maxStreak: number;
  /** Процент выполнения за последние 30 дней */
  completionRate: number;
};

/**
 * Итог внедрённой привычки для /stats и поздравления
 */
export type GraduatedHabitStats = {
  name: string;
  emoji: string;
  /** День завершения (YYYY-MM-DD) */
  graduatedDate: string;
  /** Всего выполнений */
  totalCompleted: number;
  /** Лучшая серия за всю историю */
  maxStreak: number;
  /** Дней с начала привычки по день завершения включительно */
  days: number;
};

/**
 * Общая статистика пользователя
 */
export type UserStats = {
  /** Всего привычек */
  totalHabits: number;
  /** Активных привычек */
  activeHabits: number;
  /** Всего выполнений */
  totalCompletions: number;
  /** Текущий общий streak активности (с учётом freeze) */
  overallStreak: number;
  /** Сколько freeze в инвентаре */
  freezeCount: number;
  /** Включены ли заморозки стрика (false = в статистике показываем «выключены») */
  freezeEnabled: boolean;
  /** Готовый текстовый блок «графика активности» */
  activityGraph: string;
  /** Статистика по каждой привычке */
  habitStats: HabitStats[];
  /** Внедрённые привычки, по дню завершения */
  graduatedHabits: GraduatedHabitStats[];
};

/**
 * Настройки пользователя
 */
export type UserSettings = {
  /** Время утреннего напоминания */
  morningTime?: string;
  /** Время вечернего напоминания */
  eveningTime?: string;
  /** Смещение часового пояса в минутах */
  timezoneOffset?: number | null;
  /** Включены ли утренние напоминания */
  morningEnabled?: boolean;
  /** Включены ли вечерние напоминания */
  eveningEnabled?: boolean;
  /** Включены ли заморозки стрика */
  freezeEnabled?: boolean;
};

/**
 * Callback data для inline кнопок
 */
export type CallbackAction =
  | { type: 'habits_list' }
  | { type: 'habits_day'; date: string }
  | { type: 'habit_add' }
  | { type: 'habit_toggle'; habitId: number; date?: string; source?: 'evening_reminder' | 'habit_reminder' | 'habit_reminder_undo' | 'habit_created' }
  | { type: 'habit_delete'; habitId: number }
  | { type: 'habit_confirm_delete'; habitId: number }
  | { type: 'habit_graduate'; habitId: number }
  | { type: 'habit_confirm_graduate'; habitId: number }
  | { type: 'habit_details'; habitId: number }
  | { type: 'habit_rename'; habitId: number }
  | { type: 'habit_emoji'; habitId: number }
  | { type: 'habit_times'; habitId: number }
  | { type: 'habit_times_set'; habitId: number; times: number }
  | { type: 'habit_reward'; habitId: number }
  | { type: 'habit_reward_set'; habitId: number; amount: number }
  | { type: 'habit_sleep'; habitId: number }
  | { type: 'habit_sleep_set'; habitId: number; time: string | null }
  | { type: 'piggy' }
  | { type: 'piggy_take'; amount?: number }
  | { type: 'piggy_take_custom' }
  | { type: 'piggy_goal' }
  | { type: 'stats' }
  | { type: 'weekly_show'; weekStart?: string }
  | { type: 'weekly_prev'; weekStart: string }
  | { type: 'weekly_next'; weekStart: string }
  | { type: 'habit_reminders'; habitId: number }
  | { type: 'habit_reminder_set'; habitId: number }
  | { type: 'habit_reminder_add'; habitId: number }
  | { type: 'habit_reminder_change'; reminderId: number }
  | { type: 'habit_reminder_delete'; reminderId: number; time?: string }
  | { type: 'settings' }
  | { type: 'settings_morning'; time: string }
  | { type: 'settings_evening'; time: string }
  | { type: 'settings_reminders_toggle' }
  | { type: 'analytics'; period: '7d' | '30d' | '90d' | 'all' }
  | { type: 'back_to_menu' }
  | { type: 'save_day' }
  | { type: 'help' }
  | { type: 'feedback_confirm' }
  | { type: 'feedback_edit' }
  | { type: 'feedback_cancel' }
  | { type: 'feedback_admin_reply'; feedbackId: number }
  | { type: 'feedback_admin_seen'; feedbackId: number }
  | { type: 'noop' };
