/**
 * Blastkart's own skull mark: an angular racing-helmet skull (centre race stripe, cracked crown, slit
 * sockets, slotted jaw) over a pair of crossed pistons. Original artwork; viewBox 0 0 64 64.
 * Bone parts use currentColor, cut-outs use --skull-ink (default near-black), the stripe --skull-stripe.
 */
const PISTON = (deg: number) =>
  `<g transform="rotate(${deg} 32 32)"><rect class="sk-rod" x="29.6" y="6" width="4.8" height="54" rx="0.8"/><rect class="sk-rod" x="25.5" y="2.5" width="13" height="8.5" rx="1.2"/><rect class="sk-cut" x="25.5" y="5.4" width="13" height="1.1"/><rect class="sk-cut" x="25.5" y="7.8" width="13" height="1.1"/></g>`;

const CRANIUM = 'M17 31 L17.6 19.5 L24.5 11 L32 8.6 L39.5 11 L46.4 19.5 L47 31 L44.2 38.6 L41.6 40.2 L41.6 47.6 L36.4 52.4 L27.6 52.4 L22.4 47.6 L22.4 40.2 L19.8 38.6 Z';
const EYE_L = 'M20.6 27.4 L30.2 29.4 L29.2 35.2 L22.6 33.6 Z';
const EYE_R = 'M43.4 27.4 L33.8 29.4 L34.8 35.2 L41.4 33.6 Z';
const NOSE = 'M32 36.4 L29.9 41 L34.1 41 Z';

export function skullSvg(cls = '', pistons = true) {
  return `<svg class="bk-skull ${cls}" viewBox="0 0 64 64" aria-hidden="true">
    ${pistons ? `<g class="sk-pistons">${PISTON(45)}${PISTON(-45)}</g>` : ''}
    <path class="sk-bone" d="${CRANIUM}"/>
    <path class="sk-stripe" d="M30.2 9.2 L33.8 9.2 L34.6 22 L29.4 22 Z"/>
    <path class="sk-cut" d="${EYE_L}"/><path class="sk-cut" d="${EYE_R}"/><path class="sk-cut" d="${NOSE}"/>
    <path class="sk-cut" d="M22.4 43.2 L41.6 43.2 L41.6 44.4 L22.4 44.4 Z"/>
    <rect class="sk-cut" x="26.2" y="45.6" width="1.8" height="5.4"/><rect class="sk-cut" x="30" y="45.6" width="1.8" height="6"/>
    <rect class="sk-cut" x="33.8" y="45.6" width="1.8" height="6"/><rect class="sk-cut" x="37.6" y="45.6" width="1.6" height="5"/>
    <path class="sk-crack" d="M40.6 11.6 L37.6 17.2 L41.2 20.4 L38.2 25.6"/>
  </svg>`;
}

/** Small single-colour skull for kill feed / pips (no pistons, crack, or stripe). */
export function skullGlyph(cls = '') {
  return `<svg class="bk-skull glyph ${cls}" viewBox="14 6 36 50" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${CRANIUM} ${EYE_L} ${EYE_R} ${NOSE} M26.2 45.6 h1.8 v5.4 h-1.8 Z M30 45.6 h1.8 v6 h-1.8 Z M33.8 45.6 h1.8 v6 h-1.8 Z M37.6 45.6 h1.6 v5 h-1.6 Z"/></svg>`;
}

export const SKULL_CSS = `
.bk-skull { display: block; overflow: visible; color: #f2efe8; }
.bk-skull .sk-bone, .bk-skull .sk-rod { fill: currentColor; }
.bk-skull .sk-pistons .sk-rod { fill: var(--skull-piston, #8d929b); }
.bk-skull .sk-cut { fill: var(--skull-ink, #0b0d12); }
.bk-skull .sk-stripe { fill: var(--skull-stripe, #ff2d48); }
.bk-skull .sk-crack { fill: none; stroke: var(--skull-ink, #0b0d12); stroke-width: 1.3; stroke-linejoin: bevel; }
`;
let injected = false;
export function ensureSkullCss() {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const s = document.createElement('style');
  s.textContent = SKULL_CSS;
  document.head.appendChild(s);
}
