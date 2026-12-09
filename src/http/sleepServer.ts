import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Api } from 'grammy';
import { applySleep, findUserBySleepToken, type SleepMark, type SleepSessionInput } from '../services/sleepService.js';
import { getPiggyBalance } from '../services/piggyService.js';
import { prisma } from '../db/index.js';
import { processStreakSideEffects } from '../bot/callbacks/handlers/habitCallbacks.js';
import { createOpenPiggyKeyboard } from '../bot/keyboards/index.js';
import { formatGoalLines } from '../bot/views/piggyViews.js';
import { DEFAULT_TIMEZONE_OFFSET, getTodayDate } from '../utils/date.js';
import { formatRub } from '../utils/format.js';
import { escapeMarkdown } from '../utils/telegram.js';

/**
 * HTTP-приём сна от моста Health Connect: POST /api/habits/sleep
 * `{ token, sessions: [{ start, end, asleep }] }` (ISO-время).
 * @module http/sleepServer
 */

const MAX_BODY = 256 * 1024;
const MAX_SESSIONS = 200;

class HttpError extends Error {
  constructor(readonly code: number) {
    super(`HTTP ${code}`);
  }
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.pause();
        reject(new HttpError(413));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

/** Время только с явным поясом: без него Date читает строку в поясе сервера */
const ISO_WITH_ZONE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/i;
const parseInstant = (v: unknown): Date => (typeof v === 'string' && ISO_WITH_ZONE.test(v) ? new Date(v) : new Date(NaN));

/**
 * Pure: сессии из тела запроса; кривые пропускаются.
 * @param raw - Поле `sessions`
 * @throws HttpError 413, если сессий больше лимита
 */
export const parseSessions = (raw: unknown): SleepSessionInput[] => {
  if (!Array.isArray(raw)) return [];
  if (raw.length > MAX_SESSIONS) throw new HttpError(413);
  const out: SleepSessionInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const start = parseInstant(o.start);
    const end = parseInstant(o.end);
    const asleep = o.asleep ? parseInstant(o.asleep) : start;
    if ([start, end, asleep].some((d) => isNaN(d.getTime()))) continue;
    out.push({ start, end, asleep: asleep < start || asleep > end ? start : asleep });
  }
  return out;
};

const hhmm = (d: Date, offset: number): string => {
  const l = new Date(d.getTime() + offset * 60000);
  return `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`;
};

/** Сообщение юзеру об отметке по сну */
const notify = async (api: Api, user: { id: number; telegramId: bigint }, marks: SleepMark[], offset: number): Promise<void> => {
  const lines: string[] = [];
  let earned = 0;
  for (const m of marks) {
    lines.push(`🌙 Уснул в ${hhmm(m.asleepAt, offset)} – ${m.emoji} ${escapeMarkdown(m.name)}: ${m.completed ? 'выполнено' : 'отмечено'}`);
    earned += m.reward;
  }
  if (earned > 0) {
    const [balance, u] = await Promise.all([
      getPiggyBalance(user.id),
      prisma.user.findUnique({ where: { id: user.id }, select: { piggyGoalName: true, piggyGoalAmount: true } }),
    ]);
    lines.push('', `🐷 +${formatRub(earned)}, в копилке ${formatRub(balance)}`);
    lines.push(...formatGoalLines(balance, u?.piggyGoalName ?? null, u?.piggyGoalAmount ?? null));
  }
  await api.sendMessage(user.telegramId.toString(), lines.join('\n'), {
    parse_mode: 'Markdown',
    reply_markup: earned > 0 ? createOpenPiggyKeyboard() : undefined,
  });
};

/**
 * Поднимает HTTP-приём сна на 127.0.0.1:port (снаружи — через nginx).
 * @param api - API бота для сообщений юзеру
 * @param port - Порт
 */
export const startSleepServer = (api: Api, port: number): Server => {
  const server = createServer(async (req, res) => {
    const send = (code: number, body: object): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST' || !req.url?.startsWith('/api/habits/sleep')) {
      send(404, { ok: false });
      return;
    }
    try {
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400);
      }
      const token = typeof body.token === 'string' ? body.token : '';
      const user = token ? await findUserBySleepToken(token) : null;
      if (!user) {
        send(401, { ok: false, error: 'bad token' });
        return;
      }
      const offset = user.timezoneOffset ?? DEFAULT_TIMEZONE_OFFSET;
      const sessions = parseSessions(body.sessions);
      const marks = await applySleep(user.id, sessions, offset);
      if (marks.length > 0) {
        const full = await prisma.user.findUnique({ where: { id: user.id }, select: { freezeEnabled: true } });
        const today = getTodayDate(offset);
        for (const m of marks) {
          await processStreakSideEffects(api, user.id, user.telegramId, m.habitId, m.date, today, full?.freezeEnabled ?? true, m.completed);
        }
        await notify(api, user, marks, offset).catch((err) => console.error('[sleep] notify failed:', err));
      }
      send(200, { ok: true, sessions: sessions.length, marked: marks.length });
    } catch (err) {
      const code = err instanceof HttpError ? err.code : 500;
      if (code === 500) console.error('[sleep] request failed:', err);
      if (!res.headersSent) {
        res.setHeader('Connection', 'close');
        send(code, { ok: false });
      }
    }
  });
  server.listen(port, '127.0.0.1', () => console.log(`🌙 Приём сна: 127.0.0.1:${port}`));
  return server;
};
