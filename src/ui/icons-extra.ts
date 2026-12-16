/**
 * Extra landing / notification icons in the same family as src/ui/icons.ts:
 * solid fills, angular cuts, whole glyph slanted -12deg, colour from currentColor.
 */
const slant = (body: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="translate(2.8 0.6) scale(.95) skewX(-12)">${body}</g></svg>`;
const solid = (d: string, fill = 'currentColor') => `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`;

export const X_ICONS = {
  // angular bell with a clapper notch
  bell: slant(solid('M12 1.5 13.8 3.4C17.4 4.2 19.4 7 19.4 10.6v4.6l2.6 3.3H2l2.6-3.3v-4.6C4.6 7 6.6 4.2 10.2 3.4z M9 19.8h6l-1.3 2.7h-3.4z')),
  // double chevron: season / pass
  season: slant(solid('M1.5 3h7l6.5 9-6.5 9h-7L8 12z M11 3h5l6.5 9-6.5 9h-5l6.5-9z')),
  // four plates, one cut hollow: collection
  grid: slant(solid('M2 2h9v9H2z M13 2h9v9h-9z M2 13h9v9H2z M13 13h9v9h-9z M15.5 15.5v4h4v-4z')),
  // diamond target: challenge
  target: slant(solid('M12 1.5 22.5 12 12 22.5 1.5 12z M12 6.5 6.5 12l5.5 5.5 5.5-5.5z M12 9.8 14.2 12 12 14.2 9.8 12z')),
  // megaphone: news
  news: slant(solid('M2.5 8.5h4.5L17.5 3v18L7 15.5H2.5z M19.5 8h3v8h-3z M5 17h3l1.2 4.5h-3z')),
  // tag with a punched hole: new item
  tag: slant(solid('M2 3h9.5L22 13.5 13.5 22 3 11.5V3z M6 6v3h3V6z')),
  // two helmets: friends
  friends: slant(
    solid('M1.5 15c0-5 2.8-8.3 7.2-8.3 3.9 0 6.5 2.6 6.5 6.2V18l-1.6 2.5H3.3L1.5 18z M8.5 10.5h6.2v3.5H8.5z') +
      solid('M12 4.5c1.1-.9 2.6-1.4 4.4-1.4 3.9 0 6.1 2.6 6.1 6.2V14l-1.6 2.5h-4.1v-3.6c0-3.4-1.8-6.4-4.8-8.4z'),
  ),
  // stopwatch: timers
  clock: slant(solid('M10 1.5h4v2.2h-4z M12 4.5a8.75 8.75 0 1 1 0 17.5 8.75 8.75 0 0 1 0-17.5z M11 8v6l4.5 2.6 1.2-2-3.7-2.1V8z')),
  // up arrow plate: level / unlock
  unlock: slant(solid('M12 1.5 21 10.5h-5.5V22h-7V10.5H3z')),
  // pencil: edit name
  pencil: slant(solid('M16 2.5 21.5 8 9 20.5 2.5 21.5 3.5 15z M14.5 6.2 6 14.7 9.3 18l8.5-8.5z')),
  // trash plate
  trash: slant(solid('M4 5h16v2.6H4z M9 2h6l1 3H8z M5.5 9h13l-1.4 13H6.9z')),
};
