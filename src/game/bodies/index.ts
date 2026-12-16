// Builders for the shop kart bodies (catalog.ts), keyed by BODIES id. kartModel.ts looks bodies up here.
import type { BodyBuilder } from './kit';
import { buildClubman } from './clubman';
import { buildChunk } from './chunk';
import { buildBubble } from './bubble';
import { buildHire } from './hire';
import { buildPedal } from './pedal';
import { buildPrism, buildFacet, buildWedge } from './lowpoly';
import { buildTrailcat, buildDunebug, buildMallet } from './offroad';
import { buildVortex } from './vortex';
import { buildHeritage } from './heritage';

export type { BodyKit, BodyBuilder } from './kit';
export { SHOP_BODIES, shopBodyOf } from './catalog';

export const SHOP_BODY_BUILDERS: Record<string, BodyBuilder> = {
  clubman: buildClubman,
  chunk: buildChunk,
  bubble: buildBubble,
  hire: buildHire,
  pedal: buildPedal,
  prism: buildPrism,
  facet: buildFacet,
  trailcat: buildTrailcat,
  vortex: buildVortex,
  dunebug: buildDunebug,
  wedge: buildWedge,
  mallet: buildMallet,
  heritage: buildHeritage,
};
