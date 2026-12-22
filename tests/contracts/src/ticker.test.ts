import {
  TICKER_STALE_MS,
  ensureAlarm,
  everyMinute,
  hourlyAt,
  tick,
  type TickerStorage,
} from "@saas/contracts/ticker";

const T0 = Date.UTC(2026, 11, 22, 10, 17, 30); // 10:17:30 UTC

function fakeStorage(alarm: number | null = null): TickerStorage & { alarms: number[] } {
  const alarms: number[] = [];
  let current = alarm;
  return {
    alarms,
    getAlarm: async () => current,
    setAlarm: async (t: number) => {
      current = t;
      alarms.push(t);
    },
  };
}

describe("contracts: ticker schedules", () => {
  it("everyMinute runs at the start of the next minute", () => {
    expect(everyMinute.next(T0)).toBe(Date.UTC(2026, 11, 22, 10, 18, 0));
    expect(everyMinute.next(Date.UTC(2026, 11, 22, 10, 18, 0))).toBe(Date.UTC(2026, 11, 22, 10, 19, 0));
  });

  it("hourlyAt(5) runs at :05 of this hour when it is still ahead, else the next", () => {
    expect(hourlyAt(5).next(Date.UTC(2026, 11, 22, 10, 3, 0))).toBe(Date.UTC(2026, 11, 22, 10, 5, 0));
    expect(hourlyAt(5).next(T0)).toBe(Date.UTC(2026, 11, 22, 11, 5, 0));
    expect(hourlyAt(5).next(Date.UTC(2026, 11, 22, 10, 5, 0))).toBe(Date.UTC(2026, 11, 22, 11, 5, 0));
  });

  it("hourlyAt refuses a minute outside 0–59", () => {
    expect(() => hourlyAt(60)).toThrow(RangeError);
    expect(() => hourlyAt(-1)).toThrow(RangeError);
  });

  it("labels each schedule with its cron equivalent", () => {
    expect(everyMinute.label).toBe("* * * * *");
    expect(hourlyAt(5).label).toBe("5 * * * *");
  });
});

describe("contracts: ensureAlarm", () => {
  it("sets the alarm when none is set, and only once", async () => {
    const storage = fakeStorage();
    const first = await ensureAlarm(storage, everyMinute, T0);
    const second = await ensureAlarm(storage, everyMinute, T0 + 1_000);
    expect(first).toEqual({ ok: true, schedule: "* * * * *", started: true, nextRunAt: everyMinute.next(T0) });
    expect(second.started).toBe(false);
    expect(storage.alarms).toHaveLength(1);
  });

  it("replaces an alarm that is long past (a lost chain)", async () => {
    const storage = fakeStorage(T0 - TICKER_STALE_MS - 1);
    expect((await ensureAlarm(storage, everyMinute, T0)).started).toBe(true);
    expect(storage.alarms).toEqual([everyMinute.next(T0)]);
  });

  it("leaves an alarm that is due but recent (the runtime is about to run it)", async () => {
    const storage = fakeStorage(T0 - 5_000);
    expect((await ensureAlarm(storage, everyMinute, T0)).started).toBe(false);
    expect(storage.alarms).toEqual([]);
  });
});

describe("contracts: tick", () => {
  it("schedules the next run before running the job", async () => {
    const storage = fakeStorage();
    const order: string[] = [];
    const original = storage.setAlarm;
    storage.setAlarm = async (t) => {
      order.push("setAlarm");
      await original(t);
    };
    await tick(storage, everyMinute, T0, async () => void order.push("run"), () => {});
    expect(order).toEqual(["setAlarm", "run"]);
    expect(storage.alarms).toEqual([everyMinute.next(T0)]);
  });

  it("a failing job neither rejects nor stops the chain, and is reported", async () => {
    const storage = fakeStorage();
    const lines: string[] = [];
    await expect(
      tick(storage, hourlyAt(5), T0, async () => Promise.reject(new Error("job failed")), (l) => void lines.push(l)),
    ).resolves.toBeUndefined();
    expect(storage.alarms).toEqual([hourlyAt(5).next(T0)]);
    expect(JSON.parse(lines[0]!)).toEqual({
      level: "error",
      msg: "ticker.run_failed",
      schedule: "5 * * * *",
      error: "job failed",
    });
  });
});
