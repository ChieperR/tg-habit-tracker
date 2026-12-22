import cron from 'node-cron';
import { Bot } from 'grammy';
import { BotContext } from '../types/index.js';
import { checkAndSendReminders, checkAndSendHabitReminders, resetBlockedTracking, autoApplyFreezesForMissedDays } from '../services/reminderService.js';
import { takeDailySnapshot, getDailyReport } from '../services/analyticsService.js';
import { sendAdminMessage } from '../services/feedbackTransport.js';
import { logError } from '../utils/log.js';

/**
 * Планировщик задач для отправки напоминаний и аналитики
 * @module scheduler/cron
 */

let isRunning = false;

/**
 * node-cron опрашивает часы раз в секунду и без этого флага запускает задачу,
 * только если опрос попал ровно в нужную секунду. Опрос понемногу запаздывает,
 * и изредка секунда :00 проскакивает — тогда пропадает весь запуск.
 */
const CRON_OPTIONS = { recoverMissedExecutions: true };

/**
 * С recoverMissedExecutions node-cron 3.0.3 иногда запускает задачу второй раз через секунду:
 * следующий опрос перепроверяет прошлую секунду, а время последнего запуска хранится
 * без миллисекунд, и прошлая секунда выглядит несработавшей. Задачи здесь не чаще
 * раза в минуту, поэтому повтор в ту же минуту отбрасывается.
 */
const oncePerMinute = (task: () => Promise<void>): (() => Promise<void>) => {
  let lastMinute: number | null = null;
  return async (): Promise<void> => {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute === lastMinute) return;
    lastMinute = minute;
    await task();
  };
};

const scheduleTask = (expression: string, task: () => Promise<void>): void => {
  cron.schedule(expression, oncePerMinute(task), CRON_OPTIONS);
};

/**
 * Форматирует ежедневный отчёт для отправки администратору
 */
const formatDailyReportMessage = (report: Awaited<ReturnType<typeof getDailyReport>>): string => {
  return [
    `📅 *Ежедневный отчёт* — ${report.date}`,
    ``,
    `• DAU: *${report.dau}*`,
    `• Новых юзеров: *${report.newUsers}*`,
    `• Всего юзеров: *${report.totalUsers}*`,
    `• Check-in'ов: *${report.totalCheckins}*`,
    `• D7 Retention: *${report.retentionD7}%*`,
  ].join('\n');
};

/**
 * Запускает планировщик напоминаний
 * @param bot - Инстанс бота
 * @description Проверяет каждую минуту, нужно ли отправить напоминания.
 * Mutex-флаг предотвращает параллельный запуск при длительной обработке.
 */
export const startScheduler = (bot: Bot<BotContext>): void => {
  scheduleTask('* * * * *', async () => {
    if (isRunning) return;
    isRunning = true;

    try {
      resetBlockedTracking();
      await checkAndSendReminders(bot, 'morning');
      await checkAndSendReminders(bot, 'evening');
      await checkAndSendHabitReminders(bot);
    } catch (error) {
      logError('Ошибка в планировщике напоминаний:', error);
    } finally {
      isRunning = false;
    }
  });

  // Ежедневный снапшот аналитики в 00:05 UTC
  scheduleTask('5 0 * * *', async () => {
    try {
      await takeDailySnapshot();
      const report = await getDailyReport();
      const message = formatDailyReportMessage(report);
      await sendAdminMessage(message, { parse_mode: 'Markdown' });
    } catch (error) {
      logError('[analytics] Ошибка ежедневного снапшота:', error);
    }
  });

  // Авто-применение freeze для всех юзеров с пропущенным вчерашним днём.
  // Запускается раз в час — таким образом покрывает все часовые пояса
  // (freeze применяется в UTC-час когда у юзера наступило новое утро).
  // Идемпотентно благодаря unique constraint [userId, date] на FreezeUsage.
  scheduleTask('0 * * * *', async () => {
    try {
      await autoApplyFreezesForMissedDays();
    } catch (error) {
      logError('[freeze-cron] Ошибка авто-применения freeze:', error);
    }
  });

  console.log('⏰ Планировщик напоминаний запущен');
};

/**
 * Останавливает все запланированные задачи
 */
export const stopScheduler = (): void => {
  cron.getTasks().forEach((task) => task.stop());
  console.log('⏰ Планировщик остановлен');
};
