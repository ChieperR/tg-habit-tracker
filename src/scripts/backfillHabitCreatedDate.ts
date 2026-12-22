/**
 * Разовый бэкфилл `Habit.createdDate`: день `createdAt` в часовом поясе юзера.
 * Трогает только пустые значения, повторный запуск ничего не меняет.
 *
 * Запуск: `tsx src/scripts/backfillHabitCreatedDate.ts [--dry-run]`
 *
 * @module scripts/backfillHabitCreatedDate
 */
import { prisma } from '../db/index.js';
import { DEFAULT_TIMEZONE_OFFSET, getLocalDate } from '../utils/date.js';
import { logError } from '../utils/log.js';

const main = async (): Promise<void> => {
  const dryRun = process.argv.includes('--dry-run');
  const habits = await prisma.habit.findMany({
    where: { createdDate: null },
    select: { id: true, createdAt: true, user: { select: { timezoneOffset: true } } },
  });
  if (!dryRun) {
    await prisma.$transaction(
      habits.map((h) =>
        prisma.habit.update({
          where: { id: h.id },
          data: { createdDate: getLocalDate(h.createdAt, h.user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET) },
        })
      )
    );
  }
  console.log(`[backfillHabitCreatedDate] ${dryRun ? 'dry-run, ' : ''}привычек: ${habits.length}`);
};

main()
  .catch((err) => {
    logError('[backfillHabitCreatedDate] ошибка:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
