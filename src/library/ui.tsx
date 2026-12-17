import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** A menu that pops up next to a point and closes on outside tap or Escape. */
export function Popover({
  at,
  onClose,
  children,
}: {
  at: { x: number; y: number };
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    const pad = 8;
    setPos({
      left: Math.max(pad, Math.min(at.x, window.innerWidth - r.width - pad)),
      top: at.y + r.height + pad > window.innerHeight ? Math.max(pad, at.y - r.height) : at.y,
    });
  }, [at.x, at.y]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <>
      <div className="popover-scrim" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div ref={ref} className="popover" role="menu" style={pos}>
        {children}
      </div>
    </>
  );
}

export function MenuItem({
  children,
  onClick,
  danger,
  icon,
}: {
  children: ReactNode;
  onClick: () => void;
  danger?: boolean;
  icon?: string;
}) {
  return (
    <button role="menuitem" className={`menu-item ${danger ? 'danger' : ''}`} onClick={onClick}>
      <span>{children}</span>
      {icon && <span className="menu-icon">{icon}</span>}
    </button>
  );
}

export function Dialog({
  title,
  children,
  onClose,
  actions,
}: {
  title: string;
  children?: ReactNode;
  onClose: () => void;
  actions: ReactNode;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div className="dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

/** Ask for a name (new / renamed collection). */
export function NameDialog({
  title,
  initial = '',
  confirm,
  onDone,
  onClose,
}: {
  title: string;
  initial?: string;
  confirm: string;
  onDone: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const submit = () => name.trim() && onDone(name.trim());
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!name.trim()} onClick={submit}>
            {confirm}
          </button>
        </>
      }
    >
      <input
        className="text-input"
        autoFocus
        value={name}
        placeholder="Collection name"
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
    </Dialog>
  );
}
