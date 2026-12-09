import { CallbackAction } from '../types/index.js';

/**
 * Утилиты для работы с callback data
 * @module utils/callback
 */

/**
 * Сериализует действие в строку callback data
 * @param action - Объект действия
 * @returns Строка для callback_data
 */
export const serializeCallback = (action: CallbackAction): string => {
  switch (action.type) {
    case 'habits_list':
      return 'h:list';
    case 'habit_add':
      return 'h:add';
    case 'habits_day':
      return `h:day:${action.date}`;
    case 'habit_toggle':
      if (action.source === 'evening_reminder') return `h:tog:${action.habitId}:er`;
      if (action.source === 'habit_reminder') return `h:tog:${action.habitId}:hr`;
      if (action.source === 'habit_reminder_undo') return `h:tog:${action.habitId}:hu`;
      if (action.source === 'habit_created') return `h:tog:${action.habitId}:hc`;
      if (action.date) return `h:tog:${action.habitId}:${action.date}`;
      return `h:tog:${action.habitId}`;
    case 'habit_delete':
      return `h:del:${action.habitId}`;
    case 'habit_confirm_delete':
      return `h:cdel:${action.habitId}`;
    case 'habit_graduate':
      return `h:grd:${action.habitId}`;
    case 'habit_confirm_graduate':
      return `h:cgrd:${action.habitId}`;
    case 'habit_details':
      return `h:det:${action.habitId}`;
    case 'habit_rename':
      return `h:ren:${action.habitId}`;
    case 'habit_emoji':
      return `h:emo:${action.habitId}`;
    case 'habit_times':
      return `h:tpd:${action.habitId}`;
    case 'habit_times_set':
      return `h:tpd:${action.habitId}:${action.times}`;
    case 'habit_reward':
      return `h:rwd:${action.habitId}`;
    case 'habit_reward_set':
      return `h:rwd:${action.habitId}:${action.amount}`;
    case 'habit_sleep':
      return `h:slp:${action.habitId}`;
    case 'habit_sleep_set':
      return `h:slp:${action.habitId}:${action.time ? action.time.replace(':', '') : 'off'}`;
    case 'piggy':
      return 'pg';
    case 'piggy_take':
      return action.amount !== undefined ? `pg:t:${action.amount}` : 'pg:t';
    case 'piggy_take_custom':
      return 'pg:tc';
    case 'piggy_goal':
      return 'pg:g';
    case 'habit_reminders':
      return `h:rem:${action.habitId}`;
    case 'habit_reminder_set':
      return `h:rset:${action.habitId}`;
    case 'habit_reminder_add':
      return `h:radd:${action.habitId}`;
    case 'habit_reminder_change':
      return `h:rch:${action.reminderId}`;
    case 'habit_reminder_delete':
      return action.time
        ? `h:rdl:${action.reminderId}:${action.time.replace(':', '')}`
        : `h:rdl:${action.reminderId}`;
    case 'stats':
      return 's:main';
    case 'weekly_show':
      return action.weekStart ? `s:week:${action.weekStart}` : 's:week';
    case 'weekly_prev':
      return `s:week:prev:${action.weekStart}`;
    case 'weekly_next':
      return `s:week:next:${action.weekStart}`;
    case 'settings':
      return 'set:main';
    case 'settings_morning':
      return `set:mor:${action.time}`;
    case 'settings_evening':
      return `set:eve:${action.time}`;
    case 'settings_reminders_toggle':
      return 'set:rem';
    case 'back_to_menu':
      return 'menu';
    case 'save_day':
      return 'save';
    case 'analytics':
      return `an:${action.period}`;
    case 'help':
      return 'help';
    case 'feedback_confirm':
      return 'fb:ok';
    case 'feedback_edit':
      return 'fb:ed';
    case 'feedback_cancel':
      return 'fb:cn';
    case 'feedback_admin_reply':
      return `fb:r:${action.feedbackId}`;
    case 'feedback_admin_seen':
      return `fb:s:${action.feedbackId}`;
    case 'noop':
      return 'noop';
  }
};

/**
 * Десериализует строку callback data в действие
 * @param data - Строка callback_data
 * @returns Объект действия или null если не распознано
 */
export const parseCallback = (data: string): CallbackAction | null => {
  const parts = data.split(':');
  const prefix = parts[0];

  switch (prefix) {
    case 'h': {
      const subAction = parts[1];
      switch (subAction) {
        case 'list':
          return { type: 'habits_list' };
        case 'add':
          return { type: 'habit_add' };
        case 'day': {
          const date = parts[2];
          if (!date) return null;
          return { type: 'habits_day', date };
        }
        case 'tog': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          const extra = parts[3];
          if (extra === 'er') return { type: 'habit_toggle', habitId, source: 'evening_reminder' as const };
          if (extra === 'hr') return { type: 'habit_toggle', habitId, source: 'habit_reminder' as const };
          if (extra === 'hu') return { type: 'habit_toggle', habitId, source: 'habit_reminder_undo' as const };
          if (extra === 'hc') return { type: 'habit_toggle', habitId, source: 'habit_created' as const };
          if (extra?.includes('-')) return { type: 'habit_toggle', habitId, date: extra };
          return { type: 'habit_toggle', habitId };
        }
        case 'del': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_delete', habitId };
        }
        case 'cdel': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_confirm_delete', habitId };
        }
        case 'grd': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_graduate', habitId };
        }
        case 'cgrd': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_confirm_graduate', habitId };
        }
        case 'det': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_details', habitId };
        }
        case 'ren': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_rename', habitId };
        }
        case 'tpd': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          if (parts[3] === undefined) return { type: 'habit_times', habitId };
          const times = parseInt(parts[3], 10);
          if (isNaN(times)) return null;
          return { type: 'habit_times_set', habitId, times };
        }
        case 'rwd': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          if (parts[3] === undefined) return { type: 'habit_reward', habitId };
          const amount = parseInt(parts[3], 10);
          if (isNaN(amount) || amount < 0) return null;
          return { type: 'habit_reward_set', habitId, amount };
        }
        case 'slp': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          const t = parts[3];
          if (t === undefined) return { type: 'habit_sleep', habitId };
          if (t === 'off') return { type: 'habit_sleep_set', habitId, time: null };
          if (!/^\d{4}$/.test(t)) return null;
          return { type: 'habit_sleep_set', habitId, time: `${t.slice(0, 2)}:${t.slice(2)}` };
        }
        case 'emo': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_emoji', habitId };
        }
        case 'rset': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_reminder_set', habitId };
        }
        case 'radd': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_reminder_add', habitId };
        }
        case 'rem':
        // `rrem` — «Убрать напоминание» из сообщений, когда напоминание было одно:
        // теперь открывает список напоминаний привычки.
        case 'rrem': {
          const habitId = parseInt(parts[2] ?? '', 10);
          if (isNaN(habitId)) return null;
          return { type: 'habit_reminders', habitId };
        }
        case 'rch': {
          const reminderId = parseInt(parts[2] ?? '', 10);
          if (isNaN(reminderId)) return null;
          return { type: 'habit_reminder_change', reminderId };
        }
        case 'rdl': {
          const reminderId = parseInt(parts[2] ?? '', 10);
          if (isNaN(reminderId)) return null;
          const hhmm = parts[3];
          return hhmm && /^\d{4}$/.test(hhmm)
            ? { type: 'habit_reminder_delete', reminderId, time: `${hhmm.slice(0, 2)}:${hhmm.slice(2)}` }
            : { type: 'habit_reminder_delete', reminderId };
        }
      }
      break;
    }
    case 's': {
      const sub = parts[1];
      if (sub === 'main') return { type: 'stats' };
      if (sub === 'week') {
        const dir = parts[2];
        const weekStart = parts[3];
        if (dir === 'prev' && weekStart) return { type: 'weekly_prev', weekStart };
        if (dir === 'next' && weekStart) return { type: 'weekly_next', weekStart };
        const weekStartArg = parts[2];
        if (weekStartArg && weekStartArg !== 'prev' && weekStartArg !== 'next') {
          return { type: 'weekly_show', weekStart: weekStartArg };
        }
        return { type: 'weekly_show' };
      }
      break;
    }
    case 'set': {
      const subAction = parts[1];
      switch (subAction) {
        case 'main':
          return { type: 'settings' };
        case 'mor':
          return { type: 'settings_morning', time: parts[2] ?? '08:00' };
        case 'eve':
          return { type: 'settings_evening', time: parts[2] ?? '21:00' };
        case 'rem':
          return { type: 'settings_reminders_toggle' };
      }
      break;
    }
    case 'an': {
      const period = parts[1];
      if (period === '7d' || period === '30d' || period === '90d' || period === 'all') {
        return { type: 'analytics', period };
      }
      return null;
    }
    case 'fb': {
      const sub = parts[1];
      if (sub === 'ok') return { type: 'feedback_confirm' };
      if (sub === 'ed') return { type: 'feedback_edit' };
      if (sub === 'cn') return { type: 'feedback_cancel' };
      if (sub === 'r') {
        const feedbackId = parseInt(parts[2] ?? '', 10);
        if (isNaN(feedbackId)) return null;
        return { type: 'feedback_admin_reply', feedbackId };
      }
      if (sub === 's') {
        const feedbackId = parseInt(parts[2] ?? '', 10);
        if (isNaN(feedbackId)) return null;
        return { type: 'feedback_admin_seen', feedbackId };
      }
      return null;
    }
    case 'pg': {
      const sub = parts[1];
      if (sub === undefined) return { type: 'piggy' };
      if (sub === 'g') return { type: 'piggy_goal' };
      if (sub === 'tc') return { type: 'piggy_take_custom' };
      if (sub === 't') {
        if (parts[2] === undefined) return { type: 'piggy_take' };
        const amount = parseInt(parts[2], 10);
        if (isNaN(amount) || amount <= 0) return null;
        return { type: 'piggy_take', amount };
      }
      return null;
    }
    case 'menu':
      return { type: 'back_to_menu' };
    case 'save':
      return { type: 'save_day' };
    case 'help':
      return { type: 'help' };
    case 'noop':
      return { type: 'noop' };
  }

  return null;
};
