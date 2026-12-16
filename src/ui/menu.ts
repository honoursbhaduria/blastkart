import '../brand/fonts';
import './ui.css';
import './garage.css';
import { BODY_DESC, BODY_NAMES, DIFFICULTY_NAMES, PAINTS, lookForBody, lookFromSettings, saveSettings, selectBody, type Quality, type Settings } from '../settings';
import { BODIES, DEFAULT_RIM_FOR_BODY, RIM_COLORS, bodyShopIds } from '../game/cosmetics';
import { CATEGORIES, collectionProgress, findCatalogItem, getProfile, itemKey, onProfileChange, owns, priceOf, type Category, type CategoryDef } from './profile';
import { onThumbReady, requestThumb, thumbKey } from './thumbs3d';
import { BODY_SPECS } from '../game/kart';
import { KartPreview } from './preview';
import { el, esc, stopKeys } from './dom';
import { renderLanding } from './landing';
import { UI_ICONS } from './icons';
import { itemThumb, openCollection, paintName, renderPaintPicker, setCollectionContext } from './collection';
import { installTooltips } from './hover';

export type PlayMode = 'solo' | 'online';
export type MenuScreen = 'main' | 'garage' | 'settings';

export interface MainMenuOptions {
  settings: Settings;
  onPlay(mode: PlayMode, s: Settings): void;
  /** Create a private online room. Falls back to onPlay('online') if omitted. */
  onCreateRoom?(s: Settings): Promise<string | null> | void;
  /** Join a private room by code. Falls back to onPlay('online') if omitted. */
  onJoinRoom?(code: string, s: Settings): Promise<string | null> | void;
  /** Screen to open first (default 'main'). */
  screen?: MenuScreen;
  /** Mount point (default #ui). */
  root?: HTMLElement;
}

export interface MainMenuHandle {
  show(screen: MenuScreen): void;
  destroy(): void;
}

/** Number of selectable chassis (follows BODY_SPECS, so new bodies appear automatically). */
const bodyCount = () => BODY_SPECS.length;
/** Shop kart bodies (bodies/catalog.ts) and imported karts stay locked until one of their 'kart:<id>' items is bought. */
const bodyLocked = (i: number) => {
  const ids = bodyShopIds(i);
  return ids.length > 0 && !ids.some((id) => owns(itemKey('kart', id)));
};
const bodyName = (i: number) => BODY_NAMES[i] ?? `BODY ${i + 1}`;
const bodyDesc = (i: number) => BODY_DESC[i] ?? '';

/** Garage stat bars: the numbers that differ between bodies (armour is 100 HP on all of them). */
const GX_STATS: { k: string; tip: string; get: (i: number) => number; fmt: (v: number) => string; better: boolean | null }[] = [
  { k: 'Speed', tip: 'Top speed, m/s', get: (i) => BODY_SPECS[i].maxSpeed, fmt: (v) => v.toFixed(1), better: true },
  { k: 'Accel', tip: 'Acceleration, m/s²', get: (i) => BODY_SPECS[i].accel, fmt: (v) => v.toFixed(1), better: true },
  { k: 'Handling', tip: 'Turn rate, rad/s', get: (i) => BODY_SPECS[i].turn, fmt: (v) => v.toFixed(2), better: true },
  { k: 'Weight', tip: 'Mass. Heavier wins kart-to-kart bumps, lighter is nimbler', get: (i) => BODY_SPECS[i].mass, fmt: (v) => v.toFixed(2), better: null },
];

/** Garage tab icons (24px, solid, slanted like the rest of the UI set). */
const gxIco = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>`;
const GX_ICONS = {
  paint: gxIco('M12 2c3.2 4.4 6.5 8.6 6.5 12.4A6.5 6.5 0 0 1 5.5 14.4C5.5 10.6 8.8 6.4 12 2zm-2.6 12.2a2.6 2.6 0 0 0 2.6 2.6v2a4.6 4.6 0 0 1-4.6-4.6z'),
  finish: gxIco('M12 1.5 14.6 9.4 22.5 12l-7.9 2.6L12 22.5l-2.6-7.9L1.5 12l7.9-2.6z'),
  livery: gxIco('M6 3h5L5 21H0zM14 3h5l-6 18H8zM22 3h2v4.5L19.5 21H16z'),
  wheel: gxIco('M12 1.5a10.5 10.5 0 1 1 0 21 10.5 10.5 0 0 1 0-21zm0 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm-1.5 2.6h3v2.4l2-1.2 1.5 2.6-2 1.1 2 1.1-1.5 2.6-2-1.2v2.4h-3v-2.4l-2 1.2L7 13.6l2-1.1-2-1.1 1.5-2.6 2 1.2z'),
  parts: gxIco('M2 5h20l-1.5 4H14v3.5h2.5V21h-3v-5.5h-3V21h-3v-8.5H10V9H3.5z'),
  trail: gxIco('M15 5h7l-4 7 4 7h-7l-4-7zM2 9.5h8l-1.2 2.5H1zM3 14h6.6l1.2 2.5H2z'),
  driver: gxIco('M3 14.5C3 7.6 7 3 13 3c5.4 0 9 3.6 9 8.6V18l-2.2 3H5.4L3 18z M11.5 8.5H21v5h-9.5z'),
  number: gxIco('M8.5 2h3.2l-1 5h4l1-5h3.2l-1 5H22l-.6 3h-4l-.8 4H20l-.6 3h-3.4l-1 5H11.8l1-5h-4l-1 5H4.6l1-5H2l.6-3h3.6l.8-4H3.6l.6-3h3.4zm1.6 8-.8 4h4l.8-4z'),
  lock: gxIco('M6 10V7.5a6 6 0 0 1 12 0V10h1.5a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19.5 22h-15A1.5 1.5 0 0 1 3 20.5v-9A1.5 1.5 0 0 1 4.5 10zm3 0h6V7.5a3 3 0 0 0-6 0z'),
};

/** Last garage tab / sub-tab / page, so re-opening the garage lands where the player left it. */
const gxMemory: { tab: string; sub: Record<string, string>; page: Record<string, number> } = { tab: 'paint', sub: {}, page: {} };

/** Title screen + garage + settings. Returns a handle; call destroy() when leaving the menu. */
export function showMainMenu(opts: MainMenuOptions): MainMenuHandle {
  const root = opts.root ?? document.getElementById('ui')!;
  const s = opts.settings;
  installTooltips();
  if (!BODY_SPECS[s.body]) selectBody(s, 0);
  const look = () => lookFromSettings(s);

  const layer = el('div', 'bk-layer bk-menu');
  layer.innerHTML = `<div class="ld-bg"><div class="ld-flare"></div></div><div class="bk-stripe"></div><div class="bk-preview"></div><div class="bk-content"></div>`;
  root.appendChild(layer);
  stopKeys(layer);
  const content = layer.querySelector('.bk-content') as HTMLElement;
  const previewHost = layer.querySelector('.bk-preview') as HTMLElement;
  const preview = new KartPreview(previewHost, look());
  let refreshGarage: (() => void) | null = null;
  setCollectionContext({
    settings: s,
    onLookChange: () => {
      preview.setLook(look());
      refreshGarage?.();
    },
  });

  const save = () => {
    saveSettings(s);
    preview.setLook(look());
  };

  let cleanupLanding: (() => void) | null = null;
  function show(screen: MenuScreen) {
    cleanupLanding?.();
    cleanupLanding = null;
    content.innerHTML = '';
    refreshGarage = null;
    layer.classList.toggle('landing', screen === 'main');
    layer.classList.toggle('bk-subpage', screen !== 'main');
    preview.setStage(screen === 'main' ? 'showcase' : 'plinth');
    if (screen === 'main') renderMain();
    else if (screen === 'garage') renderGarage();
    else renderSettings();
  }

  // ---------------------------------------------------------------- main
  function renderMain() {
    previewHost.style.display = '';
    cleanupLanding = renderLanding(content, {
      settings: s,
      onPlay: (mode) => opts.onPlay(mode, s),
      onCreateRoom: () => (opts.onCreateRoom ? opts.onCreateRoom(s) : opts.onPlay('online', s)),
      onJoinRoom: (code) => (opts.onJoinRoom ? opts.onJoinRoom(code, s) : opts.onPlay('online', s)),
      openGarage: () => show('garage'),
      openSettings: () => show('settings'),
      onLookChange: () => preview.setLook(look()),
    });
  }

  function pageShell(title: string, accent: string) {
    const page = el('div', 'bk-page');
    page.innerHTML = `
      <div class="bk-page-head"><button class="bk-back" data-tip="Back (Esc)" aria-label="Back">${UI_ICONS.back}</button><div><div class="bk-label">Lobby<i>/</i><b>${title}</b></div><div class="bk-page-title">${title}${accent ? ` <span>${accent}</span>` : ''}</div></div></div>
      <div class="bk-page-body"></div>
      <div class="bk-page-foot"><button class="bk-btn" data-f="back"><span>Back</span></button><button class="bk-btn primary" data-f="play"><span>Race solo</span>${UI_ICONS.next.replace('<svg', '<svg width="18" height="18"')}</button></div>`;
    content.appendChild(page);
    const back = () => {
      saveSettings(s);
      show('main');
    };
    page.querySelector('.bk-back')!.addEventListener('click', back);
    page.querySelector('[data-f=back]')!.addEventListener('click', back);
    page.querySelector('[data-f=play]')!.addEventListener('click', () => {
      saveSettings(s);
      opts.onPlay('solo', s);
    });
    return page.querySelector('.bk-page-body') as HTMLElement;
  }

  function section(body: HTMLElement, label: string, value = '') {
    const sec = el('div', 'bk-section bk-glass');
    sec.innerHTML = `<div class="bk-label"><span>${label}</span><b>${value}</b></div>`;
    body.appendChild(sec);
    return sec;
  }

  // ---------------------------------------------------------------- garage
  // No-scroll layout: body rail (left) · kart on the turntable (centre) · tabbed customise panel (right) · one bottom bar.
  // Kart fields (paint, finish, livery, rims, parts, trail) are saved per chassis; pilot gear + number are global.
  function renderGarage() {
    previewHost.style.display = '';
    layer.classList.add('gx-on');
    const unsubs: (() => void)[] = [];
    const gx = el('div', 'bk-gx');
    gx.innerHTML = `
      <div class="gx-head"><div class="bk-label">Lobby<i>/</i><b>Garage</b></div><h1>Garage</h1></div>
      <aside class="gx-rail"><div class="gx-bodies" role="listbox" aria-label="Kart body"></div><div class="gx-stats"></div></aside>
      <div class="gx-stage"><span class="gx-hint">Drag to rotate</span></div>
      <section class="gx-panel"><nav class="gx-tabs" role="tablist"></nav><div class="gx-sub" role="tablist"></div><div class="gx-pane"></div><div class="gx-pager"></div></section>
      <footer class="gx-bar">
        <button class="gx-back" data-f="back" data-tip="Back to lobby (Esc)">${UI_ICONS.back}<span>Back</span></button>
        <div class="gx-kart"><b></b><span></span></div>
        <div class="gx-state"></div>
        <button class="bk-btn gx-sec" data-f="coll"><span>Collection</span><em></em></button>
        <button class="bk-btn primary gx-go" data-f="done"><span>Done</span></button>
      </footer>`;
    content.appendChild(gx);
    const q = <T extends HTMLElement = HTMLElement>(sel: string) => gx.querySelector(sel) as T;
    const bodiesEl = q('.gx-bodies');
    const statsEl = q('.gx-stats');
    const tabsEl = q('.gx-tabs');
    const subEl = q('.gx-sub');
    const pane = q('.gx-pane');
    const pager = q('.gx-pager');
    const stateEl = q('.gx-state');
    const goBtn = q<HTMLButtonElement>('.gx-go');

    // ---------- tabs
    type Tab = 'paint' | 'finish' | 'livery' | 'wheels' | 'parts' | 'driver' | 'trail' | 'number';
    type Sub = { id: string; label: string; cat?: Category };
    const TABS: { id: Tab; label: string; icon: string; subs?: Sub[]; cat?: Category }[] = [
      { id: 'paint', label: 'Paint', icon: GX_ICONS.paint },
      { id: 'finish', label: 'Finish', icon: GX_ICONS.finish, cat: 'finish' },
      { id: 'livery', label: 'Livery', icon: GX_ICONS.livery, cat: 'livery' },
      { id: 'wheels', label: 'Wheels', icon: GX_ICONS.wheel, subs: [{ id: 'rim', label: 'Rims', cat: 'rim' }, { id: 'rimcolor', label: 'Rim colour' }] },
      { id: 'parts', label: 'Parts', icon: GX_ICONS.parts, subs: [{ id: 'wing', label: 'Wing', cat: 'wing' }, { id: 'nose', label: 'Nose', cat: 'nose' }, { id: 'exhaust', label: 'Exhaust', cat: 'exhaust' }] },
      { id: 'trail', label: 'Trail', icon: GX_ICONS.trail, cat: 'trail' },
      { id: 'driver', label: 'Driver', icon: GX_ICONS.driver, subs: [{ id: 'helmet', label: 'Helmet', cat: 'helmet' }, { id: 'shell', label: 'Shell', cat: 'shell' }, { id: 'visor', label: 'Visor', cat: 'visor' }, { id: 'suit', label: 'Suit', cat: 'suit' }] },
      { id: 'number', label: 'Number', icon: GX_ICONS.number },
    ];
    let tab: Tab = gxMemory.tab as Tab;
    if (!TABS.some((t) => t.id === tab)) tab = 'paint';
    const subOf: Record<string, string> = gxMemory.sub;
    const pageOf: Record<string, number> = gxMemory.page;
    let tryKey: string | null = null; // a locked item being tried on (never saved)
    let hoverBody: number | null = null;
    let cleanupPaint: (() => void) | null = null;

    const catDef = (c: Category) => CATEGORIES.find((x) => x.id === c)!;
    const equippedId = (c: CategoryDef) => {
      const v = s[c.field];
      if (c.id === 'rim' && !v) return DEFAULT_RIM_FOR_BODY[s.body] ?? c.items[0].id;
      return (v as string) || c.items[0].id;
    };
    const tabDef = () => TABS.find((t) => t.id === tab)!;
    const curSub = () => {
      const t = tabDef();
      if (!t.subs) return null;
      return t.subs.find((x) => x.id === subOf[t.id]) ?? t.subs[0];
    };
    /** category shown in the pane right now (null for paint / rim colour / number) */
    const curCat = (): Category | null => tabDef().cat ?? curSub()?.cat ?? null;

    const previewLook = () => {
      const lk = look();
      if (tryKey) {
        const hit = findCatalogItem(tryKey);
        if (hit) (lk as unknown as Record<string, string>)[hit.cat.field] = hit.item.id;
      }
      return lk;
    };
    const syncPreview = () => preview.setLook(previewLook());
    const commit = () => {
      saveSettings(s);
      syncPreview();
    };

    // ---------- body rail (real renders of each body in its own saved look)
    const pendingThumb = new Map<string, number>();
    unsubs.push(
      onThumbReady((tk, url) => {
        const i = pendingThumb.get(tk);
        if (i === undefined) return;
        pendingThumb.delete(tk);
        const ph = bodiesEl.querySelector(`[data-b="${i}"] .shot`);
        if (ph) ph.innerHTML = `<img src="${url}" alt="" draggable="false">`;
      }),
    );
    const drawBodies = () => {
      pendingThumb.clear();
      bodiesEl.innerHTML = Array.from({ length: bodyCount() }, (_, i) => {
        const lk = lookForBody(s, i);
        const tk = thumbKey(`garage-body:${i}`, lk, 'kart');
        const url = requestThumb(tk, lk, 'kart');
        if (!url) pendingThumb.set(tk, i);
        return `<button class="gx-body ${i === s.body ? 'on' : ''}" role="option" data-b="${i}" aria-selected="${i === s.body}" data-tip="${esc(bodyDesc(i))}" data-tip-h="${esc(bodyName(i))}">
          <span class="shot">${url ? `<img src="${url}" alt="" draggable="false">` : '<i class="ph"></i>'}</span><span class="nm">${bodyName(i)}</span>${bodyLocked(i) ? '<span class="gx-lock" style="font-size:10px;letter-spacing:.08em;opacity:.7" aria-label="Locked: buy in the shop">LOCKED</span>' : ''}</button>`;
      }).join('');
      bodiesEl.querySelectorAll<HTMLButtonElement>('[data-b]').forEach((b) => {
        const i = Number(b.dataset.b);
        b.addEventListener('click', () => {
          if (i === s.body) return;
          // imported kart models are bought in the collection (category 'kart'); equipping there selects the body
          if (bodyLocked(i)) {
            openCollection(root, 'kart').closed.then(() => drawAll());
            return;
          }
          selectBody(s, i);
          tryKey = null;
          commit();
          drawAll();
        });
        b.addEventListener('pointerenter', () => {
          hoverBody = i;
          drawStats();
        });
        b.addEventListener('pointerleave', () => {
          if (hoverBody === i) hoverBody = null;
          drawStats();
        });
        b.addEventListener('focus', () => {
          hoverBody = i;
          drawStats();
        });
        b.addEventListener('blur', () => {
          hoverBody = null;
          drawStats();
        });
      });
    };

    // ---------- stats: four bars, % delta vs the equipped body while hovering another one
    const drawStats = () => {
      const b = hoverBody ?? s.body;
      const cmp = hoverBody !== null && hoverBody !== s.body;
      statsEl.innerHTML =
        `<div class="hd"><span>${cmp ? `${bodyName(b)} vs ${bodyName(s.body)}` : 'Stats'}</span></div>` +
        GX_STATS.map((r) => {
          const all = BODY_SPECS.map((_, i) => r.get(i));
          const lo = Math.min(...all);
          const hi = Math.max(...all);
          const v = r.get(b);
          const pct = hi > lo ? 28 + ((v - lo) / (hi - lo)) * 72 : 100;
          const base = r.get(s.body);
          const basePct = hi > lo ? 28 + ((base - lo) / (hi - lo)) * 72 : 100;
          let delta = '';
          if (cmp) {
            const d = Math.round(((v - base) / base) * 100);
            const cls = d === 0 || r.better === null ? 'z' : (r.better ? d > 0 : d < 0) ? 'up' : 'dn';
            delta = `<em class="${cls}">${d === 0 ? '=' : `${d > 0 ? '+' : '−'}${Math.abs(d)}%`}</em>`;
          }
          return `<div class="row" data-tip="${esc(r.tip)}"><span class="k">${r.k}</span><i style="--v:${pct.toFixed(0)}%;--b:${basePct.toFixed(0)}%" class="${cmp ? 'cmp' : ''}"></i>${delta || `<b>${r.fmt(v)}</b>`}</div>`;
        }).join('') +
        `<p class="ft">Armour 100 HP on every kart</p>`;
    };

    // ---------- tabs + sub tabs
    const drawTabs = () => {
      tabsEl.innerHTML = TABS.map(
        (t) => `<button role="tab" data-t="${t.id}" class="${t.id === tab ? 'on' : ''}" aria-selected="${t.id === tab}">${t.icon}<span>${t.label}</span></button>`,
      ).join('');
      tabsEl.querySelectorAll<HTMLButtonElement>('[data-t]').forEach((b) =>
        b.addEventListener('click', () => {
          if (b.dataset.t === tab) return;
          tab = b.dataset.t as Tab;
          gxMemory.tab = tab;
          clearTry();
          drawTabs();
          drawPane();
        }),
      );
      const t = tabDef();
      subEl.hidden = !t.subs;
      if (t.subs) {
        const cur = curSub()!;
        subEl.innerHTML = t.subs.map((x) => `<button role="tab" data-s="${x.id}" class="${x.id === cur.id ? 'on' : ''}" aria-selected="${x.id === cur.id}">${x.label}</button>`).join('');
        subEl.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((b) =>
          b.addEventListener('click', () => {
            subOf[t.id] = b.dataset.s!;
            clearTry();
            drawTabs();
            drawPane();
          }),
        );
      } else subEl.innerHTML = '';
    };

    const clearTry = () => {
      if (!tryKey) return;
      tryKey = null;
      syncPreview();
      drawBar();
    };

    // ---------- pane
    const pagerBtns = (page: number, pages: number, onGo: (p: number) => void) => {
      pager.classList.toggle('idle', pages <= 1);
      if (pages <= 1) {
        pager.innerHTML = '';
        return;
      }
      pager.innerHTML = `<button data-p="-1" aria-label="Previous page" ${page <= 0 ? 'disabled' : ''}>${UI_ICONS.back}</button><span><b>${page + 1}</b> / ${pages}</span><button data-p="1" aria-label="Next page" ${page >= pages - 1 ? 'disabled' : ''}>${UI_ICONS.next}</button>`;
      pager.querySelectorAll<HTMLButtonElement>('[data-p]').forEach((b) => b.addEventListener('click', () => onGo(page + Number(b.dataset.p))));
    };

    const drawItems = (cat: CategoryDef) => {
      const items = cat.items;
      // fit a whole number of rows into the pane: never a scroll bar, page with the arrows instead
      const w = pane.clientWidth || 360;
      const h = pane.clientHeight || 400;
      const cols = w >= 420 ? 3 : w >= 250 ? 2 : 1;
      const gap = 8;
      const tileW = (w - gap * (cols - 1)) / cols;
      const minH = Math.max(92, Math.min(150, tileW * 0.62 + 30));
      let rows = Math.max(1, Math.floor((h + gap) / (minH + gap)));
      let per = cols * rows;
      if (items.length <= per) {
        // everything fits: let the pager collapse and use only the rows we need
        rows = Math.ceil(items.length / cols);
        per = items.length;
      }
      const pages = Math.max(1, Math.ceil(items.length / per));
      const pkey = cat.id;
      let page = Math.min(pages - 1, Math.max(0, pageOf[pkey] ?? -1));
      if (pageOf[pkey] === undefined) {
        // open on the page holding the equipped item
        const at = items.findIndex((x) => x.id === equippedId(cat));
        page = Math.max(0, Math.floor(Math.max(0, at) / per));
      }
      pageOf[pkey] = page;
      const eq = equippedId(cat);
      const slice = items.slice(page * per, page * per + per);
      const g = el('div', 'gx-items');
      g.style.setProperty('--cols', String(cols));
      g.style.setProperty('--rows', String(Math.max(rows, Math.ceil(slice.length / cols))));
      g.style.setProperty('--tile-max', `${Math.round(minH * 1.5)}px`);
      g.innerHTML = slice
        .map((it, i) => {
          const key = itemKey(cat.id, it.id);
          const own = owns(key);
          const on = tryKey ? tryKey === key : eq === it.id;
          return `<button class="gx-item r-${it.rarity} ${on ? 'on' : ''} ${own ? '' : 'locked'}" data-k="${key}" style="--i:${i}" aria-pressed="${on}" data-tip="${esc(own ? it.name : `${it.name} · locked`)}">
            <span class="th">${itemThumb(key)}</span>
            <span class="nm">${esc(it.name)}</span>
            ${own ? '' : `<span class="lk">${GX_ICONS.lock}<b>${priceOf(key).toLocaleString('en-US')}</b></span>`}
          </button>`;
        })
        .join('');
      pane.appendChild(g);
      g.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) =>
        b.addEventListener('click', () => {
          const key = b.dataset.k!;
          const hit = findCatalogItem(key)!;
          if (owns(key)) {
            tryKey = null;
            (s as unknown as Record<string, string>)[hit.cat.field] = hit.item.id;
            commit();
            window.dispatchEvent(new CustomEvent('bka:look', { detail: look() }));
            drawBodies();
          } else {
            tryKey = tryKey === key ? null : key;
            syncPreview();
          }
          drawPane();
          drawBar();
        }),
      );
      pagerBtns(page, pages, (p) => {
        pageOf[pkey] = p;
        drawPane();
      });
    };

    const drawRimColors = () => {
      const cur = s.rimColor;
      const sw = (id: string, color: string, name: string, metal: boolean) =>
        `<button class="gx-sw ${metal ? 'metal' : ''} ${cur === id ? 'on' : ''}" data-rc="${id}" style="--c:${color}" aria-label="${esc(name)}" aria-pressed="${cur === id}" data-tip="${esc(name)}"></button>`;
      const curName = cur ? (RIM_COLORS.find((c) => c.id === cur)?.name ?? paintName(cur)) : 'Stock';
      pane.insertAdjacentHTML(
        'beforeend',
        `<div class="gx-rimc">
          <div class="gx-cap"><span>Metal</span><b>${esc(curName)}</b></div>
          <div class="gx-sws">${sw('', '#8e959e', 'Stock', true)}${RIM_COLORS.map((c) => sw(c.id, c.color, c.name, true)).join('')}</div>
          <div class="gx-cap"><span>Paint</span></div>
          <div class="gx-sws">${PAINTS.map((p) => sw(p, p, paintName(p), false)).join('')}</div>
        </div>`,
      );
      pane.querySelectorAll<HTMLButtonElement>('[data-rc]').forEach((b) =>
        b.addEventListener('click', () => {
          s.rimColor = b.dataset.rc ?? '';
          commit();
          drawBodies();
          drawPane();
        }),
      );
    };

    const drawNumber = () => {
      pane.insertAdjacentHTML(
        'beforeend',
        `<div class="gx-numtab">
          <label class="gx-field"><span>Race number</span>
            <div class="gx-step"><button data-n="-1" aria-label="Number down">&minus;</button><input class="gx-num" type="text" inputmode="numeric" maxlength="2" spellcheck="false" aria-label="Race number, 0 to 99" value="${s.number}"/><button data-n="1" aria-label="Number up">+</button></div>
          </label>
          <p class="gx-help">0 to 99. Shown on your kart.</p>
          <label class="gx-field"><span>Pilot name</span><input class="bk-input gx-name" type="text" maxlength="14" spellcheck="false" placeholder="Pilot name" value="${esc(s.name)}"/></label>
        </div>`,
      );
      const inp = pane.querySelector('.gx-num') as HTMLInputElement;
      let numTimer = 0;
      const setNum = (n: number, writeBack = true) => {
        n = Math.max(0, Math.min(99, Math.round(n)));
        s.number = n;
        if (writeBack) inp.value = String(n);
        inp.classList.remove('bad');
        clearTimeout(numTimer);
        numTimer = window.setTimeout(commit, 120); // rebuilds the kart mesh, so debounce typing
      };
      pane.querySelectorAll<HTMLButtonElement>('[data-n]').forEach((b) =>
        b.addEventListener('click', () => setNum((s.number + Number(b.dataset.n) + 100) % 100)),
      );
      inp.addEventListener('input', () => {
        const raw = inp.value.replace(/\D/g, '').slice(0, 2);
        if (raw !== inp.value) inp.value = raw;
        if (raw === '') inp.classList.add('bad');
        else setNum(Number(raw), false);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setNum((s.number + (e.key === 'ArrowUp' ? 1 : -1) + 100) % 100);
        }
      });
      inp.addEventListener('blur', () => (inp.value = String(s.number)));
      const nm = pane.querySelector('.gx-name') as HTMLInputElement;
      nm.addEventListener('input', () => {
        s.name = nm.value.replace(/[<>]/g, '').slice(0, 14);
        saveSettings(s);
      });
    };

    const drawPane = () => {
      cleanupPaint?.();
      cleanupPaint = null;
      pane.innerHTML = '';
      pane.dataset.tab = tab;
      const sub = curSub();
      // item grids keep a fixed pager row (so the grid can be measured); other tabs give that row back
      pager.innerHTML = '';
      pager.classList.add('idle');
      pager.hidden = !curCat();
      if (tab === 'paint') {
        cleanupPaint = renderPaintPicker(pane, {
          compact: true,
          onChange: () => {
            saveSettings(s);
            drawBodies();
          },
        });
      } else if (tab === 'number') drawNumber();
      else if (sub?.id === 'rimcolor') drawRimColors();
      else {
        const c = curCat();
        if (c) drawItems(catDef(c));
      }
    };

    // ---------- bottom bar
    const drawBar = () => {
      q('.gx-kart b').textContent = bodyName(s.body);
      q('.gx-kart span').textContent = bodyDesc(s.body);
      const pr = collectionProgress();
      q('[data-f=coll] em').textContent = `${pr.owned}/${pr.total}`;
      const hit = tryKey ? findCatalogItem(tryKey) : null;
      if (hit && tryKey) {
        const price = priceOf(tryKey);
        const coins = getProfile().coins;
        stateEl.innerHTML = `<span class="lk">${GX_ICONS.lock}Locked</span><b>${esc(hit.item.name)}</b><span class="pr">${UI_ICONS.coin}${price.toLocaleString('en-US')}</span>${coins < price ? `<small>Need ${(price - coins).toLocaleString('en-US')}</small>` : ''}`;
        goBtn.querySelector('span')!.textContent = 'Unlock';
        goBtn.dataset.mode = 'unlock';
      } else {
        stateEl.innerHTML = '';
        goBtn.querySelector('span')!.textContent = 'Done';
        goBtn.dataset.mode = 'done';
      }
    };

    const drawAll = () => {
      drawBodies();
      drawStats();
      drawTabs();
      drawPane();
      drawBar();
    };

    const back = () => {
      saveSettings(s);
      show('main');
    };
    q('[data-f=back]').addEventListener('click', back);
    goBtn.addEventListener('click', () => {
      if (goBtn.dataset.mode === 'unlock' && tryKey) {
        const hit = findCatalogItem(tryKey);
        const k = tryKey;
        if (!hit) return;
        tryKey = null;
        openCollection(root, hit.cat.id).closed.then(() => {
          if (!content.contains(gx)) return;
          void k;
          syncPreview();
          drawAll();
        });
        return;
      }
      back();
    });
    q('[data-f=coll]').addEventListener('click', () =>
      openCollection(root, curCat() ?? 'livery').closed.then(() => {
        if (!content.contains(gx)) return;
        syncPreview();
        drawAll();
      }),
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.cx-pop')) return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT') return (t as HTMLInputElement).blur();
      back();
    };
    window.addEventListener('keydown', onKey);
    unsubs.push(() => window.removeEventListener('keydown', onKey));

    // re-fit the item grid when the panel changes size (window resize, zoom)
    let lastW = 0;
    let lastH = 0;
    const ro = new ResizeObserver(() => {
      const w = pane.clientWidth;
      const h = pane.clientHeight;
      if (Math.abs(w - lastW) < 2 && Math.abs(h - lastH) < 2) return;
      lastW = w;
      lastH = h;
      if (curCat()) drawPane();
    });
    ro.observe(pane);
    unsubs.push(() => ro.disconnect());
    unsubs.push(onProfileChange(() => content.contains(gx) && drawBar()));

    drawAll();
    syncPreview();
    refreshGarage = () => {
      drawBodies();
      if (tab !== 'paint') drawPane();
      drawBar();
    };
    const prevCleanup = cleanupLanding;
    cleanupLanding = () => {
      prevCleanup?.();
      cleanupPaint?.();
      unsubs.forEach((u) => u());
      layer.classList.remove('gx-on');
      if (tryKey) {
        tryKey = null;
        preview.setLook(look());
      }
    };
  }

  // ---------------------------------------------------------------- settings
  function renderSettings() {
    previewHost.style.display = 'none';
    const body = pageShell('Settings', '');

    const seg = <T,>(label: string, items: [T, string][], get: () => T, set: (v: T) => void, into?: HTMLElement) => {
      const sec = into ?? section(body, label);
      const box = el('div', 'bk-seg');
      if (into) {
        const row = el('div', 'bk-slider bk-segrow', `<span>${label}</span>`);
        row.appendChild(box);
        sec.appendChild(row);
      } else sec.appendChild(box);
      const draw = () => {
        box.innerHTML = items.map(([v, n], i) => `<button data-i="${i}" class="${v === get() ? 'on' : ''}"><span>${n}</span></button>`).join('');
        box.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
          b.addEventListener('click', () => {
            set(items[Number(b.dataset.i)][0]);
            saveSettings(s);
            draw();
          }),
        );
      };
      draw();
    };
    seg<Quality>('Graphics quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], () => s.quality, (v) => (s.quality = v));

    const audio = section(body, 'Audio');
    const slider = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, fmt: (v: number) => string) => {
      const row = el('label', 'bk-slider');
      row.innerHTML = `<span>${label}</span><input type="range" class="bk-range" min="${min}" max="${max}" step="${step}"/><output></output>`;
      const inp = row.querySelector('input')!;
      const out = row.querySelector('output')!;
      inp.value = String(get());
      const paint = () => {
        const v = Number(inp.value);
        out.textContent = fmt(v);
        inp.style.setProperty('--p', `${((v - min) / (max - min)) * 100}%`);
      };
      inp.addEventListener('input', () => {
        set(Number(inp.value));
        paint();
        saveSettings(s);
      });
      paint();
      return row;
    };
    const pct = (v: number) => `${Math.round(v * 100)}`;
    audio.append(
      slider('Master', () => s.master, (v) => (s.master = v), 0, 1, 0.01, pct),
      slider('Music', () => s.music, (v) => (s.music = v), 0, 1, 0.01, pct),
      slider('Effects', () => s.sfx, (v) => (s.sfx = v), 0, 1, 0.01, pct),
    );

    const match = section(body, 'Solo match');
    match.append(slider('Bots', () => s.bots, (v) => (s.bots = v), 1, 11, 1, (v) => String(v)));
    seg<0 | 1 | 2>('Skill', DIFFICULTY_NAMES.map((n, i) => [i as 0 | 1 | 2, n]), () => s.difficulty, (v) => (s.difficulty = v), match);
    seg<number>('Length', [[120, '2 min'], [180, '3 min'], [300, '5 min']], () => s.duration, (v) => (s.duration = v), match);

    const side = el('div', 'bk-settings-side bk-section bk-glass');
    side.innerHTML = `<div class="bk-label"><span>Controls</span><b>Keyboard</b></div>
      <div class="bk-controls">
        <span class="bk-key">W A S D</span><span>Drive</span>
        <span class="bk-key">SHIFT</span><span data-tip="Hold to drift, release on green for a boost">Drift</span>
        <span class="bk-key">SPACE</span><span>Fire</span>
        <span class="bk-key">M</span><span>Map</span>
        <span class="bk-key">ESC</span><span>Pause</span>
      </div>`;
    content.appendChild(side);
  }

  show(opts.screen ?? 'main');

  return {
    show,
    destroy() {
      cleanupLanding?.();
      setCollectionContext(null);
      preview.destroy();
      layer.remove();
    },
  };
}
