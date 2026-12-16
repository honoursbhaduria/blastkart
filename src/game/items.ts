export type ItemId = 'rocket' | 'blaster' | 'mine' | 'pulse' | 'shield' | 'nitro' | 'harpoon' | 'slick' | 'lance' | 'mortar' | 'ram' | 'carom' | 'drone' | 'emp' | 'magnet';

export interface ItemDef {
  id: ItemId;
  name: string;
  ammo: number;
  weight: number;
  color: string;
  hint: string;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  rocket: { id: 'rocket', name: 'HOUND', ammo: 1, weight: 24, color: '#ff5a14', hint: 'Homing missile · locks the kart ahead' },
  blaster: { id: 'blaster', name: 'RIVETERS', ammo: 24, weight: 22, color: '#ffc83d', hint: 'Twin autocannons · auto-fire' },
  mine: { id: 'mine', name: 'TRIPWIRE', ammo: 2, weight: 16, color: '#ff2d55', hint: 'Proximity mine · drops behind' },
  pulse: { id: 'pulse', name: 'SHOCKWAVE', ammo: 1, weight: 12, color: '#9db8ff', hint: 'Area blast · close range' },
  shield: { id: 'shield', name: 'BULWARK', ammo: 1, weight: 12, color: '#12c8ff', hint: 'Shield · 6 s immunity' },
  nitro: { id: 'nitro', name: 'NITRO', ammo: 1, weight: 14, color: '#2cf08a', hint: 'Boost · 3 s full throttle' },
  harpoon: { id: 'harpoon', name: 'TOWLINE', ammo: 2, weight: 11, color: '#3fe0c5', hint: 'Harpoon · reels karts in · auto-fires' },
  slick: { id: 'slick', name: 'SLICK', ammo: 1, weight: 11, color: '#b26bff', hint: 'Oil sheet · explosions set it ablaze' },
  lance: { id: 'lance', name: 'LANCE', ammo: 2, weight: 9, color: '#ff4fd8', hint: 'Rail shot · tap or hold to charge' },
  mortar: { id: 'mortar', name: 'DROPSHOT', ammo: 2, weight: 10, color: '#d7ff3a', hint: 'Mortar · leads target · auto-fires' },
  ram: { id: 'ram', name: 'RAMROD', ammo: 1, weight: 9, color: '#dfe6ee', hint: 'Steel plow · 5 s of contact damage' },
  carom: { id: 'carom', name: 'CAROM', ammo: 2, weight: 11, color: '#ff8f3a', hint: 'Ricochet saw · harder after every bounce' },
  drone: { id: 'drone', name: 'GADFLY', ammo: 1, weight: 10, color: '#c9f24a', hint: 'Hunter drone · slow, outrun or shoot it' },
  emp: { id: 'emp', name: 'STATIC', ammo: 1, weight: 9, color: '#7ad8ff', hint: 'Jammer burst · kills items + homing shots' },
  magnet: { id: 'magnet', name: 'MAGPIE', ammo: 1, weight: 9, color: '#ff5f7e', hint: 'Grab claw · steals items, knocks cores loose' },
};

export const ITEM_LIST = Object.values(ITEMS);

/**
 * Weighted crate roll. `pool` (host's room setup / solo option) limits it to those ids; the remaining weights
 * renormalise. An empty / invalid pool falls back to every item.
 */
export function randomItem(pool?: readonly ItemId[] | null): ItemId {
  const list = pool && pool.length ? ITEM_LIST.filter((it) => pool.includes(it.id)) : ITEM_LIST;
  const use = list.length ? list : ITEM_LIST;
  const total = use.reduce((a, b) => a + b.weight, 0);
  let r = Math.random() * total;
  for (const it of use) {
    r -= it.weight;
    if (r <= 0) return it.id;
  }
  return use[use.length - 1].id;
}

/** Validates a crate pool: known ids, no repeats; fewer than 2 (or all of them) = null (every item). */
export function sanitizeItemPool(v: unknown): ItemId[] | null {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((x): x is ItemId => typeof x === 'string' && x in ITEMS))];
  return out.length >= 2 && out.length < ITEM_LIST.length ? out : null;
}

/** Crate-pool presets for room setup (ids in ITEMS order). */
export const ITEM_PRESETS: { id: string; name: string; items: ItemId[] }[] = [
  { id: 'all', name: 'All', items: ITEM_LIST.map((i) => i.id) },
  { id: 'notraps', name: 'No traps', items: ITEM_LIST.map((i) => i.id).filter((i) => i !== 'mine' && i !== 'slick') },
  { id: 'boom', name: 'Explosives', items: ['rocket', 'mine', 'mortar', 'drone', 'pulse'] },
  { id: 'classic', name: 'Classic', items: ['rocket', 'blaster', 'mine', 'pulse', 'shield', 'nitro'] },
];

/**
 * Item icon set — "machined two-tone". Each icon depicts the actual in-game 3D object.
 * Rules: light from top-left; currentColor (the item colour) is the lit plane, one fixed
 * dark tone (#0b0d10) at two strengths — .42 for shadow planes, .9 for machined cut lines
 * (0.75 units = 1.5px at 48px); silhouettes are built to survive 20px; whole set leans
 * forward with skewX(-12). 24x24 viewBox.
 */
const slant = (body: string) => `<svg viewBox="0 0 24 24"><g transform="skewX(-12) translate(2.5 0)">${body}</g></svg>`;
const C = 'fill="currentColor"';
const SH = 'fill="#0b0d10" opacity=".42"';
const CUT = 'fill="#0b0d10" opacity=".9"';
const LN = (w = 0.75) => `fill="none" stroke="#0b0d10" stroke-width="${w}" opacity=".9"`;

export const ICONS: Record<ItemId | 'skull' | 'wall', string> = {
  // HOUND: missile body cylinder, pointed cone nose, 4 swept rear fins, dark nozzle + glow
  rocket: slant(
    `<path d="M3.2 9.8C1.8 10.6.9 11 0 12c.9 1 1.8 1.4 3.2 2.2z" ${C}/>` +
      `<path d="M3 10.3h2v3.4H3z" ${CUT}/>` +
      `<path d="M5 9.3h10.6v5.4H5z" ${C}/>` +
      `<path d="M16.35 9.3c3.3 0 5.6 1.3 7.1 2.7-1.5 1.4-3.8 2.7-7.1 2.7z" ${C}/>` +
      `<path d="M5 12.3h10.6v2.4H5zM16.35 12.3h6.9c-1.5 1.3-3.8 2.4-6.9 2.4z" ${SH}/>` +
      `<path d="M9.8 9.3h.75v5.4H9.8z" ${CUT}/>` +
      `<path d="M5 9.3 3.4 5.2h2.7l3.4 4.1z" ${C}/>` +
      `<path d="M5 14.7l-1.6 4.1h2.7l3.4-4.1z" ${C}/><path d="M5 14.7l-1.6 4.1h2.7l3.4-4.1z" ${SH}/>` +
      `<path d="M5 11.4h4.8L5 12.8z" ${CUT}/>`,
  ),
  // RIVETERS: twin side-mounted gatlings — housing block, 3-barrel cluster, muzzle ring
  blaster: slant(
    `<path d="M4 3.6h6.4l1 1v5.2H4z" ${C}/><path d="M4 7.4h7.4v2.4H4z" ${SH}/>` +
      `<path d="M11.4 4.5h7v1h-7zM11.4 6.25h7v1h-7zM11.4 8h7v1h-7z" ${C}/>` +
      `<path d="M18.2 3.9h1.9v5.7h-1.9z" ${C}/><path d="M18.2 7.2h1.9v2.4h-1.9z" ${SH}/>` +
      `<path d="M2 12.6h7.4l1 1v6H2z" ${C}/><path d="M2 16.8h8.4v2.8H2z" ${SH}/>` +
      `<path d="M10.4 13.6h8.6v1.1h-8.6zM10.4 15.55h8.6v1.1h-8.6zM10.4 17.5h8.6v1.1h-8.6z" ${C}/>` +
      `<path d="M10.4 17.5h8.6v1.1h-8.6z" ${SH}/>` +
      `<path d="M18.8 12.9h2.2v6.4h-2.2z" ${C}/><path d="M18.8 16.5h2.2v2.8h-2.2z" ${SH}/>` +
      `<path d="M5.6 12.6h.75v7h-.75zM7.6 3.6h.75v6.2H7.6z" ${CUT}/>` +
      `<path d="M21.6 14.3 23.8 16l-2.2 1.7z" ${C}/>`,
  ),
  // TRIPWIRE: low flat disc seen 3/4 from above, rim ring, blinking LED dome
  mine: slant(
    `<path fill-rule="evenodd" d="M1.6 14a10.4 4.6 0 1 0 20.8 0a10.4 4.6 0 1 0-20.8 0zM3.8 12.6a8.2 3.2 0 1 0 16.4 0a8.2 3.2 0 1 0-16.4 0zM4.6 12.6a7.4 2.75 0 1 0 14.8 0a7.4 2.75 0 1 0-14.8 0z" ${C}/>` +
      `<path d="M1.6 14a10.4 4.6 0 0 0 20.8 0l-.4-1.4a10 4 0 0 1-20 0z" ${SH}/>` +
            `<ellipse cx="12" cy="12.4" rx="5.8" ry="2.1" ${LN()}/>` +
      `<path d="M6 16.3v1.6M12 16.9v1.7M18 16.3v1.6" ${LN()}/>` +
      `<path d="M9.6 12.4a2.4 2.4 0 0 1 4.8 0z" ${C} stroke="#0b0d10" stroke-width=".75"/>` +
      `<path d="M12.6 10.1a2.4 2.4 0 0 1 1.8 2.3h-1.8z" ${SH}/>` +
      `<path d="M11.3 4.6h1.4v2.6h-1.4zM7.1 6.1l1.2-.7 1.4 2.2-1.2.7zM16.9 6.1l-1.2-.7-1.4 2.2 1.2.7z" ${C}/>`,
  ),
  // SHOCKWAVE: steel torus coil, inner glow ring, orb on top, radiating shock rings
  pulse: slant(
    `<path fill-rule="evenodd" d="M12 13.4c4.3 0 7.6 1.4 7.6 3.2s-3.3 3.2-7.6 3.2-7.6-1.4-7.6-3.2 3.3-3.2 7.6-3.2zm0 1.7c-2.6 0-4.6.7-4.6 1.5s2 1.5 4.6 1.5 4.6-.7 4.6-1.5-2-1.5-4.6-1.5z" ${C}/>` +
      `<path d="M4.4 16.6c0 1.8 3.3 3.2 7.6 3.2s7.6-1.4 7.6-3.2l-1.6.6c-.9 1-3.2 1.7-6 1.7s-5.1-.7-6-1.7z" ${SH}/>` +
      `<ellipse cx="12" cy="16.6" rx="3.5" ry="1" fill="none" stroke="currentColor" stroke-width=".75"/>` +
      `<path d="M11.2 12.2h1.6v3h-1.6z" ${C}/><path d="M12 12.2h.8v3H12z" ${SH}/>` +
      `<circle cx="12" cy="9.6" r="2.8" ${C}/>` +
      `<path d="M14.8 9.6a2.8 2.8 0 0 1-5 1.7 2.8 2.8 0 0 0 3.8-3.9 2.8 2.8 0 0 1 1.2 2.2z" ${SH}/>` +
      `<path d="M6 12.6a6.4 6.4 0 0 1 0-6.2l1.3.8a4.9 4.9 0 0 0 0 4.6zM18 12.6a6.4 6.4 0 0 0 0-6.2l-1.3.8a4.9 4.9 0 0 1 0 4.6z" ${C}/>` +
      `<path d="M2.6 14.2a10 10 0 0 1 0-9.4l1.3.7a8.5 8.5 0 0 0 0 8zM21.4 14.2a10 10 0 0 0 0-9.4l-1.3.7a8.5 8.5 0 0 1 0 8z" ${C}/>`,
  ),
  // BULWARK: dish emitter on a short mast, elongated force bubble around a kart
  shield: slant(
    `<path fill-rule="evenodd" d="M12 3.4c6.2 0 11.2 3.9 11.2 8.8S18.2 21 12 21 .8 17.1.8 12.2 5.8 3.4 12 3.4zm0 1.9c-5.1 0-9.3 3.1-9.3 6.9s4.2 6.9 9.3 6.9 9.3-3.1 9.3-6.9-4.2-6.9-9.3-6.9z" ${C}/>` +
      `<path d="M23.2 12.2c0 4.9-5 8.8-11.2 8.8-3.1 0-5.9-1-7.9-2.5l1.3-1.3c1.7 1.2 4 1.9 6.6 1.9 5.1 0 9.3-3.1 9.3-6.9z" ${SH}/>` +
      `<path d="M4.4 15.9 5.9 12.8h4.2l1.4-1.4h3.4l2.2 1.4h2.5l1.1 3.1z" ${C}/>` +
      `<path d="M4.4 15.9h16.3l-.5 1.1H4.9z" ${SH}/>` +
      `<circle cx="7.4" cy="16.6" r="1.6" ${C} stroke="#0b0d10" stroke-width=".75"/><circle cx="17" cy="16.6" r="1.6" ${C} stroke="#0b0d10" stroke-width=".75"/>` +
      `<path d="M12.1 9.4h.9v2h-.9z" ${C}/>` +
      `<path d="M9.9 8.4h5.4a2.7 1.8 0 0 1-5.4 0z" ${C}/><path d="M12.6 8.4h2.7a2.7 1.8 0 0 1-2.7 1.8z" ${SH}/>` +
      `<path d="M8 6.9 6.6 5.8l.6-.7 1.5 1.1zM17.2 6.9l1.4-1.1-.6-.7-1.5 1.1zM12.1 6.6V4.9h1v1.7z" ${C}/>`,
  ),
  // NITRO: twin pressure canisters with steel bands and valve tips, flame jet
  nitro: slant(
    `<path d="M7.6 9.2C5 9.4 3.4 8.6.6 7.4c1.4 1.6 2 2.6 2.6 3.4L0 11.8l3.4 1c-.6 1-1.4 2-2.8 3.4 2.8-1 4.4-1.8 7-1.6z" ${C}/>` +
      `<path d="M7.6 10.4c-1.4.2-2.6.6-4 1.4 1.4.6 2.6 1 4 1.2z" ${CUT}/>` +
      `<path d="M9.6 4.4h8.2a2.6 2.6 0 0 1 0 5.2H9.6a2.6 2.6 0 0 1 0-5.2z" ${C}/>` +
      `<path d="M7 7h13.4a2.6 2.6 0 0 1-2.6 2.6H9.6A2.6 2.6 0 0 1 7 7z" ${SH}/>` +
      `<path d="M8.4 13.8h8.2a2.6 2.6 0 0 1 0 5.2H8.4a2.6 2.6 0 0 1 0-5.2z" ${C}/>` +
      `<path d="M5.8 16.4h13.4a2.6 2.6 0 0 1-2.6 2.6H8.4a2.6 2.6 0 0 1-2.6-2.6z" ${SH}/>` +
      `<path d="M11 4.4h.75v5.2H11zM16.4 4.4h.75v5.2h-.75zM9.8 13.8h.75V19H9.8zM15.2 13.8h.75V19h-.75z" ${CUT}/>` +
      `<path d="M20.4 6.1h1.2v1.8h-1.2zM21.4 5.3h1.6v3.4h-1.6zM19.2 15.5h1.2v1.8h-1.2zM20.2 14.7h1.6v3.4h-1.6z" ${C}/>` +
      `<path d="M7.6 10.4h1.6v2.6H7.6z" ${C}/>`,
  ),
  // TOWLINE: 4-sided pointed harpoon head with cross barbs, trailing steel cable
  harpoon: slant(
    `<path d="M.6 17.2c2.6-3.2 5-1 7.2-3.4" fill="none" stroke="currentColor" stroke-width="1.4"/>` +
      `<path d="M2.2 15.2l.9.9M4.4 14.5l.6 1.1M6.4 13.9l.9.7" ${LN(0.6)}/>` +
      `<path d="M7 11.5a1.6 1.6 0 0 1 1.6-1.6h.6v3.2h-.6A1.6 1.6 0 0 1 7 11.5z" ${C}/>` +
      `<path d="M9.2 10.3h4.6v2.4H9.2z" ${C}/><path d="M9.2 11.6h4.6v1.1H9.2z" ${SH}/>` +
      `<path d="M10.6 10.3h.75v2.4h-.75z" ${CUT}/>` +
      `<path d="M13.8 11.5 16.4 7.6l7.2 3.9-7.2 3.9z" ${C}/>` +
      `<path d="M13.8 11.5h9.8l-7.2 3.9z" ${SH}/>` +
      `<path d="M14.6 11.5h8.2" ${LN(0.6)}/>` +
      `<path d="M15.6 8.8 12.6 3.6h2.2l3.4 4.6zM15.6 14.2l-3 5.2h2.2l3.4-4.6z" ${C}/>` +
      `<path d="M15.6 14.2l-3 5.2h2.2l3.4-4.6z" ${SH}/>`,
  ),
  // SLICK: lobed glossy oil puddle with iridescent sheen, falling drop
  slick: slant(
    `<path d="M4.2 13.8c-2.4-.2-3.4 2.4-1.2 3.6.6 2.4 4.6 3.2 7 2.2 2 1.6 6.6 1.4 8.2-.2 3.2 0 4.8-2.4 3-4 1-2.2-2.2-3.6-4.8-2.6-2-1.4-6-1.2-7.6 0-2.4-.6-4.6.6-4.6 1z" ${C}/>` +
      `<path d="M3 17.4c.6 2.4 4.6 3.2 7 2.2 2 1.6 6.6 1.4 8.2-.2 3.2 0 4.8-2.4 3-4 .3-.7.1-1.3-.4-1.8-1.6 1.6-3.4 2.4-6.2 2.6-4 .4-7.6-.4-9.4-1.2-1 .6-1.6 1.4-2.2 2.4z" ${SH}/>` +
      `<path d="M5.6 15.6c2.6-1.6 7-2 10.4-1.2" fill="none" stroke="currentColor" stroke-width=".9" stroke-linecap="round"/>` +
      `<path d="M8 17.8c2.8.6 6 .4 8.6-.6" fill="none" stroke="currentColor" stroke-width=".75" stroke-linecap="round"/>` +
      `<path d="M14.6 1.6c-.4 1-2.8 3.8-2.8 5.6a2.8 2.8 0 0 0 5.6 0c0-1.8-2.4-4.6-2.8-5.6z" ${C}/>` +
      `<path d="M17.4 7.2a2.8 2.8 0 0 1-4.6 2.1c1.8.2 3.2-.8 3.4-3.2.6.4 1.2.6 1.2 1.1z" ${SH}/>`,
  ),
  // LANCE: twin rail, 4 glowing coil rings, beam leaving the tip
  lance: slant(
    `<path d="M1.6 8.4h15l1.6 1.8H1.6zM1.6 13.8h16.6l-1.6 1.8H1.6z" ${C}/>` +
      `<path d="M1.6 14.8h15.7l-.7.8H1.6z" ${SH}/>` +
      `<path d="M1.6 10.2h16.6v3.6H1.6z" ${C}/><path d="M1.6 10.2h16.6v3.6H1.6z" ${SH}/><path d="M1.6 11.6h16.6v.75H1.6z" ${CUT}/>` +
      [
        [3.4, 5],
        [7.2, 4.8],
        [11, 4.6],
        [14.8, 4.4],
      ]
        .map(
          ([x, r]) =>
            `<rect x="${x - 1.1}" y="${12 - r}" width="2.2" height="${r * 2}" rx="1.1" ${C}/>` +
            `<path d="M${x - 1.1} 12h2.2v${r - 1.1}a1.1 1.1 0 0 1-2.2 0z" ${SH}/>`,
        )
        .join('') +
      `<path d="M17.4 10.2 24 12l-6.6 1.8z" ${C}/><path d="M18 12h5.4l-5.4 1.4z" ${SH}/>` +
      `<path d="M18.8 7.2 20.2 10.4 17.9 8.6zM18.8 16.8l1.4-3.2-2.3 1.8z" ${C}/>`,
  ),
  // DROPSHOT: stubby finned shell falling onto a ground target ring with ticks
  mortar: slant(
    `<path fill-rule="evenodd" d="M12 15.6c5 0 9 1.4 9 3.2S17 22 12 22s-9-1.4-9-3.2 4-3.2 9-3.2zm0 1.5c-3.9 0-7.2.8-7.2 1.7s3.3 1.7 7.2 1.7 7.2-.8 7.2-1.7-3.3-1.7-7.2-1.7z" ${C}/>` +
      `<path d="M3 18.8c0 1.8 4 3.2 9 3.2s9-1.4 9-3.2h-1.8c0 .9-3.3 1.7-7.2 1.7s-7.2-.8-7.2-1.7z" ${SH}/>` +
      `<path d="M.6 18.4h2.8v.8H.6zM20.6 18.4h2.8v.8h-2.8zM11.6 21.6h.8v1.8h-.8z" ${C}/>` +
      `<path d="M9.4 18.8h5.2v.6H9.4zM11.7 18.2h.6v1.8h-.6z" ${C}/>` +
      `<path d="M11 1h2v4.2h-2z" ${C}/><path d="M12 1h1v4.2h-1z" ${SH}/>` +
      `<path d="M11 2.6 8.8 2.2 8.6 5.2H11zM13 2.6l2.2-.4.2 3H13z" ${C}/><path d="M13 2.6l2.2-.4.2 3H13z" ${SH}/>` +
      `<path d="M8.6 5.2h6.8v4.6c0 2.8-1.6 4.4-3.4 5-1.8-.6-3.4-2.2-3.4-5z" ${C}/>` +
      `<path d="M12.6 5.2h2.8v4.6c0 2.8-1.6 4.4-3.4 5 .4-.8.6-1.8.6-3z" ${SH}/>` +
      `<path d="M8.6 8.2h6.8v.8H8.6z" ${CUT}/>` +
      `<path d="M4.8 6.4h2M4.4 9.4h2.4M17.2 6.4h2M17.2 9.4h2.4" fill="none" stroke="currentColor" stroke-width=".75" opacity=".6"/>`,
  ),
  // RAMROD: V-shaped steel plow blade (chevron) with three front spikes, mount bracket behind
  ram: slant(
    `<path d="M1.6 2.6h7.2l8.6 9.4H10z" ${C}/>` +
      `<path d="M1.6 21.4h7.2l8.6-9.4H10z" ${C}/><path d="M1.6 21.4h7.2l8.6-9.4H10z" ${SH}/>` +
      `<path d="M8.8 2.6l8.6 9.4h-1.8L7 2.6z" ${SH}/>` +
      `<path d="M4.4 4.6h.75l-.3 1.2h-.75zM8.6 9h.75l-.3 1.2h-.75zM4.4 18.2h.75l-.3 1.2h-.75zM8.6 13.8h.75l-.3 1.2h-.75z" ${CUT}/>` +
      `<path d="M17.2 10.8 23.6 12l-6.4 1.2z" ${C}/><path d="M17.2 12h6.4l-6.4 1.2z" ${SH}/>` +
      `<path d="M12.6 7.2l6-1.4-4.6 3.4zM12.6 16.8l6 1.4-4.6-3.4z" ${C}/>` +
      `<path d="M12.6 16.8l6 1.4-4.6-3.4z" ${SH}/>`,
  ),
  // CAROM: toothed saw disc seen 3/4, hub, two speed lines behind
  carom: slant(
    `<path d="M0 9.2h4.6v.9H0zM1.2 13.4h3.6v.9H1.2z" ${C} opacity=".6"/>` +
      `<path d="M14 3.2l1.5 1.7 2.2-.6.5 2.2 2.2.6-.6 2.2 1.7 1.5-1.7 1.5.6 2.2-2.2.6-.5 2.2-2.2-.6L14 18.6l-1.5-1.7-2.2.6-.5-2.2-2.2-.6.6-2.2-1.7-1.5 1.7-1.5-.6-2.2 2.2-.6.5-2.2 2.2.6z" ${C}/>` +
      `<path d="M21.7 10.9l-1.7 1.5.6 2.2-2.2.6-.5 2.2-2.2-.6L14 18.6l-1.5-1.7-2.2.6-.5-2.2-2.2-.6.6-2.2-1.7-1.5z" ${SH}/>` +
      `<circle cx="14" cy="10.9" r="4.4" ${LN()}/>` +
      `<circle cx="14" cy="10.9" r="2" ${C} stroke="#0b0d10" stroke-width=".75"/>` +
      `<path d="M13.6 10.5h.8v.8h-.8z" ${CUT}/>` +
      `<path d="M5 20.4h17v1.2H5z" ${C} opacity=".5"/>`,
  ),
  // GADFLY: quad drone from above-front, X arms, four rotor discs, blinking lamp under the nose
  drone: slant(
    `<path d="M5.4 6.6l12.4 9.8-1 1.2L4.4 7.8zM17.8 7.8 5.4 17.6l-1-1.2L16.8 6.6z" ${C}/>` +
      `<path d="M4.4 16.4l1 1.2L16.8 8.4z" ${SH}/>` +
      `<ellipse cx="5" cy="7.2" rx="4.4" ry="1.5" ${C}/><ellipse cx="18.2" cy="7.2" rx="4.4" ry="1.5" ${C}/>` +
      `<ellipse cx="5" cy="17" rx="4.4" ry="1.5" ${C}/><ellipse cx="18.2" cy="17" rx="4.4" ry="1.5" ${C}/>` +
      `<ellipse cx="5" cy="17" rx="4.4" ry="1.5" ${SH}/><ellipse cx="18.2" cy="17" rx="4.4" ry="1.5" ${SH}/>` +
      `<path d="M8.4 9.6h6.4l1.4 2.4-1.4 2.4H8.4L7 12z" ${C} stroke="#0b0d10" stroke-width=".75"/>` +
      `<path d="M7 12h9.2l-1.4 2.4H8.4z" ${SH}/>` +
      `<circle cx="11.6" cy="12" r="1.1" ${CUT}/>` +
      `<path d="M10.8 19.4h1.6v2.4h-1.6z" ${C}/>`,
  ),
  // STATIC: stubby antenna mast on a base plate, lightning bolt, two broken arcs
  emp: slant(
    `<path d="M5.2 19.4h13.6l1.4 2H3.8z" ${C}/><path d="M3.8 21.4h16.4l-.4.8H4.2z" ${SH}/>` +
      `<path d="M10.8 13.6h2.4v5.8h-2.4z" ${C}/><path d="M12 13.6h1.2v5.8H12z" ${SH}/>` +
      `<path d="M13.6 1.6 8.2 9.4h3.4l-2 5.2 6.2-8.2h-3.6z" ${C} stroke="#0b0d10" stroke-width=".6"/>` +
      `<path d="M11.6 9.4h-.8l-1.2 5.2 6.2-8.2h-1.2z" ${SH}/>` +
      `<path d="M4.6 12.8a8 8 0 0 1 .4-7.6l1.3.8a6.5 6.5 0 0 0-.3 6.2zM19.4 12.8a8 8 0 0 0-.4-7.6l-1.3.8a6.5 6.5 0 0 1 .3 6.2z" ${C}/>` +
      `<path d="M1.6 15a11 11 0 0 1 .2-11.6l1.3.7a9.5 9.5 0 0 0-.2 10.2zM22.4 15a11 11 0 0 0-.2-11.6l-1.3.7a9.5 9.5 0 0 1 .2 10.2z" ${C} opacity=".7"/>`,
  ),
  // MAGPIE: three-finger grab claw on a cable, magnet pad at the palm
  magnet: slant(
    `<path d="M.6 6.2c2.4 0 3.6 2.4 6.2 2.4" fill="none" stroke="currentColor" stroke-width="1.3"/>` +
      `<path d="M6.6 6.4h4.4v4.4H6.6z" ${C}/><path d="M6.6 8.8h4.4v2H6.6z" ${SH}/>` +
      `<path d="M11 5.4h2.4v6.4H11z" ${C} stroke="#0b0d10" stroke-width=".75"/>` +
      `<path d="M13.4 5.8l4.6-3.6 4.4 2.2-1 1.4-3.2-1.2-3.6 2.8zM13.4 11.4l4.6 3.6 4.4-2.2-1-1.4-3.2 1.2-3.6-2.8z" ${C}/>` +
      `<path d="M13.4 11.4l4.6 3.6 4.4-2.2-1-1.4-3.2 1.2-3.6-2.8z" ${SH}/>` +
      `<path d="M13.4 8h6.8l1.6.6-1.6.6h-6.8z" ${C}/>` +
      `<path d="M6.8 15.4h13.6v1.1H6.8zM8.6 18.6h10v1.1h-10zM10.6 21.6h6v1.1h-6z" ${C} opacity=".55"/>`,
  ),
  // elimination: angular helmet with crack
  skull: slant(
    '<path fill-rule="evenodd" d="M12 2.5c5 0 8.5 3.5 8.5 8.3V15l-2.5 2v3.5H6V17l-2.5-2v-4.2C3.5 6 7 2.5 12 2.5zM5.5 10.5h13v3.2h-13z" fill="currentColor"/>' +
      '<path d="M5.5 10.5h13v3.2h-13z" fill="#000" opacity=".6"/>' +
      '<path d="M12 2.5 10.6 6.8l2 1.5-1.6 2.2" stroke="#000" stroke-width="1.2" fill="none" opacity=".45"/>',
  ),
  // wall hit: barrier block (lit top plane, shaded face, cut courses) with impact burst + cracks
  wall: slant(
    `<path d="M3 11.6 5 9.6h17l-2 2z" ${C}/>` +
      `<path fill-rule="evenodd" d="M3 11.6h17v9H3zM3 15.7h17v.75H3zM8.6 11.6h.75v4.1H8.6zM15.2 11.6h.75v4.1h-.75zM5.6 16.45h.75v4.15H5.6zM12 16.45h.75v4.15H12zM17.6 16.45h.75v4.15h-.75z" ${C}/><path d="M3 11.6h17v9H3zM20 11.6l2-2v9l-2 2z" ${SH}/>` +
      `<path d="M20 11.6l2-2v9l-2 2z" ${C} opacity=".55"/>` +
      `<path d="M3 15.7h17v.75H3zM8.6 11.6h.75v4.1H8.6zM15.2 11.6h.75v4.1h-.75zM5.6 16.45h.75v4.15H5.6zM12 16.45h.75v4.15H12zM17.6 16.45h.75v4.15h-.75z" ${CUT}/>` +
      `<path d="M11.4 1 12.8 5l3.6-2.4-1.6 4 4.2.6-4 1.8 1.2 1.6h-8.4l.8-1.8-3.8-1.8 4-.6L6.8 2.8 10.4 5z" ${C}/>` +
      `<path d="M12 9.6l-1 3.2 1.8 1.6-1.4 3M12.6 12.4l2.4 1.2" ${LN(0.6)}/>`,
  ),
};
