import { useState } from 'react';
import { shareText } from '../native';
import { clearLog, logText, useLog } from './log';

const KIND_LABEL = { crash: 'Crash', freeze: 'Froze', error: 'Error', warning: 'Warning', info: 'Note' } as const;

/** Settings → Diagnostics: the error log, to read, share or clear. */
export function DiagnosticsSettings({ onToast }: { onToast?: (m: string) => void }) {
  const log = useLog();
  const [open, setOpen] = useState(false);
  const problems = log.filter((e) => e.kind !== 'info').length;

  const share = async () => {
    const text = logText();
    if (await shareText(text, 'Folio error log')) return;
    try {
      await navigator.clipboard.writeText(text);
      onToast?.('Error log copied');
    } catch {
      setOpen(true);
    }
  };

  return (
    <section className="settings-section">
      <h2>Diagnostics</h2>
      <p className="settings-help">
        Folio keeps a log on this device of errors, crashes and times it stopped responding, with what happened just before.
        It stays on the device unless you share it. Your API keys are never written to the log.
      </p>
      <p className="settings-note">
        {log.length ? `${problems} problem${problems === 1 ? '' : 's'} logged${log.length > problems ? `, ${log.length - problems} note${log.length - problems === 1 ? '' : 's'}` : ''}.` : 'Nothing logged yet.'}
      </p>
      <div className="diag-actions">
        <button className="btn" onClick={() => setOpen((o) => !o)} disabled={!log.length}>
          {open ? 'Hide Log' : 'View Log'}
        </button>
        <button className="btn" onClick={share} disabled={!log.length}>
          Share Log
        </button>
        <button className="btn ghost danger" onClick={clearLog} disabled={!log.length}>
          Clear
        </button>
      </div>
      {open && log.length > 0 && (
        <div className="diag-log" aria-label="Error log">
          {[...log].reverse().map((e, i) => (
            <div key={`${e.t}-${i}`} className={`diag-entry kind-${e.kind}`}>
              <span className="diag-kind">{KIND_LABEL[e.kind]}</span> · {new Date(e.t).toLocaleString()}
              {'\n'}
              {e.message}
              {e.before?.length ? <div className="diag-before">{'Before this:\n' + e.before.join('\n')}</div> : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
