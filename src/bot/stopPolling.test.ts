import { Bot } from 'grammy';
import { describe, expect, it, vi } from 'vitest';
import { FAKE_TOKEN } from '../testing/fakeBot.js';
import { stopPolling } from './stopPolling.js';

describe('остановка бота', () => {
  it('ждёт конца обработки нажатия, о приёме которого Telegram уже знает', async () => {
    const bot = new Bot(FAKE_TOKEN);
    bot.botInfo = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as typeof bot.botInfo;
    const confirmed: number[] = [];
    let polls = 0;
    bot.api.config.use(async (_prev, method, payload) => {
      if (method !== 'getUpdates') return { ok: true, result: true } as never;
      const { offset, limit } = payload as { offset?: number; limit?: number };
      if (limit === 1 && offset) confirmed.push(offset);
      const result = polls++ === 0 ? [{ update_id: 500, message: { message_id: 1, date: 0, chat: { id: 1, type: 'private' }, text: 'x' } }] : [];
      return { ok: true, result } as never;
    });
    let release = (): void => undefined;
    let saved = false;
    const started = new Promise<void>((resolveStarted) => {
      bot.on('message', async () => {
        resolveStarted();
        await new Promise<void>((resolve) => { release = resolve; });
        saved = true;
      });
    });
    const polling = bot.start();
    await started;

    let stopped = false;
    const stopping = stopPolling([bot], polling).then(() => { stopped = true; });
    await vi.waitFor(() => expect(confirmed).toEqual([501]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopped).toBe(false);

    release();
    await stopping;
    expect(saved).toBe(true);
  });

  it('без связи с Telegram не ждёт вечно', async () => {
    const never = new Promise<void>(() => undefined);
    await stopPolling([{ stop: () => never }], never, 10);
  });

  it('сбой подтверждения не мешает дождаться обработки', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let done = false;
    const polling = new Promise<void>((resolve) => setTimeout(() => { done = true; resolve(); }, 20));
    await stopPolling([{ stop: () => Promise.reject(new Error('EAI_AGAIN')) }], polling);
    expect(done).toBe(true);
    expect(error).toHaveBeenCalledOnce();
  });
});
