/**
 * UI icon set: same family as the item icons in src/game/items.ts.
 * Solid fills only, angular cuts instead of curves, whole glyph slanted -12° to match the oblique display type.
 * Detail is cut out with even-odd holes (not a darker fill), so every icon also works as a one-colour stamp.
 * Colour comes from `currentColor`, except the two currencies, which carry their own fixed colour.
 */
const slant = (body: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(2.8 0.6) scale(.95) skewX(-12)">${body}</g></svg>`;
const solid = (d: string, fill = 'currentColor') => `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`;

/** Gear: 8 square teeth around an octagonal hub with an octagonal bore. */
function gearPath() {
  const pts: string[] = [];
  const cx = 12;
  const cy = 12;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const tooth = [-0.2, 0.2];
    const gap = [0.2, (Math.PI * 2) / 8 - 0.2];
    for (const t of tooth) pts.push(`${(cx + Math.cos(a + t) * 10.5).toFixed(2)} ${(cy + Math.sin(a + t) * 10.5).toFixed(2)}`);
    for (const g of gap) pts.push(`${(cx + Math.cos(a + g) * 7.6).toFixed(2)} ${(cy + Math.sin(a + g) * 7.6).toFixed(2)}`);
  }
  const bore: string[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    bore.push(`${(cx + Math.cos(a) * 3.4).toFixed(2)} ${(cy + Math.sin(a) * 3.4).toFixed(2)}`);
  }
  return `M${pts.join(' L')} Z M${bore.join(' L')} Z`;
}

export const UI_ICONS = {
  // currency: octagonal gold chip with a bolt punched through
  coin: slant(solid('M7 2h10l5 5v10l-5 5H7l-5-5V7z M11 5.5h4.5L13 10.5h3.2L9.5 19l1.6-5.8H8z', '#ffc83d')),
  // premium currency: faceted core crystal, one dark facet
  core: slant(
    solid('M12 1 20.5 6.5v11L12 23l-8.5-5.5v-11z', '#3cc4f0') + solid('M12 1v22l8.5-5.5v-11z', 'rgba(8,10,14,.32)') +
      solid('M12 7 15 9.2v5.6L12 17l-3-2.2V9.2z', 'rgba(255,255,255,.55)'),
  ),
  // racing helmet with a cut visor (profile / sign in)
  user: slant(solid('M3 14.5C3 7.6 7 3 13 3c5.4 0 9 3.6 9 8.6V18l-2.2 3H5.4L3 18z M11.5 8.5H21v5h-9.5z')),
  // spanner (customise)
  wrench: slant(solid('M15 1.5h6.5L18 5l1.5 1.5L23 3v6.5L19.5 13h-4.2L7.5 21.5H3.5L2 20v-4l8.5-7.8V4.5z')),
  // angular bag with a cut price notch (shop)
  shop: slant(solid('M4 8h16l-1.6 14.5H5.6z M8 8V5.2L10.2 2h3.6L16 5.2V8h-2.4V5.8L12.8 4.4h-1.6l-.8 1.4V8z M10 12h4v3h-4z')),
  // supply crate with a bow (daily drop)
  gift: slant(solid('M2 8h8.6v4H2z M13.4 8H22v4h-8.6z M3.4 13.4h7.2V22H3.4z M13.4 13.4h7.2V22h-7.2z M12 7.4 7 3h3.4L12 4.8 13.6 3H17z')),
  // location pin (region)
  globe: slant(solid('M12 1.5 20 6v8.2L12 22.5 4 14.2V6z M9.2 8h5.6v5H9.2z')),
  gear: slant(solid(gearPath())),
  // four solid corner brackets
  fullscreen: slant(solid('M2 2h8v3H5v5H2z M14 2h8v8h-3V5h-5z M22 14v8h-8v-3h5v-5z M10 22H2v-8h3v5h5z')),
  // cut plate with an "i"
  info: slant(solid('M5 2h14l3 3v14l-3 3H5l-3-3V5z M10.5 10h3v8.5h-3z M10.5 5h3v3h-3z')),
  plus: slant(solid('M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z')),
  // chequered flag (create room)
  door: slant(
    solid('M3 2h2.6v20.5H3z') +
      solid('M6.4 3H21l-2.8 5 2.8 5H6.4z M9.2 3h3v3.3h-3z M15.2 3h3v3.3h-3z M12.2 6.3h3v3.4h-3z M9.2 9.7h3V13h-3z M15.2 9.7h3V13h-3z M6.4 6.3h2.8v3.4H6.4z'),
  ),
  // angular key (join room)
  key: slant(solid('M2 8.5 5 5.5h4l3 3V10h10v4h-2v3.5h-3V14h-2v2h-3v-2h-.1v1.5l-3 3H5l-3-3z M5.5 10h3v4h-3z')),
  close: slant(solid('M3 6 6 3l6 6 6-6 3 3-6 6 6 6-3 3-6-6-6 6-3-3 6-6z')),
  bolt: slant(solid('M14.5 1 4 14h6.5L8 23l12.5-14H14z')),
  play: slant(solid('M4 2.5 21.5 12 4 21.5z')),
  check: slant(solid('M1.5 13 4.6 9.9 9.5 14.8 19.4 4.9l3.1 3.1L9.5 21z')),
  back: slant(solid('M15 3h5.5l-9 9 9 9H15l-9-9z')),
  next: slant(solid('M4 3h5.5l9 9-9 9H4l9-9z')),
};

/** Game-mode icons, same family. */
export const MODE_ICONS: Record<string, string> = {
  // free-for-all: four blocks converging on a centre
  ffa: slant(solid('M2 2h7l3 3-3 3H2z M22 2v7l-3 3-3-3V2z M22 22h-7l-3-3 3-3h7z M2 22v-7l3-3 3 3v7z')),
  // team battle: two plates split by a slanted cut, one solid one hollow
  team: slant(solid('M1.5 4h9l-4 16h-5z M13.5 4H22.5V20h-13z M16 7.5V16.5h4V7.5z')),
  // last kart standing: one tall bar standing among fallen ones
  royale: slant(solid('M9 1.5h6V22.5H9z M1.5 17h5.5v5.5H1.5z M17 17h5.5v5.5H17z M1.5 11h5.5v4H1.5z')),
  // hot bomb: octagon with a fuse cut
  hotbomb: slant(solid('M7.5 6h7l4.5 4.5v7L14.5 22h-7L3 17.5v-7z M9 12h3v3H9z M14 1.5h3l-1.5 4.5h-3z M18 2.5l3.5 1-3 2.5z')),
  // capture the core: crystal on a pedestal
  flag: slant(solid('M12 1 18 6v7l-6 4-6-4V6z M12 6.5 9 8.8v3.4L12 14z M4 19h16v3.5H4z')),
  // coin rush: stacked slanted coin chips
  // spotlight: a light cone falling onto a floor plate
  spotlight: slant(solid('M9.5 1.5h5l1 2.5h-7z M8 5.5h8l5 11H3z M1.5 18.5h21l-1.5 4h-18z')),
  // turf burn: a zig-zag tyre stripe painted across a floor tile
  turf: slant(solid('M2 2h20v20H2z M4.5 15.5v3.5l5-5 4 4 6-6V8.5l-6 6-4-4z')),
  // fuel haul: jerry can with a cut cross and spout
  haul: slant(solid('M5 6.5 8 3.5h11.5V22H5z M9.5 1.5h4v2h-4z M8.5 9l7.5 9.5h1.6L10 9z M16 9 8.5 18.5h1.6L17.6 9z')),
  coins: slant(solid('M3 16h14l3 3v3.5H3z M5 10h14l3 3v2H5z M7 4h14l2 2v3H7z M10 6.5h3v1.5h-3z')),
};
