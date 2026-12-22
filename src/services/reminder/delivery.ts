import { GrammyError } from 'grammy';
import { trackEvent } from '../analyticsService.js';
import { hideSecrets } from '../../utils/log.js';

/** Описания ошибок Telegram, при которых не нужно повторять отправку */
const UNDELIVERABLE_ERRORS = [
  'bot was blocked by the user',
  'chat not found',
  'user is deactivated',
  'PEER_ID_INVALID',
  'bot can\'t initiate conversation',
];

/** Множество userId, для которых уже зафиксирован bot_blocked за текущий запуск cron */
const blockedTrackedThisRun = new Set<number>();

/**
 * Сбрасывает дедупликацию bot_blocked (вызывать в начале каждого cron-цикла)
 */
export const resetBlockedTracking = (): void => {
  blockedTrackedThisRun.clear();
};

/**
 * Временный сбой, после которого отправку стоит повторить: сеть или таймаут
 * (grammY кидает `HttpError` или обычный `Error`), ограничение частоты (429) и
 * ошибки на стороне Telegram (5xx). Остальные ответы (`GrammyError`: блок, 400
 * и т.п.) окончательные — повтор ничего не изменит.
 */
export const isTemporaryError = (error: unknown): boolean =>
  !(error instanceof GrammyError) || error.error_code === 429 || error.error_code >= 500;

const TICK_MS = 60_000;
/** Дольше этого между повторами не ждём. */
const MAX_RETRY_DELAY_MS = 15 * TICK_MS;

/** Последняя минута суток: завтра сегодняшнее напоминание уже не отправляется. */
const LAST_MINUTE = 24 * 60 - 1;

type Retry = {
  /** День напоминания (YYYY-MM-DD) в поясе юзера */
  date: string;
  failures: number;
  notBefore: number;
  /** Срок назвал сам Telegram (retry_after): раньше него слать нельзя */
  strict: boolean;
};

/** Отложенные повторы по ключу напоминания. */
const retries = new Map<string, Retry>();

/**
 * Можно ли сейчас отправлять напоминание. Свою паузу между повторами обрываем
 * в последнюю минуту суток и с новым днём, срок от Telegram — никогда.
 * @param key - Ключ напоминания, см. reminderKey
 * @param todayDate - Сегодня (YYYY-MM-DD) в поясе юзера
 * @param nowMinutes - Минут с полуночи в поясе юзера
 */
export const canSendNow = (key: string, todayDate: string, nowMinutes: number): boolean => {
  const retry = retries.get(key);
  if (!retry || retry.notBefore <= Date.now()) return true;
  return !retry.strict && (retry.date !== todayDate || nowMinutes === LAST_MINUTE);
};

/**
 * Откладывает повтор после временного сбоя: на сколько попросил Telegram, а
 * если не просил — 1, 2, 4, 8 и дальше по 15 минут. Число повторов ограничено
 * сутками: с новым днём вчерашнее напоминание уже не отправляется.
 */
export const postponeDelivery = (key: string, todayDate: string, error: unknown): void => {
  const previous = retries.get(key);
  const failures = (previous?.date === todayDate ? previous.failures : 0) + 1;
  const retryAfter = error instanceof GrammyError ? error.parameters.retry_after : undefined;
  // Половина тика запаса: планировщик приходит раз в минуту, а не ровно через минуту после сбоя.
  const delay = retryAfter !== undefined
    ? retryAfter * 1000
    : Math.min(2 ** (failures - 1) * TICK_MS, MAX_RETRY_DELAY_MS) - TICK_MS / 2;
  retries.set(key, { date: todayDate, failures, notBefore: Date.now() + delay, strict: retryAfter !== undefined });
  console.warn(
    `[reminder] Временный сбой, повторю ${key} через ${Math.ceil(delay / 1000)} с: ${hideSecrets((error as Error).message)}`
  );
};

/** Напоминание отправлено или окончательно не доставлено — повтор не нужен. */
export const settleDelivery = (key: string): void => {
  retries.delete(key);
};

/** Ключ напоминания: вид и ID юзера (утро, вечер) или привычки. */
export const reminderKey = (kind: 'morning' | 'evening' | 'habit', id: number): string => `${kind}:${id}`;

/**
 * Проверяет, является ли ошибка Telegram штатной (юзер заблокировал/удалился).
 * Если да — тихо логирует вместо полного стектрейса.
 * Трекает bot_blocked максимум раз за cron-цикл на юзера.
 * @returns true если ошибка штатная (обработана), false если неизвестная
 */
export const handleDeliveryError = (error: unknown, telegramId: bigint, userId?: number): boolean => {
  const desc = hideSecrets((error as { description?: string })?.description ?? '');
  const isUndeliverable = UNDELIVERABLE_ERRORS.some((e) => desc.includes(e));

  if (isUndeliverable) {
    console.log(`[reminder] Юзер ${telegramId} недоступен: ${desc}`);
    if (userId && !blockedTrackedThisRun.has(userId)) {
      blockedTrackedThisRun.add(userId);
      void trackEvent(userId, 'bot_blocked', { reason: desc });
    }
    return true;
  }

  return false;
};
