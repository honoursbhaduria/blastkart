/**
 * Which 3D thumbnail frame each catalogue category uses (shared by the item cards in collection.ts and the
 * thumbnail baker in dev/thumbs/), and the id a requestThumb key maps to in the pre-rendered manifest.
 */
import type { ThumbFrame } from './thumbs3d';
import type { Category } from './profile';
import { BODIES } from '../game/cosmetics';

/** Categories without a frame (trails, victories) use SVG art / victory posters. */
export const THUMB_FRAME: Partial<Record<Category, ThumbFrame>> = {
  livery: 'kart', finish: 'kart', rim: 'rim', helmet: 'helmet', shell: 'helmet', visor: 'helmet', suit: 'suit',
  wing: 'rear', nose: 'kart', exhaust: 'rear', kart: 'kart', driver: 'pilot',
};

/**
 * Manifest id for a thumbs3d key (`${itemKey}|${frame}|${look}`), or null when the thumb is about the player's own
 * look (pilot portrait, lobby helmet...) and must be rendered live.
 *   "helmet:cadet|helmet|..." -> "helmet:cadet@helmet";  "garage-body:3|kart|..." -> "body:<BODIES[3].id>@kart"
 */
export function staticIdOf(key: string): string | null {
  const a = key.indexOf('|');
  const b = key.indexOf('|', a + 1);
  if (a < 0 || b < 0) return null;
  const item = key.slice(0, a);
  const frame = key.slice(a + 1, b);
  const gb = /^garage-body:(\d+)$/.exec(item);
  if (gb) {
    const body = BODIES[Number(gb[1])];
    return body ? `body:${body.id}@${frame}` : null;
  }
  return /^[a-z]+:[^|@]+$/.test(item) ? `${item}@${frame}` : null;
}
