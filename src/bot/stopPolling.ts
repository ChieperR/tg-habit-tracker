/**
 * Остановка приёма обновлений.
 * @module bot/stopPolling
 */
import type { Update } from 'grammy/types';
import { logError } from '../utils/log.js';

/** То, что нужно от бота для остановки. */
type StoppableBot = {
  stop: () => Promise<void>;
  handleUpdate: (update: Update) => Promise<void>;
};

/** Дольше не ждём: без связи с Telegram остановка иначе не закончится. */
const STOP_TIMEOUT_MS = 20_000;

/**
 * Останавливает ботов и ждёт, пока закончится обработка полученных обновлений.
 * `bot.stop()` сразу сообщает Telegram, что последнее обновление принято, и
 * заново его уже не пришлют: базу можно закрывать только после обработки.
 * Остальные из той же пачки придут заново, поэтому их не начинаем.
 * @param bots - Запущенные боты
 * @param polling - Промис их `bot.start()`: завершается после последнего обработчика
 * @param timeoutMs - Сколько ждать самое большее
 */
export const stopPolling = async (
  bots: StoppableBot[],
  polling: Promise<unknown>,
  timeoutMs = STOP_TIMEOUT_MS
): Promise<void> => {
  for (const bot of bots) bot.handleUpdate = async (): Promise<void> => undefined;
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
