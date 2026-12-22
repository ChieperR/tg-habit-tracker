/**
 * Настоящий бот без Telegram: запросы к API перехватываются.
 * @module testing/fakeBot
 */
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { createBot } from '../bot/index.js';
import type { BotContext } from '../types/index.js';

/** Выдуманный токен настоящего вида. */
export const FAKE_TOKEN = '123456789:AAFakeTokenFakeTokenFakeTokenFake00';

/** Перехваченный запрос к Telegram. */
export type ApiCall = { method: string; payload: Record<string, unknown> };

/** Бот и журнал его запросов. */
export type FakeBot = {
  bot: Bot<BotContext>;
  calls: ApiCall[];
  /** Нажатие кнопки под сообщением */
  press: (updateId: number, data: string, message?: { date?: number; edit_date?: number; text?: string }) => Promise<void>;
};

/**
 * @param telegramId - От чьего имени идут нажатия
 * @param onCall - Может бросить ошибку вместо ответа Telegram
 */
export const createFakeBot = (telegramId: number, onCall?: (call: ApiCall) => void): FakeBot => {
  const bot = createBot(FAKE_TOKEN);
  bot.botInfo = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as typeof bot.botInfo;
  const calls: ApiCall[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    const call: ApiCall = { method, payload: payload as Record<string, unknown> };
    calls.push(call);
    onCall?.(call);
    return { ok: true, result: true } as never;
  });
  const from = { id: telegramId, is_bot: false, first_name: 'T' };
  const chat = { id: telegramId, type: 'private', first_name: 'T' };
  return {
    bot,
    calls,
    press: (updateId, data, message = {}) =>
      bot.handleUpdate({
        update_id: updateId,
        callback_query: {
          id: String(updateId),
          from,
          chat_instance: 'x',
          data,
          message: {
            message_id: 10,
            date: message.date ?? Math.floor(Date.now() / 1000),
            ...(message.edit_date ? { edit_date: message.edit_date } : {}),
            chat,
            text: message.text ?? 'x',
          },
        },
      } as unknown as Update),
  };
};
