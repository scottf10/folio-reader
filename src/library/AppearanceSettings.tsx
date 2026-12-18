import type { CSSProperties } from 'react';
import { APP_THEMES, setAppearance, setAppTheme, useAppTheme, type AppTheme, type AppThemeId, type Appearance } from '../theme';

const MODES: { value: Appearance; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Settings → Appearance: the app's theme and light/dark mode. */
export function AppearanceSettings() {
  const { theme, appearance, dark } = useAppTheme();
  return (
    <section className="settings-section">
      <h2>Appearance</h2>
      <p className="settings-help">
        The look of your library and notes. Book pages keep their own reading themes, chosen with Aa while reading.
      </p>
      <div className="seg small mode-seg" role="radiogroup" aria-label="Light or dark">
        {MODES.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={appearance === m.value}
            className={appearance === m.value ? 'on' : ''}
            onClick={() => setAppearance(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {appearance === 'auto' && <p className="settings-help small">Automatic follows your device’s dark mode.</p>}
      <div className="theme-grid" role="radiogroup" aria-label="Theme">
        {(Object.keys(APP_THEMES) as AppThemeId[]).map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={theme === id}
            className={`theme-card ${theme === id ? 'on' : ''}`}
            onClick={() => setAppTheme(id)}
          >
            <ThemePreview theme={APP_THEMES[id]} dark={dark} />
            <span className="theme-name">
              {APP_THEMES[id].label}
              {theme === id && <span className="theme-check" aria-hidden="true">✓</span>}
            </span>
            <span className="theme-blurb">{APP_THEMES[id].blurb}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** A tiny drawing of the library in a theme's colours. */
function ThemePreview({ theme, dark }: { theme: AppTheme; dark: boolean }) {
  const p = dark ? theme.dark : theme.light;
  const r = Math.max(3, theme.radius / 3);
  const style = { '--p-bg': p.bg, '--p-panel': p.panel, '--p-card': p.card, '--p-ink': p.ink, '--p-muted': p.muted, '--p-accent': p.accent, '--p-line': p.line, '--p-r': `${r}px` } as CSSProperties;
  return (
    <span className="theme-preview" style={style} aria-hidden="true">
      <span className="tp-side">
        <span className="tp-nav on" />
        <span className="tp-nav" />
        <span className="tp-nav" />
      </span>
      <span className="tp-main">
        <span className="tp-title" style={{ fontFamily: theme.heading }}>Aa</span>
        <span className="tp-card">
          <span className="tp-line" />
          <span className="tp-line short" />
          <span className="tp-btn" />
        </span>
        <span className="tp-books">
          <span />
          <span />
          <span />
        </span>
      </span>
    </span>
  );
}
