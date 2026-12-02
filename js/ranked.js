// Shared rules for ranked timed boards. Imported by both the browser app and server.js.

import { LANGUAGES } from "./snippets.js";

export const BOARD_LIMITS = [15, 30, 60, 120];
export const BOARD_DIFFICULTIES = ["easy", "medium", "hard"];

// Boards use a fixed, generous text length so even very fast typists cannot
// reach the end before the timer stops. 600 wpm is far above normal human speed.
export const BOARD_WPM_TARGET = 600;

export function boardTargetChars(limit) {
  const seconds = Number(limit);
  if (!BOARD_LIMITS.includes(seconds)) return 0;
  return Math.ceil((seconds * BOARD_WPM_TARGET * 5) / 60) + 240;
}

export function boardId(language, difficulty, limit) {
  return `${language}:${difficulty}:${limit}`;
}

export function boardChallengeId(language, difficulty, limit) {
  return `board:${boardId(language, difficulty, limit)}`;
}

export function normalizeBoardQuery({ language, difficulty, limit } = {}) {
  const seconds = Number(limit);
  const normalized = { language: String(language || ""), difficulty: String(difficulty || ""), limit: seconds };
  if (!LANGUAGES.some((entry) => entry.id === normalized.language)) return null;
  if (!BOARD_DIFFICULTIES.includes(normalized.difficulty)) return null;
  if (!BOARD_LIMITS.includes(seconds)) return null;
  return normalized;
}

export function boardTitle(language, difficulty, limit) {
  const name = LANGUAGES.find((entry) => entry.id === language)?.name || language || "unknown";
  return `${name} · ${difficulty} · ${limit}s`;
}
