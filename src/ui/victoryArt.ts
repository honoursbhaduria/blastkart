// Flat SVG card art for victory animations (shop / collection / inventory thumbnails).
// Solid shapes only: a low kart silhouette in the player's paint plus a motif per animation.

const kart = (paint: string, extra = '', tf = '') => `<g transform="${tf}">
  <rect x="28" y="44" width="62" height="12" rx="3" fill="${paint}"/>
  <path d="M38 44 L50 34 L70 34 L76 44z" fill="${paint}"/>
  <rect x="54" y="26" width="10" height="10" rx="5" fill="#f2efe8"/>
  <rect x="56" y="29" width="8" height="3" fill="#0d0f13"/>
  <circle cx="38" cy="58" r="7" fill="#15171c"/><circle cx="38" cy="58" r="3" fill="#8b95a7"/>
  <circle cx="82" cy="58" r="7" fill="#15171c"/><circle cx="82" cy="58" r="3" fill="#8b95a7"/>${extra}
</g>`;

const ground = '<rect x="10" y="65" width="100" height="2" fill="#2c3440"/>';

/** 120x80 SVG for victory `id` in `paint` (the player's colour). */
export function victoryThumb(id: string, paint: string): string {
  let body = '';
  switch (id) {
    case 'donut':
      body = `<ellipse cx="60" cy="64" rx="44" ry="8" fill="none" stroke="#0b0c0e" stroke-width="4"/>
        <circle cx="22" cy="52" r="7" fill="#c9ccd1"/><circle cx="14" cy="46" r="5" fill="#9aa0a8"/><circle cx="98" cy="50" r="6" fill="#c9ccd1"/>
        ${kart(paint, '', 'rotate(-8 60 50)')}`;
      break;
    case 'wheelie':
      body = `${ground}${kart(paint, '<rect x="60" y="12" width="4" height="16" fill="#f2efe8"/><rect x="58" y="8" width="8" height="7" rx="2" fill="#f2efe8"/>', 'rotate(-24 38 58)')}
        <circle cx="24" cy="60" r="4" fill="#b9b2a5"/><circle cx="16" cy="56" r="3" fill="#9a958b"/>`;
      break;
    case 'confetti':
      body = `${ground}${kart(paint)}
        <rect x="30" y="14" width="6" height="4" fill="#ffd21a" transform="rotate(20 33 16)"/><rect x="46" y="6" width="6" height="4" fill="${paint}" transform="rotate(-30 49 8)"/>
        <rect x="70" y="10" width="6" height="4" fill="#19d3ff" transform="rotate(40 73 12)"/><rect x="86" y="18" width="6" height="4" fill="#f2efe8" transform="rotate(-15 89 20)"/>
        <rect x="20" y="26" width="5" height="3" fill="#ff6a1a"/><rect x="96" y="30" width="5" height="3" fill="#ffd21a" transform="rotate(30 98 31)"/>
        <rect x="58" y="2" width="5" height="3" fill="#f2efe8"/>`;
      break;
    case 'spin':
      body = `${ground}<path d="M18 52 A42 12 0 0 0 102 52" fill="none" stroke="#3d4757" stroke-width="3"/>
        <path d="M28 48 L6 44 L28 52z" fill="#ff5a1f"/><path d="M28 49 L14 47 L28 51z" fill="#ffd21a"/>
        ${kart(paint)}`;
      break;
    case 'podium':
      body = `<rect x="38" y="58" width="44" height="22" fill="#2b3038"/><rect x="38" y="56" width="44" height="3" fill="#ff6a1a"/>
        <rect x="8" y="66" width="30" height="14" fill="#1a1d23"/><rect x="82" y="70" width="30" height="10" fill="#1a1d23"/>
        <text x="60" y="76" text-anchor="middle" font-family="Saira Extra Condensed, sans-serif" font-style="italic" font-weight="900" font-size="16" fill="#ff6a1a">1</text>
        ${kart(paint, '', 'translate(9 -6) scale(0.85)')}`;
      break;
    case 'trophy':
      body = `${ground}${kart(paint)}
        <path d="M50 4 H70 L67 18 Q60 24 53 18z" fill="#d9a530"/><rect x="58" y="20" width="4" height="5" fill="#d9a530"/><rect x="54" y="24" width="12" height="3" fill="#15171c"/>
        <path d="M50 7 Q42 8 48 15" fill="none" stroke="#d9a530" stroke-width="2"/><path d="M70 7 Q78 8 72 15" fill="none" stroke="#d9a530" stroke-width="2"/>`;
      break;
    default:
      // fist pump
      body = `${ground}${kart(paint, '<rect x="64" y="12" width="4" height="16" fill="#f2efe8" transform="rotate(18 66 28)"/><rect x="66" y="6" width="8" height="8" rx="2" fill="#f2efe8"/>')}
        <path d="M84 10 L90 4 M88 16 L96 14 M80 4 L80 -2" stroke="#ffd21a" stroke-width="3"/>`;
  }
  return `<svg viewBox="0 0 120 80" aria-hidden="true">${body}</svg>`;
}
