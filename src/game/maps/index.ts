import { buildArena, PROVING_LS } from '../arena';
import type { MapDef } from './types';
import { updateProvingSurrounds } from './provingSurrounds';
import { STADIUM } from './stadium';
import { HARBOR } from './harbor';
import { FOUNDRY } from './foundry';
import { DESERT } from './desert';
import { SLUICE } from './sluice';
import { TIDEBREAK } from './tidebreak';
import { JUNCTION } from './junction';

export type { MapDef } from './types';

/** The original test-track arena, wrapped as a MapDef. */
export const PROVING_GROUNDS: MapDef = {
  id: 'proving',
  name: 'Proving Grounds',
  description: 'Open asphalt test pad. Long sightlines, container cover.',
  env: {
    // late-afternoon test session: low warm sun for long shadows, cool sky fill
    hdr: '/assets/env/sky_1k.hdr',
    background: '#9fb4c8',
    fog: { color: '#d6cdc2', near: 150, far: 650 },
    sun: { color: '#ffcf9c', intensity: 3.7, dir: [62, 27, 38] },
    hemi: { sky: '#c6d8f5', ground: '#5a4630', intensity: 0.42 },
    exposure: 1.06,
    envIntensity: 0.72,
  },
  // layout scaled 1.27x with the arena (half 60 -> 76)
  pickups: (
    [
      [0, -14], [0, 14], [-14, 0], [14, 0], [-38, -12], [38, 12], [-12, 38], [12, -38],
      [-46, -46], [46, 46], [-46, 46], [46, -46], [-30, 0], [30, 0],
    ] as [number, number][]
  ).map(([x, z]) => [Math.round(x * PROVING_LS), Math.round(z * PROVING_LS)] as [number, number]),
  build: (r) => buildArena(r),
  update: (_dt, time) => updateProvingSurrounds(time),
};

export const MAPS: MapDef[] = [PROVING_GROUNDS, STADIUM, FOUNDRY, HARBOR, DESERT, SLUICE, TIDEBREAK, JUNCTION];

export function getMap(id: string | undefined): MapDef {
  return MAPS.find((m) => m.id === id) ?? MAPS[0];
}
