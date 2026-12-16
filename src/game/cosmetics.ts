// Cosmetic catalogs for the garage / shop. Ids are what KartLook stores
// (look.livery, look.finish, look.wheel, look.helmetDesign, look.driverSuit, look.visor, look.trail).
// Rendering lives in kartModel.ts / livery.ts / driverModel.ts.
import { IMPORTED_DRIVERS, IMPORTED_HELMETS, IMPORTED_KARTS } from './importedModels';
import { SHOP_BODIES, shopIdsOf } from './bodies/catalog';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface CosmeticItem {
  id: string;
  name: string;
  rarity: Rarity;
  /** price in coins (0 = owned by default) */
  price: number;
  /** short flavour line for the shop card */
  blurb?: string;
  /** Retired from the shop rotation (owned copies keep working; still listed for collectors). */
  retired?: boolean;
}

/** Items the shop rotation and bot drivers draw from (retired lines excluded). */
export function activeItems<T extends CosmeticItem>(list: T[]): T[] {
  const a = list.filter((i) => !i.retired);
  return a.length ? a : list;
}

/** A complete helmet: its own shell shape (driverModel signature shells) and, when the player runs the stock
 *  smoke visor, a signature visor tint. Legacy paint-only designs have no shell and use look.helmetShell. */
export interface HelmetItem extends CosmeticItem {
  shell?: string;
  visor?: string;
  /** shell paint finish */
  finish?: 'gloss' | 'satin' | 'metal';
  /** imported helmet model id (importedModels.ts) */
  model?: string;
}

export interface RimItem extends CosmeticItem {
  style: 'split6' | 'mono5' | 'mesh' | 'beadlock' | 'aero' | 'twin5' | 'fork' | 'lattice' | 'portdisc' | 'turbine' | 'boltring' | 'dish' | 'slot'
    | 'trail6' | 'stocker' | 'tripiece' | 'slick10' | 'crawler' | 'mag3' | 'mag6';
  /** tyre surface fitted with this rim (default: the body's standard tyre) */
  tyre?: 'tread' | 'worn' | 'slick';
  color: number;
  metalness: number;
  roughness: number;
}
export interface FinishItem extends CosmeticItem {
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  iridescence?: number;
}
export interface VisorItem extends CosmeticItem {
  color: number;
  metalness: number;
  iridescence: number;
}
export interface TrailItem extends CosmeticItem {
  color: string;
}

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#8b95a7',
  rare: '#19d3ff',
  epic: '#ff6a1a',
  legendary: '#ffb21a',
};

export const LIVERIES: CosmeticItem[] = [
  { id: 'stripes', name: 'Twin Stripe', rarity: 'common', price: 0, blurb: 'Two bands, nose to tail.' },
  { id: 'board', name: 'Number Board', rarity: 'common', price: 0, blurb: 'Big plates, clean flanks.' },
  { id: 'fade', name: 'Heat Fade', rarity: 'common', price: 300, blurb: 'Paint burns out toward the tail.' },
  { id: 'retro', name: 'Coachline', rarity: 'common', price: 300, blurb: 'Hand-pulled pinstripes.' },
  { id: 'chevron', name: 'Chevron Split', rarity: 'rare', price: 750, blurb: 'Arrowheads aimed at the next apex.' },
  { id: 'carbon2', name: 'Bare Weave', rarity: 'rare', price: 750, blurb: 'Lower body left in raw carbon.' },
  { id: 'hazard', name: 'Pit Lane', rarity: 'rare', price: 750, blurb: 'Pit-wall hazard bands.' },
  { id: 'checker', name: 'Flag Fall', rarity: 'rare', price: 900, blurb: 'Checks that dissolve at speed.' },
  { id: 'slash', name: 'Claw Line', rarity: 'rare', price: 900, blurb: 'Three cuts across the flank.' },
  { id: 'hexcamo', name: 'Hex Plate', rarity: 'epic', price: 1600, blurb: 'Armour-plate hex camo.' },
  { id: 'digicamo', name: 'Bitmap', rarity: 'epic', price: 1600, blurb: 'Pixel camo for the arena floor.' },
  { id: 'shard', name: 'Fracture', rarity: 'epic', price: 1800, blurb: 'Bodywork split into shards.' },
  { id: 'flames', name: 'Afterburn', rarity: 'legendary', price: 3200, blurb: 'Heat licks back from the intakes.' },
  { id: 'flake', name: 'Starter Flake', rarity: 'legendary', price: 3200, blurb: 'Deep metal flake under clear.' },
  { id: 'duotone', name: 'Duotone', rarity: 'common', price: 350, blurb: 'Two-tone body split by a double pinline.' },
  { id: 'lanebar', name: 'Lane Bar', rarity: 'rare', price: 800, blurb: 'One wide offset bar, nose to tail.' },
  { id: 'arrowline', name: 'Arrowline', rarity: 'rare', price: 850, blurb: 'Nested chevrons charging down the spine.' },
  { id: 'apexsplit', name: 'Apex Split', rarity: 'rare', price: 900, blurb: 'Asymmetric: one colour per side, cut on the bias.' },
  { id: 'nightstint', name: 'Night Stint', rarity: 'epic', price: 1500, blurb: 'Endurance black with yellow number panels.' },
  { id: 'facet', name: 'Facet Camo', rarity: 'epic', price: 1600, blurb: 'Triangulated camo in three tones of your paint.' },
  { id: 'telemetry', name: 'Telemetry', rarity: 'epic', price: 1700, blurb: 'A live data trace drawn down both flanks.' },
  { id: 'voltara', name: 'Voltara Works', rarity: 'legendary', price: 3000, blurb: 'Works-team scheme for a fictional battery maker.' },
];

export const FINISHES: FinishItem[] = [
  { id: 'gloss', name: 'Gloss', rarity: 'common', price: 0, metalness: 0.35, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.04 },
  { id: 'satin', name: 'Satin', rarity: 'common', price: 400, metalness: 0.25, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.42 },
  { id: 'matte', name: 'Matte', rarity: 'rare', price: 800, metalness: 0.1, roughness: 0.78, clearcoat: 1, clearcoatRoughness: 0.9 },
  { id: 'metallic', name: 'Metallic', rarity: 'rare', price: 900, metalness: 0.45, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.03 },
  { id: 'pearl', name: 'Pearl', rarity: 'epic', price: 1800, metalness: 0.3, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0.75 },
  { id: 'chrome', name: 'Liquid Chrome', rarity: 'legendary', price: 3500, metalness: 1, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.02 },
];

export const RIMS: RimItem[] = [
  { id: 'split6', name: 'Split Six', rarity: 'common', price: 0, style: 'split6', color: 0x8e959e, metalness: 1, roughness: 0.2 },
  { id: 'mono5', name: 'Mono Five', rarity: 'common', price: 0, style: 'mono5', color: 0x111216, metalness: 0.6, roughness: 0.3 },
  { id: 'beadlock', name: 'Beadlock', rarity: 'common', price: 0, style: 'beadlock', color: 0xb98a3e, metalness: 1, roughness: 0.25 },
  { id: 'mesh', name: 'Gold Mesh', rarity: 'rare', price: 900, style: 'mesh', color: 0xc9a24a, metalness: 1, roughness: 0.22 },
  { id: 'aero', name: 'Aero Disc', rarity: 'epic', price: 1500, style: 'aero', color: 0xd6d8dc, metalness: 0.4, roughness: 0.3 },
  // season two: every rim is its own spoke geometry; rim colours (RIM_COLORS) still repaint them
  { id: 'twin5', name: 'Twin Five', rarity: 'common', price: 300, style: 'twin5', color: 0x2a2c31, metalness: 0.7, roughness: 0.32, blurb: 'Five split spokes, gloss black.' },
  { id: 'slot', name: 'Slotline', rarity: 'rare', price: 750, style: 'slot', color: 0xc4c8ce, metalness: 1, roughness: 0.24, blurb: 'Solid face cut with eight radial slots.' },
  { id: 'fork', name: 'Forkline', rarity: 'rare', price: 800, style: 'fork', color: 0x8e959e, metalness: 1, roughness: 0.22, blurb: 'Five Y-spokes that fork at mid-radius.' },
  { id: 'dish', name: 'Deep Dish', rarity: 'rare', price: 850, style: 'dish', color: 0xd9dadc, metalness: 1, roughness: 0.16, blurb: 'Spokes set deep behind a wide polished lip.' },
  { id: 'boltring', name: 'Bolt Ring', rarity: 'rare', price: 900, style: 'boltring', color: 0x3a3d44, metalness: 0.8, roughness: 0.35, blurb: 'Clamp ring with sixteen bolts over six spokes.' },
  { id: 'lattice', name: 'Lattice', rarity: 'epic', price: 1400, style: 'lattice', color: 0xb98a3e, metalness: 1, roughness: 0.25, blurb: 'Crossed spokes woven into a diamond mesh.' },
  { id: 'portdisc', name: 'Port Disc', rarity: 'epic', price: 1600, style: 'portdisc', color: 0xe4e5e2, metalness: 0.3, roughness: 0.32, blurb: 'Flat aero disc with five cooling ports.' },
  // archetype set: original takes on generic wheel types (no product copied, no brand text)
  { id: 'trail6', name: 'Trailcut', rarity: 'common', price: 350, style: 'trail6', tyre: 'tread', color: 0x4a4e55, metalness: 0.8, roughness: 0.4, blurb: 'Six-spoke alloy on a deep block-tread tyre.' },
  { id: 'stocker', name: 'Stocker', rarity: 'rare', price: 700, style: 'stocker', tyre: 'worn', color: 0xd9dadc, metalness: 0.6, roughness: 0.45, blurb: 'Pressed steel stock-car wheel, lug ring, scrubbed tyre.' },
  { id: 'mag3', name: 'Mag Three', rarity: 'rare', price: 650, style: 'mag3', color: 0xc9a24a, metalness: 0.9, roughness: 0.35, blurb: 'Classic three-spoke kart magnesium.' },
  { id: 'mag6', name: 'Mag Six', rarity: 'rare', price: 700, style: 'mag6', color: 0x9aa0a8, metalness: 0.9, roughness: 0.3, blurb: 'Six-spoke kart magnesium, cast look.' },
  { id: 'slick10', name: 'Pro Slick', rarity: 'epic', price: 1300, style: 'slick10', tyre: 'slick', color: 0x202226, metalness: 1, roughness: 0.15, blurb: 'Ten fine spokes on a bare performance slick.' },
  { id: 'tripiece', name: 'Tri-Piece', rarity: 'epic', price: 1500, style: 'tripiece', color: 0xd9dadc, metalness: 1, roughness: 0.12, blurb: 'Three-piece deep dish, split spokes, riveted polished lip.' },
  { id: 'crawler', name: 'Crawler', rarity: 'epic', price: 1600, style: 'crawler', tyre: 'tread', color: 0x26282d, metalness: 0.7, roughness: 0.45, blurb: 'Twelve-spoke off-road rim with clamp ring and block tread.' },
  { id: 'turbine', name: 'Turbine', rarity: 'legendary', price: 2600, style: 'turbine', color: 0xc9a24a, metalness: 1, roughness: 0.2, blurb: 'Fourteen swept blades like a compressor fan.' },
];

export const HELMET_DESIGNS: HelmetItem[] = [
  // signature helmets: every one is its own shell shape + paint scheme
  { id: 'cadet', name: 'Cadet', rarity: 'common', price: 0, shell: 'cadet', visor: 'smoke', blurb: 'Junior kart lid: big round shell, tall clear visor, number on the flanks.' },
  { id: 'crest', name: 'Crestline', rarity: 'rare', price: 750, shell: 'crest', visor: 'ice', blurb: 'Saw-tooth crest down the spine over a split two-tone shell.' },
  { id: 'vortex', name: 'Vortex', rarity: 'rare', price: 800, shell: 'vortex', visor: 'ice', blurb: 'Brow ridge, crown scoops, Gurney lip and a triple spine stripe.' },
  { id: 'gravel', name: 'Gravel Peak', rarity: 'rare', price: 850, shell: 'gravel', visor: 'fire', blurb: 'Rally lid: long peak, jutting chin guard, goggle port.' },
  { id: 'torque', name: 'Torque Retro', rarity: 'rare', price: 900, shell: 'torque', visor: 'clear', blurb: 'Open-face bubble, snap peak, goggles on a strap.' },
  { id: 'bastion', name: 'Bastion', rarity: 'epic', price: 1500, shell: 'bastion', visor: 'smoke', finish: 'satin', blurb: 'Squared armour shell, side pods, chin spoiler, slot visor.' },
  { id: 'kestrel', name: 'Kestrel Aero', rarity: 'epic', price: 1600, shell: 'kestrel', visor: 'smoke', blurb: 'Long aero tail, dorsal fin and swept blades.' },
  { id: 'talon', name: 'Talon', rarity: 'epic', price: 1700, shell: 'talon', visor: 'emerald', blurb: 'Twin tail fins, crown camera pod, shard-cut flames.' },
  { id: 'shard', name: 'Shard GT', rarity: 'epic', price: 1800, shell: 'shard', visor: 'fire', finish: 'satin', blurb: 'Faceted shell cut like a gem, broken-glass paint.' },
  { id: 'sovereign', name: 'Sovereign', rarity: 'legendary', price: 3200, shell: 'sovereign', visor: 'gold', blurb: 'Low long shell, wrap gold visor, gold pinlines on black.' },
  // archetype set: original takes on generic helmet types (no product, franchise or person's design copied)
  { id: 'grid88', name: "Grid '88", rarity: 'rare', price: 800, shell: 'grid88', visor: 'smoke', blurb: 'Late-80s full-face: round shell, small visor, white with a brow band.' },
  { id: 'alpine', name: 'Alpine', rarity: 'rare', price: 750, shell: 'alpine', visor: 'fire', finish: 'satin', blurb: 'Ski-style lid with one wide goggle on a strap.' },
  { id: 'breacher', name: 'Breacher', rarity: 'rare', price: 850, shell: 'breacher', visor: 'clear', finish: 'satin', blurb: 'High-cut lid, side rails, front mount, flip-down shield.' },
  { id: 'jetstream', name: 'Jetstream', rarity: 'epic', price: 1500, shell: 'jetstream', visor: 'smoke', blurb: 'Jet-pilot lid: visor housing and an oxygen mask with hose.' },
  { id: 'sentinel', name: 'Sentinel', rarity: 'epic', price: 1500, shell: 'sentinel', visor: 'smoke', blurb: 'Knightly lid: one eye slit, vented breath plate, low crest.' },
  { id: 'tilthelm', name: 'Tilt Helm', rarity: 'epic', price: 1600, shell: 'tilthelm', visor: 'smoke', blurb: 'Tilting-helm silhouette: the brow juts over a narrow sight slit.' },
  { id: 'lupine', name: 'Lupine', rarity: 'epic', price: 1700, shell: 'lupine', visor: 'emerald', blurb: 'Beast-snout lid with swept ear fins.' },
  { id: 'plateback', name: 'Plateback', rarity: 'epic', price: 1700, shell: 'plateback', visor: 'ice', blurb: 'Segmented sci-fi shell, banded back plates.' },
  { id: 'halcyon', name: 'Halcyon', rarity: 'epic', price: 1800, shell: 'halcyon', visor: 'ice', blurb: 'Smooth sci-fi teardrop with a T-visor.' },
  { id: 'vanguard', name: 'Vanguard', rarity: 'legendary', price: 3000, shell: 'vanguard', visor: 'gold', blurb: 'Faceted armour plates, one wide gold visor.' },
  { id: 'orbit', name: 'Orbit', rarity: 'legendary', price: 3400, shell: 'orbit', visor: 'clear', blurb: 'Space lid: dome visor, gold sun shield, wide neck ring.' },
  // first-season paint-only designs (retired from the shop; they paint the HELMET_SHELLS shapes)
  { id: 'stripe', name: 'Crown Stripe', rarity: 'common', price: 0, retired: true },
  { id: 'solid', name: 'Plain Shell', rarity: 'common', price: 0, retired: true },
  { id: 'split', name: 'Halfway', rarity: 'common', price: 250, retired: true },
  { id: 'number', name: 'Plate Lid', rarity: 'common', price: 250, retired: true },
  { id: 'chevron', name: 'Arrowhead', rarity: 'rare', price: 700, retired: true },
  { id: 'wings', name: 'Swept Wings', rarity: 'rare', price: 700, retired: true },
  { id: 'checker', name: 'Flag Lid', rarity: 'rare', price: 800, retired: true },
  { id: 'carbon', name: 'Raw Carbon', rarity: 'epic', price: 1400, retired: true },
  { id: 'flames', name: 'Afterburn Lid', rarity: 'epic', price: 1600, retired: true },
  { id: 'gold', name: 'Podium Gold', rarity: 'legendary', price: 3000, retired: true },
];
// imported helmet models (npm run models:import): own GLB shell, tinted with the pilot's helmet colour
HELMET_DESIGNS.push(...IMPORTED_HELMETS.map((h): HelmetItem => ({ id: h.id, name: h.name, rarity: h.rarity, price: h.price, blurb: h.blurb, model: h.id })));
/** Signature shell for a helmet design, or null for the legacy paint-only designs (they use look.helmetShell). */
export function helmetShellOf(design: string | undefined): string | null {
  return HELMET_DESIGNS.find((h) => h.id === design)?.shell ?? null;
}

export const SUITS: CosmeticItem[] = [
  { id: 'team', name: 'Team Kit', rarity: 'common', price: 0, blurb: 'Livery colours, dark side panels.' },
  { id: 'pinline', name: 'Pinline', rarity: 'common', price: 400, blurb: 'Dark suit, fine vertical pinstripes, livery yoke.' },
  { id: 'vector', name: 'Vector', rarity: 'rare', price: 700, blurb: 'Diagonal sash shoulder to hip, front and back.' },
  { id: 'arrow', name: 'Arrow Kit', rarity: 'rare', price: 750, blurb: 'Stacked chest chevrons, banded forearms.' },
  { id: 'splitgrid', name: 'Split Grid', rarity: 'rare', price: 800, blurb: 'Two halves, two colours, piped down the zip.' },
  { id: 'endurance', name: 'Endurance', rarity: 'epic', price: 1400, blurb: 'White kit, black number panels, coloured yoke.' },
  { id: 'blockwork', name: 'Blockwork', rarity: 'epic', price: 1500, blurb: 'Angled colour blocks and elbow bands.' },
  { id: 'tracer', name: 'Tracer', rarity: 'epic', price: 1600, blurb: 'A stepped telemetry trace wraps the torso.' },
  { id: 'regent', name: 'Regent', rarity: 'legendary', price: 2800, blurb: 'Black kit, gold piping, gold shoulder chevrons.' },
  // first-season suits (retired from the shop, still wearable)
  { id: 'stealth', name: 'Night Shift', rarity: 'common', price: 300, blurb: 'Black with livery piping.', retired: true },
  { id: 'classic', name: 'Paddock White', rarity: 'rare', price: 700, blurb: 'White suit, livery stripes.', retired: true },
  { id: 'retro', name: 'Seventy-Four', rarity: 'rare', price: 800, blurb: 'Banded chest, retro cut.', retired: true },
  { id: 'marshal', name: 'Marshal', rarity: 'epic', price: 1500, blurb: 'Hi-vis with reflective bands.', retired: true },
  { id: 'heritage', name: 'Heritage', rarity: 'legendary', price: 2800, blurb: 'Cream canvas, gold piping.', retired: true },
];

/** Helmet shell shapes (look.helmetShell) for the first-season paint-only HELMET_DESIGNS. Signature helmets carry their
 *  own shell, so these are retired from the shop (owned ones keep working). Every shell shares the helmet UV layout. */
export const HELMET_SHELLS: CosmeticItem[] = [
  { id: 'classic', name: 'Grid Classic', rarity: 'common', price: 0, blurb: 'Egg shell, flat visor, chin vents.' },
  { id: 'vented', name: 'Crownvent', rarity: 'rare', price: 700, blurb: 'Crown intake scoops and rear exhaust ports.', retired: true },
  { id: 'peak', name: 'Ridgeline', rarity: 'rare', price: 800, blurb: 'Rally peak over the visor.', retired: true },
  { id: 'aero', name: 'Slipstream', rarity: 'rare', price: 900, blurb: 'Long tail, rear spoiler lip, side strakes.', retired: true },
  { id: 'openface', name: 'Heritage', rarity: 'epic', price: 1400, blurb: 'Open face, twin-lens goggles on a strap.', retired: true },
  { id: 'wrap', name: 'Panorama', rarity: 'epic', price: 1600, blurb: 'Ear-to-ear wrap visor, chinless profile.', retired: true },
];

/** Swappable kart components (cosmetic only: hitboxes and stats never change). 'stock' = the body's own part. */
export const WINGS: CosmeticItem[] = [
  { id: 'stock', name: 'Factory', rarity: 'common', price: 0, blurb: 'The chassis\' own rear wing.' },
  { id: 'none', name: 'Clean Tail', rarity: 'common', price: 0, blurb: 'No wing at all.' },
  { id: 'ducktail', name: 'Ducktail', rarity: 'common', price: 300, blurb: 'Low lip on short posts.' },
  { id: 'high', name: 'Skyplane', rarity: 'rare', price: 800, blurb: 'Single plane on tall pylons.' },
  { id: 'biplane', name: 'Biplane', rarity: 'epic', price: 1400, blurb: 'Two stacked planes, tall end plates.' },
  { id: 'swan', name: 'Swan Neck', rarity: 'epic', price: 1600, blurb: 'Plane hung from curved necks above.' },
  { id: 'fang', name: 'Fang', rarity: 'epic', price: 1500, blurb: 'Swept delta on one blade pylon, twin fins.' },
];
export const NOSES: CosmeticItem[] = [
  { id: 'stock', name: 'Factory', rarity: 'common', price: 0, blurb: 'The chassis\' own front end.' },
  { id: 'needle', name: 'Needle', rarity: 'rare', price: 700, blurb: 'Long carbon cone with canards.' },
  { id: 'bumper', name: 'Pusher', rarity: 'rare', price: 600, blurb: 'Wrap-around padded bumper with tow eye.' },
  { id: 'splitter', name: 'Shovel', rarity: 'rare', price: 800, blurb: 'Wide flat splitter blade with dive planes.' },
];
export const EXHAUSTS: CosmeticItem[] = [
  { id: 'stock', name: 'Factory', rarity: 'common', price: 0, blurb: 'The chassis\' own pipework.' },
  { id: 'twin', name: 'Twin Tips', rarity: 'common', price: 300, blurb: 'Two tips straight out the back.' },
  { id: 'quad', name: 'Quad Cluster', rarity: 'rare', price: 900, blurb: 'Four tips in a tight block.' },
  { id: 'side', name: 'Side Pipes', rarity: 'rare', price: 800, blurb: 'Exit ahead of the rear wheels.' },
  { id: 'stacks', name: 'Smokestacks', rarity: 'epic', price: 1300, blurb: 'Vertical towers: boost fire goes up.' },
];

export const VISORS: VisorItem[] = [
  { id: 'smoke', name: 'Smoke', rarity: 'common', price: 0, color: 0x0b0f16, metalness: 0.6, iridescence: 0.4 },
  { id: 'clear', name: 'Clear', rarity: 'common', price: 150, color: 0x5a6470, metalness: 0.2, iridescence: 0 },
  { id: 'ice', name: 'Iridium Ice', rarity: 'rare', price: 600, color: 0x1a4f8a, metalness: 0.85, iridescence: 1 },
  { id: 'fire', name: 'Iridium Fire', rarity: 'rare', price: 600, color: 0x8a2a10, metalness: 0.85, iridescence: 1 },
  { id: 'emerald', name: 'Emerald', rarity: 'epic', price: 1100, color: 0x0f5a3a, metalness: 0.85, iridescence: 1 },
  { id: 'gold', name: 'Gold Mirror', rarity: 'legendary', price: 2200, color: 0xb8862b, metalness: 1, iridescence: 0.3 },
];

export const TRAILS: TrailItem[] = [
  { id: 'smoke', name: 'Tyre Smoke', rarity: 'common', price: 0, color: '#c9ccd1' },
  { id: 'blaze', name: 'Blaze', rarity: 'rare', price: 800, color: '#ff6a1a' },
  { id: 'ion', name: 'Ion', rarity: 'rare', price: 800, color: '#19d3ff' },
  { id: 'volt', name: 'Volt', rarity: 'epic', price: 1500, color: '#3cff9e' },
  { id: 'gold', name: 'Podium', rarity: 'legendary', price: 3000, color: '#ffb21a' },
];

/** Victory animations: played on the winner's kart before the results screen (local visuals only, never synced).
 *  Settings.victory holds the equipped id. Playback + previews live in victory.ts. */
export const VICTORIES: CosmeticItem[] = [
  { id: 'fistpump', name: 'Fist Pump', rarity: 'common', price: 0, blurb: 'Two hard punches at the sky.' },
  { id: 'donut', name: 'Donut Burnout', rarity: 'common', price: 600, blurb: 'Tight donuts inside a ring of fresh rubber.' },
  { id: 'wheelie', name: 'Wheelie Salute', rarity: 'rare', price: 1200, blurb: 'Nose up on the rear axle, one fist high.' },
  { id: 'confetti', name: 'Confetti Cannon', rarity: 'rare', price: 1200, blurb: 'Twin paper blasts in your own colours.' },
  { id: 'spin', name: 'Afterburn Spin', rarity: 'epic', price: 2500, blurb: 'A full turn on a column of boost fire.' },
  { id: 'podium', name: 'Podium Rise', rarity: 'epic', price: 2500, blurb: 'The top step lifts you above the arena.' },
  { id: 'trophy', name: 'Trophy Lift', rarity: 'legendary', price: 4000, blurb: 'Stand in the seat and raise the cup.' },
];
export const DEFAULT_VICTORY = 'fistpump';

/** Kart bodies, in KartLook.body index order. The garage renders this list, so new bodies only need an entry here,
 *  a BODY_SPECS row (kart.ts) and a builder in kartModel.ts. */
export interface BodyInfo {
  id: string;
  name: string;
  tagline: string;
  /** sponsor wordmark printed on the tub */
  brand: string;
  /** sidewall stripe colour */
  tyreBand: string;
  /** free rim fitted when the player has not picked one */
  defaultRim: string;
  /** imported kart model id (importedModels.ts); the body is bought in the shop, not free */
  imported?: string;
  /** shop kart body (bodies/catalog.ts): locked until one of these 'kart' item ids is owned */
  shop?: string[];
}
export const BODIES: BodyInfo[] = [
  { id: 'sprint', name: 'Sprint', tagline: 'Balanced all-rounder', brand: 'BLASTKART', tyreBand: '#ffd21a', defaultRim: 'split6' },
  { id: 'brute', name: 'Brute', tagline: 'Wide, heavy and planted', brand: 'IRONCLAD', tyreBand: '#f2f2f2', defaultRim: 'beadlock' },
  { id: 'dart', name: 'Dart', tagline: 'Long nose, low and sleek', brand: 'VELOX', tyreBand: '#ff2d3a', defaultRim: 'mono5' },
  { id: 'bulwark', name: 'Bulwark', tagline: 'Low armoured slab that grips like glue', brand: 'BASTION', tyreBand: '#ff8a1a', defaultRim: 'mono5' },
  { id: 'bounder', name: 'Bounder', tagline: 'Long-travel buggy, nimble and loose', brand: 'DUSTLINE', tyreBand: '#3cd27a', defaultRim: 'beadlock' },
  { id: 'comet', name: 'Comet', tagline: 'Covered-wheel cruiser built for top speed', brand: 'ORBITA', tyreBand: '#19d3ff', defaultRim: 'split6' },
];
/** Number of procedural bodies (imported karts follow them in BODIES). */
// shop kart bodies (procedural, src/game/bodies/): bought in the shop's Karts tab
for (const b of SHOP_BODIES) BODIES.push({ id: b.id, name: b.name, tagline: b.tagline, brand: b.brand, tyreBand: b.tyreBand, defaultRim: b.defaultRim, shop: shopIdsOf(b) });
export const PROCEDURAL_BODIES = BODIES.length;
// imported kart models (npm run models:import): appended after the procedural bodies, physics from their base body
for (const k of IMPORTED_KARTS) {
  const base = BODIES.find((b) => b.id === k.baseBody) ?? BODIES[0];
  BODIES.push({ id: k.id, name: k.name, tagline: k.blurb, brand: base.brand, tyreBand: base.tyreBand, defaultRim: base.defaultRim, imported: k.id });
}
/** Shop/inventory items for the imported karts (category 'kart'; equipping selects the body). */
export const KART_MODELS: CosmeticItem[] = [
  ...SHOP_BODIES.flatMap((b): CosmeticItem[] =>
    b.variants?.length
      ? b.variants.map((v) => ({ id: v.id, name: v.name, rarity: v.rarity, price: v.price, blurb: v.blurb }))
      : [{ id: b.id, name: b.name, rarity: b.rarity, price: b.price, blurb: b.blurb }],
  ),
  ...IMPORTED_KARTS.map((k) => ({ id: k.id, name: k.name, rarity: k.rarity, price: k.price, blurb: k.blurb })),
];
/** 'kart' shop item ids that unlock body i (shop bodies: their variants; imported karts: their own id). [] = free. */
export const bodyShopIds = (i: number): string[] => BODIES[i]?.shop ?? (BODIES[i]?.imported ? [BODIES[i].imported!] : []);
/** BODIES index a 'kart' shop item id selects (-1 = none). */
export const bodyOfShopId = (id: string): number => BODIES.findIndex((b) => b.imported === id || !!b.shop?.includes(id));
/** Driver figures (category 'driver'): the stock pilot plus imported driver models usable in the kart. */
export const DRIVER_MODELS: CosmeticItem[] = [
  { id: 'stock', name: 'Stock Pilot', rarity: 'common', price: 0, blurb: 'The house pilot in your suit and helmet.' },
  ...IMPORTED_DRIVERS.filter((d) => d.inKart).map((d) => ({ id: d.id, name: d.name, rarity: d.rarity, price: d.price, blurb: d.blurb })),
];

/** Rim colour finishes (look.rimColor holds one of these ids, or a '#rrggbb' paint colour; '' = the rim's own colour). */
export interface RimColor {
  id: string;
  name: string;
  color: string;
  metalness: number;
  roughness: number;
}
export const RIM_COLORS: RimColor[] = [
  { id: 'silver', name: 'Silver', color: '#c4c8ce', metalness: 1, roughness: 0.22 },
  { id: 'gunmetal', name: 'Gunmetal', color: '#4a4e55', metalness: 1, roughness: 0.3 },
  { id: 'blackchrome', name: 'Black Chrome', color: '#202226', metalness: 1, roughness: 0.12 },
  { id: 'gold', name: 'Gold', color: '#c9a24a', metalness: 1, roughness: 0.22 },
  { id: 'bronze', name: 'Bronze', color: '#8c5a2b', metalness: 1, roughness: 0.3 },
  { id: 'white', name: 'White', color: '#e9eae6', metalness: 0.1, roughness: 0.3 },
  { id: 'blaze', name: 'Blaze', color: '#ff5a1f', metalness: 0.3, roughness: 0.3 },
  { id: 'ion', name: 'Ion Blue', color: '#1e88e5', metalness: 0.5, roughness: 0.25 },
];

export const DEFAULT_RIM_FOR_BODY = BODIES.map((b) => b.defaultRim);

export function findItem<T extends CosmeticItem>(list: T[], id: string | undefined, fallback?: string): T {
  return list.find((i) => i.id === id) ?? list.find((i) => i.id === fallback) ?? list[0];
}
