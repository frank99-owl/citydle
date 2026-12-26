"use client";

// Citydle 每日一题主组件:全球同题 → 6 层真实线索 → 6 选 1 → 方块分享 + streak。
// 数据从 /cities/*.json 静态直出,无任何后端依赖;成绩只存本机 localStorage。
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./Game.module.css";
import { dayNumber, msToNextPuzzle, pickAnswerId, pickCandidates, pickPracticeAnswerId } from "@/lib/citydle/daily";
import { buildClueLayers, type ClueLayers } from "@/lib/citydle/clues";
import { continentOf } from "@/lib/citydle/continents.mjs";
import { drawClue, MAX_CLUES } from "@/lib/citydle/render";
import { STRINGS, type Lang } from "@/lib/citydle/i18n";
import { loadDayRecord, loadLang, loadOnboarded, loadStats, saveLang, saveOnboarded, saveResult, type DayRecord, type Stats } from "@/lib/citydle/storage";
import type { Bbox, CityData, CityIndexEntry, Morphology } from "@/lib/citydle/types";

type Phase = "loading" | "error" | "playing" | "done";
const WRONG_MAX = 5;
/** 未猜中时记录的 level(> MAX_CLUES 表示失败) */
const LOST_LEVEL = MAX_CLUES + 1;

interface Puzzle {
  bbox: Bbox;
  layers: ClueLayers;
  answer: CityIndexEntry;
  candidates: CityIndexEntry[];
}

function liveBlocks(level: number): string {
  let s = "";
  for (let i = 1; i <= MAX_CLUES; i++) s += i < level ? "🟥" : "⬜";
  return s;
}
function resultBlocks(won: boolean, level: number): string {
  let s = "";
  for (let i = 1; i <= MAX_CLUES; i++) {
    if (!won) s += "🟥";
    else s += i < level ? "🟥" : i === level ? "🟩" : "⬜";
  }
  return s;
}
function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const sec = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
}

// Focusing the button can scroll the first instructions out of a short board.
function focusDialog(dialog: HTMLDivElement | null) {
  dialog?.focus({ preventScroll: true });
}

export function Game() {
  const [lang, setLang] = useState<Lang>("zh");
  const [phase, setPhase] = useState<Phase>("loading");
  const [day, setDay] = useState(1);
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [level, setLevel] = useState(1);
  const [eliminated, setEliminated] = useState<string[]>([]);
  const [won, setWon] = useState(false);
  const [finalLevel, setFinalLevel] = useState(LOST_LEVEL);
  const [stats, setStats] = useState<Stats | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");
  const [countdown, setCountdown] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [practice, setPractice] = useState<{ answerId: string; seed: number } | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const libraryRef = useRef<{ index: CityIndexEntry[]; morphology: Morphology } | null>(null);
  const dailyAnswerIdRef = useRef("");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const t = STRINGS[lang];

  // 语言与期数只能在浏览器里读(localStorage、本机时钟):页面是静态预渲染的,挂载后同步一次
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 挂载后从浏览器同步一次,预渲染时读不到
    setLang(loadLang());
    setDay(dayNumber());
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const showRecord = useCallback((rec: DayRecord) => {
    setWon(rec.won);
    setFinalLevel(rec.level);
    setLevel(Math.min(rec.level, MAX_CLUES));
    setStats(loadStats());
    setShowOnboarding(false);
    setPhase("done");
  }, []);

  const loadDaily = useCallback(() => {
    setPractice(null);
    setPhase("loading");
    setReloadKey((k) => k + 1);
  }, []);

  // 每日题和练习共用加载流程。重试时保留该局的答案和候选种子。
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const d = dayNumber();
    (async () => {
      try {
        if (!libraryRef.current) {
          const [idxRes, morphRes] = await Promise.all([
            fetch("/cities/index.json", { signal }),
            fetch("/cities/morphology.json", { signal }),
          ]);
          if (!idxRes.ok || !morphRes.ok) throw new Error("index fetch failed");
          const [index, morphology] = await Promise.all([idxRes.json(), morphRes.json()]);
          if (signal.aborted) return;
          if (!Array.isArray(index) || index.length < 6 || !morphology) throw new Error("invalid city library");
          libraryRef.current = { index, morphology };
        }
        const { index, morphology } = libraryRef.current;
        const answerId = practice?.answerId ?? pickAnswerId(index.map((c) => c.id), d);
        const candidates = pickCandidates(index, morphology, answerId, practice?.seed ?? d);
        const cityRes = await fetch(`/cities/${answerId}.json`, { signal });
        if (!cityRes.ok) throw new Error("city fetch failed");
        const city: CityData = await cityRes.json();
        if (signal.aborted) return;
        if (city.id !== answerId || !city.bbox || !city.streets?.length || !Array.isArray(city.water) || !Array.isArray(city.coastline)) {
          throw new Error("invalid city data");
        }
        if (!practice) {
          if (d !== dayNumber()) return loadDaily();
          setDay(d);
          dailyAnswerIdRef.current = answerId;
        }
        setPuzzle({
          bbox: city.bbox,
          layers: buildClueLayers(city),
          answer: candidates.find((c) => c.id === answerId)!,
          candidates,
        });
        setEliminated([]);
        setCopyStatus("idle");
        const rec = !practice && loadDayRecord(d);
        if (rec) return showRecord(rec);
        setLevel(1);
        setPhase("playing");
        setShowOnboarding(!practice && !loadOnboarded());
      } catch {
        if (signal.aborted) return;
        if (!practice) libraryRef.current = null;
        setPhase("error");
      }
    })();
    return () => controller.abort();
  }, [reloadKey, practice, loadDaily, showRecord]);

  // 后台标签页的定时器可能暂停。恢复可见、跨标签结算或 UTC 换日时都校准一次。
  useEffect(() => {
    if (practice || phase === "loading") return;
    const sync = () => {
      if (dayNumber() !== day) return loadDaily();
      const rec = loadDayRecord(day);
      if (rec && phase === "playing") showRecord(rec);
    };
    const timer = setTimeout(sync, msToNextPuzzle() + 1);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("storage", sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("storage", sync);
    };
  }, [day, practice, phase, loadDaily, showRecord]);

  const country = puzzle?.answer.country;
  const continent = country && continentOf(country.en);
  const hint = continent ? t.continentHint(lang === "zh" ? continent.cn : continent.en) : "";

  // 画布:线索层级变化或窗口尺寸变化时重绘;结束后完整揭示(第 6 层)
  const draw = useCallback(() => {
    if (!puzzle || !canvasRef.current || phase === "loading" || phase === "error") return;
    const drawLevel = phase === "done" ? MAX_CLUES : level;
    drawClue(canvasRef.current, puzzle.bbox, puzzle.layers, drawLevel, { hint });
  }, [puzzle, level, phase, hint]);

  useEffect(() => {
    draw();
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(draw, 120);
    };
    window.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, [draw]);

  // 结束后:倒计时下一题
  useEffect(() => {
    if (phase !== "done" || practice) return;
    const tick = () => setCountdown(fmtCountdown(msToNextPuzzle()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [phase, practice]);

  const finish = useCallback(
    (didWin: boolean, lvl: number) => {
      if (!puzzle) return;
      if (!practice) {
        if (dayNumber() !== day) return loadDaily();
        const rec = loadDayRecord(day);
        if (rec) return showRecord(rec);
        setStats(saveResult(day, didWin, lvl, puzzle.answer.id));
      }
      setWon(didWin);
      setFinalLevel(lvl);
      setPhase("done");
      if (didWin && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        import("canvas-confetti").then((m) =>
          m.default({ particleCount: 90, spread: 70, origin: { y: 0.6 }, colors: ["#e6c178", "#b8862f", "#f4dca0"] }),
        ).catch(() => { /* 装饰动画加载失败不影响结算 */ });
      }
    },
    [day, puzzle, practice, loadDaily, showRecord],
  );

  // 练习局:每日答完后无限再来,随机出题(排除当日答案防剧透),不动每日成绩
  const startPractice = useCallback(() => {
    // 跨午夜的练习允许玩完,下一局再进入新一期。
    if (dayNumber() !== day) return loadDaily();
    const lib = libraryRef.current;
    if (!lib) return;
    const answerId = pickPracticeAnswerId(
      lib.index.map((c) => c.id),
      [dailyAnswerIdRef.current, puzzle?.answer.id || ""],
    );
    setPhase("loading");
    setPractice({ answerId, seed: Math.floor(Math.random() * 1e9) + 1 });
  }, [puzzle, day, loadDaily]);

  const pick = useCallback(
    (id: string) => {
      if (phase !== "playing" || !puzzle || eliminated.includes(id)) return;
      if (id === puzzle.answer.id) {
        finish(true, level);
        return;
      }
      const nextElim = [...eliminated, id];
      setEliminated(nextElim);
      if (nextElim.length >= WRONG_MAX || level >= MAX_CLUES) {
        finish(false, LOST_LEVEL);
        return;
      }
      setLevel(level + 1);
    },
    [phase, puzzle, eliminated, level, finish],
  );

  const skip = useCallback(() => {
    if (phase !== "playing") return;
    if (level >= MAX_CLUES) {
      finish(false, LOST_LEVEL);
      return;
    }
    setLevel(level + 1);
  }, [phase, level, finish]);

  const score = won ? `${finalLevel}/${MAX_CLUES}` : `X/${MAX_CLUES}`;
  const tag = practice ? t.practice : t.puzzleNo(day);
  const shareText = phase === "done" ? `${t.shareName} ${tag}  ${score}\n${resultBlocks(won, finalLevel)}\n${location.origin}` : "";
  const share = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  };

  useEffect(() => {
    if (copyStatus !== "copied") return;
    const timer = setTimeout(() => setCopyStatus("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  const toggleLang = useCallback(() => {
    const next: Lang = lang === "zh" ? "en" : "zh";
    setLang(next);
    saveLang(next);
  }, [lang]);

  const shownLevel = Math.min(level, MAX_CLUES);
  const clue = t.clues[shownLevel - 1];
  const mapLabel = [
    clue,
    shownLevel >= 5 && puzzle?.layers.nameStreet?.name,
    shownLevel >= 6 && hint,
  ].filter(Boolean).join(" · ");

  return (
    <main className={styles.app}>
      <header className={styles.header}>
        <h1 className={styles.brand}>{t.brand}</h1>
        <span className={styles.puzzleNo}>{tag}</span>
        <span className={styles.step}>{phase === "playing" ? t.step(shownLevel, MAX_CLUES) : ""}</span>
        <button className={styles.langBtn} onClick={toggleLang} aria-label={t.switchLanguage}>
          {t.langToggle}
        </button>
      </header>

      <div className={styles.board}>
        <canvas ref={canvasRef} role="img" aria-label={mapLabel} aria-hidden={phase !== "playing" || showOnboarding} />
        {phase === "loading" && <div className={styles.center} role="status">{practice ? t.practiceLoading : t.loading}</div>}
        {phase === "error" && (
          <div className={styles.center}>
            <span role="alert">{t.loadError}</span>
            <button
              className={styles.primaryBtn}
              onClick={() => {
                setPhase("loading");
                setReloadKey((k) => k + 1);
              }}
            >
              {t.retry}
            </button>
          </div>
        )}
        {showOnboarding && phase === "playing" && (
          <div className={styles.overlay} role="dialog" aria-labelledby="how-to-play" tabIndex={-1} ref={focusDialog}>
            <div className={styles.ovTitle} id="how-to-play">{t.obTitle}</div>
            <ol className={styles.obList}>
              {t.obLines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            <button
              className={styles.primaryBtn}
              onClick={() => {
                saveOnboarded();
                setShowOnboarding(false);
              }}
            >
              {t.obStart}
            </button>
          </div>
        )}
        {phase === "done" && puzzle && (
          <div className={styles.overlay} role="dialog" aria-labelledby="result" aria-describedby="answer">
            <div className={styles.ovTitle} id="result">{won ? t.won(finalLevel, MAX_CLUES) : t.lost}</div>
            <div className={styles.ovAnswer} id="answer">
              {t.answer}
              {lang === "zh" ? puzzle.answer.cn : puzzle.answer.en}
              {country ? ` · ${lang === "zh" ? country.cn : country.en}` : ""}
            </div>
            <div className={styles.ovBlocks} aria-hidden="true">{resultBlocks(won, finalLevel)}</div>
            {practice && <div className={styles.practiceNote}>{t.practiceNote}</div>}
            {!practice && stats && (
              <div className={styles.ovStats}>
                <div>
                  <b>{stats.games}</b>
                  <span>{t.played}</span>
                </div>
                <div>
                  <b>{stats.games ? Math.round((stats.wins / stats.games) * 100) : 0}%</b>
                  <span>{t.winRate}</span>
                </div>
                <div>
                  <b>{stats.streak}</b>
                  <span>{t.streak}</span>
                </div>
                <div>
                  <b>{stats.maxStreak}</b>
                  <span>{t.maxStreak}</span>
                </div>
              </div>
            )}
            <div className={styles.ovRow}>
              <button autoFocus className={styles.primaryBtn} onClick={share} aria-live="polite">
                {copyStatus === "copied" ? t.copied : t.copy}
              </button>
              <button className={styles.ghostBtn} onClick={startPractice}>
                {t.practiceMore}
              </button>
            </div>
            {copyStatus === "manual" && (
              <label className={styles.manualCopy}>
                {t.copyFallback}
                <textarea autoFocus readOnly rows={3} value={shareText} onFocus={(e) => e.currentTarget.select()} />
              </label>
            )}
            {!practice && (
              <div className={styles.countdown}>
                {t.next} <b>{countdown}</b>
              </div>
            )}
          </div>
        )}
      </div>

      <div className={styles.clue} aria-live="polite">{phase === "playing" ? clue : ""}</div>
      <div className={styles.blocks} aria-hidden="true">
        {phase === "done" ? resultBlocks(won, finalLevel) : liveBlocks(shownLevel)}
      </div>

      <div className={styles.choices}>
        {(puzzle?.candidates || []).map((c) => {
          const isWrong = eliminated.includes(c.id);
          return (
            <button
              key={c.id}
              className={`${styles.choiceBtn} ${isWrong ? styles.wrong : ""}`}
              disabled={phase !== "playing" || showOnboarding || isWrong}
              onClick={() => pick(c.id)}
            >
              {lang === "zh" ? c.cn : c.en}
            </button>
          );
        })}
      </div>

      <div className={styles.skip}>
        {phase === "playing" && (
          <button className={styles.skipBtn} disabled={showOnboarding} onClick={skip}>
            {level >= MAX_CLUES ? t.giveUp : t.skip}
          </button>
        )}
      </div>
    </main>
  );
}
