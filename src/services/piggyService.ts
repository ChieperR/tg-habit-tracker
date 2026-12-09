/**
 * Копилка: награда в рублях за выполненный день привычки и «Забрал».
 * Перевод денег юзер делает сам — здесь только счёт.
 * @module services/piggyService
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../db/index.js';

type Tx = Prisma.TransactionClient;

/**
 * Приводит начисление за день привычки к состоянию дня: выполнен — награда
 * лежит в копилке, не выполнен — её нет. Сумма берётся из награды привычки
 * на момент выполнения, потом не меняется.
 */
export const syncHabitReward = async (
  tx: Tx,
  habitId: number,
  date: string,
  completed: boolean
): Promise<number> => {
  if (!completed) {
    await tx.piggyEntry.deleteMany({ where: { habitId, date } });
    return 0;
  }
  const habit = await tx.habit.findUnique({
    where: { id: habitId },
    select: { reward: true, userId: true },
  });
  if (!habit?.reward || habit.reward <= 0) return 0;
  const existing = await tx.piggyEntry.findUnique({ where: { habitId_date: { habitId, date } } });
  if (existing) return 0;
  await tx.piggyEntry.create({
    data: { userId: habit.userId, habitId, date, amount: habit.reward },
  });
  return habit.reward;
};

/** Сколько сейчас в копилке */
export const getPiggyBalance = async (userId: number): Promise<number> => {
  const agg = await prisma.piggyEntry.aggregate({ where: { userId }, _sum: { amount: true } });
  return agg._sum.amount ?? 0;
};

/** «Забрал»: списывает сумму (не больше, чем лежит) */
export const withdrawPiggy = async (userId: number, amount: number): Promise<{ taken: number; left: number }> =>
  prisma.$transaction(async (tx) => {
    const agg = await tx.piggyEntry.aggregate({ where: { userId }, _sum: { amount: true } });
    const balance = agg._sum.amount ?? 0;
    const taken = Math.min(Math.max(Math.floor(amount), 0), balance);
    if (taken > 0) await tx.piggyEntry.create({ data: { userId, amount: -taken } });
    return { taken, left: balance - taken };
  });

/** Цель копилки; null — убрать цель */
export const setPiggyGoal = async (
  userId: number,
  goal: { name: string; amount: number } | null
): Promise<void> => {
  await prisma.user.update({
    where: { id: userId },
    data: { piggyGoalName: goal?.name ?? null, piggyGoalAmount: goal?.amount ?? null },
  });
};

/** Награда привычки за выполненный день; null — без награды */
export const setHabitReward = async (habitId: number, reward: number | null): Promise<void> => {
  await prisma.habit.update({ where: { id: habitId }, data: { reward } });
};
