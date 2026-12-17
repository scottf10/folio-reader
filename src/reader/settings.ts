import { useEffect, useState } from 'react';

export type ThemeId = 'paper' | 'sepia' | 'dusk' | 'night' | 'black';
export type FontId = 'literata' | 'garamond' | 'georgia' | 'sans' | 'atkinson';
export type TurnStyle = 'curl' | 'slide' | 'none';

export interface ReaderSettings {
  theme: ThemeId;
  font: FontId;
  /** Font size in px */
  fontSize: number;
  /** Line height multiplier */
  lineHeight: number;
  /** Page margin in px */
  margin: number;
  justify: boolean;
  turn: TurnStyle;
  /** Two pages side by side in landscape */
  spread: boolean;
}

export const THEMES: Record<ThemeId, { label: string; bg: string; ink: string; muted: string; chrome: string }> = {
  paper: { label: 'Paper', bg: '#fdfcf9', ink: '#1d1b18', muted: '#8a847a', chrome: '#f4f1ea' },
  sepia: { label: 'Sepia', bg: '#f6ecd9', ink: '#3b2f22', muted: '#8f7b62', chrome: '#ede0c8' },
  dusk: { label: 'Dusk', bg: '#4a4a4f', ink: '#ecebe8', muted: '#b0aea8', chrome: '#3d3d42' },
  night: { label: 'Night', bg: '#1c1b1a', ink: '#d9d4cb', muted: '#8d877d', chrome: '#151414' },
  black: { label: 'Black', bg: '#000000', ink: '#c9c5bd', muted: '#77726a', chrome: '#000000' },
};

export const FONTS: Record<FontId, { label: string; css: string }> = {
  literata: { label: 'Literata', css: "'Literata', Georgia, serif" },
  garamond: { label: 'Garamond', css: "'EB Garamond', Georgia, serif" },
  georgia: { label: 'Georgia', css: "Georgia, 'Noto Serif', serif" },
  sans: { label: 'Sans', css: "system-ui, Roboto, 'Segoe UI', sans-serif" },
  atkinson: { label: 'Hyperlegible', css: "'Atkinson Hyperlegible', system-ui, sans-serif" },
};

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
  font: 'literata',
  fontSize: 20,
  lineHeight: 1.55,
  margin: 44,
  justify: true,
  turn: 'curl',
  spread: true,
};

const KEY = 'folio.reader.settings';

export function useReaderSettings() {
  const [settings, setSettings] = useState<ReaderSettings>(() => {
    try {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(settings)), [settings]);
  const update = (patch: Partial<ReaderSettings>) => setSettings((s) => ({ ...s, ...patch }));
  return [settings, update] as const;
}
