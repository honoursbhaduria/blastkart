// Catalogue of the season-three shop kart bodies (procedural, built in src/game/bodies/*.ts).
// Pure data: imported by cosmetics.ts (BODIES / KART_MODELS) and kart.ts (BODY_SPECS) without pulling in three.js meshes.
// Each body is an original design for a kart archetype (no real makes, models or branding).
import type { Rarity } from '../cosmetics';

export interface ShopBodySpec {
  length: number;
  width: number;
  accel: number;
  maxSpeed: number;
  turn: number;
  grip: number;
  mass: number;
}

export interface ShopBodyAnchor { wingZ: number; deckY: number; noseZ: number; noseY: number; exZ: number; exY: number }

/** Colour scheme a shop variant equips with its body (paint / accent hex). */
export interface ShopBodyPreset { id: string; name: string; paint: string; accent: string; rarity: Rarity; price: number; blurb: string }

export interface ShopBody {
  id: string;
  name: string;
  tagline: string;
  /** archetype it answers (comparison sheets) */
  archetype: string;
  brand: string;
  tyreBand: string;
  defaultRim: string;
  rarity: Rarity;
  price: number;
  blurb: string;
  spec: ShopBodySpec;
  anchor: ShopBodyAnchor;
  /** colour variants sold as separate shop items; owning any of them unlocks the body */
  variants?: ShopBodyPreset[];
}

export const SHOP_BODIES: ShopBody[] = [
  {
    id: 'clubman', name: 'Clubman', tagline: 'Classic sprint kart: bare tubes, side pods, engine on the hip', archetype: 'Go-kart (classic sprint)',
    brand: 'BLASTKART', tyreBand: '#ffd21a', defaultRim: 'mono5', rarity: 'common', price: 600, blurb: 'The kart every racer started in.',
    spec: { length: 1.0, width: 1.0, accel: 17.8, maxSpeed: 21.8, turn: 2.5, grip: 9, mass: 0.95 },
    anchor: { wingZ: -0.82, deckY: 0.34, noseZ: 1.02, noseY: 0.16, exZ: -0.9, exY: 0.3 },
  },
  {
    id: 'chunk', name: 'Chunk', tagline: 'Fat tyres, big bumpers, all-arcade attitude', archetype: '3D kart (chunky arcade)',
    brand: 'BLOKWORKS', tyreBand: '#ff8a1a', defaultRim: 'dish', rarity: 'common', price: 500, blurb: 'Square-jawed and happy to bump.',
    spec: { length: 1.02, width: 1.08, accel: 16.5, maxSpeed: 20.5, turn: 2.35, grip: 10.5, mass: 1.25 },
    anchor: { wingZ: -0.82, deckY: 0.56, noseZ: 1.08, noseY: 0.3, exZ: -1.0, exY: 0.42 },
  },
  {
    id: 'bubble', name: 'Bubble', tagline: 'Round toy racer on balloon wheels', archetype: 'Cartoon kart (six colourways)',
    brand: 'POPPA', tyreBand: '#ffffff', defaultRim: 'dish', rarity: 'rare', price: 1200, blurb: 'Bouncy, bright and much quicker than it looks.',
    spec: { length: 0.96, width: 1.04, accel: 18.5, maxSpeed: 20.5, turn: 2.6, grip: 9.5, mass: 1.0 },
    anchor: { wingZ: -0.8, deckY: 0.56, noseZ: 1.02, noseY: 0.32, exZ: -0.96, exY: 0.36 },
    variants: [
      { id: 'bubble-sky', name: 'Bubble Sky', paint: '#2f7fe0', accent: '#ffd21a', rarity: 'rare', price: 1200, blurb: 'Blue shell, sunshine trim.' },
      { id: 'bubble-ink', name: 'Bubble Ink', paint: '#1b1c22', accent: '#ff3b3b', rarity: 'rare', price: 1200, blurb: 'Black shell with red sparks.' },
      { id: 'bubble-milk', name: 'Bubble Milk', paint: '#eef0f2', accent: '#ff5ab4', rarity: 'rare', price: 1200, blurb: 'White shell, bubblegum trim.' },
      { id: 'bubble-frost', name: 'Bubble Frost', paint: '#f4f6f8', accent: '#1e88e5', rarity: 'rare', price: 1200, blurb: 'White shell with ice-blue trim.' },
      { id: 'bubble-cobalt', name: 'Bubble Cobalt', paint: '#1d3fb8', accent: '#ffffff', rarity: 'rare', price: 1200, blurb: 'Deep blue with clean white trim.' },
      { id: 'bubble-tango', name: 'Bubble Tango', paint: '#ff7a1a', accent: '#2a2b33', rarity: 'rare', price: 1200, blurb: 'Orange shell, charcoal trim.' },
    ],
  },
  {
    id: 'hire', name: 'Track Hire', tagline: 'Indoor rental kart: wraparound bumpers and a tall seat back', archetype: 'Rental kart (full bodywork)',
    brand: 'PITSTOP', tyreBand: '#f2f2f2', defaultRim: 'split6', rarity: 'common', price: 700, blurb: 'Built to survive a thousand first-timers.',
    spec: { length: 1.04, width: 1.1, accel: 15.5, maxSpeed: 19.5, turn: 2.3, grip: 10.5, mass: 1.35 },
    anchor: { wingZ: -0.78, deckY: 0.5, noseZ: 1.08, noseY: 0.24, exZ: -0.92, exY: 0.36 },
  },
  {
    id: 'pedal', name: 'Pedal Pusher', tagline: 'Featherweight tube frame with a bicycle crank', archetype: 'Pedal kart',
    brand: 'CRANKSET', tyreBand: '#3cd27a', defaultRim: 'mesh', rarity: 'common', price: 300, blurb: 'Light as a bike, turns like a cat.',
    spec: { length: 0.92, width: 0.94, accel: 19.5, maxSpeed: 18.5, turn: 2.75, grip: 8.5, mass: 0.7 },
    anchor: { wingZ: -0.7, deckY: 0.36, noseZ: 0.94, noseY: 0.18, exZ: -0.78, exY: 0.3 },
  },
  {
    id: 'prism', name: 'Prism', tagline: 'Faceted low-poly kart, compact and tidy', archetype: 'Low-poly kart with player 1',
    brand: 'VERTEX', tyreBand: '#19d3ff', defaultRim: 'slot', rarity: 'rare', price: 900, blurb: 'Every panel a single flat facet.',
    spec: { length: 1.0, width: 1.0, accel: 18, maxSpeed: 21, turn: 2.5, grip: 9, mass: 1.0 },
    anchor: { wingZ: -0.82, deckY: 0.46, noseZ: 1.04, noseY: 0.22, exZ: -0.96, exY: 0.36 },
  },
  {
    id: 'facet', name: 'Facet GT', tagline: 'Long faceted low-poly racer with a slab wing', archetype: 'Low-poly kart with player 2',
    brand: 'VERTEX', tyreBand: '#ff2d3a', defaultRim: 'portdisc', rarity: 'rare', price: 1000, blurb: 'Low-poly, high-speed.',
    spec: { length: 1.06, width: 0.98, accel: 17, maxSpeed: 22, turn: 2.4, grip: 8.5, mass: 0.95 },
    anchor: { wingZ: -0.86, deckY: 0.44, noseZ: 1.2, noseY: 0.2, exZ: -1.0, exY: 0.34 },
  },
  {
    id: 'trailcat', name: 'Trailcat', tagline: 'Off-road kart: cage, long-travel arms, tall stance', archetype: 'Off-road go-kart',
    brand: 'DUSTLINE', tyreBand: '#d9c27a', defaultRim: 'beadlock', rarity: 'epic', price: 1800, blurb: 'Soaks up the jumps, shrugs off the hits.',
    spec: { length: 1.0, width: 1.08, accel: 18.5, maxSpeed: 20, turn: 2.45, grip: 8, mass: 1.15 },
    anchor: { wingZ: -0.78, deckY: 0.7, noseZ: 1.04, noseY: 0.4, exZ: -0.92, exY: 0.6 },
  },
  {
    id: 'vortex', name: 'Downforce', tagline: 'Modern winged kart, low and sharp', archetype: 'Gokart (modern, winged)',
    brand: 'VELOX', tyreBand: '#ff2d3a', defaultRim: 'aero', rarity: 'epic', price: 2000, blurb: 'Two wings, one line through every corner.',
    spec: { length: 1.1, width: 0.98, accel: 18.5, maxSpeed: 23, turn: 2.4, grip: 9.5, mass: 0.9 },
    anchor: { wingZ: -0.86, deckY: 0.42, noseZ: 1.26, noseY: 0.16, exZ: -1.0, exY: 0.36 },
  },
  {
    id: 'dunebug', name: 'Dune Bug', tagline: 'Open-frame dune buggy with huge rear tyres', archetype: 'Buggy',
    brand: 'SANDHOP', tyreBand: '#ffd21a', defaultRim: 'beadlock', rarity: 'rare', price: 1400, blurb: 'Engine out back, sand everywhere.',
    spec: { length: 1.02, width: 1.06, accel: 18, maxSpeed: 20.5, turn: 2.4, grip: 8.5, mass: 1.05 },
    anchor: { wingZ: -0.8, deckY: 0.66, noseZ: 1.04, noseY: 0.36, exZ: -0.98, exY: 0.56 },
  },
  {
    id: 'wedge', name: 'Wedge', tagline: 'Minimal angular low-poly kart', archetype: 'Kart vehicle 01 (low poly)',
    brand: 'VERTEX', tyreBand: '#f2f2f2', defaultRim: 'slot', rarity: 'common', price: 450, blurb: 'Four wheels and a doorstop.',
    spec: { length: 0.98, width: 0.98, accel: 18, maxSpeed: 21, turn: 2.55, grip: 9, mass: 0.95 },
    anchor: { wingZ: -0.8, deckY: 0.42, noseZ: 1.04, noseY: 0.2, exZ: -0.94, exY: 0.32 },
  },
  {
    id: 'mallet', name: 'Mallet', tagline: 'Wide-nosed off-road buggy with a bucket seat', archetype: 'Off-road buggy (wide crossbar nose)',
    brand: 'IRONCLAD', tyreBand: '#ff2d3a', defaultRim: 'boltring', rarity: 'epic', price: 2200, blurb: 'Leads with a crossbar the width of the track.',
    spec: { length: 1.04, width: 1.14, accel: 16, maxSpeed: 21.5, turn: 2.3, grip: 10, mass: 1.3 },
    anchor: { wingZ: -0.8, deckY: 0.68, noseZ: 1.16, noseY: 0.38, exZ: -0.96, exY: 0.58 },
  },
  {
    id: 'heritage', name: 'Heritage', tagline: 'Vintage tube kart: chrome, a round tank and a tiny fairing', archetype: 'Go-kart (vintage)',
    brand: 'CLASSIQUE', tyreBand: '#f2f2f2', defaultRim: 'twin5', rarity: 'legendary', price: 3500, blurb: 'Chrome tubes from the golden age of karting.',
    spec: { length: 1.0, width: 0.96, accel: 17, maxSpeed: 22.5, turn: 2.45, grip: 8, mass: 0.85 },
    anchor: { wingZ: -0.76, deckY: 0.34, noseZ: 0.98, noseY: 0.18, exZ: -0.86, exY: 0.28 },
  },
];

/** Shop item id(s) that unlock a body: its variants, or the body id itself. */
export const shopIdsOf = (b: ShopBody) => (b.variants?.length ? b.variants.map((v) => v.id) : [b.id]);

/** Body + preset for a 'kart' shop item id (a body id or one of its variant ids). */
export function shopBodyOf(id: string | undefined): { body: ShopBody; preset?: ShopBodyPreset } | null {
  if (!id) return null;
  for (const b of SHOP_BODIES) {
    if (b.id === id) return { body: b };
    const v = b.variants?.find((x) => x.id === id);
    if (v) return { body: b, preset: v };
  }
  return null;
}
