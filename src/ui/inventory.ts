/**
 * Inventory "locker": everything the player owns, by category, with real 3D renders and a live preview.
 * Layout: category rail (left) · paginated card grid (centre) · detail + EQUIP panel (right). Never scrolls the page:
 * the grid pages with ‹ › (or the mouse wheel) and sizes itself to the space it has.
 * Mounted by landing.ts into the INVENTORY panel; equipping writes the live Settings (per-body kart looks are kept by
 * settings.ts: kart parts land on the equipped body, pilot gear is global) and calls ctx.commit().
 */
import './inventory.css';
import { BODIES, RARITY_COLOR, bodyShopIds, type Rarity } from '../game/cosmetics';
import type { KartLook } from '../game/kart';
import { mountVictoryPreview, victoryPoster } from '../game/victory';
import { lookForBody, lookFromSettings, selectBody, type Settings } from '../settings';
import { itemThumb, PALETTE } from './collection';
import { esc } from './dom';
import { CATEGORIES, collectionProgress, equippedVictory, equipVictory, getProfile, itemKey, LEVEL_ITEMS, markSeen, owns, type CategoryDef } from './profile';
import { onThumbReady, requestThumb, spinView, thumbKey, type ThumbFrame } from './thumbs3d';

export interface InventoryCtx {
  settings: Settings;
  /** save settings + refresh the menu kart / nameplate after an equip */
  commit(): void;
  openShop(): void;
}

export interface InventoryHandle {
  /** Re-reads ownership / equipped state and redraws (call when the panel opens). */
  draw(): void;
  /** Jump to a category (a group id or a catalogue category id such as 'helmet', 'suit'). */
  setCat(id: string): void;
  /** Owned item count (karts + paints + cosmetics). */
  count(): number;
  dispose(): void;
}

type Scope = 'body' | 'kart' | 'pilot' | 'victory';
interface Item {
  key: string;
  cat: string;
  kind: string;
  name: string;
  rarity: Rarity;
  blurb: string;
  eq: boolean;
  fresh: boolean;
  order: number;
  scope: Scope;
  source: string;
  thumb(): string;
  /** live preview: a turning kart / helmet, or the victory animation itself */
  preview: { look: KartLook; frame: ThumbFrame } | { victory: string; look: KartLook };
  equip(): void;
}

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  all: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/>'),
  body: svg('<path d="M2.5 15.5h19l-1.5-4-5-1.2L12 7.5H8.5L7 11l-3.5 1.2z"/><circle cx="7" cy="16.5" r="2.4"/><circle cx="17.5" cy="16.5" r="2.4"/>'),
  paint: svg('<path d="M12 3.5c3.4 4.3 5.5 7.4 5.5 10.2a5.5 5.5 0 0 1-11 0c0-2.8 2.1-5.9 5.5-10.2z"/>'),
  finish: svg('<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>'),
  rim: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M12 3.5v6.3M12 14.2v6.3M3.5 12h6.3M14.2 12h6.3"/>'),
  livery: svg('<path d="M3 17l6-10M8.5 19l6-10M14 21l6.5-11"/>'),
  parts: svg('<path d="M3 9.5h18M5 9.5v8M19 9.5v8M8.5 6h7l1.5 3.5H7z"/>'),
  helmet: svg('<path d="M4 15a8 8 0 0 1 16 0v2.5H9.5L8 20H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M11 12.5h9"/>'),
  suit: svg('<path d="M8 3.5l4 2.5 4-2.5 4.5 3-2 4.5-2-1V20.5h-9V10l-2 1-2-4.5z"/>'),
  trail: svg('<path d="M3 8h11M6 12h14M3 16h11"/>'),
  victory: svg('<path d="M7 4h10v4.5a5 5 0 0 1-10 0z"/><path d="M7 6H4.5v1a3 3 0 0 0 3 3M17 6h2.5v1a3 3 0 0 1-3 3M12 13.5V17M8.5 20.5h7l-1-3.5h-5z"/>'),
  shop: svg('<path d="M5 8h14l-1.2 12.5H6.2z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>'),
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  prev: svg('<path d="M14.5 5.5L8 12l6.5 6.5"/>'),
  next: svg('<path d="M9.5 5.5L16 12l-6.5 6.5"/>'),
};

const GROUPS: { id: string; label: string; icon: string; cats: string[] }[] = [
  { id: 'all', label: 'All', icon: IC.all, cats: [] },
  { id: 'body', label: 'Karts', icon: IC.body, cats: ['body'] },
  { id: 'paint', label: 'Paint', icon: IC.paint, cats: ['paint'] },
  { id: 'finish', label: 'Finish', icon: IC.finish, cats: ['finish'] },
  { id: 'rim', label: 'Wheels', icon: IC.rim, cats: ['rim'] },
  { id: 'livery', label: 'Liveries', icon: IC.livery, cats: ['livery'] },
  { id: 'parts', label: 'Parts', icon: IC.parts, cats: ['wing', 'nose', 'exhaust'] },
  { id: 'helmet', label: 'Helmets', icon: IC.helmet, cats: ['helmet', 'shell', 'visor'] },
  { id: 'suit', label: 'Suits', icon: IC.suit, cats: ['suit'] },
  { id: 'trail', label: 'Trails', icon: IC.trail, cats: ['trail'] },
  { id: 'victory', label: 'Victory', icon: IC.victory, cats: ['victory'] },
];
const SUB_LABEL: Record<string, string> = { wing: 'Wings', nose: 'Noses', exhaust: 'Exhausts', helmet: 'Designs', shell: 'Shells', visor: 'Visors' };
const RANK: Record<string, number> = { legendary: 0, epic: 1, rare: 2, common: 3 };
const SORTS = [['rarity', 'Rarity'], ['new', 'Newest'], ['name', 'Name']] as const;
type Sort = (typeof SORTS)[number][0];
const PILOT_CATS = new Set(['helmet', 'shell', 'suit', 'visor', 'driver']);
const HEAD_CATS = new Set(['helmet', 'shell', 'visor']);
/** Victory cards: the victory module's poster frame (async PNG), swapped in when it lands. */
let vSeq = 0;
const victoryCard = (id: string, look: KartLook) => {
  const tag = `v${++vSeq}`;
  victoryPoster(id, look).then(
    (url) => document.querySelectorAll(`[data-ivp="${tag}"]`).forEach((e) => (e.outerHTML = `<img src="${url}" alt="" draggable="false">`)),
    () => undefined,
  );
  return `<i class="iv-load" data-ivp="${tag}"></i>`;
};
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function mountInventory(host: HTMLElement, ctx: InventoryCtx): InventoryHandle {
  const s = ctx.settings;
  host.classList.add('iv');
  host.innerHTML = `
    <header class="iv-top">
      <b class="iv-h">Inventory</b>
      <div class="iv-tally"><b class="iv-n">0</b><span>Items</span></div>
      <div class="iv-pct"><span><b class="iv-pv">0%</b> Collected</span><i class="iv-bar"><i></i></i></div>
    </header>
    <div class="iv-body">
      <nav class="iv-rail" aria-label="Categories"></nav>
      <section class="iv-main">
        <div class="iv-tools">
          <b class="iv-cat"></b><span class="iv-cc"></span>
          <div class="iv-chips iv-subs"></div>
          <div class="iv-chips iv-sort" aria-label="Sort"></div>
          <div class="iv-pager"><button type="button" class="iv-pg" data-pg="-1" aria-label="Previous page">${IC.prev}</button><span class="iv-pn"></span><button type="button" class="iv-pg" data-pg="1" aria-label="Next page">${IC.next}</button></div>
        </div>
        <div class="iv-grid"></div>
      </section>
      <aside class="iv-det" aria-live="polite"></aside>
    </div>`;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector(sel) as T;
  const grid = q('.iv-grid');
  const det = q('.iv-det');

  let group = 'body';
  let sub = '';
  let sort: Sort = 'rarity';
  let page = 0;
  let perPage = 8;
  let cols = 4;
  let rows = 2;
  let selKey = '';
  let items: Item[] = [];
  let list: Item[] = [];

  // ---------------------------------------------------------------- 3D thumbs for karts / paints (catalogue items use itemThumb)
  const pend = new Map<string, string>();
  let seq = 0;
  const img = (url: string) => `<img src="${url}" alt="" draggable="false">`;
  const kartThumb = (name: string, look: KartLook) => {
    const tk = thumbKey(name, look, 'kart');
    const url = requestThumb(tk, look, 'kart');
    if (url) return img(url);
    let id = pend.get(tk);
    if (!id) pend.set(tk, (id = `t${++seq}`));
    return `<i class="iv-load" data-ivt="${id}"></i>`;
  };
  const offThumb = onThumbReady((tk, url) => {
    const id = pend.get(tk);
    if (!id) return;
    pend.delete(tk);
    host.querySelectorAll(`[data-ivt="${id}"]`).forEach((e) => (e.outerHTML = img(url)));
  });

  // ---------------------------------------------------------------- data
  const field = (c: CategoryDef) => (s as unknown as Record<string, string | undefined>)[c.field];
  const equippedId = (c: CategoryDef) => {
    if (c.id === 'victory') return equippedVictory(s);
    const v = field(c);
    if (v) return v;
    return c.id === 'rim' ? BODIES[s.body]?.defaultRim ?? '' : c.items[0]?.id ?? '';
  };
  const sourceOf = (key: string, price: number) => {
    const lvl = Object.entries(LEVEL_ITEMS).find(([, k]) => k === key)?.[0];
    if (lvl) return `Level ${lvl} reward`;
    return price ? 'Shop or daily drop' : 'Starter item';
  };
  const build = (): Item[] => {
    const p = getProfile();
    const fresh = new Set(p.fresh);
    const base = lookFromSettings(s);
    // shop / imported bodies are listed through their 'kart' items below (once owned), not as starter karts
    const out: Item[] = BODIES.flatMap((b, i) => {
      if (bodyShopIds(i).length) return [];
      const look = lookForBody(s, i);
      return [{
        key: `body:${b.id}`, cat: 'body', kind: 'Kart', name: b.name, rarity: 'common' as Rarity, blurb: b.tagline, eq: s.body === i, fresh: false, order: -1,
        scope: 'body' as Scope, source: 'Starter kart', thumb: () => kartThumb(`body:${b.id}`, look), preview: { look, frame: 'kart' as ThumbFrame },
        equip: () => selectBody(s, i),
      }];
    });
    for (const pt of PALETTE) {
      const look = { ...base, paint: pt.hex };
      out.push({
        key: `paint:${pt.hex}`, cat: 'paint', kind: 'Paint', name: pt.name, rarity: 'common', blurb: '', eq: s.paint.toLowerCase() === pt.hex.toLowerCase(), fresh: false, order: -1,
        scope: 'kart', source: 'Starter item', thumb: () => kartThumb(`paint:${pt.hex}`, look), preview: { look, frame: 'kart' },
        equip: () => { s.paint = pt.hex; },
      });
    }
    for (const c of CATEGORIES) {
      const eqId = equippedId(c);
      for (const it of c.items) {
        const key = itemKey(c.id, it.id);
        if (!owns(key)) continue;
        const look = { ...base, [c.field]: it.id } as KartLook;
        out.push({
          key, cat: c.id, kind: c.single, name: it.name, rarity: it.rarity, blurb: it.blurb ?? '', eq: eqId === it.id, fresh: fresh.has(key), order: p.unlocked.indexOf(key),
          scope: c.id === 'victory' ? 'victory' : PILOT_CATS.has(c.id) ? 'pilot' : 'kart', source: sourceOf(key, it.price),
          thumb: () => (c.id === 'victory' ? victoryCard(it.id, base) : itemThumb(key, { skeleton: true })),
          preview: c.id === 'victory' ? { victory: it.id, look: base } : { look, frame: HEAD_CATS.has(c.id) ? 'helmet' : 'kart' },
          equip: () => {
            if (c.id === 'victory') equipVictory(it.id, s);
            else (s as unknown as Record<string, string>)[c.field] = it.id;
          },
        });
      }
    }
    return out;
  };
  const totalOf = (cats: string[]) =>
    cats.reduce((n, c) => n + (c === 'body' ? BODIES.filter((_, i) => !bodyShopIds(i).length).length : c === 'paint' ? PALETTE.length : CATEGORIES.find((x) => x.id === c)?.items.length ?? 0), 0);
  const allCats = ['body', 'paint', ...CATEGORIES.map((c) => c.id)];
  const catsOf = (gid: string) => (gid === 'all' ? allCats : GROUPS.find((g) => g.id === gid)?.cats ?? []);

  // ---------------------------------------------------------------- header count-up
  let countRaf = 0;
  const countUp = (n: number, pct: number) => {
    const nEl = q('.iv-n');
    const pEl = q('.iv-pv');
    (q('.iv-bar > i') as HTMLElement).style.width = `${pct}%`;
    cancelAnimationFrame(countRaf);
    if (reduced()) {
      nEl.textContent = String(n);
      pEl.textContent = `${pct}%`;
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 650);
      const e = 1 - (1 - k) ** 3;
      nEl.textContent = String(Math.round(n * e));
      pEl.textContent = `${Math.round(pct * e)}%`;
      if (k < 1) countRaf = requestAnimationFrame(step);
    };
    countRaf = requestAnimationFrame(step);
  };

  // ---------------------------------------------------------------- rail + tools
  const drawRail = () => {
    q('.iv-rail').innerHTML = GROUPS.map((g) => {
      const cs = catsOf(g.id);
      const n = items.filter((it) => cs.includes(it.cat)).length;
      const fresh = items.some((it) => it.fresh && cs.includes(it.cat));
      return `<button type="button" class="iv-ri ${g.id === group ? 'on' : ''}" data-ic="${g.id}" aria-pressed="${g.id === group}">
        <i class="ic">${g.icon}</i><span class="lb">${g.label}</span><b class="ct">${n}<small>/${totalOf(cs)}</small></b>${fresh ? '<em class="dot" aria-label="New items"></em>' : ''}</button>`;
    }).join('');
  };
  const drawTools = () => {
    const g = GROUPS.find((x) => x.id === group)!;
    const cs = catsOf(group);
    q('.iv-cat').textContent = g.label;
    q('.iv-cc').textContent = `${items.filter((it) => cs.includes(it.cat)).length}/${totalOf(cs)}`;
    const subs = g.cats.length > 1 ? ['', ...g.cats] : [];
    q('.iv-subs').innerHTML = subs.map((c) => `<button type="button" class="iv-chip ${c === sub ? 'on' : ''}" data-sub="${c}">${c ? SUB_LABEL[c] ?? c : 'All'}</button>`).join('');
    // one button that cycles the sort order (keeps the toolbar on one line at 720p)
    q('.iv-sort').innerHTML = `<button type="button" class="iv-chip iv-sortb" data-sort aria-label="Sort order"><span>Sort</span><b>${SORTS.find(([id]) => id === sort)![1]}</b></button>`;
  };

  // ---------------------------------------------------------------- grid (paged to the space it has)
  const sorter = (a: Item, b: Item) =>
    sort === 'name' ? a.name.localeCompare(b.name)
    : sort === 'new' ? b.order - a.order || (RANK[a.rarity] ?? 9) - (RANK[b.rarity] ?? 9) || a.name.localeCompare(b.name)
    : (RANK[a.rarity] ?? 9) - (RANK[b.rarity] ?? 9) || Number(b.eq) - Number(a.eq) || a.name.localeCompare(b.name);
  const measure = () => {
    const w = grid.clientWidth;
    const h = grid.clientHeight;
    if (!w || !h) return false;
    const gap = 10;
    const minW = w > 760 ? 196 : 148;
    cols = Math.max(2, Math.min(6, Math.floor((w + gap) / (minW + gap))));
    const cw = (w - gap * (cols - 1)) / cols;
    const ch = cw * 0.62 + 52;
    rows = Math.max(1, Math.floor((h + gap) / (ch + gap)));
    perPage = cols * rows;
    return true;
  };
  const drawGrid = () => {
    endHover();
    measure();
    const cs = sub ? [sub] : catsOf(group);
    list = items.filter((it) => cs.includes(it.cat)).sort(sorter);
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    page = Math.min(Math.max(0, page), pages - 1);
    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
    const pager = q('.iv-pager');
    pager.hidden = pages < 2;
    q('.iv-pn').innerHTML = `<b>${page + 1}</b> / ${pages}`;
    (pager.querySelector('[data-pg="-1"]') as HTMLButtonElement).disabled = page === 0;
    (pager.querySelector('[data-pg="1"]') as HTMLButtonElement).disabled = page >= pages - 1;
    if (!list.length) {
      grid.innerHTML = `<div class="iv-empty"><i class="ic">${GROUPS.find((g) => g.id === group)?.icon ?? IC.all}</i><p>Win matches and open drops to fill your locker</p><button type="button" class="iv-btn" data-go="shop">${IC.shop}<span>Shop</span></button></div>`;
      return;
    }
    if (!list.some((it) => it.key === selKey)) selKey = (list.find((it) => it.eq) ?? list[0]).key;
    const shown = list.slice(page * perPage, page * perPage + perPage);
    grid.innerHTML = shown.map((it, i) => `
      <button type="button" class="iv-card ${it.key === selKey ? 'sel' : ''} ${it.eq ? 'eq' : ''}" data-ik="${esc(it.key)}" data-r="${it.rarity}"${it.cat === 'victory' ? ` data-vic="${esc(it.key.slice(8))}"` : ''} style="--rc:${RARITY_COLOR[it.rarity]};--i:${i}" aria-pressed="${it.key === selKey}" title="${esc(it.name)}">
        <span class="th">${it.thumb()}</span>
        <span class="ft"><small>${it.scope === 'body' ? 'Kart' : it.cat === 'paint' ? 'Paint' : it.rarity}</small><b>${esc(it.name)}</b></span>
        ${it.fresh ? '<em class="new">New</em>' : ''}${it.eq ? `<i class="ok" aria-label="Equipped">${IC.check}</i>` : ''}
      </button>`).join('');
  };

  // ---------------------------------------------------------------- detail panel + live preview
  let stopPreview: (() => void) | null = null;
  let previewFor = '';
  const killPreview = () => {
    stopPreview?.();
    stopPreview = null;
    previewFor = '';
  };
  const fits = (it: Item) =>
    it.scope === 'body' ? 'Kart body · keeps its own paint and parts'
    : it.scope === 'kart' ? `Fits all karts · goes on ${BODIES[s.body]?.name ?? 'your kart'}`
    : it.scope === 'pilot' ? 'Pilot gear · every kart'
    : 'Plays when you win';
  const drawDetail = () => {
    const it = list.find((x) => x.key === selKey);
    det.classList.toggle('none', !it);
    if (!it) {
      killPreview();
      det.innerHTML = '';
      return;
    }
    let box = det.querySelector<HTMLElement>('.iv-pv3');
    let info = det.querySelector<HTMLElement>('.iv-info');
    if (!box || !info) {
      det.innerHTML = '<div class="iv-pv3"></div><div class="iv-info"></div>';
      box = det.querySelector<HTMLElement>('.iv-pv3')!;
      info = det.querySelector<HTMLElement>('.iv-info')!;
    }
    det.style.setProperty('--rc', RARITY_COLOR[it.rarity]);
    info.innerHTML = `
      <span class="iv-rar"><b>${it.scope === 'body' ? 'Kart' : it.rarity}</b><span>${esc(it.kind)}</span></span>
      <b class="iv-name">${esc(it.name)}</b>
      ${it.blurb ? `<p class="iv-blurb">${esc(it.blurb)}</p>` : ''}
      <dl class="iv-facts"><div><dt>Fits</dt><dd>${esc(fits(it))}</dd></div><div><dt>From</dt><dd>${esc(it.source)}</dd></div></dl>
      ${it.eq
        ? `<button type="button" class="iv-eq done" disabled><i>${IC.check}</i><span>Equipped</span></button>`
        : '<button type="button" class="iv-eq" data-equip>Equip</button>'}`;
    const pvKey = `${it.key}|${JSON.stringify(it.preview)}`;
    if (pvKey === previewFor) return;
    // new item (or its look changed): restart the live preview
    killPreview();
    previewFor = pvKey;
    box.innerHTML = '';
    if ('victory' in it.preview) {
      const h = mountVictoryPreview(box, it.preview.victory, it.preview.look, { autoplay: true });
      stopPreview = () => h.dispose();
    } else {
      const cv = document.createElement('canvas');
      box.appendChild(cv);
      const view = spinView(cv, it.preview.look, it.preview.frame, { speed: 0.5 });
      stopPreview = () => view.stop();
    }
  };
  const redrawDetail = drawDetail;

  const select = (key: string) => {
    selKey = key;
    const it = list.find((x) => x.key === key);
    if (it?.fresh) {
      it.fresh = false;
      markSeen([key]);
    }
    grid.querySelectorAll<HTMLElement>('.iv-card').forEach((c) => {
      const on = c.dataset.ik === key;
      c.classList.toggle('sel', on);
      c.setAttribute('aria-pressed', String(on));
      if (on) c.querySelector('.new')?.remove();
    });
    redrawDetail();
  };
  const equip = (key: string) => {
    const it = items.find((x) => x.key === key);
    if (!it || it.eq) return;
    it.equip();
    ctx.commit();
    items = build();
    drawRail();
    drawGrid();
    redrawDetail();
    const b = det.querySelector('.iv-eq');
    b?.classList.add('pop');
  };

  // ---------------------------------------------------------------- events
  host.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const ic = t.closest<HTMLElement>('[data-ic]');
    if (ic) return api.setCat(ic.dataset.ic!);
    const card = t.closest<HTMLElement>('[data-ik]');
    if (card) {
      if (card.dataset.ik === selKey && e.detail >= 2) return equip(selKey);
      return select(card.dataset.ik!);
    }
    if (t.closest('[data-equip]')) return equip(selKey);
    const sb = t.closest<HTMLElement>('[data-sub]');
    if (sb) {
      sub = sb.dataset.sub!;
      page = 0;
      drawTools();
      drawGrid();
      return redrawDetail();
    }
    const so = t.closest<HTMLElement>('[data-sort]');
    if (so) {
      sort = SORTS[(SORTS.findIndex(([id]) => id === sort) + 1) % SORTS.length][0];
      page = 0;
      drawTools();
      return drawGrid();
    }
    const pg = t.closest<HTMLElement>('[data-pg]');
    if (pg) return flip(Number(pg.dataset.pg));
    if (t.closest('[data-go=shop]')) ctx.openShop();
  });
  const flip = (d: number) => {
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    const next = Math.min(pages - 1, Math.max(0, page + d));
    if (next === page) return;
    page = next;
    drawGrid();
    grid.classList.remove('fl-l', 'fl-r');
    void grid.offsetWidth;
    grid.classList.add(d > 0 ? 'fl-r' : 'fl-l');
  };
  // victory cards: hovering plays the animation in the card
  let hoverPv: { card: HTMLElement; h: ReturnType<typeof mountVictoryPreview> } | null = null;
  const endHover = () => {
    if (!hoverPv) return;
    hoverPv.h.dispose();
    hoverPv.card.classList.remove('playing');
    hoverPv = null;
  };
  grid.addEventListener('pointerover', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.iv-card[data-vic]');
    if (!card || hoverPv?.card === card) return;
    endHover();
    const th = card.querySelector<HTMLElement>('.th');
    if (!th) return;
    const box = document.createElement('span');
    box.className = 'iv-vhov';
    th.appendChild(box);
    const h = mountVictoryPreview(box, card.dataset.vic!, lookFromSettings(s), { autoplay: true });
    const dispose = h.dispose.bind(h);
    hoverPv = { card, h: Object.assign(h, { dispose: () => { dispose(); box.remove(); } }) };
    card.classList.add('playing');
  });
  grid.addEventListener('pointerleave', endHover);
  grid.addEventListener('pointerout', (e) => {
    if (hoverPv && !hoverPv.card.contains(e.relatedTarget as Node)) endHover();
  });
  let wheelAt = 0;
  grid.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < 8) return;
    e.preventDefault();
    const now = performance.now();
    if (now - wheelAt < 350) return;
    wheelAt = now;
    flip(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  // re-page when the grid changes size (panel opened, window resized)
  let lastSize = '';
  const ro = new ResizeObserver(() => {
    const k = `${grid.clientWidth}x${grid.clientHeight}`;
    if (k === lastSize || !grid.clientWidth) return;
    lastSize = k;
    const before = perPage;
    measure();
    if (perPage !== before || !grid.children.length) drawGrid();
  });
  ro.observe(grid);

  // stop the live preview while the panel is hidden
  const panel = host.closest<HTMLElement>('.ld-panel') ?? host;
  const mo = new MutationObserver(() => {
    if (panel.hidden || panel.classList.contains('out')) killPreview();
  });
  mo.observe(panel, { attributes: true, attributeFilter: ['hidden', 'class'] });

  const api: InventoryHandle = {
    draw() {
      items = build();
      const prog = collectionProgress();
      countUp(items.length, Math.round((prog.owned / Math.max(1, prog.total)) * 100));
      drawRail();
      drawTools();
      drawGrid();
      killPreview();
      drawDetail();
    },
    setCat(id: string) {
      const g = GROUPS.find((x) => x.id === id) ?? GROUPS.find((x) => x.cats.includes(id));
      if (!g) return;
      const nextSub = g.cats.length > 1 && g.cats.includes(id) ? id : '';
      if (g.id === group && nextSub === sub) return;
      group = g.id;
      sub = nextSub;
      page = 0;
      selKey = '';
      if (!items.length) return;
      drawRail();
      drawTools();
      drawGrid();
      redrawDetail();
    },
    count: () => (items.length ? items : build()).length,
    dispose() {
      endHover();
      killPreview();
      cancelAnimationFrame(countRaf);
      offThumb();
      ro.disconnect();
      mo.disconnect();
    },
  };
  return api;
}
