import { useEffect, useState } from 'react';
import { LANGS, downloadLanguage, langName, langNative, missingFor, ready, translateText, useModels, type Lang } from './translator';

const PREF = 'folio.translateTo';
/** The language to translate into by default: the last one chosen, or Spanish (English for non-English books). */
export function defaultTarget(from: Lang): Lang {
  const saved = localStorage.getItem(PREF) as Lang | null;
  if (saved && saved !== from && LANGS.some((l) => l.code === saved)) return saved;
  return from === 'en' ? 'es' : 'en';
}

/** Missing languages, with a button to download them. */
export function DownloadNeeded({ langs }: { langs: Lang[] }) {
  const m = useModels();
  const busy = langs.some((l) => m.downloading.has(l));
  const names = langs.map(langName).join(' and ');
  return (
    <div className="tr-download">
      <p>
        {busy
          ? `Downloading ${names}… This needs Wi-Fi and can take a minute.`
          : `To translate this, download ${names} (about ${langs.length * 30} MB, over Wi-Fi). After that it works offline.`}
      </p>
      {busy ? (
        <span className="spinner" aria-label="Downloading" />
      ) : (
        <button className="btn primary" onClick={() => langs.forEach((l) => downloadLanguage(l))}>
          Download
        </button>
      )}
      {m.error && <p className="lang-error">{m.error}</p>}
    </div>
  );
}

/** Bottom sheet with the translation of a selected passage. */
export function TranslateSheet({
  text,
  from,
  onCopy,
  onClose,
}: {
  text: string;
  from: Lang;
  onCopy: (text: string) => void;
  onClose: () => void;
}) {
  const m = useModels();
  const [to, setTo] = useState<Lang>(() => defaultTarget(from));
  const [result, setResult] = useState<{ to: Lang; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isReady = ready(m, from, to);

  useEffect(() => {
    if (!isReady) return;
    let live = true;
    setResult(null);
    setError(null);
    translateText(text, from, to).then(
      (t) => live && setResult({ to, text: t }),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [text, from, to, isReady]);

  return (
    <div className="note-scrim" onClick={onClose}>
      <div className="note-sheet tr-sheet" role="dialog" aria-label="Translation" onClick={(e) => e.stopPropagation()}>
        <div className="tr-head">
          <span className="tr-from">{langName(from)} →</span>
          <div className="seg tr-targets" role="radiogroup" aria-label="Translate to">
            {LANGS.filter((l) => l.code !== from).map((l) => (
              <button
                key={l.code}
                role="radio"
                aria-checked={to === l.code}
                className={to === l.code ? 'on' : ''}
                onClick={() => {
                  setTo(l.code);
                  localStorage.setItem(PREF, l.code);
                }}
              >
                {l.native}
              </button>
            ))}
          </div>
        </div>
        <blockquote>{text.length > 400 ? `${text.slice(0, 400)}…` : text}</blockquote>
        {!isReady ? (
          m.downloaded === null ? (
            <p className="tr-wait">Checking languages…</p>
          ) : (
            <DownloadNeeded langs={missingFor(m, from, to)} />
          )
        ) : error ? (
          <p className="lang-error">Couldn’t translate: {error}</p>
        ) : result?.to === to ? (
          <div className="tr-result" lang={to}>
            {result.text}
          </div>
        ) : (
          <p className="tr-wait">
            <span className="spinner" /> Translating into {langNative(to)}…
          </p>
        )}
        <div className="note-actions">
          <button onClick={onClose}>Close</button>
          <button className="primary" disabled={!result || result.to !== to} onClick={() => result && onCopy(result.text)}>
            Copy Translation
          </button>
        </div>
      </div>
    </div>
  );
}
