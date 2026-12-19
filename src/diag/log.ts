import { useSyncExternalStore } from 'react';
import { isNative } from '../native';

/**
 * Folio's error log, kept on the device: errors, crashes, and times the app stopped responding,
 * each with the last few things that happened before it. Settings → Diagnostics shows and shares it.
 * Nothing is sent anywhere unless the user shares it.
 */

export type LogKind = 'error' | 'warning' | 'crash' | 'freeze' | 'info';
export interface LogEntry {
  /** Time (ms since 1970) */
  t: number;
  kind: LogKind;
  message: string;
  /** Recent actions, oldest first */
  before?: string[];
}

const KEY = 'folio.log.v1';
const SESSION = 'folio.session.v1';
const MAX_ENTRIES = 300;
const MAX_MESSAGE = 4000;

/** Never keep API keys in the log, even if an error message quotes one. */
const redact = (s: string) => s.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]').replace(/(key=)[^&\s]+/gi, '$1[key]');

let entries: LogEntry[] = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as LogEntry[];
  } catch {
    return [];
  }
})();
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const save = () => {
  saveTimer = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    // Storage full: keep the newest half.
    entries = entries.slice(-Math.floor(MAX_ENTRIES / 2));
    try {
      localStorage.setItem(KEY, JSON.stringify(entries));
    } catch {
      /* give up quietly */
    }
  }
};

// ---- Recent actions ("breadcrumbs") ----
const crumbs: string[] = [];
const stamp = (t: number) => new Date(t).toTimeString().slice(0, 8);
/** Note something the app just did, to show alongside the next error. Cheap: memory only. */
export function trail(what: string) {
  crumbs.push(`${stamp(Date.now())} ${what}`);
  if (crumbs.length > 25) crumbs.shift();
}

/** Add an entry to the log. */
export function logEvent(kind: LogKind, message: string, before: string[] = crumbs.slice(-12)) {
  const last = entries[entries.length - 1];
  const m = redact(message).slice(0, MAX_MESSAGE);
  // The same error over and over (e.g. every animation frame): count it instead.
  if (last && last.kind === kind && last.message.replace(/ \(×\d+\)$/, '') === m && Date.now() - last.t < 60_000) {
    const n = Number(last.message.match(/ \(×(\d+)\)$/)?.[1] ?? 1) + 1;
    last.message = `${m} (×${n})`;
  } else {
    entries.push({ t: Date.now(), kind, message: m, before: before.length ? before.map(redact) : undefined });
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  }
  entries = [...entries];
  if (kind === 'crash' || kind === 'freeze') save();
  else if (!saveTimer) saveTimer = setTimeout(save, 1000);
  listeners.forEach((l) => l());
}

export const logError = (where: string, e: unknown) =>
  logEvent('error', `${where}: ${e instanceof Error ? `${e.name}: ${e.message}${e.stack ? `\n${e.stack.split('\n').slice(1, 6).join('\n')}` : ''}` : String(e)}`);

export function clearLog() {
  entries = [];
  save();
  listeners.forEach((l) => l());
}

export function useLog(): LogEntry[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => entries,
  );
}

/** The whole log as plain text, for sharing. */
export function logText(): string {
  const head = [
    `Folio error log — ${new Date().toLocaleString()}`,
    `Build: ${__BUILD__}`,
    `Device: ${navigator.userAgent}`,
    `Screen: ${screen.width}×${screen.height} @${devicePixelRatio}x`,
    '',
  ];
  const body = entries.map((e) =>
    [
      `[${new Date(e.t).toLocaleString()}] ${e.kind.toUpperCase()}: ${e.message}`,
      ...(e.before?.length ? ['  Before this:', ...e.before.map((b) => `    ${b}`)] : []),
    ].join('\n'),
  );
  return [...head, ...(body.length ? body : ['(no entries)'])].join('\n\n');
}

// ---- Catching problems ----
let started = false;
export function startDiagnostics() {
  if (started) return;
  started = true;

  window.addEventListener('error', (e) => {
    // A resource that failed to load (an image in a book, say) isn't worth logging.
    if (!(e instanceof ErrorEvent)) return;
    logEvent('error', `${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}${e.error?.stack ? `\n${String(e.error.stack).split('\n').slice(1, 6).join('\n')}` : ''}`);
  });
  window.addEventListener('unhandledrejection', (e) => logError('Unhandled', e.reason));
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    origError(...args);
    logEvent('error', args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : safeJson(a))).join(' '));
  };

  checkLastSession();
  watchForFreezes();
  if (isNative) readNativeCrashNotes();
}

const safeJson = (v: unknown) => {
  try {
    return JSON.stringify(v)?.slice(0, 500) ?? String(v);
  } catch {
    return String(v);
  }
};

/**
 * Each session notes whether the app is on screen. If the app was on screen when it last stopped
 * (it crashed, or froze until it was closed), it never got the chance to say it was leaving.
 */
function checkLastSession() {
  try {
    const prev = JSON.parse(localStorage.getItem(SESSION) ?? 'null') as { visible: boolean; at: number; crumbs: string[] } | null;
    if (prev?.visible)
      logEvent(
        'crash',
        `Folio stopped while it was on screen (around ${new Date(prev.at).toLocaleString()}) — it crashed, or froze and was closed.`,
        prev.crumbs,
      );
  } catch {
    /* ignore */
  }
  const write = () => {
    try {
      localStorage.setItem(SESSION, JSON.stringify({ visible: document.visibilityState === 'visible', at: Date.now(), crumbs: crumbs.slice(-12) }));
    } catch {
      /* ignore */
    }
  };
  write();
  document.addEventListener('visibilitychange', write);
  window.addEventListener('pagehide', () => {
    try {
      localStorage.setItem(SESSION, JSON.stringify({ visible: false, at: Date.now(), crumbs: crumbs.slice(-12) }));
    } catch {
      /* ignore */
    }
  });
  setInterval(write, 3000);
}

/**
 * Two kinds of freeze: the app's code is stuck (timers stop: noticed once it recovers), or the
 * code runs but the screen stops being redrawn (animation frames stop: noticed while it happens).
 */
function watchForFreezes() {
  let last = performance.now();
  let frameAsked = 0;
  let frameSeen = true;
  let reportedStall = false;
  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    frameSeen = true;
    reportedStall = false;
  });
  setInterval(() => {
    const now = performance.now();
    const gap = now - last;
    last = now;
    if (document.visibilityState !== 'visible') return;
    if (gap > 3500) logEvent('freeze', `Folio stopped responding for ${(gap / 1000).toFixed(1)} s.`);
    if (!frameSeen && now - frameAsked > 4000) {
      if (!reportedStall) logEvent('freeze', 'The screen stopped updating (no frames drawn for 4 s) though the app was still running.');
      reportedStall = true;
      return;
    }
    if (frameSeen) {
      if (reportedStall) logEvent('info', 'The screen started updating again.');
      reportedStall = false;
      frameSeen = false;
      frameAsked = now;
      requestAnimationFrame(() => (frameSeen = true));
    }
  }, 1000);
}

/** Crashes noted by the Android side (MainActivity.java), which the app can only read on its next start. */
async function readNativeCrashNotes() {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const path = 'folio-crash.txt';
    const { data } = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
    const text = typeof data === 'string' ? data.trim() : '';
    if (text) for (const note of text.split(/\n\n+/)) logEvent('crash', note, []);
    await Filesystem.deleteFile({ path, directory: Directory.Data });
  } catch {
    /* no notes */
  }
}
