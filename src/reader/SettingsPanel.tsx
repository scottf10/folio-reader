import { FONTS, THEMES, type FontId, type ReaderSettings, type ThemeId, type TurnStyle } from './settings';

const SPACING = [
  { label: 'Tight', value: 1.35 },
  { label: 'Normal', value: 1.55 },
  { label: 'Loose', value: 1.8 },
];
const MARGINS = [
  { label: 'Narrow', value: 24 },
  { label: 'Normal', value: 44 },
  { label: 'Wide', value: 72 },
];
const TURNS: { label: string; value: TurnStyle }[] = [
  { label: 'Curl', value: 'curl' },
  { label: 'Slide', value: 'slide' },
  { label: 'None', value: 'none' },
];

export function SettingsPanel({
  settings,
  update,
  fixedLayout = false,
}: {
  settings: ReaderSettings;
  update: (patch: Partial<ReaderSettings>) => void;
  /** PDFs: the text can't be restyled, so only the theme and page turn apply */
  fixedLayout?: boolean;
}) {
  return (
    <aside className="sheet settings" role="dialog" aria-label="Appearance">
      {!fixedLayout && <div className="size-row">
        <button onClick={() => update({ fontSize: Math.max(12, settings.fontSize - 1) })} aria-label="Smaller text">
          <span style={{ fontSize: 14 }}>A</span>
        </button>
        <div className="size-value">{settings.fontSize}</div>
        <button onClick={() => update({ fontSize: Math.min(40, settings.fontSize + 1) })} aria-label="Larger text">
          <span style={{ fontSize: 24 }}>A</span>
        </button>
      </div>}

      <div className="swatches">
        {(Object.keys(THEMES) as ThemeId[]).map((id) => (
          <button
            key={id}
            className={`swatch ${settings.theme === id ? 'on' : ''}`}
            style={{ background: THEMES[id].bg, color: THEMES[id].ink }}
            onClick={() => update({ theme: id })}
          >
            Aa
            <small>{THEMES[id].label}</small>
          </button>
        ))}
      </div>

      {!fixedLayout && (
      <>
      <div className="font-list">
        {(Object.keys(FONTS) as FontId[]).map((id) => (
          <button
            key={id}
            className={`font-item ${settings.font === id ? 'on' : ''}`}
            style={{ fontFamily: FONTS[id].css }}
            onClick={() => update({ font: id })}
          >
            {FONTS[id].label}
            {settings.font === id && <span>✓</span>}
          </button>
        ))}
      </div>

      <Segmented label="Line spacing" options={SPACING} value={settings.lineHeight} onChange={(v) => update({ lineHeight: v })} />
      <Segmented label="Margins" options={MARGINS} value={settings.margin} onChange={(v) => update({ margin: v })} />
      <Segmented
        label="Text"
        options={[
          { label: 'Justified', value: true },
          { label: 'Left', value: false },
        ]}
        value={settings.justify}
        onChange={(v) => update({ justify: v })}
      />
      </>
      )}
      <Segmented label="Page turn" options={TURNS} value={settings.turn} onChange={(v) => update({ turn: v })} />
      {!fixedLayout && <Segmented
        label="Landscape"
        options={[
          { label: 'Two Pages', value: true },
          { label: 'One Page', value: false },
        ]}
        value={settings.spread}
        onChange={(v) => update({ spread: v })}
      />}
    </aside>
  );
}

function Segmented<T>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg-row">
      <div className="seg-label">{label}</div>
      <div className="seg">
        {options.map((o) => (
          <button key={o.label} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
