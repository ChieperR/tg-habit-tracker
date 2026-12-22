/**
 * Настоящая SQLite во временном файле для тестов, где важны транзакции и
 * уникальные индексы. Импортировать раньше модулей, которые тянут `db/index`.
 * @module testing/testDb
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'habit-test-'));
process.env.DATABASE_URL = `file:${join(dir, 'test.db')}`;
execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate'], { stdio: 'pipe' });

/** Удаляет временную базу. */
export const removeTestDb = (): void => rmSync(dir, { recursive: true, force: true });
