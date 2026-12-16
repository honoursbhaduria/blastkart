// Thumbnail baker page (driven by dev/thumbs/build.mjs): lists every catalogue item as a render job and renders them
// through the game's own thumbnail pipeline (src/ui/thumbs3d.ts) and victory poster stage (src/game/victory.ts), on a
// fixed neutral reference look so every card reads the same regardless of the player's colours.
import type { KartLook } from '../../src/game/kart';
import { BODIES } from '../../src/game/cosmetics';
import { victoryPoster } from '../../src/game/victory';
import { CATEGORIES } from '../../src/ui/profile';
import { PALETTE } from '../../src/ui/collection';
import { renderThumbForBuild, type ThumbFrame } from '../../src/ui/thumbs3d';
import { THUMB_FRAME } from '../../src/ui/thumbIds';

/** The neutral reference look: stock body, stock (Ember) paint, stock parts and pilot gear. */
const REF: KartLook = {
  body: 0,
  paint: '#e8471c',
  helmet: '#f5f6f8',
  number: 7,
  livery: 'stripes',
  finish: 'gloss',
  trail: 'smoke',
  driverSuit: 'team',
  helmetDesign: 'cadet',
  visor: 'smoke',
  helmetShell: 'classic',
  wing: 'stock',
  nose: 'stock',
  exhaust: 'stock',
};

export interface Job {
  /** manifest id, e.g. "helmet:cadet@helmet" */
  id: string;
  /** output folder + file stem */
  kind: string;
  name: string;
  frame: ThumbFrame | 'poster';
  look: KartLook;
  /** item definition (hashed for incremental builds) */
  def: unknown;
  /** which source group the render depends on (build.mjs hashes those files) */
  deps: 'driver' | 'kart' | 'victory';
  /** shop body source file stem (src/game/bodies/<stem>.ts), when the job shows one */
  bodyFile?: string;
}

const DRIVER_FRAMES = new Set(['helmet', 'suit', 'pilot']);
const safe = (s: string) => s.replace(/^#/, '').replace(/[^a-zA-Z0-9_-]+/g, '_');

function jobs(): Job[] {
  const out: Job[] = [];
  BODIES.forEach((b, i) =>
    out.push({ id: `body:${b.id}@kart`, kind: 'body', name: safe(b.id), frame: 'kart', look: { ...REF, body: i }, def: b, deps: 'kart', bodyFile: b.shop ? b.id : undefined }),
  );
  for (const p of PALETTE) out.push({ id: `paint:${p.hex}@kart`, kind: 'paint', name: safe(p.hex), frame: 'kart', look: { ...REF, paint: p.hex }, def: p, deps: 'kart' });
  for (const c of CATEGORIES) {
    for (const it of c.items) {
      if (c.id === 'victory') {
        out.push({ id: `victory:${it.id}@poster`, kind: 'victory', name: safe(it.id), frame: 'poster', look: REF, def: it, deps: 'victory' });
        continue;
      }
      const frame = THUMB_FRAME[c.id];
      if (!frame) continue; // trails: SVG art
      const look = { ...REF, [c.field]: it.id } as KartLook;
      // signature helmet designs (like the stock Cadet) bring their own shell + visor: show shells / visors on a
      // paint-only design so the item itself is what the card shows
      if (c.id === 'shell' || c.id === 'visor') look.helmetDesign = 'stripe';
      const bodyIdx = c.id === 'kart' ? BODIES.findIndex((b) => b.imported === it.id || !!b.shop?.includes(it.id)) : -1;
      out.push({
        id: `${c.id}:${it.id}@${frame}`, kind: c.id, name: safe(it.id), frame, look, def: it,
        deps: DRIVER_FRAMES.has(frame) ? 'driver' : 'kart', bodyFile: bodyIdx >= 0 && BODIES[bodyIdx].shop ? BODIES[bodyIdx].id : undefined,
      });
    }
  }
  return out;
}

let list: Job[] = [];
const api = {
  jobs: () => (list = jobs()),
  /** PNG data URL for job `id` (imported models are awaited) */
  async render(id: string): Promise<string> {
    if (!list.length) list = jobs(); // page reloaded by the dev server between jobs
    const j = list.find((x) => x.id === id);
    if (!j) throw new Error('unknown job ' + id);
    if (j.frame === 'poster') return victoryPoster(j.id.slice('victory:'.length, -'@poster'.length), j.look);
    return renderThumbForBuild(j.look, j.frame);
  },
};
(window as unknown as { __thumbs: typeof api }).__thumbs = api;
document.getElementById('log')!.textContent = 'ready';
