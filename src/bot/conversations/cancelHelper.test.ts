import { describe, it, expect } from 'vitest';
import type { Context } from 'grammy';
import { closeCancelledPrompt } from './cancelHelper.js';

const fakeCtx = (deleteFails: boolean): { ctx: Context; calls: string[] } => {
  const calls: string[] = [];
  const ctx = {
    answerCallbackQuery: async (text?: string) => {
      calls.push(`answer:${text}`);
      return true;
    },
    deleteMessage: async () => {
      if (deleteFails) throw new Error("Bad Request: message can't be deleted");
      calls.push('delete');
      return true;
    },
    editMessageReplyMarkup: async () => {
      calls.push('removeKeyboard');
      return true;
    },
  } as unknown as Context;
  return { ctx, calls };
};

describe('closeCancelledPrompt', () => {
  it('тост и удаление сообщения с вопросом', async () => {
    const { ctx, calls } = fakeCtx(false);
    await closeCancelledPrompt(ctx);
    expect(calls).toEqual(['answer:❌ Отменено', 'delete']);
  });

  it('сообщение не удалить (старше 48 часов) — снимает кнопку', async () => {
    const { ctx, calls } = fakeCtx(true);
    await closeCancelledPrompt(ctx);
    expect(calls).toEqual(['answer:❌ Отменено', 'removeKeyboard']);
  });
});
