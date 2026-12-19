/** A circular arrow with the number of seconds it skips (back: anticlockwise; forward: clockwise). */
export function SkipIcon({ dir, seconds = 15, size = 26 }: { dir: 1 | -1; seconds?: number; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true" className="skip-icon" fill="currentColor" stroke="currentColor">
      <g transform={dir > 0 ? 'translate(22 0) scale(-1 1)' : undefined}>
        <path d="M11 4.2A7.6 7.6 0 1 1 4.4 8" fill="none" strokeWidth="1.7" strokeLinecap="round" />
        <path d="M7.6 4.2 11.4 1.9v4.6z" stroke="none" />
      </g>
      <text x="11" y="15" textAnchor="middle" fontSize={seconds >= 100 ? 6 : 7.4} fontWeight="700" stroke="none" fontFamily="system-ui, Roboto, sans-serif">
        {seconds}
      </text>
    </svg>
  );
}
