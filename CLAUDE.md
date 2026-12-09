# CLAUDE.md — Project Guide for Claude Code

> This file is intended for Claude Code and other AI agents working on this codebase.
> Read it before making any changes.

---

## What Is This Project?

**tg-habit-tracker** — Telegram bot for habit tracking with automatic reminders.

Users can create habits with flexible schedules (daily / every N days / specific weekdays), mark them as done via inline buttons, and view statistics (streaks, completion rate, weekly calendar). The bot sends morning and evening reminders at user-configured times, respecting each user's timezone.

**Аудитория (важно для дизайн-решений):** бот развивается сам, по сарафанному радио. Основные пользователи — *незнакомые автору люди*, не близкий круг. Соответственно дизайн-решения должны строиться под массовую (хоть и небольшую) аудиторию: рассматриваются механики типа лиг/leaderboards/XP при условии что они не упираются в Goodhart's Law. НЕ дизайнить под «10-50 знакомых» — это устаревшее предположение.

---

## User-Visible Features Already Implemented

Чек-лист «что уже есть» — чтобы не предлагать переделать существующее.

- **Привычки**: создание (wizard с эмодзи, расписанием), переименование и смена эмодзи в деталях привычки, завершение как внедрённой (`graduated`), мягкое удаление (`isActive=false`)
- **Расписание привычки**: daily / interval (раз в N дней) / weekdays (конкретные дни недели)
- **Отметка выполнения**: inline-кнопка `✅` в `/habits`, в evening reminder (чеклист), в per-habit reminder, через weekly calendar
- **Несколько раз в день**: `Habit.timesPerDay` (1–5), кнопка «🔁 Раз в день» в деталях; каждое нажатие — одна отметка (`markHabit`), прогресс «1/2». Подсчёт: стрик привычки — полный день +1, частичный держит, ноль отметок обрывает; общий стрик, график, неделя (🟢), пропуски и автозаморозка — любая отметка (`isMarked`); % за 30 дней — долей дня; «Всего выполнений» — отметки
- **Копилка** (`/piggy`, `piggyService.ts`): у привычки `Habit.reward` — ₽ за выполненный день; начисление `PiggyEntry` (unique `[habitId, date]`) ставится и снимается вместе с выполнением дня внутри `markHabit` / `setHabitTimesPerDay` (`syncHabitReward`), сумма фиксируется в момент выполнения. «Забрал» — запись с минусом, деньги юзер переводит себе сам. Цель — `User.piggyGoalName/Amount`, полоска прогресса
- **Сон с часов** (`sleepService.ts`, `http/sleepServer.ts`): мост Health Connect шлёт сессии сна на `POST /api/habits/sleep` с токеном из скрытой `/watch` (`User.sleepToken`). Ночь относится к вечеру, когда лёг (начало сна с 12:00 D до 12:00 D+1 → D), сессии с разрывом до часа склеиваются, за ночь берётся самый длинный сон, «уснул» = первая фаза сна. Привычка с `Habit.sleepBefore` отмечается сама, если уснул не позже порога: один раз на ночь (`SleepNight`), только последние 2 дня и не раньше создания привычки; снятую вручную отметку следующий синк не возвращает
- **Backdating отметок до 7 дней** (PR #4) — юзер может отметить за прошлый день через weekly calendar
- **Стрики per-habit** (HabitLog + unique constraint `[habitId, date]`) — отображаются в `/stats`
- **Три типа напоминаний** с РАЗНЫМИ ролями (не путать!):
  - **Morning reminder**: обзор «вот привычки на сегодня», под ним меню (Мои привычки / Стата / Настройки) — **НЕ для отметки**, это просто список
  - **Evening reminder**: checklist с inline-кнопками для каждой привычки — для отметки выполнения
  - **Per-habit reminder**: «⏰ Пришло время X» с одной кнопкой `✅` — для конкретной привычки в её час
- **Персональные напоминания привычки**: до 5 времён в день (`HabitReminder`), экран «⏰ Изменить напоминания» в деталях привычки
- **Глобальное время morning/evening**: конфигурируется в `/settings`
- **Timezone**: автоопределение по геолокации или ручной ввод
- **Weekly calendar**: 7-дневная сетка с эмодзи (🟢 сделано / 🔴 пропущено / 🧊 заморожено через freeze / ⏸️ выходной / ⚪ ещё не наступило), листание по неделям
- **`/feedback`**: юзер может прислать мысль/баг/идею + скриншот, идёт через preview-confirm → попадает админу в админ-бот → админ может ответить через `💬 Ответить` → ответ возвращается юзеру через основной бот
- **Changelog**: система оповещения о новых фичах, есть `/changelog` + автобаннер 3 дня после новой записи
- **Админ-бот** (`@adm_SleekHabitTracker_Bot`): `/admin`, `/analytics`, `/funnel` живут там, не в основном боте

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 22 + TypeScript 5 |
| Telegram API | [grammY](https://grammy.dev) + `@grammyjs/conversations` + `@grammyjs/runner` |
| Database | SQLite via [Prisma ORM](https://www.prisma.io) |
| Scheduler | `node-cron` (every-minute poll for reminders) |
| Date utils | `date-fns` + `date-fns-tz` + `geo-tz` |
| Build | `tsc` (production), `tsx watch` (dev) |

---

## Project Structure

```
src/
├── index.ts                    # Entry point — init DB, bot, scheduler, graceful shutdown
├── bot/
│   ├── index.ts                # Bot factory (createBot), middleware setup, setCommands
│   ├── commands/               # /command handlers (one file per command)
│   │   ├── start.ts            # /start — welcome, timezone setup
│   │   ├── habits.ts           # /habits — list with inline toggles
│   │   ├── stats.ts            # /stats — statistics overview
│   │   ├── settings.ts         # /settings — reminders config
│   │   ├── weekly.ts           # /weekly — weekly calendar view
│   │   ├── help.ts             # /help
│   │   └── daily.ts            # /daily — DEV ONLY: simulate morning reminder
│   ├── conversations/          # Multi-step dialogs (@grammyjs/conversations)
│   │   ├── addHabit.ts         # Add habit wizard (name → emoji → frequency → reminder)
│   │   ├── settings.ts         # Settings wizards (morning time, evening time, timezone, habit reminder)
│   │   └── index.ts            # Re-exports
│   ├── callbacks/
│   │   └── index.ts            # Central callback_query router
│   ├── handlers/
│   │   └── timezoneInput.ts    # Free-text / location handler for timezone setup
│   └── keyboards/
│       └── index.ts            # All inline keyboard builders
├── db/
│   └── index.ts                # Prisma client singleton
├── scheduler/
│   └── cron.ts                 # node-cron task: checks reminders every minute
├── services/
│   ├── userService.ts          # findOrCreateUser, updateSettings
│   ├── habitService.ts         # CRUD for habits, isDueToday logic
│   ├── statsService.ts         # getUserStats, formatStatsMessage, streak calc
│   ├── weeklyService.ts        # Weekly calendar: habit rows with DayState per day
│   ├── analyticsService.ts      # Event tracking, retention, segmentation, funnel, habit health
│   └── reminderService.ts      # checkAndSendReminders (morning/evening/habit)
├── types/
│   └── index.ts                # All shared TS types (BotContext, CallbackAction, etc.)
└── utils/
    ├── date.ts                 # getNowInTimezone, getTodayDate, isHabitDueOnDate, etc.
    ├── callback.ts             # serializeCallback / parseCallback (type-safe JSON in callback_data)
    ├── telegram.ts             # Helpers for safe Telegram API calls
    └── timezoneFromLocation.ts # geo-tz: coords → timezone offset
prisma/
└── schema.prisma               # DB schema (User, Habit, HabitLog)
```

---

## Database Schema (Key Points)

### `User`
- `telegramId: BigInt` — unique Telegram user ID
- `timezoneOffset: Int?` — UTC offset in **minutes** (e.g. `180` = UTC+3). `null` means not configured yet
- `morningTime / eveningTime: String` — format `HH:MM` in user's local time
- `morningEnabled / eveningEnabled: Boolean` — reminder toggles
- `lastMorningReminderDate / lastEveningReminderDate: String?` — `YYYY-MM-DD`, used to avoid duplicate reminders
- `lastSeenChangelog: Int` — ID of the last changelog entry the user has seen (default `0`)

### `Habit`
- `frequencyType: String` — `"daily"` | `"interval"` | `"weekdays"`
- `frequencyDays: Int` — only meaningful for `interval`
- `weekdays: String?` — comma-separated JS `getDay()` values: `0=Sun, 1=Mon, ..., 6=Sat`  
  Example: `"1,3,5"` = Mon, Wed, Fri
- `reminders: HabitReminder[]` — personal reminders, one row per time of day
- `reminderTime` / `lastHabitReminderDate` — не используются (данные перенесены в `HabitReminder`), колонки ждут чистки схемы

### `HabitReminder`
- `time: String` — `HH:MM` in user's local timezone, unique per habit (`[habitId, time]`)
- `lastSentDate: String?` — `YYYY-MM-DD`, dedup per time
- Max `MAX_HABIT_REMINDERS` (5) per habit, `services/reminder/habitReminderSlots.ts`
- `isActive: Boolean` — soft delete pattern
- `graduated: Boolean` — привычка внедрена: `isActive=false`, `deletedDate` = день завершения, дальше считается как удалённая, но в /stats идёт разделом «Внедрённые», в календаре подпись «внедрена»
- `deletedDate: String?` — `YYYY-MM-DD` в TZ юзера, день удаления или внедрения. До этого дня удалённая привычка считается в стриках, пропусках, заморозках и недельном календаре как обычная (`habitExistsOn` в `streak/calculator.ts`), с этого дня — нет. Отметки удалённых привычек засчитываются всегда

### `HabitLog`
- `date: String` — `YYYY-MM-DD`
- `completed: Boolean` — день выполнен полностью (`count >= target`); на него смотрят стрик привычки, perfect day, «все выполнены», опорная дата interval
- `count: Int` — сколько отметок за день; `target: Int` — сколько было нужно в этот день (timesPerDay на момент первой отметки, у сегодняшнего пересчитывается при смене числа раз)
- Unique constraint `[habitId, date]` — one record per habit per day (upsert pattern)

---

## Core Concepts

### Timezone Handling
All user-facing dates/times are computed relative to `user.timezoneOffset` (minutes from UTC).  
Default if not set: `180` (UTC+3, Moscow).  
During `/start`, the bot asks the user to share location or manually enter offset. Location → timezone via `geo-tz`.  
**Always pass `timezoneOffset` to date utils — never use raw `new Date()` for user-facing logic.**

### Habit Due Logic (`isHabitDueOnDate`)
Located in `src/utils/date.ts`. Three cases:
- `daily` → always due
- `interval` → due if `daysDiff % frequencyDays === 0` from reference date
- `weekdays` → due if weekday is in the set

For `interval`, the reference date is the first completion date (or `createdAt` if never completed).

### Callback Data
All `callback_data` values are serialized `CallbackAction` objects (JSON).  
Use `serializeCallback` / `parseCallback` from `src/utils/callback.ts`. **Never construct raw strings.**

```typescript
// Good
serializeCallback({ type: 'habit_toggle', habitId: 42 })

// Bad
`habit_toggle:${habitId}`
```

### Conversations (Multi-step Dialogs)
Uses `@grammyjs/conversations`. All external side-effects (DB calls, etc.) inside a conversation **must** be wrapped in `conversation.external()`.

```typescript
const user = await conversation.external(() => findOrCreateUser(telegramId));
```

### Reminder Flow
`cron.ts` runs every minute (with mutex to prevent overlapping runs) → `reminderService.ts`:

**Global reminders** (`checkAndSendReminders`):
1. Finds all users who have the reminder enabled
2. Checks if current time in user's timezone >= their configured time
3. Checks `lastXxxReminderDate` to avoid duplicates
4. Sends message and updates the date

**Per-habit reminders** (`checkAndSendHabitReminders`):
1. Finds all active habits with at least one `HabitReminder`
2. Picks times that already came today and have `lastSentDate != today` (`pickPendingSlots`)
3. Checks habit is due today and not yet completed
4. Sends one message (even if several times came at once, e.g. after downtime) with a ✅ toggle button
5. Marks all picked times `lastSentDate = today`

---

## Coding Conventions

### TypeScript
- Strict mode enabled (`tsconfig.json`)
- All functions must have explicit return types
- Use `type` over `interface` for aliases; `interface` for extension targets
- No `any` — use proper types or `unknown`

### JSDoc
Every exported function and module gets a JSDoc comment:
```typescript
/**
 * Short description.
 * @param ctx - Context description
 * @returns What it returns
 */
export const myFunction = async (ctx: BotContext): Promise<void> => { ... };
```
Module-level: `@module services/myModule`  
Model fields in schema: use `///` triple-slash comments (Prisma convention)

### File Naming
- `camelCase.ts` for all source files
- One logical unit per file
- Commands → `src/bot/commands/<commandName>.ts`
- New services → `src/services/<name>Service.ts`

### Imports
- Always use `.js` extension in imports (ESM + TypeScript Node16 resolution)
  ```typescript
  import { foo } from './bar.js'; // ✅
  import { foo } from './bar';    // ❌
  ```
- Group imports: external libs → internal modules → types

### Prisma
- Use the singleton from `src/db/index.ts` (`import { prisma } from '../db/index.js'`)
- Never instantiate `new PrismaClient()` elsewhere
- Use `upsert` for HabitLog (unique constraint `[habitId, date]`)

### Error Handling
- Bot handlers: wrap in try/catch, send user-friendly message on error
- Services: let errors bubble up; handle at the bot layer
- Never silently swallow errors

---

## Commands & Features Reference

| Command | Handler | Description |
|---------|---------|-------------|
| `/start` | `commands/start.ts` | Welcome + timezone setup |
| `/habits` | `commands/habits.ts` | Habit list with toggle buttons |
| `/stats` | `commands/stats.ts` | Statistics: streaks, completion % |
| `/settings` | `commands/settings.ts` | Reminder times + timezone |
| `/help` | `commands/help.ts` | Help text |
| `/daily` | `commands/daily.ts` | **DEV ONLY** — simulate morning reminder |
| `/admin` | `commands/admin.ts` | Admin only — bot statistics + segmentation (silently ignores non-admin) |
| `/analytics` | `commands/analytics.ts` | Admin only — detailed analytics with period selector + custom date range |
| `/funnel` | `commands/funnel.ts` | Admin only — activation funnel, habit health, reminder effectiveness, streak breaks |
| `/changelog` | `commands/changelog.ts` | Shows new changelog entries since last seen; not in setMyCommands (discoverable via banner only) |

### Callback Actions (all types in `types/index.ts`)
| Type | Description |
|------|-------------|
| `habit_toggle` | One mark (`markHabit`): list/checklist cycle +1…N→0, `hr` adds, `hu` removes one |
| `habit_times` / `habit_times_set` | «Сколько раз в день» screen / set N |
| `habit_add` | Start add-habit conversation |
| `habit_delete` / `habit_confirm_delete` | Two-step delete |
| `habit_details` | Habit detail view (reminders, name/emoji, graduate, delete) |
| `habit_graduate` / `habit_confirm_graduate` | Two-step «привычка внедрена» |
| `habit_reminders` | Habit reminders screen (`h:rem`; old `h:rrem` buttons open it too) |
| `habit_reminder_set` | Add reminder time(s) conversation |
| `habit_reminder_change` / `habit_reminder_delete` | Change / remove one reminder time |
| `weekly_show` / `weekly_prev` / `weekly_next` | Weekly calendar navigation |
| `habit_reward` / `habit_reward_set` | Награда привычки в копилку (`h:rwd`) |
| `habit_sleep` / `habit_sleep_set` | Отмечать по часам: уснул до… (`h:slp`, кнопка только при `sleepToken`) |
| `piggy` / `piggy_take` / `piggy_take_custom` / `piggy_goal` | Копилка, «Забрал», своя сумма, цель (`pg…`) |
| `stats` | Refresh stats view |
| `settings_morning` / `settings_evening` | Set reminder time |
| `settings_reminders_toggle` | Toggle all reminders |
| `save_day` | Save daily checklist |
| `back_to_menu` | Return to main menu |
| `noop` | No-op (decorative buttons) |

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `BOT_TOKEN` | ✅ | Telegram bot token from BotFather |
| `DATABASE_URL` | ✅ | SQLite path, e.g. `file:./database.db` |
| `NODE_ENV` | ❌ | Set to `development` to enable `/daily` command |
| `DEV` | ❌ | Alternative to `NODE_ENV=development` for dev mode |
| `SLEEP_HTTP_PORT` | ❌ | Порт приёма сна от моста (127.0.0.1); не задан — приёма нет. Снаружи `/api/habits/sleep` проксирует nginx |

---

## Development Workflow

```bash
# Install dependencies
npm install

# Generate Prisma client
npm run db:generate

# Apply schema to DB
npm run db:push

# Run in dev mode (hot reload)
npm run dev

# Build for production
npm run build
npm start

# Prisma GUI
npm run db:studio
```

---

## When Adding New Features

1. **New command** → add handler in `src/bot/commands/<name>.ts`, register in `src/bot/index.ts` (`bot.command(...)`) and `setCommands()`
2. **New callback action** → add type to `CallbackAction` union in `types/index.ts`, handle in `src/bot/callbacks/index.ts`
3. **New conversation** → create in `src/bot/conversations/`, register in `createBot()` via `bot.use(createConversation(...))`
4. **New DB field** → edit `prisma/schema.prisma`, then run `npm run db:push` and `npm run db:generate`
5. **New service** → `src/services/<name>Service.ts`, use `prisma` singleton
6. **Date/timezone** → always use utils from `src/utils/date.ts`, never raw `new Date()` for user-facing logic
7. **Changelog** → если изменение затрагивает юзера (новая фича, фикс заметного бага, изменение поведения которое юзер увидит) — добавь запись в `src/changelog.ts` с инкрементированным `id`, текущей датой и текстом без `*` `_` `` ` `` `[` `]`. `LATEST_CHANGELOG_ID` подтягивается автоматически. Не нужно для чисто внутренних изменений (рефакторинг, тесты, infra).

---

## Code Comments Rules — strict

🔴 **Полный запрет на имена в комментариях.** Никаких `(<name> <date>)`, `// per user request`, `// автор поправил`. Полный бан на любые упоминания людей в коде.

🔴 **Комментарии — ТОЛЬКО про код, не про историю.** Не пишем:
- историю багов («раньше тут было X, потом сломалось, потом починили»)
- даты обнаружения проблем
- ссылки на review/обсуждения
- примеры того что когда-то было неправильно

Комментарий нужен ТОЛЬКО когда:
- WHY непонятен из кода (скрытая инвариантность, неочевидное ограничение API, workaround для конкретного бага в библиотеке)
- WHY помог бы будущему читателю не наступить на грабли

Если убрать комментарий и читатель ничего не потеряет — комментарий лишний. Контекст изменений идёт в PR description / commit message, не в код.

---

## Things to Watch Out For

- **Timezone offset is in minutes**, not hours. UTC+3 = `180`, UTC-5 = `-300`
- **`weekdays` field uses JS `getDay()` convention**: `0 = Sunday`, not Monday
- **grammY conversations**: any side-effect (especially DB) must be in `conversation.external()`
- **Reminder deduplication**: always update `lastMorningReminderDate` / `lastEveningReminderDate` after sending
- **`isActive` soft delete**: never hard-delete habits; set `isActive = false` и `deletedDate` (через `deleteHabit`)
- **`callback_data` Telegram limit**: 64 bytes max — keep serialized callbacks short; current JSON approach is fine for existing types but don't bloat it

---

## Открытые backlog'и

- [`docs/streaks-retention-plan.md`](docs/streaks-retention-plan.md) — большой план по геймификации (streak model, custom reminder texts с tone profiles, milestone congratulations, streak freeze, Telegram message effects). Дизайн выработан с Council (Gemini + GPT-5.5) 2026-05-12, ждёт начала имплементации. Содержит критичные design intents (например утренний reminder НЕ для отметок) и anti-patterns (не lige, не LLM в рантайме, не «мы не нужны...»).
