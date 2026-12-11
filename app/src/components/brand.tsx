/** The app's mark, as on its icon: the waveform of speech becoming lines of text. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" className={className} aria-hidden>
      <defs>
        <linearGradient id="brand-wave" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#A5F3FC" />
          <stop offset="1" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <g fill="url(#brand-wave)">
        <rect x="2.5" y="13" width="4" height="10" rx="2" />
        <rect x="8.5" y="7" width="4" height="22" rx="2" />
        <rect x="14.5" y="11" width="4" height="14" rx="2" />
      </g>
      <g fill="#F0F9FF">
        <rect x="21.5" y="10" width="12" height="4" rx="2" />
        <rect x="21.5" y="16" width="9" height="4" rx="2" opacity="0.8" />
        <rect x="21.5" y="22" width="6" height="4" rx="2" opacity="0.6" />
      </g>
    </svg>
  )
}
