/**
 * Запись ошибок в журнал без секретов.
 * @module utils/log
 */

import { BotError, HttpError } from 'grammy';

/** Адрес запроса к Bot API: токен бота — часть пути. */
const TELEGRAM_URL = /https?:\/\/api\.telegram\.org\/\S*/g;
const BOT_TOKEN = /\d{6,}:[A-Za-z0-9_-]{30,}/g;

/**
 * Убирает из текста адреса запросов к Telegram и токены.
 * @param text - Любой текст для журнала
 */
export const hideSecrets = (text: string): string =>
  text.replace(TELEGRAM_URL, 'api.telegram.org/…').replace(BOT_TOKEN, '<токен>');

/**
 * Ошибка строкой: стек и причина. Сам объект печатать нельзя — grammY кладёт в
 * него контекст обновления, содержимое запроса и адрес с токеном.
 * @param error - Что угодно из catch
 */
export const describeError = (error: unknown): string => {
  if (error instanceof BotError) return describeError(error.error);
  if (!(error instanceof Error)) return hideSecrets(String(error));
  const cause = error instanceof HttpError ? error.error : error.cause;
  const own = hideSecrets(error.stack ?? String(error));
  return cause === undefined ? own : `${own}\nпричина: ${describeError(cause)}`;
};

/**
 * console.error для ошибок: только через эту функцию, не объектом.
 * @param label - Где случилось
 * @param error - Ошибка из catch
 */
export const logError = (label: string, error: unknown): void => {
  console.error(label, describeError(error));
};
