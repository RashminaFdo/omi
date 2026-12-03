import { useSyncExternalStore } from "react";
import type { LocalCareerStats } from "./types";

const STATS_KEY = "omi_career_stats_v1";

export const PLAYER_AVATARS: readonly string[] = [
  "🦁",
  "👑",
  "🐘",
  "🦚",
  "🐯",
  "🔥",
  "😎",
  "🥷",
  "🤠",
  "🦊",
  "⚡",
  "🃏",
] as const;

const DEFAULT_STATS: LocalCareerStats = {
  matchesPlayed: 0,
  matchesWon: 0,
  tricksWon: 0,
  cutsMade: 0,
  kapothiWins: 0,
  lastRecordedMatchKey: null,
};

let cachedRaw: string | null = null;
let cachedStats: LocalCareerStats = DEFAULT_STATS;
const listeners = new Set<() => void>();

function emitStatsChange() {
  for (const l of listeners) l();
}

function subscribeStats(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCareerStatsSnapshot(): LocalCareerStats {
  if (typeof window === "undefined") return DEFAULT_STATS;
  try {
    const raw = window.localStorage.getItem(STATS_KEY);
    if (raw === cachedRaw) return cachedStats;
    cachedRaw = raw;
    if (!raw) {
      cachedStats = DEFAULT_STATS;
      return cachedStats;
    }
    const parsed = JSON.parse(raw) as Partial<LocalCareerStats>;
    cachedStats = { ...DEFAULT_STATS, ...parsed };
    return cachedStats;
  } catch {
    return DEFAULT_STATS;
  }
}

function getServerSnapshot(): LocalCareerStats {
  return DEFAULT_STATS;
}

export function useCareerStats(): LocalCareerStats {
  return useSyncExternalStore(
    subscribeStats,
    getCareerStatsSnapshot,
    getServerSnapshot
  );
}

export function recordCompletedMatchStats(params: {
  matchKey: string;
  wonMatch: boolean;
  myTricksWon: number;
  myCutsMade: number;
  hadKapothiWin: boolean;
}): void {
  if (typeof window === "undefined") return;
  const current = getCareerStatsSnapshot();
  if (current.lastRecordedMatchKey === params.matchKey) {
    return; // Already recorded this match
  }

  const next: LocalCareerStats = {
    matchesPlayed: current.matchesPlayed + 1,
    matchesWon: current.matchesWon + (params.wonMatch ? 1 : 0),
    tricksWon: current.tricksWon + params.myTricksWon,
    cutsMade: current.cutsMade + params.myCutsMade,
    kapothiWins: current.kapothiWins + (params.hadKapothiWin ? 1 : 0),
    lastRecordedMatchKey: params.matchKey,
  };

  const raw = JSON.stringify(next);
  cachedRaw = raw;
  cachedStats = next;
  try {
    window.localStorage.setItem(STATS_KEY, raw);
  } catch {
    // ignore storage quota errors
  }
  emitStatsChange();
}

export function resetCareerStats(): void {
  if (typeof window === "undefined") return;
  const raw = JSON.stringify(DEFAULT_STATS);
  cachedRaw = raw;
  cachedStats = DEFAULT_STATS;
  try {
    window.localStorage.setItem(STATS_KEY, raw);
  } catch {
    // ignore
  }
  emitStatsChange();
}
