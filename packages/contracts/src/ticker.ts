// A scheduled job that needs no cron trigger.
//
// The Workers Free plan allows 5 cron triggers per ACCOUNT, across every
// Worker and every environment. A product with three scheduled jobs on stage
// and prod would need six; one product with three on prod alone leaves room
// for nothing else in the account. A Durable Object alarm costs no trigger.
//
// Each job Worker defines one `TickerDO` (its own src/ticker.ts) and binds it
// as `TICKER`. Its alarm runs that Worker's own job and nothing else. One
// ticker calling several jobs over service bindings was rejected
// (specs/profiles/free-tier.md): CPU is summed across a binding chain, so every
// job would share one 10 ms budget.
//
// This module is the runtime-free part, shared by every TickerDO: when to run
// next, how to start the chain, and how one tick runs. The alarm sets the next
// alarm BEFORE it runs the job, so a job that throws or is killed for CPU
// cannot break the chain. The chain survives deploys (alarms live in the
// object's storage). It is started, and restarted if it ever stops, by
// `POST /internal/ticker/ensure` on the job Worker, which api-edge calls
// (apps/api-edge/src/tickers.ts).
//
// Cost on the free plan: one `setAlarm` (one row written) per run, so an
// every-minute job writes 1,440 rows a day of the 100,000 allowed.

/** The route a job Worker answers to start its ticker. Service-binding only. */
export const TICKER_ENSURE_PATH = "/internal/ticker/ensure";

/** The one ticker instance per Worker and environment: `idFromName(TICKER_NAME)`. */
export const TICKER_NAME = "ticker";

/** An alarm this far in the past is treated as lost and set again. */
export const TICKER_STALE_MS = 10 * 60_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** When a ticker runs next, given the time now. Always strictly after `nowMs`. */
export interface TickerSchedule {
  readonly label: string;
  next(nowMs: number): number;
}

/** At the start of every minute (cron `* * * * *`). */
export const everyMinute: TickerSchedule = {
  label: "* * * * *",
  next: (nowMs) => Math.floor(nowMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS,
};

/** Once an hour at `minute` past (cron `<minute> * * * *`). */
export function hourlyAt(minute: number): TickerSchedule {
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError(`hourlyAt: minute must be 0–59, got ${minute}`);
  }
  return {
    label: `${minute} * * * *`,
    next: (nowMs) => {
      const candidate = Math.floor(nowMs / HOUR_MS) * HOUR_MS + minute * MINUTE_MS;
      return candidate > nowMs ? candidate : candidate + HOUR_MS;
    },
  };
}

/** The part of a Durable Object's storage a ticker uses. */
export interface TickerStorage {
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number): Promise<void>;
}

/** What `POST /internal/ticker/ensure` answers. */
export interface TickerStatus {
  ok: true;
  schedule: string;
  /** True when this call set the alarm (it was missing or stale). */
  started: boolean;
  /** Epoch ms of the next run. */
  nextRunAt: number;
}

/** Set the alarm unless a live one is already set. Idempotent. */
export async function ensureAlarm(storage: TickerStorage, schedule: TickerSchedule, nowMs: number): Promise<TickerStatus> {
  const current = await storage.getAlarm();
  if (current !== null && current >= nowMs - TICKER_STALE_MS) {
    return { ok: true, schedule: schedule.label, started: false, nextRunAt: current };
  }
  const nextRunAt = schedule.next(nowMs);
  await storage.setAlarm(nextRunAt);
  return { ok: true, schedule: schedule.label, started: true, nextRunAt };
}

/** A tick's failure, as the Worker should log it. */
export function tickFailureLine(schedule: TickerSchedule, err: unknown): string {
  return JSON.stringify({
    level: "error",
    msg: "ticker.run_failed",
    schedule: schedule.label,
    error: err instanceof Error ? err.message : String(err),
  });
}

/**
 * One alarm: schedule the next run, then run the job. Never rejects — a
 * rejected alarm is retried by the runtime, which would run the job again on
 * top of the run just scheduled — so a failure goes to `onError` instead.
 */
export async function tick(
  storage: TickerStorage,
  schedule: TickerSchedule,
  nowMs: number,
  run: () => Promise<void>,
  onError: (line: string) => void,
): Promise<void> {
  await storage.setAlarm(schedule.next(nowMs));
  try {
    await run();
  } catch (err) {
    onError(tickFailureLine(schedule, err));
  }
}
