import { describe, it, expect, vi } from 'vitest';
import { parseAmount, parseGoal } from './piggy.js';

vi.mock('../../db/index.js', () => ({ prisma: {} }));


describe('parseAmount', () => {
  it('числа, пробелы, «к», рубли', () => {
    expect(parseAmount('1500')).toBe(1500);
    expect(parseAmount('15 000 ₽')).toBe(15000);
    expect(parseAmount('15к')).toBe(15000);
    expect(parseAmount('2,5к')).toBe(2500);
    expect(parseAmount('400р')).toBe(400);
  });
  it('мусор и ноль – null', () => {
    expect(parseAmount('много')).toBeNull();
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
  });
});

describe('parseGoal', () => {
  it('название и цена в конце', () => {
    expect(parseGoal('Наушники 15000')).toEqual({ name: 'Наушники', amount: 15000 });
    expect(parseGoal('AirPods Pro 2 – 25 000 ₽')).toEqual({ name: 'AirPods Pro 2', amount: 25000 });
    expect(parseGoal('Кроссовки: 12к')).toEqual({ name: 'Кроссовки', amount: 12000 });
  });
  it('без цены или без названия – null', () => {
    expect(parseGoal('Наушники')).toBeNull();
    expect(parseGoal('15000')).toBeNull();
  });
});
