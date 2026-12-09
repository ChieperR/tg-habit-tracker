import { describe, it, expect } from 'vitest';
import { groupNights, asleepInTime } from './sleepService.js';

const MSK = 180;
const at = (iso: string): Date => new Date(iso);
const s = (start: string, end: string, asleep = start) => ({ start: at(start), end: at(end), asleep: at(asleep) });

describe('groupNights', () => {
  it('ночь после полуночи относится к вечеру, когда лёг', () => {
    // 10.12 00:20 МСК = 09.12 21:20 UTC
    const nights = groupNights([s('2026-12-09T21:20:00Z', '2026-12-10T05:00:00Z')], MSK);
    expect(nights).toEqual([{ date: '2026-12-09', asleepAt: at('2026-12-09T21:20:00Z') }]);
  });

  it('проснулся среди ночи – один сон, уснул по первой сессии', () => {
    const nights = groupNights(
      [s('2026-12-09T21:00:00Z', '2026-12-10T00:00:00Z'), s('2026-12-10T00:40:00Z', '2026-12-10T05:00:00Z')],
      MSK
    );
    expect(nights).toHaveLength(1);
    expect(nights[0]?.asleepAt).toEqual(at('2026-12-09T21:00:00Z'));
  });

  it('дневной сон не перебивает ночной', () => {
    const nights = groupNights(
      [s('2026-12-09T12:00:00Z', '2026-12-09T12:40:00Z'), s('2026-12-09T22:00:00Z', '2026-12-10T05:00:00Z')],
      MSK
    );
    expect(nights).toEqual([{ date: '2026-12-09', asleepAt: at('2026-12-09T22:00:00Z') }]);
  });

  it('перекрытые сессии: уснул – самая ранняя фаза сна', () => {
    const nights = groupNights(
      [
        s('2026-12-09T19:30:00Z', '2026-12-10T04:00:00Z', '2026-12-09T20:45:00Z'),
        s('2026-12-09T20:05:00Z', '2026-12-10T03:00:00Z', '2026-12-09T20:10:00Z'),
      ],
      MSK
    );
    expect(nights[0]?.asleepAt).toEqual(at('2026-12-09T20:10:00Z'));
  });

  it('уснул = первая фаза сна, а не начало записи', () => {
    const nights = groupNights([s('2026-12-09T21:00:00Z', '2026-12-10T05:00:00Z', '2026-12-09T21:40:00Z')], MSK);
    expect(nights[0]?.asleepAt).toEqual(at('2026-12-09T21:40:00Z'));
  });
});

describe('asleepInTime', () => {
  const night = (asleepUtc: string) => ({ date: '2026-12-09', asleepAt: at(asleepUtc) });
  it('порог 00:30 – следующий день', () => {
    expect(asleepInTime(night('2026-12-09T21:30:00Z'), '00:30', MSK)).toBe(true); // 00:30
    expect(asleepInTime(night('2026-12-09T21:31:00Z'), '00:30', MSK)).toBe(false); // 00:31
    expect(asleepInTime(night('2026-12-09T20:00:00Z'), '00:30', MSK)).toBe(true); // 23:00
  });
  it('порог 23:30 – тот же вечер', () => {
    expect(asleepInTime(night('2026-12-09T20:20:00Z'), '23:30', MSK)).toBe(true); // 23:20
    expect(asleepInTime(night('2026-12-09T20:45:00Z'), '23:30', MSK)).toBe(false); // 23:45
  });
});
