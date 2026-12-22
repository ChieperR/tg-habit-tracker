import { inspect } from 'node:util';
import { BotError, GrammyError, HttpError } from 'grammy';
import { describe, expect, it } from 'vitest';
import type { BotContext } from '../types/index.js';
import { describeError } from './log.js';

const TOKEN = '123456789:AAFakeTokenFakeTokenFakeTokenFake00';
const url = (path: string): string => `https://api.telegram.org/${path}`;

describe('describeError', () => {
  it('сетевая ошибка: причина видна, токена и адреса нет', () => {
    const fetchError = new Error(`request to ${url(`bot${TOKEN}/sendMessage`)} failed, reason: getaddrinfo EAI_AGAIN`);
    const text = describeError(new HttpError("Network request for 'sendMessage' failed!", fetchError));
    expect(text).toContain("Network request for 'sendMessage' failed!");
    expect(text).toContain('getaddrinfo EAI_AGAIN');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('/bot');
  });

  it('адрес файла с токеном скрыт', () => {
    expect(describeError(new Error(`Download failed: ${url(`file/bot${TOKEN}/photos/1.jpg`)}`))).not.toContain(TOKEN);
  });

  it('BotError: печатается вложенная ошибка, контекста нет', () => {
    const ctx = { api: { token: TOKEN }, update: { message: { text: 'личное' } } } as unknown as BotContext;
    const error = new BotError(new Error('сломалось'), ctx);
    expect(inspect(error)).toContain(TOKEN);
    expect(describeError(error)).toContain('сломалось');
    expect(describeError(error)).not.toContain(TOKEN);
    expect(describeError(error)).not.toContain('личное');
  });

  it('GrammyError: код и описание есть, текста сообщения юзера нет', () => {
    const text = describeError(
      new GrammyError(
        "Call to 'sendMessage' failed!",
        { ok: false, error_code: 400, description: "Bad Request: can't parse entities" },
        'sendMessage',
        { chat_id: 1, text: 'личное' }
      )
    );
    expect(text).toContain("400: Bad Request: can't parse entities");
    expect(text).not.toContain('личное');
  });

  it('токен без адреса и вложенная cause тоже скрыты', () => {
    expect(describeError(new Error('x', { cause: new Error(`token ${TOKEN}`) }))).toContain('<токен>');
    expect(describeError(`bot${TOKEN}`)).not.toContain(TOKEN);
  });
});
