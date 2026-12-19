import { useEffect, useRef, useState } from 'react';
import { LANGS, type Lang } from '../translate/translator';
import { useGemini } from '../ai/gemini';
import { CLOUD_CONSOLE, cloudVoices, forgetCloudKey, saveCloudKey, useCloudKey } from './cloud';
import { deviceVoices } from './device';
import { GEMINI_VOICES, geminiTtsModels } from './geminiTts';
import { cacheSize, clearAudioCache } from './cache';
import { previewVoice } from './narrator';
import {
  ENGINES,
  charsUsed,
  requestsToday,
  setEngine,
  setPrefs,
  setVoice,
  useTtsPrefs,
  useUsageVersion,
  voiceFor,
  type EngineId,
  type EngineInfo,
} from './prefs';

/** The Read Aloud section of Settings. */
export function ReadAloudSettings() {
  const prefs = useTtsPrefs();
  useUsageVersion();
  const cloud = useCloudKey();
  const { key: gemini } = useGemini();
  const [lang, setLang] = useState<Lang>('en');
  const [geminiModels, setGeminiModels] = useState<{ flash?: string; lite?: string } | null>(null);
  const choice = prefs.langs[lang];

  useEffect(() => {
    if (!gemini) return setGeminiModels(null);
    let live = true;
    geminiTtsModels()
      .then((m) => live && setGeminiModels(m))
      .catch(() => live && setGeminiModels({}));
    return () => {
      live = false;
    };
  }, [gemini]);

  /** Why an engine can't be chosen right now, or null. */
  const unavailable = (e: EngineInfo): string | null => {
    if (e.needs === 'cloud' && !cloud) return 'Connect a Google Cloud key below to use this voice.';
    if (e.needs === 'gemini') {
      if (!gemini) return 'Connect your Gemini key under Context (AI) to use this voice.';
      if (geminiModels && !(e.id === 'gemini-lite' ? geminiModels.lite : geminiModels.flash))
        return 'Your Gemini key doesn’t offer this voice model right now.';
    }
    return null;
  };

  return (
    <section className="settings-section">
      <h2>Read Aloud</h2>
      <p className="settings-help">
        Tap the <strong>headphones</strong> while reading to hear the book from where you are, with each word highlighted as
        it’s spoken. Choose a voice for each language. If an online voice fails, you’re offline, or it reaches its free
        limit, the Android voice carries on from the same word.
      </p>

      <div className="seg small tts-langs" role="tablist" aria-label="Language">
        {LANGS.map((l) => (
          <button key={l.code} role="tab" aria-selected={lang === l.code} className={lang === l.code ? 'on' : ''} onClick={() => setLang(l.code)}>
            {l.native}
          </button>
        ))}
      </div>

      <div className="tts-engines" role="radiogroup" aria-label={`Voice for ${LANGS.find((l) => l.code === lang)!.name}`}>
        {ENGINES.map((e) => {
          const why = unavailable(e);
          const on = choice.engine === e.id;
          return (
            <div key={e.id} className={`tts-engine ${on ? 'on' : ''} ${why ? 'off' : ''}`}>
              <button role="radio" aria-checked={on} disabled={!!why} className="tts-engine-pick" onClick={() => setEngine(lang, e.id)}>
                <span className="tts-radio" aria-hidden />
                <span className="tts-engine-text">
                  <span className="tts-engine-name">{e.name}</span>
                  <span className="tts-engine-desc">{e.description}</span>
                  <span className="tts-engine-allow">{e.allowance}</span>
                  <Usage engine={e} />
                  {why && <span className="tts-engine-why">{why}</span>}
                </span>
              </button>
              {on && !why && <VoicePicker lang={lang} engine={e.id} />}
            </div>
          );
        })}
      </div>

      <label className="tts-toggle">
        <input type="checkbox" checked={prefs.freeOnly} onChange={(e) => setPrefs({ freeOnly: e.target.checked })} />
        <span>
          <strong>Free usage only</strong>
          <span className="settings-help small">
            {prefs.freeOnly
              ? 'On: Folio stops using an online voice just before its free allowance runs out and switches to the Android voice, so you’re never charged. Usage is counted on this device only.'
              : 'Off: online voices keep going past the free allowance. Google Cloud bills your project for the extra characters, and paid Gemini keys are charged per request.'}
          </span>
        </span>
      </label>

      <CloudKeySetup />
      <CacheInfo />
    </section>
  );
}

function Usage({ engine }: { engine: EngineInfo }) {
  if (engine.freeChars) {
    const used = charsUsed(engine.id);
    // About 55,000 characters an hour of speech (1 million ≈ 18 hours).
    const hours = used / 55_500;
    return (
      <span className="tts-engine-usage">
        This month: {used.toLocaleString()} of {engine.freeChars.toLocaleString()} characters ({hours === 0 ? "0 h" : hours < 0.1 ? "under 0.1 h" : `~${hours < 10 ? hours.toFixed(1) : Math.round(hours)} h`})
      </span>
    );
  }
  if (engine.dailyCap) return <span className="tts-engine-usage">Today: {requestsToday(engine.id)} of {engine.dailyCap} passages</span>;
  return null;
}

/** Choose a voice for an engine and language in Settings, and hear it. */
function VoicePicker({ lang, engine }: { lang: Lang; engine: EngineId }) {
  useTtsPrefs();
  return <VoiceSelect lang={lang} engine={engine} value={voiceFor(lang, engine)} onChange={(v) => setVoice(lang, engine, v)} />;
}

/**
 * A voice list for an engine and language, with a preview: a short standard sample sentence
 * (stored after its first play, so previewing again costs nothing).
 */
export function VoiceSelect({
  lang,
  engine,
  value,
  onChange,
}: {
  lang: Lang;
  engine: EngineId;
  value: string;
  onChange: (voice: string) => void;
}) {
  const [voices, setVoices] = useState<{ id: string; label: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let live = true;
    setVoices(null);
    setError(null);
    const load: Promise<{ id: string; label: string }[]> =
      engine === 'native'
        ? deviceVoices(lang).then((v) => v.map((x) => ({ id: x.id, label: `${x.name}${x.local ? '' : ' (online)'}` })))
        : engine.startsWith('gemini')
          ? Promise.resolve(GEMINI_VOICES.map((v) => ({ id: v.name, label: `${v.name} — ${v.style}` })))
          : cloudVoices(engine, lang).then((v) => v.map((x) => ({ id: x.name, label: `${x.name.split('-').slice(2).join(' ')} · ${x.gender.toLowerCase()}` })));
    load.then((v) => live && setVoices(v)).catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [lang, engine]);

  useEffect(() => () => stopRef.current?.(), [lang, engine, value]);

  const preview = async () => {
    if (playing) return stopRef.current?.();
    setError(null);
    setPlaying(true);
    try {
      stopRef.current = await previewVoice(
        lang,
        engine,
        () => {
          setPlaying(false);
          stopRef.current = null;
        },
        setError,
        value,
      );
    } catch (e) {
      setPlaying(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="tts-voice">
      <select aria-label="Voice" value={value} disabled={!voices} onChange={(e) => onChange(e.target.value)}>
        <option value="">{voices ? (voices.length ? 'Default voice' : 'Default voice (no others found)') : 'Loading voices…'}</option>
        {voices?.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      <button className="btn ghost small" onClick={preview}>
        {playing ? 'Stop' : 'Preview'}
      </button>
      {error && <p className="ai-error">{error}</p>}
    </div>
  );
}

/** Connect a Google Cloud API key for the Standard and Chirp 3 HD voices. */
function CloudKeySetup() {
  const key = useCloudKey();
  const { key: gemini } = useGemini();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async (k: string) => {
    setBusy(true);
    setError(null);
    try {
      await saveCloudKey(k);
      setDraft('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tts-cloud">
      <div className="ai-pick-title">Google Cloud voices (Standard, Chirp 3 HD)</div>
      {key ? (
        <div className="ai-connected">
          <span className="ai-ok">✓ Connected</span>
          <span className="ai-model">Text-to-Speech · key ending {key.slice(-4)}</span>
          <button className="btn ghost small" onClick={forgetCloudKey}>
            Remove Key
          </button>
        </div>
      ) : (
        <div className="ai-setup compact">
          <ol>
            <li>
              In the{' '}
              <a href={CLOUD_CONSOLE} target="_blank" rel="noopener noreferrer">
                Google Cloud console
              </a>
              , pick or create a project and <strong>Enable</strong> the Text-to-Speech API. Google requires a billing
              account on the project, even for the free allowance.
            </li>
            <li>
              Under <strong>APIs &amp; Services → Credentials</strong>, create an API key. Restricting it to the
              Text-to-Speech API is a good idea.
            </li>
            <li>Paste it here.</li>
          </ol>
          <div className="ai-key-row">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your Google Cloud API key"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !busy && draft.trim() && connect(draft)}
              aria-label="Google Cloud API key"
            />
            <button className="btn primary" disabled={busy || !draft.trim()} onClick={() => connect(draft)}>
              {busy ? 'Checking…' : 'Connect'}
            </button>
          </div>
          {gemini && (
            <button className="btn ghost small tts-use-gemini" disabled={busy} onClick={() => connect(gemini)}>
              Try my Gemini key instead
            </button>
          )}
          {error && <p className="ai-error">{error}</p>}
        </div>
      )}
      <p className="settings-help small">Your key stays on this device and is only sent to Google.</p>
    </div>
  );
}

function CacheInfo() {
  const [size, setSize] = useState<{ count: number; bytes: number } | null>(null);
  const refresh = () => cacheSize().then(setSize).catch(() => setSize(null));
  useEffect(() => {
    refresh();
  }, []);
  if (!size) return null;
  return (
    <div className="tts-cache">
      <span>
        Saved audio: {size.count} passage{size.count === 1 ? '' : 's'}, {(size.bytes / 1048576).toFixed(1)} MB. Passages you’ve heard
        play again without a new request.
      </span>
      {size.count > 0 && (
        <button className="btn ghost small" onClick={() => clearAudioCache().then(refresh)}>
          Clear
        </button>
      )}
    </div>
  );
}
