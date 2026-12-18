import { useSyncExternalStore } from 'react';

/**
 * App themes: the look of the library, Highlights & Notes and Settings.
 * (Book pages have their own reading themes in the reader's Aa menu.)
 * Each theme has a light and a dark palette; Appearance picks one or follows the system.
 */

export interface Palette {
  bg: string;
  panel: string;
  card: string;
  ink: string;
  muted: string;
  accent: string;
  /** Text on an accent-coloured background */
  onAccent: string;
  accentSoft: string;
  line: string;
  danger: string;
  ok: string;
}

export interface AppTheme {
  label: string;
  blurb: string;
  /** Font for page titles and headings */
  heading: string;
  /** Corner radius of cards and dialogs */
  radius: number;
  light: Palette;
  dark: Palette;
}

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, system-ui, sans-serif";

export const APP_THEMES = {
  folio: {
    label: 'Folio',
    blurb: 'Crisp white and leaf green',
    heading: "Georgia, 'Times New Roman', serif",
    radius: 16,
    light: {
      bg: '#ffffff', panel: '#f2f7f3', card: '#ffffff', ink: '#16201a', muted: '#647068',
      accent: '#2d6a3e', onAccent: '#ffffff', accentSoft: '#e0eee3', line: '#dde7df', danger: '#c0392b', ok: '#2f7d4f',
    },
    dark: {
      bg: '#0f1511', panel: '#151d17', card: '#1b241e', ink: '#ecf2ed', muted: '#93a297',
      accent: '#5fb877', onAccent: '#0b1a10', accentSoft: '#1d3a26', line: '#26312a', danger: '#e2584a', ok: '#5cb682',
    },
  },
  clean: {
    label: 'Clean',
    blurb: 'Bright and airy, with a crisp blue',
    heading: SANS,
    radius: 18,
    light: {
      bg: '#f5f5f7', panel: '#ebebef', card: '#ffffff', ink: '#1d1d1f', muted: '#6e6e73',
      accent: '#0071e3', onAccent: '#ffffff', accentSoft: '#e0ecfc', line: '#d2d2d7', danger: '#d70015', ok: '#248a3d',
    },
    dark: {
      bg: '#000000', panel: '#161618', card: '#1c1c1e', ink: '#f5f5f7', muted: '#98989d',
      accent: '#0a84ff', onAccent: '#ffffff', accentSoft: '#0b2a4a', line: '#2c2c2e', danger: '#ff453a', ok: '#30d158',
    },
  },
  code: {
    label: 'Code',
    blurb: 'Neutral grays, blue links, tidy edges',
    heading: SANS,
    radius: 8,
    light: {
      bg: '#ffffff', panel: '#f6f8fa', card: '#ffffff', ink: '#1f2328', muted: '#59636e',
      accent: '#0969da', onAccent: '#ffffff', accentSoft: '#ddf4ff', line: '#d1d9e0', danger: '#d1242f', ok: '#1a7f37',
    },
    dark: {
      bg: '#0d1117', panel: '#151b23', card: '#161b22', ink: '#f0f6fc', muted: '#9198a1',
      accent: '#4493f8', onAccent: '#ffffff', accentSoft: '#12263f', line: '#3d444d', danger: '#f85149', ok: '#3fb950',
    },
  },
  arctic: {
    label: 'Arctic',
    blurb: 'Cool frost blues and soft slate',
    heading: SANS,
    radius: 14,
    light: {
      bg: '#eceff4', panel: '#e3e8f0', card: '#f8fafc', ink: '#2e3440', muted: '#5c6779',
      accent: '#5e81ac', onAccent: '#ffffff', accentSoft: '#d8e2ef', line: '#d3dae5', danger: '#bf616a', ok: '#5f8a4a',
    },
    dark: {
      bg: '#2e3440', panel: '#3b4252', card: '#3b4252', ink: '#eceff4', muted: '#a3acbd',
      accent: '#88c0d0', onAccent: '#2e3440', accentSoft: '#3f5160', line: '#4c566a', danger: '#e08890', ok: '#a3be8c',
    },
  },
  twilight: {
    label: 'Twilight',
    blurb: 'Deep ink with a violet glow',
    heading: SANS,
    radius: 12,
    light: {
      bg: '#f7f7fb', panel: '#eeedf6', card: '#ffffff', ink: '#18181f', muted: '#6b6b7b',
      accent: '#5b4cdb', onAccent: '#ffffff', accentSoft: '#e9e6fd', line: '#e2e1ec', danger: '#d93f5a', ok: '#21885c',
    },
    dark: {
      bg: '#0f0f14', panel: '#16161d', card: '#1c1c25', ink: '#ececf1', muted: '#8b8b9a',
      accent: '#8b7cf6', onAccent: '#ffffff', accentSoft: '#2a2550', line: '#2a2a35', danger: '#f0718a', ok: '#4cc38a',
    },
  },
} satisfies Record<string, AppTheme>;

export type AppThemeId = keyof typeof APP_THEMES;
export type Appearance = 'auto' | 'light' | 'dark';

const THEME_KEY = 'folio.appTheme';
const APPEARANCE_KEY = 'folio.appearance';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

interface ThemeState {
  theme: AppThemeId;
  appearance: Appearance;
  /** Whether the dark palette is in use right now */
  dark: boolean;
}

function read(): ThemeState {
  const t = localStorage.getItem(THEME_KEY);
  const a = localStorage.getItem(APPEARANCE_KEY);
  const theme = (t && t in APP_THEMES ? t : 'folio') as AppThemeId;
  const appearance = (a === 'light' || a === 'dark' ? a : 'auto') as Appearance;
  return { theme, appearance, dark: appearance === 'dark' || (appearance === 'auto' && darkQuery.matches) };
}

let state = read();
const listeners = new Set<() => void>();

/** Write the palette into the page's CSS variables. */
function apply() {
  const t: AppTheme = APP_THEMES[state.theme];
  const p = state.dark ? t.dark : t.light;
  const root = document.documentElement;
  const vars: Record<string, string> = {
    '--bg': p.bg,
    '--panel': p.panel,
    '--card': p.card,
    '--ink': p.ink,
    '--muted': p.muted,
    '--accent': p.accent,
    '--on-accent': p.onAccent,
    '--accent-soft': p.accentSoft,
    '--line': p.line,
    '--danger': p.danger,
    '--ok': p.ok,
    '--heading-font': t.heading,
    '--radius': `${t.radius}px`,
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.colorScheme = state.dark ? 'dark' : 'light';
  root.dataset.appTheme = state.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p.bg);
}

function update(next: Partial<Pick<ThemeState, 'theme' | 'appearance'>>) {
  if (next.theme) localStorage.setItem(THEME_KEY, next.theme);
  if (next.appearance) localStorage.setItem(APPEARANCE_KEY, next.appearance);
  state = read();
  apply();
  listeners.forEach((l) => l());
}

/** Apply the saved theme; call once before the app first renders, so it never flashes. */
export function initAppTheme() {
  apply();
  darkQuery.addEventListener('change', () => update({}));
}

export const setAppTheme = (theme: AppThemeId) => update({ theme });
export const setAppearance = (appearance: Appearance) => update({ appearance });

export function useAppTheme(): ThemeState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
