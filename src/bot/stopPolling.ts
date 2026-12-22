/**
 * Остановка приёма обновлений.
 * @module bot/stopPolling
 */
import { logError } from '../utils/log.js';

/** Дольше не ждём: без связи с Telegram остановка иначе не закончится. */
const STOP_TIMEOUT_MS = 20_000;

/**
 * Останавливает ботов и ждёт, пока закончится обработка полученных обновлений.
 * `bot.stop()` сразу сообщает Telegram, что последнее обновление принято, и
 * заново его уже не пришлют: базу можно закрывать только после обработки.
 * @param bots - Запущенные боты
 * @param polling - Промис их `bot.start()`: завершается после последнего обработчика
 * @param timeoutMs - Сколько ждать самое большее
 */
export const stopPolling = async (
  bots: { stop: () => Promise<void> }[],
  polling: Promise<unknown>,
  timeoutMs = STOP_TIMEOUT_MS
): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  const finished = Promise.allSettled([polling, ...bots.map((bot) => bot.stop())]).then((results) => {
    for (const r of results) if (r.status === 'rejected') logError('Сбой при остановке бота:', r.reason);
  });
  await Promise.race([finished, timeout]);
  clearTimeout(timer);
};
