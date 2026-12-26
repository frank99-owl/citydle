import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDayRecord, loadLang, loadStats, saveResult } from "../storage";

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("每日结算", () => {
  it("多标签同日提交或隔天迟交都不覆盖首次结算", () => {
    saveResult(10, true, 1, "berlin");
    const first = saveResult(11, true, 6, "london");
    expect(first).toEqual({ games: 2, wins: 2, streak: 2, maxStreak: 2, lastDay: 11, dist: [1, 0, 0, 0, 0, 1] });
    expect(saveResult(11, false, 7, "london")).toEqual(first);
    expect(saveResult(10, false, 7, "berlin")).toEqual(first);
    expect(loadDayRecord(10)).toBeNull();
    expect(loadDayRecord(11)).toEqual({ day: 11, won: true, level: 6, answerId: "london" });
    expect(loadStats()).toEqual(first);
  });

  it("跳过日期和失败都会断连胜,历史最高值保留", () => {
    saveResult(3, true, 1, "rome");
    saveResult(4, true, 2, "paris");
    expect(saveResult(6, true, 3, "venice")).toMatchObject({ streak: 1, maxStreak: 2 });
    expect(saveResult(7, false, 7, "london")).toMatchObject({ games: 4, wins: 3, streak: 0, maxStreak: 2 });
    expect(loadDayRecord(7)).toMatchObject({ won: false, level: 7 });
  });

  it("单个键写入中断后不会重算或漏掉上一局", () => {
    saveResult(10, true, 1, "berlin");
    store.set("citydle_day", JSON.stringify({ day: 11, won: true, level: 2, answerId: "rome" }));
    expect(saveResult(11, false, 7, "rome")).toMatchObject({ games: 2, wins: 2, streak: 2 });
    expect(saveResult(12, true, 1, "london")).toMatchObject({ games: 3, wins: 3, streak: 3 });
    store.delete("citydle_day");
    expect(loadDayRecord(12)).toEqual({ day: 12, won: true, level: 1, answerId: "london" });
    expect(saveResult(12, false, 7, "london")).toMatchObject({ games: 3, wins: 3, streak: 3 });
  });

  it("读取累计统计失败时仅在内存结算,不把已有十局覆盖成两局", () => {
    for (let day = 1; day <= 10; day++) saveResult(day, true, 1, "berlin");
    const before = new Map(store);
    const previous = localStorage.getItem;
    localStorage.getItem = (key) => {
      if (key === "citydle_stats") throw new Error("temporarily unavailable");
      return previous(key);
    };
    expect(saveResult(11, true, 2, "rome")).toMatchObject({ lastDay: 11 });
    expect(store).toEqual(before);
    localStorage.getItem = previous;
    expect(loadStats()).toMatchObject({ games: 10, wins: 10, streak: 10, lastDay: 10 });
  });

  it("累计统计无法解析时不覆盖原始记录", () => {
    for (const raw of ["{", "[]", "null", '{"games":"10"}']) {
      store.set("citydle_stats", raw);
      saveResult(11, true, 1, "rome");
      expect(store.get("citydle_stats")).toBe(raw);
      expect(store.has("citydle_day")).toBe(false);
    }
  });

  it("当日记录写入失败时能从累计统计恢复相同的首次结果", () => {
    saveResult(10, true, 2, "berlin");
    localStorage.setItem = (key, value) => {
      if (key === "citydle_day") throw new Error("blocked");
      store.set(key, value);
    };
    const stats = saveResult(11, false, 7, "rome");
    expect(loadDayRecord(11)).toEqual({ day: 11, won: false, level: 7, answerId: "rome" });
    expect(loadDayRecord(10)).toBeNull();
    expect(saveResult(11, true, 2, "rome")).toEqual(stats);
    expect(loadStats()).toMatchObject({ games: 2, wins: 1, streak: 0, dist: [0, 1, 0, 0, 0, 0] });
  });

  it("记录损坏时不直接结算,异常分布也不影响累计值", () => {
    for (const raw of ["{", "null", "[]", '{"day":11}', '{"day":11,"won":true,"level":7,"answerId":"rome"}']) {
      store.set("citydle_day", raw);
      expect(loadDayRecord(11)).toBeNull();
    }
    store.set("citydle_stats", '{"games":5,"wins":3,"streak":1,"maxStreak":2,"lastDay":10,"dist":null}');
    expect(saveResult(11, true, 3, "rome")).toEqual({
      games: 6, wins: 4, streak: 2, maxStreak: 2, lastDay: 11, dist: [0, 0, 1, 0, 0, 0],
    });
    expect(store.get("citydle_stats")).toContain('"dist":null');
  });

  it("禁用存储时每局从空分布开始,仍按浏览器语言显示", () => {
    vi.stubGlobal("navigator", { language: "en-GB" });
    vi.stubGlobal("localStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    expect(saveResult(10, true, 1, "rome").dist).toEqual([1, 0, 0, 0, 0, 0]);
    expect(saveResult(11, true, 2, "london").dist).toEqual([0, 1, 0, 0, 0, 0]);
    expect(loadLang()).toBe("en");
  });
});
