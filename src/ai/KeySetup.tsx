import { useState } from 'react';
import { KEY_PAGE, forgetKey, modelLabel, saveKey, setTranslateModel, useGemini } from './gemini';

/** Connect a Gemini API key: how to get one, a field to paste it, and the connected state. */
export function KeySetup({ compact = false }: { compact?: boolean }) {
  const { key, model } = useGemini();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (key) {
    return (
      <div className="ai-connected">
        <span className="ai-ok">✓ Connected</span>
        <span className="ai-model">{modelLabel(model)} · key ending {key.slice(-4)}</span>
        <button className="btn ghost small" onClick={forgetKey}>
          Remove Key
        </button>
      </div>
    );
  }

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveKey(draft);
      setDraft('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`ai-setup ${compact ? 'compact' : ''}`}>
      <ol>
        <li>
          Open{' '}
          <a href={KEY_PAGE} target="_blank" rel="noopener noreferrer">
            Google AI Studio
          </a>{' '}
          and sign in with a Google account.
        </li>
        <li>Choose <strong>Create API key</strong>, then copy the key.</li>
        <li>Paste it here.</li>
      </ol>
      <div className="ai-key-row">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste your Gemini API key"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !busy && connect()}
          aria-label="Gemini API key"
        />
        <button className="btn primary" disabled={busy || !draft.trim()} onClick={connect}>
          {busy ? 'Checking…' : 'Connect'}
        </button>
      </div>
      {error && <p className="ai-error">{error}</p>}
    </div>
  );
}

/** The "Context" (AI) section of Settings. */
export function AiSettings() {
  return (
    <section className="settings-section">
      <h2>Context (AI)</h2>
      <p className="settings-help">
        Select text while reading and choose <strong>Context</strong> to have Google’s Gemini add context to a passage,
        translate it into Spanish, Portuguese or English, or answer your own questions about it. It uses your own free Gemini API key.
      </p>
      <KeySetup />
      <TranslateModelPicker />
      <p className="settings-help small">
        Your key stays on this device. The passages you ask about are sent to Google to answer. Google’s free tier has
        usage limits, and Google may use free-tier requests to improve its products.
      </p>
    </section>
  );
}

/** Which Gemini model translates (the Translate card and the Context sheet's translate buttons). */
function TranslateModelPicker() {
  const { translateModel } = useGemini();
  return (
    <div className="ai-model-pick">
      <div>
        <div className="ai-pick-title">Translation model</div>
        <div className="ai-pick-help">
          {translateModel === 'lite'
            ? 'Flash-Lite: many more free translations a day (about 500).'
            : 'Flash: richer translations, but only about 20 free requests a day, shared with Context.'}{' '}
          If Gemini can’t translate (no internet, or the daily limit is reached), the built-in translator takes over.
        </div>
      </div>
      <div className="seg small" role="radiogroup" aria-label="Translation model">
        {(['lite', 'flash'] as const).map((m) => (
          <button
            key={m}
            role="radio"
            aria-checked={translateModel === m}
            className={translateModel === m ? 'on' : ''}
            onClick={() => setTranslateModel(m)}
          >
            {m === 'lite' ? 'Flash-Lite' : 'Flash'}
          </button>
        ))}
      </div>
    </div>
  );
}
