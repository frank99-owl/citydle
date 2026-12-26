// localStorage 持久化:当日成绩(防重玩)+ 累计统计(streak / 分布)。
// 全部带 try/catch —— 隐私模式或被禁用时游戏照常玩,只是不记录。
export interface DayRecord {
  day: number;
  won: boolean;
  /** 猜中时用到第几条线索;未猜中为 7 */
  level: number;
  answerId: string;
}

export interface Stats {
  games: number;
  wins: number;
  /** dist[i] = 用 i+1 条线索猜中的次数 */
  dist: number[];
  streak: number;
  maxStreak: number;
  /** 最近一次完成(无论输赢)的期数 */
  lastDay: number;
}

const KEY_DAY = "citydle_day";
const KEY_STATS = "citydle_stats";
const KEY_LANG = "citydle_lang";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// undefined 只表示从未写入。已有数据暂时不可读或无法解析时不能用空值覆盖。
function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 不可用就不记录 */
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function parseRecord(raw: unknown): DayRecord | null {
  if (!isObject(raw)) return null;
  const { won, answerId } = raw;
  const day = count(raw.day);
  const level = count(raw.level);
  if (!day || typeof won !== "boolean" || typeof answerId !== "string" || !answerId.trim()) return null;
  if (won ? level < 1 || level > 6 : level !== 7) return null;
  return { day, won, level, answerId };
}

function readProgress() {
  const stored = read(KEY_STATS);
  const raw = isObject(stored) ? stored : {};
  const games = count(raw.games);
  const wins = Math.min(games, count(raw.wins));
  const streak = Math.min(wins, count(raw.streak));
  const dist = Array.isArray(raw.dist) ? raw.dist : [];
  const stats: Stats = {
    games, wins, streak,
    maxStreak: Math.max(streak, Math.min(wins, count(raw.maxStreak))),
    dist: Array.from({ length: 6 }, (_, i) => count(dist[i])),
    lastDay: games ? count(raw.lastDay) : 0,
  };
  // 读取时可展示仍有效的字段,但不把修补过的统计或猜测的分布写回。
  const canSave = stored === undefined || (
    raw.games === games && raw.wins === wins && raw.streak === streak &&
    raw.maxStreak === stats.maxStreak && raw.lastDay === stats.lastDay &&
    dist.length === 6 && dist.every((n, i) => n === stats.dist[i])
  );
  // 两个键不能原子写入。累计值附带当日结果以防当日键写入失败。
  // 如果只写了当日键,从上一次结束的地方补计。
  const dayRecord = parseRecord(read(KEY_DAY));
  const backup = parseRecord(raw.lastRecord);
  const latest = backup && backup.day === stats.lastDay && (!dayRecord || dayRecord.day <= backup.day)
    ? backup : dayRecord;
  if (latest && latest.day > stats.lastDay) addResult(stats, latest);
  return { stats, latest, canSave };
}

export function loadDayRecord(day: number): DayRecord | null {
  const { latest } = readProgress();
  return latest?.day === day ? latest : null;
}

export function loadStats(): Stats {
  return readProgress().stats;
}

function addResult(s: Stats, { day, won, level }: DayRecord) {
  s.games += 1;
  if (won) {
    s.wins += 1;
    if (level >= 1 && level <= 6) s.dist[level - 1] += 1;
    s.streak = s.lastDay === day - 1 ? s.streak + 1 : 1;
    s.maxStreak = Math.max(s.maxStreak, s.streak);
  } else {
    s.streak = 0;
  }
  s.lastDay = day;
}

/** 另一个标签页可能已完成当日或更新的题,保留首次结算。 */
export function saveResult(day: number, won: boolean, level: number, answerId: string): Stats {
  const { stats, canSave } = readProgress();
  if (stats.lastDay >= day) return stats;
  const result = { day, won, level, answerId };
  addResult(stats, result);
  if (canSave) {
    write(KEY_DAY, result);
    write(KEY_STATS, { ...stats, lastRecord: result });
  }
  return stats;
}

export function loadLang(): "zh" | "en" {
  try {
    const v = localStorage.getItem(KEY_LANG);
    if (v === "zh" || v === "en") return v;
  } catch {
    /* 存储被禁用时仍可使用浏览器语言 */
  }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
export function saveLang(lang: "zh" | "en") {
  try {
    localStorage.setItem(KEY_LANG, lang);
  } catch {
    /* noop */
  }
}

const KEY_ONBOARDED = "citydle_onboarded";
export function loadOnboarded(): boolean {
  try { return localStorage.getItem(KEY_ONBOARDED) === "1"; } catch { return true; }
}
export function saveOnboarded() {
  try { localStorage.setItem(KEY_ONBOARDED, "1"); } catch { /* noop */ }
}
