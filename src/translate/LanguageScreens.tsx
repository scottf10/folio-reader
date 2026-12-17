import { useState } from 'react';
import { Dialog } from '../library/ui';
import {
  LANGS,
  canTranslate,
  downloadLanguage,
  langName,
  removeLanguage,
  useModels,
  type Lang,
} from './translator';

const PROMPTED = 'folio.translate.prompted';
export const shouldOfferLanguages = () => canTranslate && !localStorage.getItem(PROMPTED);

/** One row per language: status, plus Download or Remove. */
export function LanguageList() {
  const m = useModels();
  const [confirmRemove, setConfirmRemove] = useState<Lang | null>(null);
  return (
    <div className="lang-list">
      {LANGS.map(({ code, name, native }) => {
        const has = m.downloaded?.has(code);
        const busy = m.downloading.has(code);
        return (
          <div key={code} className="lang-row">
            <span className="lang-code">{code.toUpperCase()}</span>
            <div className="lang-info">
              <div className="lang-name">
                {name} {native !== name && <span className="lang-native">· {native}</span>}
              </div>
              <div className={`lang-status ${has ? 'ok' : ''}`}>
                {!canTranslate
                  ? 'Available in the Android app'
                  : m.downloaded === null
                    ? 'Checking…'
                    : busy
                      ? 'Downloading… (waits for Wi-Fi)'
                      : has
                        ? '✓ Downloaded, works offline'
                        : 'Not downloaded · about 30 MB'}
              </div>
            </div>
            {canTranslate && m.downloaded !== null && !busy &&
              (has ? (
                <button className="btn ghost" onClick={() => setConfirmRemove(code)}>
                  Remove
                </button>
              ) : (
                <button className="btn primary" onClick={() => downloadLanguage(code)}>
                  Download
                </button>
              ))}
            {busy && <span className="spinner" aria-label="Downloading" />}
          </div>
        );
      })}
      {m.error && <p className="lang-error">{m.error}</p>}
      {confirmRemove && (
        <Dialog
          title={`Remove ${langName(confirmRemove)}?`}
          onClose={() => setConfirmRemove(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmRemove(null)}>
                Cancel
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  removeLanguage(confirmRemove);
                  setConfirmRemove(null);
                }}
              >
                Remove
              </button>
            </>
          }
        >
          <p>Translations you’ve already saved stay. You can download it again any time.</p>
        </Dialog>
      )}
    </div>
  );
}

/** Settings page section. */
export function TranslationSettings() {
  return (
    <section className="settings-section">
      <h2>Translation Languages</h2>
      <p className="settings-help">
        Folio translates highlights and whole books between English, Spanish and Portuguese right on your tablet. Each
        language is a one-time download over Wi-Fi; after that, translation works offline. English is needed for every
        translation.
      </p>
      {!canTranslate && (
        <p className="settings-note">
          Translation runs on your Android tablet, so it isn’t available in this browser preview.
        </p>
      )}
      <LanguageList />
    </section>
  );
}

/** Shown once, the first time the app starts: offers to download the languages. */
export function LanguageOffer({ onDone }: { onDone: () => void }) {
  const [pick, setPick] = useState<Set<Lang>>(new Set(['en', 'es', 'pt']));
  const finish = (download: boolean) => {
    localStorage.setItem(PROMPTED, '1');
    if (download) [...pick].forEach((l) => downloadLanguage(l));
    onDone();
  };
  return (
    <Dialog
      title="Translate books offline"
      onClose={() => finish(false)}
      actions={
        <>
          <button className="btn" onClick={() => finish(false)}>
            Not Now
          </button>
          <button className="btn primary" disabled={!pick.size} onClick={() => finish(true)}>
            Download{pick.size ? ` (about ${pick.size * 30} MB)` : ''}
          </button>
        </>
      }
    >
      <p>
        Folio can translate highlights and whole books between English, Spanish and Portuguese, right on this tablet.
        Choose the languages to download now; they’ll download over Wi-Fi in the background.
      </p>
      <div className="lang-picks">
        {LANGS.map(({ code, name, native }) => (
          <label key={code} className="lang-pick">
            <input
              type="checkbox"
              checked={pick.has(code)}
              onChange={() =>
                setPick((s) => {
                  const n = new Set(s);
                  if (n.has(code)) n.delete(code);
                  else n.add(code);
                  return n;
                })
              }
            />
            <span>
              {name}
              {native !== name && <span className="lang-native"> · {native}</span>}
              {code === 'en' && <small>Needed for every translation</small>}
            </span>
          </label>
        ))}
      </div>
      <p className="lang-later">You can change this later in Settings.</p>
    </Dialog>
  );
}
