import {
  LANGUAGES,
  DIFFICULTIES,
  getLanguage,
  snippetsFor,
} from "./snippets.js";

const STORAGE_KEY = "clavis.v1";
const LEGACY_STORAGE_KEY = "progtype.v1";
const DAY_MS = 86_400_000;

const THEMES = [
  { id: "serika-dark", name: "ink", bg: "#1b1c19", text: "#e6e1d3", accent: "#d9a84e" },
  { id: "serika-light", name: "parchment", bg: "#efe9dc", text: "#34322b", accent: "#8c5d22" },
  { id: "nord", name: "fjord", bg: "#2e3440", text: "#d8dee9", accent: "#88c0d0" },
  { id: "dracula", name: "nocturne", bg: "#282a36", text: "#f8f8f2", accent: "#bd93f9" },
  { id: "botanical", name: "moss", bg: "#1e2320", text: "#e6e4d5", accent: "#a9b665" },
  { id: "carbon", name: "ash", bg: "#313131", text: "#f8f8f2", accent: "#f6c177" },
];

const KEYWORDS = {
  python: [
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif",
    "else", "except", "False", "finally", "for", "from", "global", "if", "import", "in", "is",
    "lambda", "None", "nonlocal", "not", "or", "pass", "raise", "return", "True", "try", "while",
    "with", "yield", "self",
  ],
  javascript: [
    "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default",
    "delete", "do", "else", "export", "extends", "false", "finally", "for", "from", "function", "get",
    "if", "import", "in", "instanceof", "let", "new", "null", "of", "return", "set", "static",
    "super", "switch", "this", "throw", "true", "try", "typeof", "undefined", "var", "while", "yield",
  ],
  typescript: [
    "any", "as", "async", "await", "boolean", "break", "case", "catch", "class", "const", "continue",
    "declare", "default", "else", "enum", "export", "extends", "false", "finally", "for", "from",
    "function", "if", "implements", "import", "in", "interface", "keyof", "let", "namespace", "never",
    "new", "null", "number", "of", "private", "protected", "public", "readonly", "return", "static",
    "string", "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
    "unknown", "var", "while",
  ],
  rust: [
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "Err",
    "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "None",
    "Ok", "pub", "ref", "return", "self", "Self", "Some", "static", "struct", "super", "trait",
    "true", "type", "unsafe", "use", "where", "while", "u16", "u32", "f64", "Vec",
  ],
  go: [
    "break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough", "for",
    "func", "go", "goto", "if", "import", "interface", "map", "nil", "package", "range", "return",
    "select", "struct", "switch", "type", "var", "error", "string", "int", "bool",
  ],
  sql: [
    "select", "from", "where", "group", "by", "order", "having", "join", "inner", "left", "right",
    "on", "as", "and", "or", "not", "null", "desc", "asc", "limit", "count", "avg", "round", "max",
    "min", "with", "now", "interval", "days", "create", "insert", "update", "delete", "table",
  ],
};

const STRING_PATTERNS = [
  /[rRbBuUfF]{0,2}("""[\s\S]*?"""|'''[\s\S]*?''')/g,
  /"(?:\\.|[^"\\])*"/g,
  /'(?:\\.|[^'\\])*'/g,
  /`(?:\\.|[^`\\])*`/g,
];

const BLOCK_COMMENT_LANGUAGES = new Set(["javascript", "typescript", "css", "rust", "go", "sql"]);
const SLASH_COMMENT_LANGUAGES = new Set(["javascript", "typescript", "rust", "go", "sql"]);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const el = {};
let store;
let activeTest = null;
let lastResult = null;
let repeatSnippet = null;
let currentView = "test";
let toastTimer = null;
let clearArmed = false;
let clearTimer = null;
let audioContext = null;
let caretFrame = null;
let restartArmed = false;
let restartTimer = null;
let commandSelection = 0;
let commandResults = [];
const snippetBags = new Map();

function defaultSettings() {
  return {
    theme: "serika-dark",
    language: "python",
    limit: 30,
    difficulty: "mixed",
    liveWpm: true,
    smoothCaret: true,
    autoIndent: true,
    autoPairs: true,
    syntaxColors: true,
    sounds: false,
  };
}

function createInitialStore() {
  return {
    version: 1,
    profile: {
      name: "guest",
      joined: new Date().toISOString(),
    },
    settings: defaultSettings(),
    tests: [],
  };
}

function normalizeStore(raw) {
  const settings = { ...defaultSettings(), ...(raw?.settings || {}) };
  const languageIds = LANGUAGES.map((language) => language.id);
  if (!languageIds.includes(settings.language)) settings.language = "python";
  if (!DIFFICULTIES.includes(settings.difficulty)) settings.difficulty = "mixed";
  if (![0, 15, 30, 60, 120].includes(Number(settings.limit))) settings.limit = 30;
  settings.limit = Number(settings.limit);
  if (!THEMES.some((theme) => theme.id === settings.theme)) settings.theme = "serika-dark";

  return {
    version: 1,
    profile: {
      name: String(raw?.profile?.name || "guest").slice(0, 18),
      joined: raw?.profile?.joined || new Date().toISOString(),
    },
    settings,
    tests: Array.isArray(raw?.tests)
      ? raw.tests
          .filter((test) => test && !String(test.id || "").startsWith("demo_"))
          .filter((test) => test.language && Number.isFinite(Number(test.wpm)))
          .map((test) => ({
            ...test,
            wpm: Number(test.wpm),
            raw: Number(test.raw || test.wpm),
            accuracy: Number(test.accuracy || 100),
            consistency: Number(test.consistency || 0),
            duration: Number(test.duration || 0),
            correct: Number(test.correct || 0),
            incorrect: Number(test.incorrect || 0),
            auto: Number(test.auto || 0),
            errors: Number(test.errors || 0),
            samples: Array.isArray(test.samples) ? test.samples : [],
          }))
          .slice(-200)
      : [],
  };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const normalized = normalizeStore(JSON.parse(raw));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return normalized;
    }
  } catch (error) {
    console.warn("Could not read local data.", error);
  }
  const fresh = createInitialStore();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch (error) {
    console.warn("Could not seed local data.", error);
  }
  return fresh;
}

function saveStore() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch (error) {
    console.warn("Could not save local data.", error);
  }
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function dateKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours) return `${hours}h ${minutes}m`;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

function formatTestTime(seconds) {
  if (seconds < 60) return `${Math.round(seconds * 10) / 10}s`;
  return formatDuration(seconds);
}

function formatDateShort(value) {
  const date = new Date(value);
  const today = startOfDay(new Date());
  const target = startOfDay(date);
  const diff = Math.round((today - target) / DAY_MS);
  if (diff === 0) return "today";
  if (diff === 1) return "yesterday";
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(date).toLowerCase();
}

function formatDateFull(value) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value)).toLowerCase();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function niceMax(value) {
  const max = Math.max(10, value);
  const step = max <= 40 ? 10 : max <= 100 ? 20 : max <= 240 ? 40 : 100;
  return Math.ceil(max / step) * step;
}

function buildSyntaxMap(code, language) {
  const map = new Array(code.length).fill("");
  const occupied = new Array(code.length).fill(false);

  const paint = (start, end, className) => {
    for (let i = start; i < end && i < code.length; i += 1) {
      if (!occupied[i]) {
        map[i] = className;
        occupied[i] = true;
      }
    }
  };

  const paintStrings = () => {
    STRING_PATTERNS.forEach((pattern) => {
      const regex = new RegExp(pattern.source, pattern.flags);
      for (const match of code.matchAll(regex)) paint(match.index, match.index + match[0].length, "str");
    });
  };

  const paintRegex = (source, flags, className) => {
    const regex = new RegExp(source, flags);
    for (const match of code.matchAll(regex)) paint(match.index, match.index + match[0].length, className);
  };

  paintStrings();

  if (language === "html") {
    paintRegex("<!--[\\s\\S]*?-->", "g", "com");
    paintRegex("<\\/?", "g", "punc");
    paintRegex("\\b([a-zA-Z_:][\\w:.-]*)(?=\\s*=)", "g", "attr");
    const tagRegex = /<\/?([a-zA-Z][\w-]*)/g;
    for (const match of code.matchAll(tagRegex)) {
      const nameStart = match.index + match[0].indexOf(match[1]);
      paint(nameStart, nameStart + match[1].length, "tag");
    }
    paintRegex("&[a-zA-Z#\\d]+;", "g", "num");
    return map;
  }

  if (language === "css") {
    paintRegex("/\\*[\\s\\S]*?\\*/", "g", "com");
    paintRegex("(?<![-\\w])--[\\w-]+", "g", "prop");
    paintRegex("\\b([a-z-]+)(?=\\s*:)", "g", "prop");
    paintRegex("@[a-z-]+", "g", "key");
    paintRegex("[.#][\\w-]+", "g", "tag");
    paintRegex("#[0-9a-fA-F]{3,8}\\b", "g", "num");
    paintRegex("\\b\\d+(?:\\.\\d+)?(?:px|rem|em|vh|vw|s|ms|%)?\\b", "g", "num");
    return map;
  }

  if (BLOCK_COMMENT_LANGUAGES.has(language)) {
    paintRegex("/\\*[\\s\\S]*?\\*/", "g", "com");
  }
  if (SLASH_COMMENT_LANGUAGES.has(language)) {
    paintRegex("//[^\\n]*", "g", "com");
  }
  if (language === "python") {
    paintRegex("#[^\\n]*", "g", "com");
    paintRegex("@[A-Za-z_]\\w*", "g", "fn");
  }
  if (language === "sql") {
    paintRegex("--[^\\n]*", "g", "com");
  }

  const words = KEYWORDS[language] || [];
  if (words.length) {
    const sorted = [...words].sort((a, b) => b.length - a.length);
    const flags = language === "sql" ? "gi" : "g";
    paintRegex(`\\b(${sorted.join("|")})\\b`, flags, "key");
  }

  paintRegex("\\b([A-Za-z_]\\w*)(?=\\s*\\()", "g", "fn");
  paintRegex("\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b", "g", "num");
  return map;
}

function statusCount(test, status) {
  return test.statuses.reduce((count, value) => count + (value === status ? 1 : 0), 0);
}

function elapsedOf(test) {
  if (!test.started) return 0;
  const end = test.finished ? test.finishedAt : performance.now();
  return Math.max(0, (end - test.startTime) / 1000);
}

function currentMetrics(test = activeTest) {
  if (!test) return { wpm: 0, raw: 0, accuracy: 100, correct: 0 };
  const seconds = elapsedOf(test);
  const denominator = Math.max(seconds, 0.8);
  const correct = statusCount(test, "correct");
  const wpm = test.started ? Math.max(0, Math.round((correct / 5) / (denominator / 60))) : 0;
  const raw = test.started ? Math.max(0, Math.round((test.typedCount / 5) / (denominator / 60))) : 0;
  const accuracy = test.typedCount
    ? Math.max(0, Math.min(100, Math.round((test.correctTyped / test.typedCount) * 100)))
    : 100;
  return { wpm, raw, accuracy, correct };
}

function consistencyOf(samples) {
  const values = samples.map((sample) => sample.wpm).filter((value) => Number.isFinite(value));
  if (values.length < 2) return values.length ? 100 : 0;
  const mean = average(values);
  if (!mean) return 0;
  const variance = average(values.map((value) => (value - mean) ** 2));
  const deviation = Math.sqrt(variance);
  return Math.max(0, Math.min(100, Math.round(100 - (deviation / mean) * 100)));
}

function computeStreaks(tests) {
  const days = [...new Set(tests.map((test) => dateKey(test.date)))].sort();
  if (!days.length) return { current: 0, best: 0 };

  const dayIndex = (key) => {
    const [year, month, day] = key.split("-").map(Number);
    return Math.round(new Date(year, month - 1, day).getTime() / DAY_MS);
  };

  let best = 1;
  let run = 1;
  for (let i = 1; i < days.length; i += 1) {
    if (dayIndex(days[i]) - dayIndex(days[i - 1]) === 1) run += 1;
    else run = 1;
    best = Math.max(best, run);
  }

  const todayKey = dateKey(new Date());
  const yesterdayKey = dateKey(new Date(Date.now() - DAY_MS));
  let cursor = days.includes(todayKey) ? todayKey : days.includes(yesterdayKey) ? yesterdayKey : null;
  let current = 0;
  while (cursor) {
    current += 1;
    const next = new Date(`${cursor}T12:00:00`);
    next.setDate(next.getDate() - 1);
    cursor = days.includes(dateKey(next)) ? dateKey(next) : null;
  }

  return { current, best };
}

function normalizeCode(code) {
  return String(code)
    .replace(/\r\n/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n+$/g, "");
}

const PAIR_OPENERS = new Set(["(", "[", "{", '"', "'", "`"]);
const BRACKET_CLOSERS = { ")": "(", "]": "[", "}": "{" };

// Map each bracket or quote to its partner so the editor can pre-fill closers.
// Strings and comments are skipped while matching brackets, which keeps the
// pairs honest for the small, valid snippets in the library.
function buildPairMap(code, language) {
  const pairs = new Map();
  const stack = [];
  const slashComments = ["javascript", "typescript", "rust", "go", "css"].includes(language);
  const hashComments = language === "python";
  const dashComments = language === "sql";
  let quote = null;
  let quoteStart = -1;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    const next = code[index + 1];

    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        if (quoteStart >= 0) {
          pairs.set(quoteStart, index);
          pairs.set(index, quoteStart);
        }
        quote = null;
        quoteStart = -1;
      }
      continue;
    }

    if (slashComments && char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (slashComments && char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (hashComments && char === "#") {
      lineComment = true;
      continue;
    }
    if (dashComments && char === "-" && next === "-") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      quoteStart = index;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") {
      stack.push({ char, index });
      continue;
    }
    if (BRACKET_CLOSERS[char]) {
      const opener = BRACKET_CLOSERS[char];
      for (let depth = stack.length - 1; depth >= 0; depth -= 1) {
        if (stack[depth].char === opener) {
          const open = stack[depth];
          stack.length = depth;
          pairs.set(open.index, index);
          pairs.set(index, open.index);
          break;
        }
      }
    }
  }

  return pairs;
}

function syntaxFor(snippet) {
  if (!store.settings.syntaxColors) return new Array(normalizeCode(snippet.code).length).fill("");
  return buildSyntaxMap(normalizeCode(snippet.code), store.settings.language);
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  el.toast.textContent = message;
  el.toast.classList.add("is-visible");
  toastTimer = window.setTimeout(() => el.toast.classList.remove("is-visible"), 2100);
}

function cssVariable(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function smoothPath(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y} l 0.01 0`;
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i += 1) {
    const previous = points[i - 1];
    const current = points[i];
    const middle = (previous.x + current.x) / 2;
    path += ` C ${middle} ${previous.y}, ${middle} ${current.y}, ${current.x} ${current.y}`;
  }
  return path;
}

function axisText(x, y, value, anchor = "end") {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" class="chart-axis-label">${value}</text>`;
}

function renderResultsChart(result) {
  const host = el.resultsChart;
  if (!host) return;

  let samples = Array.isArray(result.samples) ? result.samples.slice() : [];
  if (!samples.length) {
    samples = [
      { t: 0, wpm: 0, raw: 0, errors: 0 },
      { t: Math.max(result.duration, 1), wpm: result.wpm, raw: result.raw, errors: result.errors },
    ];
  }
  samples.sort((a, b) => a.t - b.t);
  if (samples[0].t > 0) samples.unshift({ t: 0, wpm: 0, raw: 0, errors: 0 });
  if (samples.at(-1).t < result.duration) {
    samples.push({ t: result.duration, wpm: result.wpm, raw: result.raw, errors: result.errors });
  }

  const accent = cssVariable("--accent");
  const sub = cssVariable("--sub");
  const error = cssVariable("--error");
  const width = 860;
  const height = 232;
  const pad = { left: 36, right: 13, top: 18, bottom: 28 };
  const maxX = Math.max(result.duration, 1);
  const maxY = niceMax(
    Math.max(result.wpm, result.raw, ...samples.map((sample) => Math.max(sample.wpm, sample.raw))) * 1.14,
  );
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const px = (time) => pad.left + (time / maxX) * plotW;
  const py = (value) => pad.top + plotH - (value / maxY) * plotH;

  const points = samples.map((sample) => ({
    x: px(sample.t),
    y: py(Math.min(sample.wpm, maxY)),
    rawY: py(Math.min(sample.raw, maxY)),
    errors: sample.errors,
  }));
  const line = smoothPath(points);
  const area = `${line} L ${points.at(-1).x} ${pad.top + plotH} L ${points[0].x} ${pad.top + plotH} Z`;
  const rawLine = smoothPath(points.map((point) => ({ x: point.x, y: point.rawY })));

  const yTicks = 4;
  let grid = "";
  for (let i = 0; i <= yTicks; i += 1) {
    const value = (maxY / yTicks) * i;
    const y = py(value);
    grid += `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" class="chart-grid-line" />`;
    grid += axisText(pad.left - 9, y + 3.5, Math.round(value));
  }

  const xTicks = [0, 0.5, 1];
  xTicks.forEach((ratio) => {
    const t = maxX * ratio;
    const x = px(t);
    grid += axisText(x, height - 7, `${Math.round(t)}s`, ratio === 0 ? "start" : ratio === 1 ? "end" : "middle");
  });

  let errorDots = "";
  let previousErrors = -1;
  points.forEach((point, index) => {
    const sample = samples[index];
    if (sample.errors > previousErrors && sample.errors > 0) {
      errorDots += `<circle cx="${point.x}" cy="${point.y}" r="2.8" fill="${error}" opacity="0.8" />`;
    }
    previousErrors = sample.errors;
  });
  const last = points.at(-1);

  host.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Words per minute over time">
      <defs>
        <linearGradient id="resultsWpmFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.2" />
          <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${grid}
      <path d="${area}" fill="url(#resultsWpmFill)" />
      <path d="${rawLine}" class="chart-raw-line" style="stroke:${sub}" />
      <path d="${line}" class="chart-wpm-line" style="stroke:${accent}" />
      ${errorDots}
      <circle cx="${last.x}" cy="${last.y}" r="3.3" fill="${accent}" />
      <circle cx="${last.x}" cy="${last.y}" r="6.5" fill="${accent}" opacity="0.15" />
    </svg>`;
}

function renderProfileChart(tests) {
  const host = el.profileChart;
  if (!host) return;
  const recent = [...tests].slice(-20);
  if (!recent.length) {
    host.innerHTML = '<div class="chart-empty">no tests yet — the graph starts after your first run</div>';
    return;
  }

  const accent = cssVariable("--accent");
  const sub = cssVariable("--sub-dim");
  const width = 860;
  const height = 232;
  const pad = { left: 36, right: 13, top: 18, bottom: 31 };
  const values = recent.map((test) => test.wpm);
  const maxY = niceMax(Math.max(...values, 10) * 1.16);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const px = (index) => pad.left + (recent.length === 1 ? plotW / 2 : (index / (recent.length - 1)) * plotW);
  const py = (value) => pad.top + plotH - (value / maxY) * plotH;

  const points = recent.map((test, index) => ({ x: px(index), y: py(test.wpm) }));
  const line = smoothPath(points);
  const area = `${line} L ${points.at(-1).x} ${pad.top + plotH} L ${points[0].x} ${pad.top + plotH} Z`;
  const avg = Math.round(average(values));
  const averageY = py(avg);

  let grid = "";
  for (let i = 0; i <= 4; i += 1) {
    const value = (maxY / 4) * i;
    const y = py(value);
    grid += `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" class="chart-grid-line" />`;
    grid += axisText(pad.left - 9, y + 3.5, Math.round(value));
  }
  grid += `<line x1="${pad.left}" y1="${averageY}" x2="${width - pad.right}" y2="${averageY}" stroke="${sub}" stroke-width="1" stroke-dasharray="3 5" opacity="0.6" />`;
  grid += axisText(width - pad.right, averageY - 5, `avg ${avg}`, "end");

  const firstDate = formatDateShort(recent[0].date);
  const lastDate = formatDateShort(recent.at(-1).date);
  const dots = points
    .map(
      (point, index) =>
        `<circle cx="${point.x}" cy="${point.y}" r="${recent.length > 12 && index % 2 ? 1.7 : 2.7}" fill="${accent}" opacity="${recent.length > 12 && index % 2 ? 0.45 : 0.95}" />`,
    )
    .join("");

  host.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Words per minute across recent tests">
      <defs>
        <linearGradient id="profileWpmFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accent}" stop-opacity="0.16" />
          <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${grid}
      <path d="${area}" fill="url(#profileWpmFill)" />
      <path d="${line}" class="chart-wpm-line" style="stroke:${accent}" />
      ${dots}
      ${axisText(pad.left, height - 7, firstDate, "start")}
      ${axisText(width - pad.right, height - 7, lastDate, "end")}
    </svg>`;
}

function renderProfileIdentity() {
  const name = store.profile.name || "guest";
  $$("[data-username]").forEach((node) => {
    node.textContent = name;
  });
  $$("[data-avatar]").forEach((node) => {
    node.textContent = (name[0] || "g").toUpperCase();
  });
  if (el.nameInput && document.activeElement !== el.nameInput) el.nameInput.value = name;
}

function renderProfile() {
  renderProfileIdentity();
  const tests = [...store.tests].sort((a, b) => new Date(a.date) - new Date(b.date));
  const recent = tests.slice(-30);
  const streaks = computeStreaks(tests);
  const totalTime = tests.reduce((sum, test) => sum + Number(test.duration || 0), 0);
  const best = tests.length ? Math.max(...tests.map((test) => test.wpm)) : 0;
  const avgWpm = Math.round(average(recent.map((test) => test.wpm)));
  const avgAcc = Math.round(average(recent.map((test) => test.accuracy)));

  const setStat = (key, value) => {
    const node = $(`[data-stat="${key}"]`, el.profileStats);
    if (node) node.textContent = value;
  };
  setStat("completed", tests.length);
  setStat("time", formatDuration(totalTime));
  setStat("best", best);
  setStat("avg", avgWpm);
  setStat("acc", `${avgAcc}%`);
  setStat("streak", streaks.current);

  const streakNote = $('[data-stat-note="streak"]', el.profileStats);
  if (streakNote) streakNote.textContent = streaks.best ? `best ${streaks.best} days` : "days in a row";
  const timeNote = $('[data-stat-note="time"]', el.profileStats);
  if (timeNote) timeNote.textContent = tests.length ? "focused practice" : "start a test";

  el.progressNote.textContent = recent.length ? `last ${recent.length} tests` : "last 20 tests";
  renderProfileChart(tests);

  const groups = new Map();
  tests.forEach((test) => {
    const current = groups.get(test.language);
    if (!current || test.wpm > current.wpm) groups.set(test.language, test);
  });
  const bestRows = [...groups.entries()].sort((a, b) => b[1].wpm - a[1].wpm).slice(0, 6);
  el.bestList.innerHTML = bestRows.length
    ? bestRows
        .map(([language, test]) => {
          const meta = getLanguage(language);
          return `<div class="best-row">
            <span class="dot" style="background:${meta.color}"></span>
            <span class="best-lang">${escapeHtml(meta.name)}</span>
            <strong>${test.wpm} <small>wpm</small></strong>
          </div>`;
        })
        .join("")
    : '<div class="best-empty">No records yet.<br />A personal best appears after your first test.</div>';

  renderHeatmap(tests);
  renderHistory(tests);
  renderLanguageMix(tests);
}

function renderHeatmap(tests) {
  const counts = new Map();
  tests.forEach((test) => {
    const key = dateKey(test.date);
    counts.set(key, (counts.get(key) || 0) + 1);
  });

  const today = startOfDay(new Date());
  const lastSunday = new Date(today);
  lastSunday.setDate(today.getDate() - today.getDay());
  const start = new Date(lastSunday);
  start.setDate(lastSunday.getDate() - 15 * 7);

  const cells = [];
  for (let i = 0; i < 112; i += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    const key = dateKey(date);
    const count = date > today ? 0 : counts.get(key) || 0;
    const level = count > 3 ? 4 : count > 2 ? 3 : count > 1 ? 2 : count > 0 ? 1 : 0;
    const label = `${formatDateFull(date)} · ${count} ${count === 1 ? "test" : "tests"}`;
    cells.push(`<i class="heat-cell" data-level="${level}" title="${label}"></i>`);
  }
  el.heatmap.innerHTML = cells.join("");
  el.heatmapLabels.innerHTML = ["", "mon", "", "wed", "", "fri", ""]
    .map((label) => `<span>${label}</span>`)
    .join("");
}

function renderHistory(tests) {
  const recent = tests.slice(-9).reverse();
  if (!recent.length) {
    el.historyBody.innerHTML = '<tr><td colspan="5" class="history-empty">Nothing here yet. Your next test is a good place to start.</td></tr>';
    return;
  }
  el.historyBody.innerHTML = recent
    .map((test) => {
      const language = getLanguage(test.language);
      return `<tr>
        <td>${Math.round(test.wpm)}</td>
        <td>${Math.round(test.accuracy)}%</td>
        <td><span class="language-dot" style="background:${language.color}"></span> ${escapeHtml(language.name)}</td>
        <td>${formatTestTime(test.duration)}</td>
        <td class="align-right">${formatDateShort(test.date)}</td>
      </tr>`;
    })
    .join("");
}

function renderLanguageMix(tests) {
  if (!tests.length) {
    el.languageMix.innerHTML = '<div class="best-empty">Your language mix will appear here.</div>';
    return;
  }
  const counts = new Map();
  tests.forEach((test) => counts.set(test.language, (counts.get(test.language) || 0) + 1));
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const total = tests.length;
  el.languageMix.innerHTML = rows
    .map(([language, count]) => {
      const meta = getLanguage(language);
      const share = Math.max(3, Math.round((count / total) * 100));
      return `<div class="mix-row">
        <span>${escapeHtml(meta.name)}</span>
        <div class="mix-bar"><i style="width:${share}%;background:${meta.color}"></i></div>
        <span>${share}%</span>
      </div>`;
    })
    .join("");
}

function cacheElements() {
  el.viewTest = $("#view-test");
  el.viewResults = $("#view-results");
  el.viewProfile = $("#view-profile");
  el.viewAbout = $("#view-about");
  el.navLinks = $$(".nav-link");
  el.themeToggle = $("#themeToggle");
  el.settingsButton = $("#settingsButton");
  el.languageButton = $("#languageButton");
  el.languagePopover = $("#languagePopover");
  el.currentLanguage = $("#currentLanguage");
  el.currentLanguageDot = $("#currentLanguageDot");
  el.limitGroup = $("#limitGroup");
  el.difficultyGroup = $("#difficultyGroup");
  el.restartButton = $("#restartButton");
  el.cycleButton = $("#cycleButton");
  el.snippetPath = $("#snippetPath");
  el.timerDisplay = $("#timerDisplay");
  el.timerValue = $("#timerValue");
  el.timerUnit = $("#timerUnit");
  el.typingShell = $("#typingShell");
  el.typingScroll = $("#typingScroll");
  el.lineNumbers = $("#lineNumbers");
  el.codeContent = $("#codeContent");
  el.caret = $("#caret");
  el.focusShield = $("#focusShield");
  el.typingInput = $("#typingInput");
  el.liveWpm = $("#liveWpm");
  el.liveAcc = $("#liveAcc");
  el.liveErrors = $("#liveErrors");
  el.liveErrorsStat = $("#liveErrorsStat");
  el.resultPb = $("#resultPb");
  el.resultContext = $("#resultContext");
  el.resultWpm = $("#resultWpm");
  el.resultAcc = $("#resultAcc");
  el.resultRaw = $("#resultRaw");
  el.resultConsistency = $("#resultConsistency");
  el.resultTime = $("#resultTime");
  el.resultErrors = $("#resultErrors");
  el.resultChars = $("#resultChars");
  el.resultSnippet = $("#resultSnippet");
  el.resultLanguage = $("#resultLanguage");
  el.resultsChart = $("#resultsChart");
  el.closeResults = $("#closeResults");
  el.nextTestButton = $("#nextTestButton");
  el.repeatTestButton = $("#repeatTestButton");
  el.profileStats = $("#profileStats");
  el.progressNote = $("#progressNote");
  el.profileChart = $("#profileChart");
  el.bestList = $("#bestList");
  el.heatmap = $("#heatmap");
  el.heatmapLabels = $("#heatmapLabels");
  el.historyBody = $("#historyBody");
  el.languageMix = $("#languageMix");
  el.settingsModal = $("#settingsModal");
  el.closeSettings = $("#closeSettings");
  el.saveSettings = $("#saveSettings");
  el.nameInput = $("#nameInput");
  el.themeGrid = $("#themeGrid");
  el.exportButton = $("#exportButton");
  el.modalExportButton = $("#modalExportButton");
  el.clearDataButton = $("#clearDataButton");
  el.modalClearButton = $("#modalClearButton");
  el.storageNote = $("#storageNote");
  el.toast = $("#toast");
  el.restartHint = $("#restartHint");
  el.commandPalette = $("#commandPalette");
  el.commandInput = $("#commandInput");
  el.commandList = $("#commandList");
}

function init() {
  cacheElements();
  store = loadStore();
  applyTheme(store.settings.theme, { persist: false, render: false });
  applyPreferences();
  renderProfileIdentity();
  buildLanguageMenu();
  buildThemeGrid();
  bindEvents();
  newTest({ autofocus: false });
  window.setTimeout(() => {
    if (currentView === "test" && !el.settingsModal.classList.contains("is-open")) focusInput();
  }, 260);
  document.fonts?.ready.then(() => queueCaret());
}

function setView(name) {
  currentView = name;
  closeLanguagePopover();
  const views = {
    test: el.viewTest,
    results: el.viewResults,
    profile: el.viewProfile,
    about: el.viewAbout,
  };
  Object.entries(views).forEach(([key, view]) => {
    view.classList.toggle("is-active", key === name);
  });
  el.navLinks.forEach((link) => {
    const target = name === "results" ? "test" : name;
    link.classList.toggle("is-active", link.dataset.viewLink === target);
  });
  if (name !== "test") {
    document.body.classList.remove("is-typing", "is-paused");
    el.typingInput.blur();
  }
  if (name === "profile") renderProfile();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function navigate(name) {
  closeSettings();
  closeLanguagePopover();
  if (name === "test") {
    startNewTest({ autofocus: true });
    return;
  }
  if (activeTest) abandonTest();
  setView(name);
}

function abandonTest() {
  if (activeTest?.timerId) window.clearInterval(activeTest.timerId);
  if (activeTest) activeTest.timerId = null;
  activeTest = null;
  document.body.classList.remove("is-typing", "is-paused");
}

function focusInput() {
  if (currentView !== "test" || !activeTest || el.settingsModal.classList.contains("is-open")) return;
  el.typingInput.focus({ preventScroll: true });
}

function buildLanguageMenu() {
  el.languagePopover.innerHTML = LANGUAGES.map(
    (language) => `<button class="language-option" type="button" role="option" data-language="${language.id}">
      <span class="language-dot" style="background:${language.color}"></span>
      <span>${escapeHtml(language.name)}</span>
      <small>${language.short}</small>
    </button>`,
  ).join("");
}

function renderConfig() {
  const language = getLanguage(store.settings.language);
  el.currentLanguage.textContent = language.name.toLowerCase();
  el.currentLanguageDot.style.background = language.color;
  $$("[data-limit]", el.limitGroup).forEach((button) => {
    button.classList.toggle("is-active", Number(button.dataset.limit) === Number(store.settings.limit));
  });
  $$("[data-difficulty]", el.difficultyGroup).forEach((button) => {
    button.classList.toggle("is-active", button.dataset.difficulty === store.settings.difficulty);
  });
  $$("[data-language]", el.languagePopover).forEach((button) => {
    button.classList.toggle("is-active", button.dataset.language === store.settings.language);
  });
}

function buildThemeGrid() {
  el.themeGrid.innerHTML = THEMES.map(
    (theme) => `<button class="theme-option ${theme.id === store.settings.theme ? "is-active" : ""}" type="button" data-theme-id="${theme.id}">
      <span class="theme-swatch" style="background:${theme.bg};color:${theme.text};box-shadow:inset 0 -3px 0 ${theme.accent}">Aa</span>
      <span>${theme.name}</span>
    </button>`,
  ).join("");
}

function applyTheme(themeId, { persist = true, render = true } = {}) {
  const theme = THEMES.find((entry) => entry.id === themeId) || THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme.bg);
  el.themeToggle?.setAttribute(
    "aria-label",
    theme.id === "serika-light" ? "Switch to dark theme" : "Switch to light theme",
  );
  store.settings.theme = theme.id;
  $$("[data-theme-id]", el.themeGrid).forEach((button) => {
    button.classList.toggle("is-active", button.dataset.themeId === theme.id);
  });
  if (persist) saveStore();
  if (render) {
    if (currentView === "results" && lastResult) renderResultsChart(lastResult);
    if (currentView === "profile") renderProfile();
    queueCaret();
  }
}

function applyPreferences() {
  document.body.classList.toggle("hide-live-wpm", !store.settings.liveWpm);
  document.body.classList.toggle("no-smooth-caret", !store.settings.smoothCaret);
}

function syncSettingsForm() {
  el.nameInput.value = store.profile.name || "guest";
  $$("[data-setting]").forEach((input) => {
    input.checked = Boolean(store.settings[input.dataset.setting]);
  });
  $$("[data-theme-id]", el.themeGrid).forEach((button) => {
    button.classList.toggle("is-active", button.dataset.themeId === store.settings.theme);
  });
  const serialized = JSON.stringify(store);
  const kilobytes = new Blob([serialized]).size / 1024;
  el.storageNote.textContent = `${store.tests.length} tests · ${kilobytes.toFixed(1)} kb`;
}

function pauseForSettings() {
  if (activeTest?.started && !activeTest.finished && !activeTest.paused) {
    activeTest.paused = true;
    activeTest.pausedAt = performance.now();
    window.clearInterval(activeTest.timerId);
    activeTest.timerId = null;
    document.body.classList.add("is-paused");
  }
}

function resumeFromSettings() {
  if (activeTest?.paused) {
    activeTest.startTime += performance.now() - activeTest.pausedAt;
    activeTest.paused = false;
    activeTest.pausedAt = null;
    document.body.classList.remove("is-paused");
    if (currentView === "test" && !activeTest.finished) {
      activeTest.timerId = window.setInterval(tick, 100);
      focusInput();
    }
  }
}

function openSettings() {
  closeLanguagePopover();
  syncSettingsForm();
  pauseForSettings();
  el.settingsModal.inert = false;
  el.settingsModal.classList.add("is-open");
  el.settingsModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  el.closeSettings.focus({ preventScroll: true });
}

function closeSettings() {
  if (!el.settingsModal.classList.contains("is-open")) return;
  const name = el.nameInput.value.trim().slice(0, 18) || "guest";
  store.profile.name = name;
  el.nameInput.value = name;
  saveStore();
  renderProfileIdentity();
  el.settingsModal.classList.remove("is-open");
  el.settingsModal.setAttribute("aria-hidden", "true");
  el.settingsModal.inert = true;
  document.body.classList.remove("modal-open");
  resumeFromSettings();
  if (currentView === "test") focusInput();
}

function closeLanguagePopover() {
  el.languagePopover.classList.remove("is-open");
  el.languageButton.setAttribute("aria-expanded", "false");
}

function toggleLanguagePopover() {
  const open = el.languagePopover.classList.toggle("is-open");
  el.languageButton.setAttribute("aria-expanded", String(open));
}

const SETTING_LABELS = {
  liveWpm: "live wpm",
  smoothCaret: "smooth caret",
  autoIndent: "auto-indent",
  autoPairs: "auto pairs",
  syntaxColors: "syntax colors",
  sounds: "key sounds",
};

function setLanguage(id) {
  if (id === store.settings.language) {
    if (currentView === "test") focusInput();
    return;
  }
  store.settings.language = id;
  saveStore();
  renderConfig();
  startNewTest({ autofocus: true });
}

function setDifficulty(value) {
  if (value === store.settings.difficulty) {
    if (currentView === "test") focusInput();
    return;
  }
  store.settings.difficulty = value;
  saveStore();
  renderConfig();
  startNewTest({ autofocus: true });
}

function setLimit(value) {
  if (value === Number(store.settings.limit)) {
    if (currentView === "test") focusInput();
    return;
  }
  store.settings.limit = value;
  saveStore();
  renderConfig();
  startNewTest({ autofocus: true });
}

function toggleSetting(key) {
  store.settings[key] = !store.settings[key];
  saveStore();
  applyPreferences();
  syncSettingsForm();
  if (key === "syntaxColors" && activeTest) {
    activeTest.syntax = store.settings.syntaxColors
      ? buildSyntaxMap(activeTest.code, activeTest.language)
      : new Array(activeTest.code.length).fill("");
    renderCode();
  }
  if (key === "liveWpm") updateLiveStats();
  if (key === "sounds" && store.settings.sounds) playKeySound(false);
  showToast(`${SETTING_LABELS[key] || key} ${store.settings[key] ? "on" : "off"}`);
}

function commandCatalog() {
  const commands = [
    {
      id: "restart",
      label: "restart test",
      meta: "test",
      run: () => startNewTest({ autofocus: true }),
    },
    {
      id: "next",
      label: "next snippet",
      meta: "test",
      run: () => startNewTest({ autofocus: true }),
    },
    {
      id: "repeat",
      label: "repeat this snippet",
      meta: "test",
      run: () => startNewTest({ snippet: repeatSnippet || activeTest?.snippet || null, autofocus: true }),
    },
    { id: "view:test", label: "go to typing test", meta: "view", run: () => navigate("test") },
    { id: "view:profile", label: "go to profile", meta: "view", run: () => navigate("profile") },
    { id: "view:about", label: "go to about", meta: "view", run: () => navigate("about") },
    { id: "settings", label: "open settings", meta: "view", run: () => openSettings() },
    { id: "export", label: "export data as json", meta: "data", run: () => exportData() },
  ];

  Object.entries(SETTING_LABELS).forEach(([key, label]) => {
    commands.push({
      id: `toggle:${key}`,
      label: `toggle ${label}`,
      meta: store.settings[key] ? "on" : "off",
      run: () => toggleSetting(key),
    });
  });

  THEMES.forEach((theme) => {
    commands.push({
      id: `theme:${theme.id}`,
      label: `theme: ${theme.name}`,
      meta: store.settings.theme === theme.id ? "active" : "theme",
      active: store.settings.theme === theme.id,
      run: () => {
        applyTheme(theme.id);
        showToast(`theme: ${theme.name}`);
      },
    });
  });

  LANGUAGES.forEach((language) => {
    commands.push({
      id: `language:${language.id}`,
      label: `language: ${language.name.toLowerCase()}`,
      meta: store.settings.language === language.id ? "active" : "language",
      active: store.settings.language === language.id,
      run: () => setLanguage(language.id),
    });
  });

  DIFFICULTIES.forEach((difficulty) => {
    commands.push({
      id: `difficulty:${difficulty}`,
      label: `difficulty: ${difficulty}`,
      meta: store.settings.difficulty === difficulty ? "active" : "snippet",
      active: store.settings.difficulty === difficulty,
      run: () => setDifficulty(difficulty),
    });
  });

  return commands;
}

function renderCommands(query = "") {
  const needle = query.trim().toLowerCase();
  const all = commandCatalog();
  commandResults = needle
    ? all.filter((command) => command.label.toLowerCase().includes(needle))
    : all;
  commandSelection = Math.min(commandSelection, Math.max(commandResults.length - 1, 0));

  if (!commandResults.length) {
    el.commandList.innerHTML = `<div class="command-empty">nothing matches “${escapeHtml(query.trim())}”</div>`;
    return;
  }

  el.commandList.innerHTML = commandResults
    .map(
      (command, index) => `<button class="command-item ${index === commandSelection ? "is-selected" : ""}" type="button" role="option" aria-selected="${index === commandSelection}" data-command="${command.id}">
        <span class="command-label">${escapeHtml(command.label)}</span>
        <span class="command-meta">${command.active ? "✓" : escapeHtml(command.meta || "")}</span>
      </button>`,
    )
    .join("");
}

function moveCommandSelection(delta) {
  if (!commandResults.length) return;
  commandSelection = (commandSelection + delta + commandResults.length) % commandResults.length;
  $$(".command-item", el.commandList).forEach((item, index) => {
    item.classList.toggle("is-selected", index === commandSelection);
    item.setAttribute("aria-selected", String(index === commandSelection));
  });
  const selected = $(".command-item.is-selected", el.commandList);
  selected?.scrollIntoView({ block: "nearest" });
}

function openCommandPalette() {
  if (el.commandPalette.classList.contains("is-open")) return;
  closeSettings();
  closeLanguagePopover();
  pauseForSettings();
  commandSelection = 0;
  el.commandInput.value = "";
  el.commandPalette.inert = false;
  el.commandPalette.classList.add("is-open");
  el.commandPalette.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  renderCommands("");
  el.commandInput.focus({ preventScroll: true });
}

function closeCommandPalette() {
  if (!el.commandPalette.classList.contains("is-open")) return;
  el.commandPalette.classList.remove("is-open");
  el.commandPalette.setAttribute("aria-hidden", "true");
  el.commandPalette.inert = true;
  document.body.classList.remove("modal-open");
  resumeFromSettings();
  if (currentView === "test") focusInput();
}

function runCommand(id) {
  const command =
    commandResults.find((entry) => entry.id === id) ||
    commandCatalog().find((entry) => entry.id === id);
  if (!command) return;
  closeCommandPalette();
  command.run();
}

function armRestart() {
  restartArmed = true;
  window.clearTimeout(restartTimer);
  restartTimer = window.setTimeout(disarmRestart, 3000);
  el.restartHint.classList.add("is-visible");
}

function disarmRestart() {
  restartArmed = false;
  window.clearTimeout(restartTimer);
  restartTimer = null;
  el.restartHint.classList.remove("is-visible");
}

function confirmRestart() {
  if (!restartArmed) return false;
  disarmRestart();
  startNewTest({ autofocus: true });
  return true;
}

function updateLiveStats() {
  if (!activeTest) return;
  const metrics = currentMetrics();
  el.liveWpm.textContent = metrics.wpm;
  el.liveAcc.textContent = metrics.accuracy;
  el.liveErrors.textContent = activeTest.errorCount;
  el.liveErrorsStat.classList.toggle("has-errors", activeTest.errorCount > 0);
}

function updateTimerDisplay() {
  if (!activeTest) return;
  const limit = activeTest.limit;
  const elapsed = elapsedOf(activeTest);
  let value;
  let low = false;
  if (!activeTest.started) {
    value = limit > 0 ? String(limit) : "0.0";
  } else if (limit > 0) {
    const remaining = Math.max(0, limit - elapsed);
    value = String(Math.ceil(remaining));
    low = remaining <= 10;
  } else {
    value = elapsed.toFixed(1);
  }
  el.timerValue.textContent = value;
  el.timerUnit.textContent = "s";
  el.timerDisplay.classList.toggle("is-low", low);
}

function queueCaret() {
  if (caretFrame) cancelAnimationFrame(caretFrame);
  caretFrame = requestAnimationFrame(positionCaret);
}

function positionCaret() {
  caretFrame = null;
  if (!activeTest || currentView !== "test") return;
  if (activeTest.finished) {
    el.caret.style.opacity = "0";
    return;
  }
  const target = el.codeContent.querySelector(`[data-index="${activeTest.index}"]`);
  if (!target) {
    el.caret.style.opacity = "0";
    return;
  }
  el.caret.style.opacity = "1";
  const scrollRect = el.typingScroll.getBoundingClientRect();
  if (!scrollRect.height) return;

  let charRect = target.getBoundingClientRect();
  const viewTop = charRect.top - scrollRect.top;
  const viewBottom = charRect.bottom - scrollRect.top;
  const margin = 22;
  if (viewBottom > el.typingScroll.clientHeight - margin) {
    el.typingScroll.scrollTop += viewBottom - (el.typingScroll.clientHeight - margin) + 8;
    charRect = target.getBoundingClientRect();
  } else if (viewTop < margin) {
    el.typingScroll.scrollTop -= margin - viewTop;
    charRect = target.getBoundingClientRect();
  }

  const top = charRect.top - scrollRect.top + el.typingScroll.scrollTop;
  const left = charRect.left - scrollRect.left + el.typingScroll.scrollLeft;
  const height = Math.max(18, charRect.height * 0.82);
  el.caret.style.transform = `translate(${left - 1}px, ${top + (charRect.height - height) / 2}px)`;
  el.caret.style.height = `${height}px`;
}

function paintChar(index) {
  if (!activeTest) return;
  const node = el.codeContent.querySelector(`[data-index="${index}"]`);
  if (!node) return;
  const expected = activeTest.code[index];
  const status = activeTest.statuses[index] || "pending";
  const typed = activeTest.typedChars[index] || "";
  node.classList.remove("correct", "incorrect", "auto");
  if (status !== "pending") node.classList.add(status);
  if (expected === "\n") {
    node.textContent = "↵";
  } else if (status === "incorrect") {
    node.textContent = typed === "\n" ? "↵" : typed === " " ? " " : typed || expected;
  } else {
    node.textContent = expected;
  }
}

function absorbAutoChars() {
  if (!activeTest) return;
  while (
    activeTest.index < activeTest.code.length &&
    activeTest.statuses[activeTest.index] === "auto"
  ) {
    activeTest.index += 1;
  }
}

function resetCharAt(index) {
  if (!activeTest || index < 0 || index >= activeTest.code.length) return;
  if (activeTest.statuses[index] === "pending") return;
  activeTest.statuses[index] = "pending";
  activeTest.typedChars[index] = "";

  const partner = activeTest.pairLinks.get(index);
  if (partner != null) {
    activeTest.pairLinks.delete(index);
    activeTest.pairOwners.delete(partner);
    if (activeTest.statuses[partner] === "auto") {
      activeTest.statuses[partner] = "pending";
      paintChar(partner);
    }
  }
  const owner = activeTest.pairOwners.get(index);
  if (owner != null) {
    activeTest.pairOwners.delete(index);
    activeTest.pairLinks.delete(owner);
  }

  paintChar(index);
}

function renderCode() {
  if (!activeTest) return;
  const lines = activeTest.code.split("\n");
  const fragment = document.createDocumentFragment();
  const numbers = document.createDocumentFragment();
  const syntax = activeTest.syntax || [];
  let index = 0;

  lines.forEach((line, lineIndex) => {
    const lineNode = document.createElement("div");
    lineNode.className = "code-line";

    for (const char of line) {
      lineNode.appendChild(makeCharNode(char, index, syntax[index] || ""));
      index += 1;
    }
    if (lineIndex < lines.length - 1) {
      lineNode.appendChild(makeCharNode("\n", index, syntax[index] || ""));
      index += 1;
    }
    fragment.appendChild(lineNode);

    const number = document.createElement("div");
    number.textContent = String(lineIndex + 1);
    numbers.appendChild(number);
  });

  el.codeContent.replaceChildren(fragment);
  el.lineNumbers.replaceChildren(numbers);
  queueCaret();
}

function makeCharNode(expected, index, tokenClass) {
  const node = document.createElement("span");
  const status = activeTest.statuses[index] || "pending";
  const typed = activeTest.typedChars[index] || "";
  node.className = "ch";
  if (tokenClass) node.classList.add(`tok-${tokenClass}`);
  if (expected === " ") node.classList.add("space");
  if (expected === "\n") node.classList.add("nl");
  if (status !== "pending") node.classList.add(status);
  node.dataset.index = String(index);

  if (expected === "\n") {
    node.textContent = "↵";
  } else if (status === "incorrect") {
    node.textContent = typed === "\n" ? "↵" : typed === " " ? " " : typed || expected;
  } else {
    node.textContent = expected;
  }
  return node;
}

function renderSnippetHeader() {
  const language = getLanguage(activeTest.language);
  el.snippetPath.textContent = `${language.name.toLowerCase()} / ${activeTest.snippet.title} · ${activeTest.difficulty}`;
}

function shuffleSnippets(items) {
  const bag = [...items];
  for (let i = bag.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  return bag;
}

function nextSnippet(language, difficulty, previousTitle = "") {
  const key = `${language}:${difficulty}`;
  let bag = snippetBags.get(key);
  if (!bag?.length) {
    bag = shuffleSnippets(snippetsFor(language, difficulty));
    snippetBags.set(key, bag);
  }
  let snippet = bag.pop();
  const last = bag[bag.length - 1];
  if (snippet.title === previousTitle && last && last.title !== previousTitle) {
    bag[bag.length - 1] = snippet;
    snippet = last;
  }
  return snippet;
}

function startNewTest({ snippet = null, autofocus = true } = {}) {
  if (activeTest?.timerId) window.clearInterval(activeTest.timerId);
  closeLanguagePopover();
  disarmRestart();

  const language = getLanguage(store.settings.language);
  const difficulty = store.settings.difficulty;
  const previousTitle = activeTest?.snippet?.title || "";
  const chosen = snippet || nextSnippet(store.settings.language, difficulty, previousTitle);
  const code = normalizeCode(chosen.code);

  activeTest = {
    snippet: chosen,
    code,
    language: store.settings.language,
    difficulty,
    limit: Number(store.settings.limit),
    statuses: new Array(code.length).fill("pending"),
    typedChars: new Array(code.length).fill(""),
    index: 0,
    started: false,
    finished: false,
    paused: false,
    pausedAt: 0,
    startTime: 0,
    finishedAt: 0,
    typedCount: 0,
    correctTyped: 0,
    errorCount: 0,
    lastSampleSecond: 0,
    samples: [],
    timerId: null,
    syntax: null,
    pairs: buildPairMap(code, language.id),
    pairLinks: new Map(),
    pairOwners: new Map(),
  };
  activeTest.syntax = store.settings.syntaxColors
    ? buildSyntaxMap(code, language.id)
    : new Array(code.length).fill("");

  document.body.classList.remove("is-typing", "is-paused");
  el.typingShell.classList.remove("is-complete");
  el.liveErrorsStat.classList.remove("has-errors");
  el.caret.style.opacity = "1";
  setView("test");
  renderConfig();
  renderSnippetHeader();
  renderCode();
  updateTimerDisplay();
  updateLiveStats();

  if (autofocus) window.setTimeout(focusInput, 60);
}

function startTest() {
  if (!activeTest || activeTest.started || activeTest.finished) return;
  activeTest.started = true;
  activeTest.startTime = performance.now();
  activeTest.lastSampleSecond = 0;
  document.body.classList.add("is-typing");
  document.body.classList.remove("is-paused");
  window.clearInterval(activeTest.timerId);
  activeTest.timerId = window.setInterval(tick, 100);
}

function tick() {
  if (!activeTest || !activeTest.started || activeTest.finished || activeTest.paused) return;
  const elapsed = elapsedOf(activeTest);
  const second = Math.floor(elapsed);
  if (second > activeTest.lastSampleSecond) {
    const metrics = currentMetrics();
    activeTest.samples.push({
      t: second,
      wpm: metrics.wpm,
      raw: metrics.raw,
      errors: activeTest.errorCount,
    });
    activeTest.lastSampleSecond = second;
  }
  updateTimerDisplay();
  updateLiveStats();
  if (activeTest.limit > 0 && elapsed >= activeTest.limit) finishTest("time");
}

function skipIndent() {
  if (!store.settings.autoIndent) return;
  while (
    activeTest.index < activeTest.code.length &&
    (activeTest.code[activeTest.index] === " " || activeTest.code[activeTest.index] === "\t")
  ) {
    activeTest.statuses[activeTest.index] = "auto";
    paintChar(activeTest.index);
    activeTest.index += 1;
  }
}

function handleChar(char) {
  if (!activeTest || activeTest.finished || activeTest.paused) return;
  if (!activeTest.started) startTest();
  if (activeTest.index >= activeTest.code.length) return;

  const typedIndex = activeTest.index;
  const expected = activeTest.code[typedIndex];
  activeTest.typedCount += 1;

  if (char === expected) {
    activeTest.statuses[typedIndex] = "correct";
    activeTest.correctTyped += 1;
    activeTest.index += 1;
    paintChar(typedIndex);
    playKeySound(false);

    if (expected === "\n") skipIndent();

    // Editor-style autopair: typing an opener pre-fills its matching closer.
    if (store.settings.autoPairs && PAIR_OPENERS.has(expected)) {
      const partner = activeTest.pairs.get(typedIndex);
      if (
        partner != null &&
        partner >= activeTest.index &&
        activeTest.statuses[partner] === "pending"
      ) {
        activeTest.statuses[partner] = "auto";
        activeTest.pairLinks.set(typedIndex, partner);
        activeTest.pairOwners.set(partner, typedIndex);
        paintChar(partner);
      }
    }

    absorbAutoChars();
  } else {
    activeTest.statuses[typedIndex] = "incorrect";
    activeTest.typedChars[typedIndex] = char;
    activeTest.errorCount += 1;
    activeTest.index += 1;
    paintChar(typedIndex);
    playKeySound(true);
  }

  if (activeTest.index >= activeTest.code.length) {
    finishTest("complete");
    return;
  }
  queueCaret();
  updateTimerDisplay();
  updateLiveStats();
}

function backspace() {
  if (!activeTest || !activeTest.started || activeTest.finished || activeTest.paused) return;
  if (activeTest.index <= 0) return;

  let index = activeTest.index - 1;
  while (index >= 0 && activeTest.statuses[index] === "auto") {
    resetCharAt(index);
    index -= 1;
  }
  if (index >= 0) {
    resetCharAt(index);
    activeTest.index = index;
  }
  playKeySound(false);
  queueCaret();
  updateTimerDisplay();
  updateLiveStats();
}

function playKeySound(wrong) {
  if (!store.settings.sounds) return;
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") audioContext.resume();
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(wrong ? 190 : 760 + Math.random() * 80, now);
    gain.gain.setValueAtTime(wrong ? 0.026 : 0.015, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.035);
  } catch (error) {
    // Audio is an enhancement; failing quietly is better than interrupting a test.
  }
}

function finishTest() {
  if (!activeTest || activeTest.finished) return;
  activeTest.finished = true;
  activeTest.finishedAt = performance.now();
  window.clearInterval(activeTest.timerId);
  activeTest.timerId = null;
  document.body.classList.remove("is-typing", "is-paused");
  el.typingInput.blur();

  const elapsed = Math.max(elapsedOf(activeTest), 0.2);
  const correct = statusCount(activeTest, "correct");
  const incorrect = statusCount(activeTest, "incorrect");
  const auto = statusCount(activeTest, "auto");
  const accuracy = activeTest.typedCount
    ? Math.max(0, Math.min(100, Math.round((activeTest.correctTyped / activeTest.typedCount) * 100)))
    : 100;
  const wpm = Math.max(0, Math.round((correct / 5) / (elapsed / 60)));
  const raw = Math.max(0, Math.round((activeTest.typedCount / 5) / (elapsed / 60)));
  const errors = Math.max(0, activeTest.typedCount - activeTest.correctTyped);

  if (!activeTest.samples.length || activeTest.samples.at(-1).t < elapsed - 0.1) {
    activeTest.samples.push({ t: Math.round(elapsed * 10) / 10, wpm, raw, errors: activeTest.errorCount });
  }
  const consistency = consistencyOf(activeTest.samples);

  const previousBest = Math.max(
    0,
    ...store.tests.filter((test) => test.language === activeTest.language).map((test) => Number(test.wpm) || 0),
  );
  const record = {
    id: `test_${Date.now()}`,
    date: new Date().toISOString(),
    language: activeTest.language,
    difficulty: activeTest.difficulty,
    limit: activeTest.limit,
    title: activeTest.snippet.title,
    wpm,
    raw,
    accuracy,
    consistency,
    duration: Math.round(elapsed * 10) / 10,
    correct,
    incorrect,
    auto,
    errors,
    isPb: wpm > previousBest && wpm > 0,
    samples: activeTest.samples.map((sample) => ({
      t: Math.round(sample.t * 10) / 10,
      wpm: Math.round(sample.wpm),
      raw: Math.round(sample.raw),
      errors: sample.errors,
    })),
  };

  repeatSnippet = activeTest.snippet;
  lastResult = record;
  store.tests.push(record);
  store.tests = store.tests.slice(-200);
  saveStore();
  el.typingShell.classList.add("is-complete");
  updateTimerDisplay();
  showResults(record);
}

function showResults(result) {
  setView("results");
  const language = getLanguage(result.language);
  el.resultContext.textContent = `${language.name.toLowerCase()} · ${
    result.limit ? `${result.limit}s sprint` : "snippet"
  }`;
  el.resultWpm.textContent = result.wpm;
  el.resultAcc.textContent = `${result.accuracy}%`;
  el.resultRaw.textContent = result.raw;
  el.resultConsistency.textContent = `${result.consistency}%`;
  el.resultTime.textContent = formatTestTime(result.duration);
  el.resultErrors.textContent = result.errors;
  el.resultChars.textContent = `${result.correct}/${result.incorrect}/${result.auto}`;
  el.resultSnippet.textContent = result.title;
  el.resultLanguage.textContent = language.name.toLowerCase();
  el.resultPb.classList.toggle("is-visible", Boolean(result.isPb));
  el.resultPb.title = result.isPb ? "New personal best for this language" : "";
  renderResultsChart(result);
  window.scrollTo({ top: 0, behavior: "instant" });
}

function bindEvents() {
  $$("[data-view-link]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigate(link.dataset.viewLink);
    });
  });

  el.themeToggle.addEventListener("click", () => {
    const next = store.settings.theme === "serika-light" ? "serika-dark" : "serika-light";
    applyTheme(next);
    showToast(`${next === "serika-light" ? "light" : "dark"} mode`);
  });

  el.settingsButton.addEventListener("click", openSettings);
  el.closeSettings.addEventListener("click", closeSettings);
  el.saveSettings.addEventListener("click", closeSettings);
  el.settingsModal.addEventListener("click", (event) => {
    if (event.target === el.settingsModal) closeSettings();
  });

  el.languageButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLanguagePopover();
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".config-popover-wrap")) closeLanguagePopover();
  });

  el.languagePopover.addEventListener("click", (event) => {
    const option = event.target.closest("[data-language]");
    if (!option) return;
    closeLanguagePopover();
    setLanguage(option.dataset.language);
  });

  el.limitGroup.addEventListener("click", (event) => {
    const button = event.target.closest("[data-limit]");
    if (!button) return;
    setLimit(Number(button.dataset.limit));
  });

  el.difficultyGroup.addEventListener("click", (event) => {
    const button = event.target.closest("[data-difficulty]");
    if (!button) return;
    setDifficulty(button.dataset.difficulty);
  });

  el.restartButton.addEventListener("click", () => {
    startNewTest({ snippet: activeTest?.snippet || null, autofocus: true });
  });

  el.cycleButton.addEventListener("click", () => {
    startNewTest({ autofocus: true });
  });

  el.typingInput.addEventListener("keydown", onTypingKeydown);
  el.typingInput.addEventListener("beforeinput", (event) => {
    if (event.inputType?.startsWith("delete")) {
      event.preventDefault();
      backspace();
    }
  });
  el.typingInput.addEventListener("input", () => {
    const value = el.typingInput.value;
    el.typingInput.value = "";
    if (!value) return;
    for (const char of value) handleChar(char === "\r" ? "\n" : char);
  });
  el.typingInput.addEventListener("focus", () => {
    document.body.classList.remove("is-paused");
  });
  el.typingInput.addEventListener("blur", () => {
    if (activeTest?.started && !activeTest.finished) document.body.classList.add("is-paused");
  });

  el.closeResults.addEventListener("click", () => startNewTest({ autofocus: true }));
  el.nextTestButton.addEventListener("click", () => startNewTest({ autofocus: true }));
  el.repeatTestButton.addEventListener("click", () => {
    startNewTest({ snippet: repeatSnippet || activeTest?.snippet || null, autofocus: true });
  });

  el.themeGrid.addEventListener("click", (event) => {
    const button = event.target.closest("[data-theme-id]");
    if (!button) return;
    applyTheme(button.dataset.themeId);
    syncSettingsForm();
  });

  el.nameInput.addEventListener("input", () => {
    store.profile.name = el.nameInput.value.trim().slice(0, 18) || "guest";
    saveStore();
    renderProfileIdentity();
  });
  el.nameInput.addEventListener("blur", () => {
    if (!el.nameInput.value.trim()) el.nameInput.value = "guest";
    store.profile.name = el.nameInput.value.trim().slice(0, 18) || "guest";
    saveStore();
    renderProfileIdentity();
  });

  $$("[data-setting]").forEach((input) => {
    input.addEventListener("change", () => {
      const key = input.dataset.setting;
      store.settings[key] = input.checked;
      saveStore();
      applyPreferences();
      if (key === "syntaxColors" && activeTest) {
        activeTest.syntax = store.settings.syntaxColors
          ? buildSyntaxMap(activeTest.code, activeTest.language)
          : new Array(activeTest.code.length).fill("");
        renderCode();
      }
      if (key === "liveWpm") updateLiveStats();
      if (key === "sounds" && input.checked) playKeySound(false);
    });
  });

  el.exportButton.addEventListener("click", exportData);
  el.modalExportButton.addEventListener("click", exportData);
  el.clearDataButton.addEventListener("click", () => armClear(el.clearDataButton));
  el.modalClearButton.addEventListener("click", () => armClear(el.modalClearButton));

  el.commandInput.addEventListener("input", () => {
    commandSelection = 0;
    renderCommands(el.commandInput.value);
  });
  el.commandInput.addEventListener("keydown", onCommandKeydown);
  el.commandList.addEventListener("click", (event) => {
    const item = event.target.closest("[data-command]");
    if (item) runCommand(item.dataset.command);
  });
  el.commandPalette.addEventListener("click", (event) => {
    if (event.target === el.commandPalette) closeCommandPalette();
  });
  el.restartHint.addEventListener("click", () => confirmRestart());

  document.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("resize", queueCaret);
}

function onCommandKeydown(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeCommandPalette();
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    event.stopPropagation();
    moveCommandSelection(1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    event.stopPropagation();
    moveCommandSelection(-1);
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    event.stopPropagation();
    const selected = commandResults[commandSelection];
    if (selected) runCommand(selected.id);
  }
}

function onTypingKeydown(event) {
  if (!activeTest || activeTest.finished) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === "Tab") {
    event.preventDefault();
    armRestart();
    return;
  }
  if (event.key === "Backspace") {
    event.preventDefault();
    disarmRestart();
    backspace();
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (confirmRestart()) return;
    disarmRestart();
    handleChar("\n");
    return;
  }
  if (event.key === "Escape") return;
  if (event.key.length === 1) {
    event.preventDefault();
    disarmRestart();
    handleChar(event.key);
  }
}

function onGlobalKeydown(event) {
  if (event.defaultPrevented) return;

  const paletteOpen = el.commandPalette.classList.contains("is-open");
  const settingsOpen = el.settingsModal.classList.contains("is-open");
  const withModifier = event.metaKey || event.ctrlKey;

  if (withModifier && event.shiftKey && event.key.toLowerCase() === "p") {
    event.preventDefault();
    if (paletteOpen) closeCommandPalette();
    else openCommandPalette();
    return;
  }

  if (event.key === "Escape") {
    if (paletteOpen) {
      event.preventDefault();
      closeCommandPalette();
      return;
    }
    if (settingsOpen) {
      event.preventDefault();
      closeSettings();
      return;
    }
    if (el.languagePopover.classList.contains("is-open")) {
      event.preventDefault();
      closeLanguagePopover();
      return;
    }
    if (!withModifier) {
      event.preventDefault();
      openCommandPalette();
    }
    return;
  }

  if (paletteOpen || settingsOpen) return;

  if (withModifier && event.key === "Enter") {
    if (currentView === "test" || currentView === "results") {
      event.preventDefault();
      disarmRestart();
      startNewTest({ autofocus: true });
    }
    return;
  }

  if (restartArmed && event.key === "Enter") {
    if (!["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      event.preventDefault();
      confirmRestart();
    }
    return;
  }

  if (event.key === "Tab" && !withModifier && !event.altKey) {
    if (currentView === "test" || currentView === "results") {
      event.preventDefault();
      armRestart();
    }
    return;
  }

  if (event.key === "Escape") return;
}

function exportData() {
  const payload = {
    app: "clavis",
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: store.profile,
    settings: store.settings,
    tests: store.tests,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `clavis-${dateKey(new Date())}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  showToast("profile exported as json");
}

function resetClearButton(button) {
  if (button?.dataset.originalLabel) {
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.originalLabel;
  }
}

function resetClearButtons() {
  clearArmed = false;
  window.clearTimeout(clearTimer);
  resetClearButton(el.clearDataButton);
  resetClearButton(el.modalClearButton);
}

function armClear(button) {
  if (!clearArmed) {
    clearArmed = true;
    button.dataset.originalLabel = button.textContent;
    button.textContent = "click again to confirm";
    window.clearTimeout(clearTimer);
    clearTimer = window.setTimeout(resetClearButtons, 3200);
    return;
  }
  resetClearButtons();
  clearStats();
}

function clearStats() {
  store.tests = [];
  lastResult = null;
  repeatSnippet = null;
  saveStore();
  if (el.settingsModal.classList.contains("is-open")) syncSettingsForm();
  if (currentView === "results") {
    startNewTest({ autofocus: false });
  } else if (currentView === "profile") {
    renderProfile();
  }
  showToast("all typing stats cleared");
}

function newTest(options) {
  startNewTest(options);
}

init();
