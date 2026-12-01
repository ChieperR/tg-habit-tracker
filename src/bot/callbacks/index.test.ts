import { describe, it, expect } from 'vitest';
import type { BotContext } from '../../types/index.js';
import { handleCallback } from './index.js';

describe('handleCallback: «❌ Отмена» без живого диалога (бот перезапускался)', () => {
  it('отвечает тостом и убирает сообщение с вопросом, а не молчит', async () => {
    const calls: string[] = [];
    const ctx = {
      callbackQuery: { data: 'cancel_conv' },
      answerCallbackQuery: async (text?: string) => {
        calls.push(`answer:${text}`);
        return true;
      },
      deleteMessage: async () => {
        calls.push('delete');
        return true;
      },
    } as unknown as BotContext;
    await handleCallback(ctx);
    expect(calls).toEqual(['answer:❌ Отменено', 'delete']);
  });
});
