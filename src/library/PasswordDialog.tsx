import { useState } from 'react';
import { Dialog } from './ui';

/** Asks for the password of a locked PDF. */
export function PasswordDialog({
  name,
  incorrect,
  onDone,
}: {
  name: string;
  incorrect: boolean;
  onDone: (password: string | null) => void;
}) {
  const [pw, setPw] = useState('');
  const short = name.replace(/^.*[\\/]/, '');
  return (
    <Dialog
      title="Password Required"
      onClose={() => onDone(null)}
      actions={
        <>
          <button className="btn" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button className="btn primary" disabled={!pw} onClick={() => onDone(pw)}>
            Open
          </button>
        </>
      }
    >
      <p>
        {incorrect ? 'That password isn’t right. ' : ''}“{short}” is locked. Enter its password to open it.
      </p>
      <input
        className="text-input"
        type="password"
        autoFocus
        value={pw}
        placeholder="Password"
        style={{ marginTop: 14 }}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && pw && onDone(pw)}
      />
    </Dialog>
  );
}
