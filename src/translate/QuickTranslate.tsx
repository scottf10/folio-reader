import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AiError, translate as geminiTranslate, useGemini } from '../ai/gemini';
import type { Rect } from '../reader/Selection';
import { LANGS, canTranslate, downloadLanguage, langName, missingFor, ready, translateText, useModels, type Lang } from './translator';

const PREF = 'folio.translateTo';
/** The language to translate into by default: the last one chosen, or Spanish (English for non-English books). */
export function defaultTarget(from: Lang | null): Lang {
  const saved = localStorage.getItem(PREF) as Lang | null;
  if (saved && saved !== from && LANGS.some((l) => l.code === saved)) return saved;
  return from === 'en' || from == null ? 'es' : 'en';
}

/** Missing on-device languages, with a button to download them. */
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

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A small card by the selection with its translation. Gemini (Flash-Lite) translates when a key
 * is connected; without a key, offline, over the free limit or on any other failure, the
 * built-in on-device translator takes over.
 */
export function QuickTranslate({
  text,
  from,
  rects,
  onCopy,
  onClose,
}: {
  text: string;
  /** The book's language, if it's one the on-device translator knows */
  from: Lang | null;
  /** Where the selection was, to place the card beside it */
  rects: Rect[];
  onCopy: (text: string) => void;
  onClose: () => void;
}) {
  const { key } = useGemini();
  const m = useModels();
  const [to, setTo] = useState<Lang>(() => defaultTarget(from));
  const [result, setResult] = useState<{ to: Lang; text: string; via: 'gemini' | 'device' } | null>(null);
  const [partial, setPartial] = useState('');
  /** Why Gemini couldn't translate into `to`, when it failed */
  const [geminiFailed, setGeminiFailed] = useState<{ to: Lang; why: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 1. Gemini first.
  useEffect(() => {
    setResult(null);
    setPartial('');
    setGeminiFailed(null);
    setError(null);
    if (!key) return;
    const ctl = new AbortController();
    geminiTranslate(text, to, setPartial, ctl.signal).then(
      (t) => setResult({ to, text: t.trim(), via: 'gemini' }),
      (e) => {
        if ((e as Error).name !== 'AbortError') setGeminiFailed({ to, why: e instanceof AiError ? e.message : message(e) });
      },
    );
    return () => ctl.abort();
  }, [text, to, key]);

  // 2. The built-in translator, when Gemini isn't there or didn't work.
  const needDevice = !key || geminiFailed?.to === to;
  const deviceOk = canTranslate && !!from && from !== to;
  const deviceReady = deviceOk && ready(m, from!, to);
  useEffect(() => {
    if (!needDevice || !deviceReady) return;
    let live = true;
    translateText(text, from!, to).then(
      (t) => live && setResult({ to, text: t, via: 'device' }),
      (e) => live && setError(`Couldn’t translate: ${message(e)}`),
    );
    return () => {
      live = false;
    };
  }, [needDevice, deviceReady, text, from, to]);

  // Beside the selection: below it when it's in the top half of the screen, else above.
  const cardRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  useLayoutEffect(() => {
    const w = cardRef.current?.offsetWidth ?? 380;
    const pad = 12;
    if (!rects.length) {
      setPlace({ left: (innerWidth - w) / 2, bottom: 24 });
      return;
    }
    const top = Math.min(...rects.map((r) => r.y));
    const bottom = Math.max(...rects.map((r) => r.y + r.h));
    const cx = (Math.min(...rects.map((r) => r.x)) + Math.max(...rects.map((r) => r.x + r.w))) / 2;
    const left = Math.max(pad, Math.min(cx - w / 2, innerWidth - w - pad));
    setPlace(top + bottom < innerHeight ? { left, top: bottom + 14 } : { left, bottom: innerHeight - top + 14 });
  }, [rects]);

  const done = result?.to === to ? result : null;
  let body: React.ReactNode;
  if (done) body = <p className="qt-text" lang={to}>{done.text}</p>;
  else if (error) body = <p className="ai-error">{error}</p>;
  else if (!needDevice)
    body = partial ? (
      <p className="qt-text streaming" lang={to}>{partial}</p>
    ) : (
      <p className="tr-wait"><span className="spinner" /> Translating…</p>
    );
  else if (!deviceOk)
    body = (
      <p className="ai-error">
        {geminiFailed
          ? geminiFailed.why
          : 'Connect your Gemini key in Settings → Context (AI) to translate here.'}
      </p>
    );
  else if (m.downloaded === null) body = <p className="tr-wait"><span className="spinner" /> Checking languages…</p>;
  else if (!deviceReady)
    body = (
      <>
        {geminiFailed && <p className="qt-why">Gemini couldn’t translate this ({geminiFailed.why.replace(/\.$/, '')}).</p>}
        <DownloadNeeded langs={missingFor(m, from!, to)} />
      </>
    );
  else body = <p className="tr-wait"><span className="spinner" /> Translating on this device…</p>;

  return (
    <div className="qt-scrim" onPointerDown={onClose}>
      <div
        ref={cardRef}
        className="qt-card"
        role="dialog"
        aria-label="Translation"
        style={place ?? { visibility: 'hidden' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="qt-head">
          <div className="qt-targets" role="radiogroup" aria-label="Translate into">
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
          <button className="qt-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="qt-source">{text.length > 160 ? `${text.slice(0, 160)}…` : text}</p>
        <div className="qt-body">{body}</div>
        <div className="qt-foot">
          <span className="qt-via">
            {done?.via === 'gemini'
              ? 'Gemini'
              : done?.via === 'device'
                ? geminiFailed
                  ? 'Built-in translator · Gemini unavailable'
                  : 'Built-in translator'
                : ''}
          </span>
          <button className="qt-copy" disabled={!done} onClick={() => done && onCopy(done.text)}>
            Copy
          </button>
        </div>
      </div>
    </div>
  );
}
