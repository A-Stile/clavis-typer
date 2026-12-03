import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { LANGUAGES, SNIPPETS, snippetsFor } from "./js/snippets.js";
import {
  boardChallengeId,
  boardId,
  boardTargetChars,
  boardTitle,
  normalizeBoardQuery,
} from "./js/ranked.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, "server", "data");
const DB_FILE = process.env.CLAVIS_DB_FILE || path.join(DATA_DIR, "clavis.json");
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || "0.0.0.0";
const COOKIE_NAME = "clavis_session";
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const CORS_ORIGINS = (process.env.CLAVIS_CORS_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const BOT_RISK_THRESHOLD = 85;
const BOT_MAX_STORED_WPM = 5000;
const BOT_MAX_TELEMETRY_INTERVALS = 480;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const ALL_SNIPPETS = LANGUAGES.flatMap((language) =>
  (SNIPPETS[language.id] || []).map((snippet) => ({
    ...snippet,
    language: language.id,
  })),
);

const dailyCache = new Map();
const boardCache = new Map();
let db = freshDb();
let dbEtag = null;
let storage = null;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function freshDb() {
  return { version: 2, users: [], scores: [] };
}

function normalizeDb(parsed) {
  return {
    version: 2,
    users: Array.isArray(parsed?.users) ? parsed.users : [],
    scores: Array.isArray(parsed?.scores) ? parsed.scores : [],
  };
}

function createFileStorage() {
  let cached = null;
  const sessions = new Map();
  const rateLimits = new Map();

  function readDb() {
    try {
      if (!fs.existsSync(DB_FILE)) return freshDb();
      return normalizeDb(JSON.parse(fs.readFileSync(DB_FILE, "utf8")));
    } catch (error) {
      console.warn(`Could not read ${DB_FILE}; starting with an empty store.`, error.message);
      try {
        const backup = `${DB_FILE}.corrupt-${Date.now()}`;
        fs.renameSync(DB_FILE, backup);
        console.warn(`Moved the unreadable store to ${backup}.`);
      } catch {
        // Nothing else to do; a fresh store will be written on the next change.
      }
      return freshDb();
    }
  }

  return {
    async loadDb() {
      if (!cached) cached = readDb();
      return { db: cached, etag: null };
    },

    async saveDb(next) {
      cached = next;
      fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
      const temporary = `${DB_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(next, null, 2));
      fs.renameSync(temporary, DB_FILE);
      return { etag: null };
    },

    async getSession(token) {
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt < Date.now()) {
        sessions.delete(token);
        return null;
      }
      return session;
    },

    async setSession(token, session) {
      sessions.set(token, session);
    },

    async deleteSession(token) {
      sessions.delete(token);
    },

    async rateLimit(key, max, windowMs) {
      const now = Date.now();
      const record = rateLimits.get(key);
      if (!record || record.resetAt < now) {
        rateLimits.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (record.count >= max) return false;
      record.count += 1;
      return true;
    },
  };
}

storage = createFileStorage();

export function configureStorage(next) {
  storage = next;
  db = freshDb();
  dbEtag = null;
}

async function loadState() {
  const loaded = await storage.loadDb();
  db = normalizeDb(loaded?.db ?? loaded);
  dbEtag = loaded?.etag ?? null;
}

async function persistDb() {
  const result = await storage.saveDb(db, dbEtag);
  dbEtag = result?.etag ?? null;
}

function normalizeCode(code) {
  return String(code)
    .replace(/\r\n/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n+$/g, "");
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function getDaily(date = todayKey()) {
  if (dailyCache.has(date)) return dailyCache.get(date);
  const digest = createHash("sha256").update(`clavis:daily:${date}`).digest();
  const index = digest.readUInt32BE(0) % ALL_SNIPPETS.length;
  const snippet = ALL_SNIPPETS[index];
  const code = normalizeCode(snippet.code);
  const challenge = {
    id: `daily:${date}`,
    date,
    language: snippet.language,
    title: snippet.title,
    code,
    chars: code.length,
    limit: 0,
  };
  dailyCache.set(date, challenge);
  return challenge;
}

function seededShuffle(items, seed) {
  const shuffled = [...items];
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

function getBoardChallenge(language, difficulty, limit) {
  const id = boardId(language, difficulty, limit);
  if (boardCache.has(id)) return boardCache.get(id);

  const digest = createHash("sha256").update(`clavis:board:${id}`).digest();
  const pool = snippetsFor(language, difficulty).map((snippet) => normalizeCode(snippet.code));
  const ordered = seededShuffle(pool, digest.readUInt32BE(0));
  const target = boardTargetChars(limit);
  let code = "";
  let cursor = 0;
  while (code.length < target && ordered.length) {
    code += `${code ? "\n\n" : ""}${ordered[cursor % ordered.length]}`;
    cursor += 1;
  }

  const challenge = {
    id: boardChallengeId(language, difficulty, limit),
    boardId: id,
    language,
    difficulty,
    limit,
    title: boardTitle(language, difficulty, limit),
    code,
    chars: code.length,
  };
  boardCache.set(id, challenge);
  return challenge;
}

function publicChallenge(challenge) {
  const { code, ...metadata } = challenge;
  return metadata;
}

function isBotUser(user) {
  return Boolean(user?.bot?.flaggedAt);
}

function publicBot(user) {
  if (!isBotUser(user)) return null;
  const reasons = Array.isArray(user.bot.reasons) ? user.bot.reasons : [];
  return {
    flaggedAt: user.bot.flaggedAt,
    lastDetectedAt: user.bot.lastDetectedAt || user.bot.flaggedAt,
    risk: Number(user.bot.risk) || 0,
    peakWpm: Number(user.bot.peakWpm) || 0,
    reasons: reasons.map((reason) => ({
      code: reason.code,
      label: reason.label,
      detail: reason.detail,
      detectedAt: reason.detectedAt || user.bot.flaggedAt,
    })),
  };
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    createdAt: user.createdAt,
    isBot: isBotUser(user),
    bot: publicBot(user),
  };
}

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(password, salt, 64).toString("hex") };
}

function verifyPassword(password, user) {
  const attempted = scryptSync(password, user.passwordSalt, 64);
  const stored = Buffer.from(user.passwordHash, "hex");
  return attempted.length === stored.length && timingSafeEqual(attempted, stored);
}

function parseCookies(value) {
  const cookies = {};
  for (const part of String(value || "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name) cookies[name] = rest.join("=");
  }
  return cookies;
}

function isSecure(request) {
  if (request.socket?.encrypted) return true;
  const forwarded = String(request.headers["x-forwarded-proto"] || "");
  return forwarded.split(",")[0].trim().toLowerCase() === "https";
}

function clientIp(request) {
  const forwarded = String(request.headers["x-forwarded-for"] || "");
  return forwarded.split(",")[0].trim() || request.socket.remoteAddress || "unknown";
}

function sessionCookie(token, { secure = false, sameSite = "Lax" } = {}) {
  const secureFlag = secure ? "; Secure" : "";
  return `${COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=${Math.floor(SESSION_TTL / 1000)}; SameSite=${sameSite}${secureFlag}`;
}

function clearSessionCookie({ secure = false, sameSite = "Lax" } = {}) {
  const secureFlag = secure ? "; Secure" : "";
  return `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=${sameSite}${secureFlag}`;
}

async function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  await storage.setSession(token, { userId, expiresAt: Date.now() + SESSION_TTL });
  return token;
}

async function currentUser(headers) {
  const token = parseCookies(headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const session = await storage.getSession(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    await storage.deleteSession(token);
    return null;
  }
  return db.users.find((user) => user.id === session.userId) || null;
}

async function rateLimit(ip, bucket, max, windowMs) {
  return storage.rateLimit(`${ip}:${bucket}`, max, windowMs);
}

function rankedScores(challengeId, { bots = false } = {}) {
  const botUsers = new Set(db.users.filter(isBotUser).map((user) => user.id));
  return db.scores
    .filter(
      (score) =>
        score.challengeId === challengeId && botUsers.has(score.userId) === Boolean(bots),
    )
    .sort(
      (a, b) =>
        b.wpm - a.wpm ||
        a.duration - b.duration ||
        new Date(a.createdAt) - new Date(b.createdAt),
    );
}

function rankOf(score, challengeId) {
  const rank = rankedScores(challengeId).findIndex((entry) => entry.id === score.id) + 1;
  return rank || null;
}

function scoreRunLabel(score) {
  if (!score) return "no retained run";
  const challengeId = String(score.challengeId || "");
  if (challengeId.startsWith("daily:")) return `daily · ${challengeId.slice(6)}`;
  const limit = Number(score.limit || challengeId.split(":").at(-1));
  return `${score.language || "code"} · ${score.difficulty || "board"}${limit ? ` · ${limit}s` : ""}`;
}

function bestBotScore(userId) {
  return (
    db.scores
      .filter((score) => score.userId === userId)
      .sort(
        (a, b) =>
          b.wpm - a.wpm ||
          a.duration - b.duration ||
          new Date(a.createdAt) - new Date(b.createdAt),
      )[0] || null
  );
}

function botLeaderboard() {
  return db.users
    .filter(isBotUser)
    .map((user) => {
      const best = bestBotScore(user.id);
      return {
        userId: user.id,
        username: user.username,
        wpm: best?.wpm ?? (Number(user.bot.peakWpm) || 0),
        raw: best?.raw ?? null,
        accuracy: best?.accuracy ?? null,
        consistency: best?.consistency ?? null,
        duration: best?.duration ?? null,
        run: scoreRunLabel(best),
        challengeId: best?.challengeId || null,
        boardId: best?.boardId || null,
        createdAt: best?.createdAt || user.bot.flaggedAt,
        bot: publicBot(user),
      };
    })
    .sort(
      (a, b) =>
        b.wpm - a.wpm ||
        new Date(a.bot.flaggedAt) - new Date(b.bot.flaggedAt) ||
        a.username.localeCompare(b.username),
    );
}

function botRankOf(userId) {
  const rank = botLeaderboard().findIndex((entry) => entry.userId === userId) + 1;
  return rank || null;
}

function applyBaseHeaders(request, response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (CORS_ORIGINS.length) {
    const origin = request.headers.origin;
    if (origin && CORS_ORIGINS.includes(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Vary", "Origin");
    }
  }
}

function json(response, status, body, headers = {}) {
  if (status === 204) {
    response.writeHead(204, headers);
    response.end();
    return;
  }
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    ...headers,
  });
  response.end(payload);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new ApiError(413, "payload too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function parseJson(raw) {
  if (!raw) return {};
  if (new TextEncoder().encode(raw).length > 64 * 1024) {
    throw new ApiError(413, "payload too large");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, "invalid json");
  }
}

function numberField(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ApiError(400, `${label} must be a number`);
  return number;
}

function telemetryCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Math.round(number), 1_000_000);
}

function normalizedTelemetry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const intervals = (Array.isArray(value.intervals) ? value.intervals : [])
    .slice(-BOT_MAX_TELEMETRY_INTERVALS)
    .map((interval) => Number(interval))
    .filter((interval) => Number.isFinite(interval) && interval >= 0 && interval <= 60_000)
    .sort((a, b) => a - b);
  return {
    keystrokes: telemetryCount(value.keystrokes),
    backspaces: telemetryCount(value.backspaces),
    pasteAttempts: telemetryCount(value.pasteAttempts),
    bulkInputs: telemetryCount(value.bulkInputs),
    bulkInputChars: telemetryCount(value.bulkInputChars),
    untrustedEvents: telemetryCount(value.untrustedEvents),
    focusLosses: telemetryCount(value.focusLosses),
    automation: value.automation === true,
    intervals,
  };
}

function percentile(sorted, fraction) {
  if (!sorted.length) return null;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round((sorted.length - 1) * fraction)),
  );
  return sorted[index];
}

function addBotSignal(signals, code, label, detail, weight) {
  if (signals.some((signal) => signal.code === code)) return;
  signals.push({ code, label, detail, weight });
}

function detectBotSignals({
  user,
  challenge,
  clientId,
  wpm,
  raw,
  accuracy,
  consistency,
  duration,
  telemetry,
}) {
  const signals = [];
  const add = (...args) => addBotSignal(signals, ...args);

  if (wpm > 300) {
    add(
      "impossible_speed",
      "impossible speed",
      `${Math.round(wpm)} wpm is above the 300 wpm hard ceiling`,
      100,
    );
  } else if (wpm >= 280) {
    add(
      "extreme_speed",
      "extreme speed",
      `${Math.round(wpm)} wpm is above the 280 wpm suspicion threshold`,
      85,
    );
  } else if (wpm > 250) {
    add(
      "high_speed",
      "high speed outlier",
      `${Math.round(wpm)} wpm is unusually fast for code`,
      35,
    );
  } else if (wpm > 230) {
    add("elevated_speed", "elevated speed", `${Math.round(wpm)} wpm is very fast`, 10);
  }

  if (raw > 380) {
    add(
      "impossible_raw_speed",
      "impossible raw speed",
      `${Math.round(raw)} raw wpm exceeds the input ceiling`,
      100,
    );
  } else if (raw > 320) {
    add(
      "extreme_raw_speed",
      "extreme raw speed",
      `${Math.round(raw)} raw wpm is outside the human envelope`,
      70,
    );
  } else if (raw > 280) {
    add("high_raw_speed", "high raw speed", `${Math.round(raw)} raw wpm is very fast`, 25);
  }

  if (wpm >= 275 && accuracy >= 99.5 && consistency >= 99) {
    add(
      "too_clean",
      "superhuman precision",
      `${Math.round(wpm)} wpm at ${accuracy}% accuracy and ${consistency}% consistency`,
      50,
    );
  }

  if (wpm > 220 && duration <= 4.5) {
    add(
      "short_burst",
      "burst anomaly",
      `${Math.round(wpm)} wpm in only ${duration}s`,
      30,
    );
  }

  if (telemetry) {
    if (telemetry.automation) {
      add(
        "automation_signature",
        "automation signature",
        "the browser reported navigator.webdriver",
        100,
      );
    }
    if (telemetry.pasteAttempts > 0) {
      add(
        "clipboard_input",
        "clipboard input",
        `${telemetry.pasteAttempts} paste attempt(s) during a ranked run`,
        100,
      );
    }
    if (telemetry.bulkInputChars > 8) {
      add(
        "bulk_insert",
        "bulk insertion",
        `${telemetry.bulkInputChars} characters arrived in one input event`,
        100,
      );
    }
    if (telemetry.untrustedEvents > 0) {
      add(
        "synthetic_input",
        "synthetic input",
        `${telemetry.untrustedEvents} script-generated input event(s)`,
        100,
      );
    }

    const intervals = telemetry.intervals;
    if (intervals.length >= 40) {
      const p05 = percentile(intervals, 0.05);
      const median = percentile(intervals, 0.5);
      const mean = intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length;
      const variance =
        intervals.reduce((sum, interval) => sum + (interval - mean) ** 2, 0) / intervals.length;
      const coefficient = mean ? Math.sqrt(variance) / mean : 0;

      if (p05 !== null && p05 < 4) {
        add(
          "impossible_cadence",
          "impossible keystroke cadence",
          `5th percentile gap was ${Math.round(p05)}ms`,
          80,
        );
      }
      if (median !== null && median < 12) {
        add(
          "superhuman_cadence",
          "superhuman keystroke cadence",
          `median key gap was ${Math.round(median)}ms`,
          80,
        );
      } else if (median !== null && median < 18 && wpm > 180) {
        add(
          "cadence_mismatch",
          "cadence mismatch",
          `median key gap was ${Math.round(median)}ms at ${Math.round(wpm)} wpm`,
          40,
        );
      }
      if (coefficient < 0.04 && intervals.length >= 80 && wpm > 80) {
        add(
          "metronomic_cadence",
          "metronomic cadence",
          `keystroke rhythm varied by only ${Math.round(coefficient * 100)}%`,
          50,
        );
      }
    }
  }

  const repeated = db.scores.find(
    (score) =>
      score.userId === user.id &&
      score.challengeId === challenge.id &&
      Math.abs(Number(score.wpm) - wpm) < 0.01 &&
      Math.abs(Number(score.raw) - raw) < 0.01 &&
      Math.abs(Number(score.accuracy) - accuracy) < 0.01 &&
      Math.abs(Number(score.duration) - duration) < 0.01,
  );
  if (repeated && wpm > 180) {
    add(
      "cloned_run",
      "cloned run",
      "speed, raw speed, accuracy and duration exactly match an earlier run",
      40,
    );
  }

  const sharedTestId = db.scores.find(
    (score) => score.clientId === clientId && score.userId !== user.id,
  );
  if (sharedTestId) {
    add(
      "shared_test_id",
      "shared test id",
      "the same submission id was used by another account",
      100,
    );
  }

  const risk = signals.reduce((sum, signal) => sum + signal.weight, 0);
  return { signals, risk };
}

function flagUserAsBot(user, signals, { risk, wpm }) {
  const now = new Date().toISOString();
  if (!user.bot || !user.bot.flaggedAt) {
    user.bot = { flaggedAt: now, reasons: [] };
  }
  if (!Array.isArray(user.bot.reasons)) user.bot.reasons = [];
  for (const signal of signals) {
    if (user.bot.reasons.some((reason) => reason.code === signal.code)) continue;
    user.bot.reasons.push({ ...signal, detectedAt: now });
  }
  user.bot.lastDetectedAt = now;
  user.bot.risk = Math.max(Number(user.bot.risk) || 0, Math.round(risk));
  user.bot.peakWpm = Math.max(Number(user.bot.peakWpm) || 0, Math.round(wpm));
}

export async function handleApi(options) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await handleApiOnce(options);
    } catch (error) {
      if (error?.code === "DB_CONFLICT" && attempt < 3) continue;
      throw error;
    }
  }
  throw new ApiError(503, "the store is busy — try again");
}

async function handleApiOnce({
  method,
  pathname,
  searchParams,
  headers,
  body: rawBody,
  ip,
  secure = false,
  sameSite = "Lax",
}) {
  await loadState();
  const reply = (status, payload, extraHeaders = {}) => ({
    status,
    body: payload,
    headers: extraHeaders,
  });

  if (method === "GET" && pathname === "/api/me") {
    const user = await currentUser(headers);
    return reply(200, { user: user ? publicUser(user) : null });
  }

  if (method === "GET" && pathname === "/api/daily") {
    // The browser needs the text to type it. The leaderboard response omits it again.
    return reply(200, { challenge: getDaily() });
  }

  if (method === "GET" && pathname === "/api/leaderboard") {
    const challenge = getDaily();
    const all = rankedScores(challenge.id, { bots: false });
    const user = await currentUser(headers);
    const mine = user ? all.find((score) => score.userId === user.id) : null;
    const entries = all.slice(0, 20).map((score, index) => ({
      rank: index + 1,
      userId: score.userId,
      username: score.username,
      wpm: score.wpm,
      accuracy: score.accuracy,
      duration: score.duration,
      createdAt: score.createdAt,
      isMe: Boolean(user && score.userId === user.id),
    }));
    return reply(200, {
      challenge: publicChallenge(challenge),
      entries,
      total: all.length,
      account: user ? publicUser(user) : null,
      me: mine
        ? {
            rank: rankOf(mine, challenge.id),
            wpm: mine.wpm,
            accuracy: mine.accuracy,
            duration: mine.duration,
          }
        : null,
    });
  }

  if (method === "GET" && pathname === "/api/board") {
    const query = normalizeBoardQuery({
      language: searchParams.get("language"),
      difficulty: searchParams.get("difficulty"),
      limit: searchParams.get("limit"),
    });
    if (!query) throw new ApiError(400, "invalid board selection");

    const challenge = getBoardChallenge(query.language, query.difficulty, query.limit);
    const all = rankedScores(challenge.id, { bots: false });
    const user = await currentUser(headers);
    const mine = user ? all.find((score) => score.userId === user.id) : null;
    const entries = all.slice(0, 20).map((score, index) => ({
      rank: index + 1,
      userId: score.userId,
      username: score.username,
      wpm: score.wpm,
      accuracy: score.accuracy,
      duration: score.duration,
      createdAt: score.createdAt,
      isMe: Boolean(user && score.userId === user.id),
    }));
    return reply(200, {
      challenge,
      board: {
        boardId: challenge.boardId,
        entries,
        total: all.length,
        account: user ? publicUser(user) : null,
        me: mine
          ? {
              rank: rankOf(mine, challenge.id),
              wpm: mine.wpm,
              accuracy: mine.accuracy,
              duration: mine.duration,
            }
          : null,
      },
    });
  }

  if (method === "GET" && pathname === "/api/bots") {
    const user = await currentUser(headers);
    const all = botLeaderboard();
    const entries = all.slice(0, 50).map((entry, index) => ({
      ...entry,
      rank: index + 1,
      isMe: Boolean(user && entry.userId === user.id),
    }));
    return reply(200, {
      entries,
      total: all.length,
      account: user ? publicUser(user) : null,
    });
  }

  if (method === "POST" && (pathname === "/api/register" || pathname === "/api/login")) {
    if (!(await rateLimit(ip, "auth", 12, 10 * 60 * 1000))) {
      throw new ApiError(429, "too many attempts — try again in a few minutes");
    }
    const body = parseJson(rawBody);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    if (!/^[A-Za-z0-9_]{3,18}$/.test(username)) {
      throw new ApiError(400, "username must be 3–18 letters, numbers or underscores");
    }
    if (password.length < 8 || password.length > 128) {
      throw new ApiError(400, "password must be 8–128 characters");
    }
    const usernameKey = username.toLowerCase();
    const existing = db.users.find((user) => user.usernameKey === usernameKey);

    if (pathname === "/api/register") {
      if (existing) throw new ApiError(409, "that username is already taken");
      const { salt, hash } = hashPassword(password);
      const user = {
        id: randomUUID(),
        username,
        usernameKey,
        passwordSalt: salt,
        passwordHash: hash,
        createdAt: new Date().toISOString(),
      };
      db.users.push(user);
      await persistDb();
      const token = await createSession(user.id);
      return reply(
        200,
        { user: publicUser(user) },
        { "Set-Cookie": sessionCookie(token, { secure, sameSite }) },
      );
    }

    if (!existing || !verifyPassword(password, existing)) {
      throw new ApiError(401, "username or password is incorrect");
    }
    const token = await createSession(existing.id);
    return reply(
      200,
      { user: publicUser(existing) },
      { "Set-Cookie": sessionCookie(token, { secure, sameSite }) },
    );
  }

  if (method === "POST" && pathname === "/api/logout") {
    const token = parseCookies(headers.cookie)[COOKIE_NAME];
    if (token) await storage.deleteSession(token);
    return reply(
      200,
      { ok: true },
      { "Set-Cookie": clearSessionCookie({ secure, sameSite }) },
    );
  }

  if (method === "POST" && pathname === "/api/scores") {
    const user = await currentUser(headers);
    if (!user) throw new ApiError(401, "sign in before posting a score");
    if (!(await rateLimit(ip, "scores", 40, 60 * 60 * 1000))) {
      throw new ApiError(429, "too many submissions — slow down a little");
    }

    const body = parseJson(rawBody);
    const clientId = String(body.clientId || "").slice(0, 80);
    if (!clientId) throw new ApiError(400, "missing test id");

    const daily = getDaily();
    const query = normalizeBoardQuery({
      language: body.language,
      difficulty: body.difficulty,
      limit: body.limit,
    });
    let challenge = null;
    let isBoard = false;
    if (body.challengeId === daily.id) {
      challenge = daily;
    } else if (query) {
      const candidate = getBoardChallenge(query.language, query.difficulty, query.limit);
      if (body.challengeId === candidate.id) {
        challenge = candidate;
        isBoard = true;
      }
    }
    if (!challenge) throw new ApiError(400, "unknown challenge");

    const wpm = numberField(body.wpm, "wpm");
    const raw = numberField(body.raw, "raw");
    const accuracy = numberField(body.accuracy, "accuracy");
    const consistency = numberField(body.consistency, "consistency");
    const duration = numberField(body.duration, "duration");
    const chars = numberField(body.chars, "chars");

    if (wpm < 1) throw new ApiError(400, "wpm is out of range");
    if (raw < 0) throw new ApiError(400, "raw speed is out of range");
    if (accuracy < 0 || accuracy > 100) throw new ApiError(400, "accuracy is out of range");
    if (consistency < 0 || consistency > 100) {
      throw new ApiError(400, "consistency is out of range");
    }
    if (duration < 0.2 || duration > 1800) throw new ApiError(400, "duration is out of range");
    if (chars !== challenge.chars) throw new ApiError(400, "snippet length does not match");
    if (body.language !== challenge.language) throw new ApiError(400, "language does not match");
    if (Number(body.limit) !== challenge.limit) throw new ApiError(400, "time limit does not match");
    if (isBoard && body.difficulty !== challenge.difficulty) {
      throw new ApiError(400, "difficulty does not match");
    }

    const telemetry = normalizedTelemetry(body.telemetry);
    const existingClient = db.scores.find(
      (score) => score.userId === user.id && score.clientId === clientId,
    );
    if (existingClient) {
      const replayed =
        existingClient.challengeId !== challenge.id ||
        Math.abs(Number(existingClient.wpm) - wpm) > 1 ||
        Math.abs(Number(existingClient.raw) - raw) > 1 ||
        Math.abs(Number(existingClient.accuracy) - accuracy) > 1;
      if (replayed && !isBotUser(user)) {
        flagUserAsBot(
          user,
          [
            {
              code: "test_id_replay",
              label: "test id replay",
              detail: "the same test id was resubmitted with a different result",
              weight: 100,
            },
          ],
          { risk: 100, wpm: Math.min(wpm, BOT_MAX_STORED_WPM) },
        );
        await persistDb();
      }
      return reply(200, {
        ok: true,
        improved: false,
        rank: isBotUser(user) ? null : rankOf(existingClient, existingClient.challengeId),
        botRank: isBotUser(user) ? botRankOf(user.id) : null,
        flagged: isBotUser(user),
        bot: publicBot(user),
        account: publicUser(user),
      });
    }

    const detection = detectBotSignals({
      user,
      challenge,
      clientId,
      wpm,
      raw,
      accuracy,
      consistency,
      duration,
      telemetry,
    });
    const wasBot = isBotUser(user);
    const flagged = wasBot || detection.risk >= BOT_RISK_THRESHOLD;
    if (flagged && detection.signals.length) {
      flagUserAsBot(user, detection.signals, {
        risk: detection.risk,
        wpm: Math.min(wpm, BOT_MAX_STORED_WPM),
      });
    }

    if (!flagged) {
      if (raw < wpm - 10) throw new ApiError(400, "raw speed is out of range");
      if (duration < 3) throw new ApiError(400, "duration is out of range");
      if (isBoard && (duration < challenge.limit - 1 || duration > challenge.limit + 15)) {
        throw new ApiError(400, "timed board run did not last the full time");
      }
      if (wpm > 300) throw new ApiError(400, "wpm is out of range");
      if (accuracy < 85) throw new ApiError(400, "accuracy must be at least 85%");
      if (raw > 400) throw new ApiError(400, "raw speed is out of range");
      const theoreticalMax = (challenge.chars / 5) / (duration / 60);
      if (wpm > Math.ceil(theoreticalMax) + 5) {
        throw new ApiError(400, "that speed is not possible for this snippet");
      }
    }

    const storedWpm = Math.min(wpm, BOT_MAX_STORED_WPM);
    const storedRaw = Math.min(raw, BOT_MAX_STORED_WPM);
    const currentBest = db.scores.find(
      (score) => score.userId === user.id && score.challengeId === challenge.id,
    );
    if (currentBest && storedWpm <= currentBest.wpm) {
      if (flagged) await persistDb();
      return reply(200, {
        ok: true,
        improved: false,
        rank: flagged ? null : rankOf(currentBest, challenge.id),
        botRank: flagged ? botRankOf(user.id) : null,
        flagged,
        bot: publicBot(user),
        account: publicUser(user),
      });
    }

    const score = {
      id: randomUUID(),
      clientId,
      userId: user.id,
      username: user.username,
      challengeId: challenge.id,
      boardId: isBoard ? challenge.boardId : null,
      language: challenge.language,
      difficulty: isBoard ? challenge.difficulty : "daily",
      limit: challenge.limit,
      wpm: storedWpm,
      raw: storedRaw,
      accuracy,
      consistency,
      duration,
      risk: detection.risk,
      signals: detection.signals.map((signal) => signal.code),
      bot: flagged,
      botEvidence: flagged && !wasBot,
      createdAt: new Date().toISOString(),
    };

    if (currentBest) {
      Object.assign(currentBest, score, { id: currentBest.id });
    } else {
      db.scores.push(score);
    }
    await persistDb();

    return reply(200, {
      ok: true,
      improved: true,
      rank: flagged ? null : rankOf(currentBest ? currentBest : score, challenge.id),
      botRank: flagged ? botRankOf(user.id) : null,
      flagged,
      bot: publicBot(user),
      account: publicUser(user),
    });
  }

  throw new ApiError(404, "not found");
}

function serveStatic(request, response, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return json(response, 400, { error: "bad path" });
  }
  if (decoded.includes("..") || decoded.split("/").some((part) => part.startsWith("."))) {
    return json(response, 404, { error: "not found" });
  }
  if (decoded === "/" || decoded === "/index.html") decoded = "/index.html";
  if (decoded.startsWith("/server/")) return json(response, 404, { error: "not found" });

  const filePath = path.resolve(ROOT, `.${decoded}`);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    return json(response, 403, { error: "forbidden" });
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return json(response, 404, { error: "not found" });
  }

  const extension = path.extname(filePath).toLowerCase();
  response.setHeader("Content-Type", MIME_TYPES[extension] || "application/octet-stream");
  const revalidate = [".html", ".js", ".css"].includes(extension);
  response.setHeader(
    "Cache-Control",
    revalidate ? "no-cache" : "public, max-age=3600",
  );
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!response.headersSent) json(response, 500, { error: "could not read file" });
    else response.destroy();
  });
  stream.pipe(response);
}

const server = http.createServer(async (request, response) => {
  applyBaseHeaders(request, response);

  if (request.method === "OPTIONS") {
    if (CORS_ORIGINS.length) {
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Content-Type");
      response.setHeader("Access-Control-Max-Age", "600");
    }
    return json(response, 204);
  }

  try {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      const body =
        request.method === "GET" || request.method === "HEAD" ? "" : await readBody(request);
      const result = await handleApi({
        method: request.method,
        pathname: url.pathname,
        searchParams: url.searchParams,
        headers: request.headers,
        body,
        ip: clientIp(request),
        secure: isSecure(request),
        sameSite: CORS_ORIGINS.length ? "None" : "Lax",
      });
      return json(response, result.status, result.body, result.headers);
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json(response, 405, { error: "method not allowed" });
    }
    return serveStatic(request, response, url.pathname);
  } catch (error) {
    if (error instanceof ApiError) return json(response, error.status, { error: error.message });
    console.error(error);
    return json(response, 500, { error: "server error" });
  }
});

const runningOnNetlify = Boolean(
  process.env.NETLIFY ||
    process.env.NETLIFY_BLOBS_CONTEXT ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.LAMBDA_TASK_ROOT,
);
const isDirectRun =
  !runningOnNetlify &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  server.listen(PORT, HOST, () => {
    console.log(`clavis is running at http://localhost:${PORT}`);
    console.log(`daily challenge: ${getDaily().id} · ${getDaily().title}`);
  });
}

export { server };
