// Paint schemes for the signature helmets (helmets.ts shells). Canvas is the helmet UV atlas:
// x = u * W (0 left side, .25 front, .5 right side, .75 back), y = 0 crown -> H base. Visor band sits around
// y .36H-.58H at the front. Solid colours only (no gradients). The bottom strip holds flat swatches for add-ons.
import { HSW } from './helmets';

export interface HelmetCols {
  base: string; // pilot's helmet colour
  paint: string; // kart paint
  accent: string; // kart accent (dark)
  pop: string; // contrast tone
  number: number;
}
const K = '#16171b';
const L = '#e2e2df';
const G = '#c9a24a';

export function paintSignatureHelmet(g: CanvasRenderingContext2D, design: string, W: number, H: number, c: HelmetCols) {
  const U = (u: number) => u * W;
  const poly = (col: string, pts: [number, number][]) => {
    g.fillStyle = col;
    g.beginPath();
    pts.forEach(([u, y], i) => (i ? g.lineTo(U(u), y * H) : g.moveTo(U(u), y * H)));
    g.closePath();
    g.fill();
  };
  /** Vertical band centred on u from y0 to y1 (through the crown when centred on .25 / .75). */
  const vband = (col: string, u: number, w: number, y0: number, y1: number) => {
    g.fillStyle = col;
    g.fillRect(U(u) - w / 2, y0 * H, w, (y1 - y0) * H);
  };
  const hband = (col: string, y0: number, y1: number) => {
    g.fillStyle = col;
    g.fillRect(0, y0 * H, W, (y1 - y0) * H);
  };
  /** Side number (squashed to read round on the shell). */
  const num = (u: number, y: number, size: number, plate: string, ink: string) => {
    g.save();
    g.translate(U(u), y * H);
    g.scale(1, 1.55);
    g.fillStyle = plate;
    g.beginPath();
    g.roundRect(-size * 0.62, -size * 0.42, size * 1.24, size * 0.84, size * 0.1);
    g.fill();
    g.fillStyle = ink;
    g.font = `italic 900 ${size * 0.74}px "Arial Black", Impact, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(c.number), 0, size * 0.03, size * 1.1);
    g.restore();
  };
  const sides = [0, 0.5, 1];

  let swatchBase = c.base;
  switch (design) {
    case 'cadet': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      vband(c.paint, 0.25, 74, 0, 0.3);
      vband(c.paint, 0.75, 74, 0, 0.72);
      vband(c.pop, 0.25, 84, 0.3, 0.31);
      hband(c.accent, 0.74, 1);
      hband(c.paint, 0.7, 0.74);
      for (const u of sides) num(u, 0.47, 74, L, K);
      break;
    }
    case 'crest': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // left half in paint (u .75 -> 1 and 0 -> .25), seams piped
      g.fillStyle = c.paint;
      g.fillRect(0, 0, U(0.25), H);
      g.fillRect(U(0.75), 0, U(0.25), H);
      for (const u of [0.25, 0.75]) {
        vband(K, u, 10, 0, 1);
        vband(c.pop, u, 3, 0, 1);
      }
      hband(c.accent, 0.8, 1);
      // three short speed ticks on the paint side
      for (let k = 0; k < 3; k++) poly(L, [[0.06 + k * 0.035, 0.5], [0.085 + k * 0.035, 0.5], [0.07 + k * 0.035, 0.66], [0.045 + k * 0.035, 0.66]]);
      break;
    }
    case 'vortex': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      for (const [u, y1] of [[0.25, 0.32], [0.75, 0.78]] as const) {
        vband(c.paint, u, 60, 0, y1);
        vband(c.pop, u, 14, 0, y1);
        vband(K, u, 4, 0, y1);
      }
      // intake lines running back from the visor at cheek height
      for (let k = 0; k < 4; k++) {
        g.fillStyle = k % 2 ? c.paint : K;
        g.fillRect(U(0.33), (0.6 + k * 0.03) * H, U(0.34), 0.016 * H);
        g.fillRect(0, (0.6 + k * 0.03) * H, U(0.17), 0.016 * H);
        g.fillRect(U(0.83), (0.6 + k * 0.03) * H, U(0.17), 0.016 * H);
      }
      hband(c.accent, 0.76, 1);
      break;
    }
    case 'gravel': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // diagonal split: paint fills the back and the lower half, rising toward the nape
      const edge = (u: number) => 0.44 + 0.26 * Math.cos(2 * Math.PI * (u - 0.25));
      const pts: [number, number][] = [];
      for (let k = 0; k <= 32; k++) pts.push([k / 32, edge(k / 32)]);
      poly(c.paint, [...pts, [1, 1], [0, 1]]);
      const stripe: [number, number][] = [];
      for (let k = 0; k <= 32; k++) stripe.push([k / 32, edge(k / 32) - 0.05]);
      for (let k = 32; k >= 0; k--) stripe.push([k / 32, edge(k / 32) - 0.025]);
      poly(c.pop, stripe);
      num(0.25, 0.8, 52, L, K);
      for (const u of sides) num(u, 0.52, 58, L, K);
      hband(c.accent, 0.9, 1);
      break;
    }
    case 'torque': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      for (const u of [0.25, 0.75]) {
        for (const s of [-1, 1]) {
          vband(c.paint, u + s * 0.04, 22, 0, 0.9);
          vband(c.pop, u + s * 0.04 + s * 0.026, 4, 0, 0.9);
        }
      }
      for (const u of sides) {
        g.save();
        g.translate(U(u), 0.5 * H);
        g.scale(1, 1.55);
        g.fillStyle = L;
        g.beginPath();
        g.arc(0, 0, 26, 0, Math.PI * 2);
        g.fill();
        g.lineWidth = 4;
        g.strokeStyle = c.paint;
        g.stroke();
        g.fillStyle = K;
        g.font = 'italic 900 26px "Arial Black", Impact, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(c.number), 0, 1, 40);
        g.restore();
      }
      hband(c.accent, 0.86, 1);
      break;
    }
    case 'bastion': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      hband(c.paint, 0, 0.34);
      hband(K, 0.34, 0.36);
      hband(c.accent, 0.6, 0.68);
      hband(c.pop, 0.6, 0.61);
      hband(c.paint, 0.86, 1);
      num(0.75, 0.47, 62, L, K);
      break;
    }
    case 'kestrel': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // swept blades: start fat at the visor edge, run back to a point at the nape (both sides)
      for (const [u0, dir] of [[0.18, -1], [0.32, 1]] as const) {
        const end = u0 + dir * 0.43; // back of the head (u .75 / -.25)
        const wrapU = (u: number) => u;
        const blade = (col: string, y0: number, y1: number, tip: number) => {
          poly(col, [[wrapU(u0), y0], [wrapU(u0 + dir * 0.1), y0 - 0.02], [wrapU(end), tip], [wrapU(u0 + dir * 0.1), y1 - 0.03], [wrapU(u0), y1]]);
        };
        blade(c.paint, 0.3, 0.44, 0.36);
        blade(c.pop, 0.47, 0.52, 0.47);
        blade(c.paint, 0.55, 0.6, 0.55);
      }
      // the left blades cross u = 0: mirror them in from u = 1
      g.save();
      g.translate(W, 0);
      for (const [u0, dir] of [[0.18, -1]] as const) {
        const end = u0 + dir * 0.43;
        const blade = (col: string, y0: number, y1: number, tip: number) => poly(col, [[u0, y0], [u0 + dir * 0.1, y0 - 0.02], [end, tip], [u0 + dir * 0.1, y1 - 0.03], [u0, y1]]);
        blade(c.paint, 0.3, 0.44, 0.36);
        blade(c.pop, 0.47, 0.52, 0.47);
        blade(c.paint, 0.55, 0.6, 0.55);
      }
      g.restore();
      vband(K, 0.75, 6, 0, 0.8);
      vband(c.pop, 0.25, 4, 0, 0.32);
      hband(c.accent, 0.78, 1);
      break;
    }
    case 'talon': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // shard flames: angular tongues rising from the chin and raking back toward the nape (both sides)
      const tongues = (col: string, len: number, y0: number) => {
        for (const [u0, dir] of [[0.25, 1], [0.25, -1], [1.25, -1]] as const) {
          const pts: [number, number][] = [[u0, 0.92]];
          for (let k = 0; k < 5; k++) {
            const a = u0 + dir * (0.02 + k * 0.085) * len;
            const tip = u0 + dir * (0.11 + k * 0.085) * len;
            const hi = y0 - (k % 2 ? 0.08 : 0.16) * (1 - k * 0.12);
            pts.push([a, y0 + 0.08], [tip, hi]);
          }
          pts.push([u0 + dir * 0.5 * len, y0 + 0.12], [u0 + dir * 0.5 * len, 0.92]);
          poly(col, pts);
        }
      };
      tongues(c.paint, 1, 0.56);
      tongues(c.pop, 0.82, 0.66);
      tongues(K, 0.6, 0.75);
      hband(c.accent, 0.88, 1);
      vband(c.paint, 0.75, 16, 0, 0.55);
      break;
    }
    case 'shard': {
      // two-tone: helmet colour up front, black behind a hard diagonal cut, three big paint shards breaking across it
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      poly(K, [[0.4, 0], [1.1, 0], [1.1, 1], [0.52, 1], [0.46, 0.5]]);
      poly(K, [[-0.1, 0], [0.1, 0], [0.04, 0.5], [-0.02, 1], [-0.1, 1]]);
      poly(c.paint, [[0.44, 0.08], [0.62, 0.3], [0.47, 0.42]]);
      poly(c.paint, [[0.5, 0.55], [0.74, 0.5], [0.56, 0.8]]);
      poly(c.paint, [[0.06, 0.12], [0.02, 0.45], [-0.08, 0.3]]);
      poly(c.paint, [[1.06, 0.12], [1.02, 0.45], [0.92, 0.3]]);
      poly(L, [[0.455, 0.46], [0.48, 0.5], [0.5, 0.62]]);
      hband(c.paint, 0.86, 0.9);
      break;
    }
    case 'vanguard': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // armour panel lines + forehead chevron + dark lower plates
      g.fillStyle = K;
      for (const u of [0.1, 0.4, 0.6, 0.9]) g.fillRect(U(u) - 1.5, 0.05 * H, 3, 0.8 * H);
      hband(K, 0.18, 0.19);
      poly(c.paint, [[0.18, 0.08], [0.25, 0.3], [0.32, 0.08], [0.29, 0.08], [0.25, 0.22], [0.21, 0.08]]);
      hband(c.accent, 0.72, 1);
      hband(c.paint, 0.7, 0.72);
      break;
    }
    case 'sentinel': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // cross: a vertical crown band and a horizontal brow band, dark face below the slit
      vband(c.paint, 0.25, 40, 0, 0.42);
      vband(c.paint, 0.75, 40, 0, 0.9);
      hband(c.paint, 0.34, 0.4);
      poly(K, [[0.12, 0.47], [0.38, 0.47], [0.36, 0.86], [0.14, 0.86]]);
      hband(c.accent, 0.86, 1);
      break;
    }
    case 'tilthelm': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // heraldic quartering: paint on two opposite quarters, gold edge lines
      g.fillStyle = c.paint;
      g.fillRect(U(0.25), 0, U(0.25), 0.42 * H);
      g.fillRect(U(0.75), 0.42 * H, U(0.25), 0.58 * H);
      g.fillRect(0, 0.42 * H, U(0.25), 0.58 * H);
      vband(G, 0.25, 4, 0, 1);
      vband(G, 0.75, 4, 0, 1);
      hband(G, 0.415, 0.425);
      break;
    }
    case 'lupine': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // angular fur bands sweeping back from the snout
      for (const [u0, dir] of [[0.25, 1], [0.25, -1], [1.25, -1]] as const)
        for (let k = 0; k < 4; k++) {
          const y = 0.2 + k * 0.16;
          poly(k % 2 ? K : c.paint, [[u0 + dir * 0.06, y], [u0 + dir * (0.42 - k * 0.04), y + 0.04], [u0 + dir * 0.08, y + 0.08]]);
        }
      hband(K, 0.86, 1);
      break;
    }
    case 'alpine': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      vband(c.paint, 0.25, 30, 0, 0.3);
      vband(c.paint, 0.75, 30, 0, 0.8);
      hband(c.paint, 0.74, 0.8);
      hband(K, 0.8, 1);
      for (const u of sides) num(u, 0.55, 44, L, K);
      break;
    }
    case 'breacher': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // subdued: hook-and-loop patches, a thin paint ID band at the back
      for (const u of [0.0, 0.5, 1.0]) poly(K, [[u - 0.05, 0.38], [u + 0.05, 0.38], [u + 0.05, 0.5], [u - 0.05, 0.5]]);
      vband(c.paint, 0.75, 46, 0.3, 0.42);
      hband(c.accent, 0.84, 1);
      break;
    }
    case 'orbit': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      hband(c.paint, 0.62, 0.68);
      hband(K, 0.68, 0.7);
      vband(c.paint, 0.75, 30, 0.1, 0.6);
      num(0.75, 0.35, 44, L, K);
      break;
    }
    case 'halcyon': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // single fine pop line tracing the visor and running back along each side
      hband(c.pop, 0.37, 0.38);
      hband(c.paint, 0.6, 0.64);
      vband(K, 0.75, 6, 0, 0.6);
      hband(K, 0.86, 1);
      break;
    }
    case 'plateback': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // alternating plate colours down the back
      for (let k = 0; k < 4; k++) {
        g.fillStyle = k % 2 ? c.paint : c.accent;
        g.fillRect(U(0.55), (0.18 + k * 0.12) * H, U(0.4), 0.12 * H);
      }
      vband(c.paint, 0.25, 30, 0, 0.36);
      hband(K, 0.82, 1);
      break;
    }
    case 'jetstream': {
      g.fillStyle = c.base;
      g.fillRect(0, 0, W, H);
      // squadron-style side flash: a long paint bolt with a dark edge, both sides
      for (const [u0, dir] of [[0.32, 1], [0.18, -1], [1.18, -1]] as const) {
        poly(K, [[u0, 0.3], [u0 + dir * 0.2, 0.34], [u0 + dir * 0.14, 0.42], [u0 + dir * 0.4, 0.5], [u0 + dir * 0.18, 0.48], [u0 + dir * 0.24, 0.4], [u0, 0.42]]);
        poly(c.paint, [[u0, 0.32], [u0 + dir * 0.18, 0.35], [u0 + dir * 0.12, 0.42], [u0 + dir * 0.36, 0.49], [u0 + dir * 0.19, 0.46], [u0 + dir * 0.22, 0.4], [u0, 0.4]]);
      }
      hband(c.accent, 0.8, 1);
      break;
    }
    case 'grid88': {
      // original retro scheme: white lid, a broad paint brow band edged with fine accent lines, crown disc
      g.fillStyle = '#e8e6df';
      g.fillRect(0, 0, W, H);
      hband(c.paint, 0.24, 0.34);
      hband(c.accent, 0.215, 0.23);
      hband(c.accent, 0.345, 0.36);
      hband(c.paint, 0.0, 0.08);
      hband(c.accent, 0.62, 0.66);
      for (const u of [0, 0.5, 1]) num(u, 0.5, 46, L, K);
      swatchBase = '#e8e6df';
      break;
    }
    case 'sovereign': {
      swatchBase = K;
      g.fillStyle = '#121317';
      g.fillRect(0, 0, W, H);
      g.fillStyle = G;
      // twin gold pinlines over the crown, front to back
      for (const u of [0.25, 0.75]) for (const s of [-1, 1]) vband(G, u + s * 0.03, 3, 0, u === 0.25 ? 0.33 : 0.86);
      // forehead chevron pointing down at the visor
      poly(G, [[0.17, 0.12], [0.25, 0.3], [0.33, 0.12], [0.31, 0.12], [0.25, 0.26], [0.19, 0.12]]);
      poly(c.paint, [[0.2, 0.08], [0.25, 0.2], [0.3, 0.08], [0.28, 0.08], [0.25, 0.16], [0.22, 0.08]]);
      // gold waistline + paint strip
      hband(G, 0.7, 0.71);
      hband(c.paint, 0.72, 0.76);
      hband(G, 0.77, 0.78);
      g.save();
      g.translate(U(0.75), 0.5 * H);
      g.scale(1, 1.55);
      g.fillStyle = G;
      g.font = 'italic 900 40px "Arial Black", Impact, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(c.number), 0, 0, 70);
      g.restore();
      break;
    }
  }
  // ---- flat swatches for the painted add-ons (bottom strip; hidden inside the neck roll)
  const sw = [swatchBase, c.paint, c.accent, c.pop, K, L, G, c.base];
  sw.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(i * 64, H - 24, 64, 24);
  });
  void HSW;
}
