// App logo and the few small interface glyphs (SVG; colour = currentColor except the logo).

/** PoE 2 Companion logo: an anthracite rounded square holding a cut gold gem. */
const RUNE = "#B9A27A";
/** The bound rune (P and C on one stave), as on the logo board: three straight strokes, cut by hand. */
const RUNE_PATHS = ["M59 12 L60.5 108", "M60 24 L88 42 L60.5 60", "M60.5 66 L33 81 L61 97"];

/**
 * App logo. `tile`: the engraved stone icon (same drawing as src-tauri/icons/logo.svg, the Windows icon: keep both in
 * sync), for large sizes. `rune`: the bare bronze rune, for the title bar next to the name.
 */
export function LogoMark({ size = 28, variant = "rune" }: { size?: number; variant?: "rune" | "tile" }) {
  if (variant === "rune")
    return (
      <svg viewBox="30 4 62 112" width={Math.round(size * 0.56)} height={size} aria-hidden className="logo-rune">
        <g fill="none" stroke="#070606" strokeWidth="9" strokeLinejoin="miter" transform="translate(1.4 1.6)">
          {RUNE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <g fill="none" stroke={RUNE} strokeWidth="8" strokeLinejoin="miter">
          {RUNE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </svg>
    );
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden>
      <rect x="16" y="16" width="480" height="480" rx="104" fill="#1E1B18" />
      <path d="M38 372 V124 Q38 38 124 38 H388" fill="none" stroke="#38322B" strokeWidth="5" />
      <path d="M474 140 V388 Q474 474 388 474 H124" fill="none" stroke="#090807" strokeWidth="7" />
      <path d="M74 92 L252 66 L428 84 L446 252 L434 428 L262 448 L86 434 L66 266 Z" fill="none" stroke={RUNE} strokeWidth="3" opacity="0.32" />
      <path d="M92 298 L124 318 L134 356 M404 116 L382 148 L392 178 M330 410 L352 392" fill="none" stroke="#2C2823" strokeWidth="3" />
      <path d="M104 118 L118 106 M402 404 L414 390 M394 104 L408 116" stroke={RUNE} strokeWidth="4" opacity="0.45" />
      <g transform="translate(40 40) scale(3.6)" fill="none" strokeLinejoin="miter" strokeLinecap="butt">
        <g stroke="#070606" strokeWidth="12.5">
          {RUNE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <g stroke={RUNE} strokeWidth="8" transform="translate(0.7 0.8)">
          {RUNE_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
        <g stroke="#E6D3A8" strokeWidth="0.9" opacity="0.45" transform="translate(-2.6 -2.4)">
          <path d="M59 14 L60.4 106" />
          <path d="M61 25 L86.5 41.5" />
          <path d="M59.5 67 L35 80.5" />
        </g>
        <path d="M56.5 33 L62.5 30.5 M57.5 88 L63.5 90.5 M75 35 L78 30" stroke="#1E1B18" strokeWidth="1.3" />
      </g>
    </svg>
  );
}

/** Warning: triangle with an exclamation mark. */
export const IconWarn = ({ size = 15 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v4M12 17h.01" />
  </svg>
);

/** Small chevron (dropdown menus). */
export const IconChevron = ({ size = 12 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
