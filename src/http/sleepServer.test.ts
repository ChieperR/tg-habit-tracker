import { describe, it, expect, vi } from 'vitest';
import { parseSessions } from './sleepServer.js';

vi.mock('../db/index.js', () => ({ prisma: {} }));


describe('parseSessions', () => {
  it('берёт валидные, «уснул» вне сессии – начало', () => {
    const out = parseSessions([
      { start: '2026-12-09T20:00:00Z', end: '2026-12-10T04:00:00Z', asleep: '2026-12-09T20:30:00Z' },
      { start: '2026-12-09T20:00:00Z', end: '2026-12-10T04:00:00Z', asleep: '2026-12-11T00:00:00Z' },
      { start: 'мусор', end: '2026-12-10T04:00:00Z' },
      null,
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]?.asleep.toISOString()).toBe('2026-12-09T20:30:00.000Z');
    expect(out[1]?.asleep.toISOString()).toBe('2026-12-09T20:00:00.000Z');
  });
  it('время без пояса не принимается', () => {
    expect(parseSessions([{ start: '2026-12-09T23:10:00', end: '2026-12-10T07:00:00' }])).toEqual([]);
  });
  it('больше лимита – ошибка, а не обрезка', () => {
    const many = Array.from({ length: 201 }, () => ({ start: '2026-12-09T20:00:00Z', end: '2026-12-10T04:00:00Z' }));
    expect(() => parseSessions(many)).toThrow();
  });
  it('не массив – пусто', () => {
    expect(parseSessions({})).toEqual([]);
  });
});
