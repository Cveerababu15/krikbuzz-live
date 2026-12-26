import { cx } from '../lib/cx.js';

// Loading indicator: a 24-spoke wheel (a quiet nod to the Ashoka Chakra).
// It is static under prefers-reduced-motion.
const SPOKES = Array.from({ length: 24 }, (_, index) => index * 15);

export function ChakraLoader({ size = 28, label = 'Loading', className }) {
  return (
    <span className={cx('inline-flex items-center gap-2', className)} role={label ? 'status' : undefined}>
      <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" className="animate-chakra text-brand">
        <circle cx="20" cy="20" r="17" fill="none" stroke="currentColor" strokeWidth="2.5" />
        <circle cx="20" cy="20" r="3" fill="currentColor" />
        {SPOKES.map((angle) => (
          <line
            key={angle}
            x1="20"
            y1="20"
            x2="20"
            y2="5"
            stroke="currentColor"
            strokeWidth="1.2"
            opacity={angle % 45 === 0 ? 1 : 0.55}
            transform={`rotate(${angle} 20 20)`}
          />
        ))}
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}
