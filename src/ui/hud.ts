import '../brand/fonts';
import { isTouchDevice, mountTouch, unmountTouch } from './touch';
import './ui.css';
import './hud.css';
import * as THREE from 'three';
import type { Kart } from '../game/kart';
import { ICONS, ITEMS } from '../game/items';
import { el, esc, fmtTime, kartColor } from './dom';
import { DeathCam, KoMedal, type DeathCause } from './deathcam';
import { skullGlyph } from './skull';
import { Minimap, type RunnerLike } from './minimap';
import { callout, holdCallouts, NOTIFY_ICONS, type CalloutTone, type CalloutOpts } from './notify';
import { X_ICONS } from './icons-extra';
import type { Arena } from '../game/arena';
/** in-match callout icons (time warnings, lead changes) */
const CLOCK = X_ICONS.clock;
const LEAD = NOTIFY_ICONS.level;

/** Gauge sweep as a fraction of the full circle (270 deg, open at the bottom). */
const ARC = 75;
const ARC_TICKS = 16;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const arcTicks = () => {
  const step = ARC / (ARC_TICKS - 1);
  const parts: string[] = [];
  for (let i = 0; i < ARC_TICKS - 1; i++) parts.push('0.5', (step - 0.5).toFixed(3));
  parts.push('0.5', String(100 - ARC));
  return parts.join(' ');
};

interface DmgAgg {
  hits: number;
  dmg: number;
  items: string[];
}

/** Options for Hud.showDeath(). Anything omitted is filled from what the HUD has seen. */
export interface DeathOpts {
  /** killer kart id (null/undefined or the player's own id = wrecked by the arena / self) */
  killerId?: number | null;
  /** fallback when the id is unknown (e.g. online) */
  killerName?: string;
  /** killing weapon: ItemId or 'wall' */
  item?: string | null;
  /** respawn delay in seconds; 0 = no respawn this round (default 3) */
  respawnIn?: number;
  /** how it happened (default: 'kill' with a killer, else 'arena') */
  cause?: DeathCause;
  /** elimination modes: finishing place */
  place?: { n: number; of: number };
  /** the player's team colour (css) in team modes */
  teamColor?: string | null;
  /** screen side the fatal shot came from (-1 left, 1 right, 0 unknown) */
  side?: number;
  /** the killer's KO streak this life (skull pips on the killer card) */
  killerStreak?: number;
}

interface Tag {
  el: HTMLElement;
  fill: HTMLElement;
  name: HTMLElement;
  seen: boolean;
}

/** In-match heads-up display. Call update() every frame. */
export class Hud {
  readonly el: HTMLElement;
  private timerEl: HTMLElement;
  private timerT: HTMLElement;
  private boardEl: HTMLElement;
  private boardList: HTMLElement;
  private posNum: HTMLElement;
  private posOf: HTMLElement;
  private rowEls = new Map<Kart, HTMLElement>();
  private feedEl: HTMLElement;
  private mini: HTMLCanvasElement;
  private minimap = new Minimap();
  private bigEl: HTMLElement;
  private bigCv: HTMLCanvasElement;
  private bigOpen = false;
  private onKey = (e: KeyboardEvent) => this.handleKey(e);
  private itemEl: HTMLElement;
  private hpEl: HTMLElement;
  private hpFill: HTMLElement;
  private hpGhost: HTMLElement;
  private hpVal: HTMLElement;
  private speedEl: HTMLElement;
  private kmhEl: HTMLElement;
  private arcFill: SVGCircleElement;
  private driftEl: HTMLElement;
  private driftFill: HTMLElement;
  private driftLb: HTMLElement;
  /** name -> livery colour, refreshed each frame so the kill feed can colour names. */
  private colors = new Map<string, string>();
  private toastsEl: HTMLElement;
  private respawnEl: HTMLElement;
  private respawnN: HTMLElement;
  private respawnBar: HTMLElement;
  private death: DeathCam;
  private ko: KoMedal;
  private deathKiller: Kart | null = null;
  /** seconds alive this life, and the player's KO count when it began (death recap line) */
  private lifeT = 0;
  private lifeKills0 = 0;
  private spawnSh: HTMLElement | null = null;
  private spawnShBar: HTMLElement | null = null;
  private spawnShMax = 0;
  /** team / role colour for a kart (team modes); the livery colour is used when this returns null */
  boardRank?: (karts: Kart[]) => Kart[];
  teamColorOf: ((k: Kart) => string | null) | null = null;
  /** mode-aware line for the respawn panel (team score, core state, placement); read while dead */
  modeLine: (() => string) | null = null;
  /** damage log for the player's current life: attacker id -> totals (-1 = arena) */
  private taken = new Map<number, DmgAgg>();
  /** damage the player dealt this life: victim id -> totals */
  private dealt = new Map<number, DmgAgg>();
  private lastDeath: { killer: string | null; weapon: string } | null = null;
  private karts: Kart[] = [];
  private player: Kart | null = null;
  private tagsEl: HTMLElement;
  private tags = new Map<Kart, Tag>();

  private last = { item: '' as string, ammo: -1, hp: -1, kmh: -1, time: -1, board: '', shield: false, score: NaN };
  private hpTarget = 100;
  private dispHp = 100;
  private dispScore = 0;
  private scoreEl: HTMLElement | null = null;
  private respawnUntil = 0;
  private respawnTimer = 0;
  private miniAcc = 0;
  private v = new THREE.Vector3();
  /** Arena half-size used for the minimap scale; the match should set this from its arena (QA U4). */
  arenaHalf = 60;

  constructor(root: HTMLElement) {
    this.el = el('div', 'bk-layer bk-hud');
    this.el.innerHTML = `
      <div class="bk-tags"></div>
      <div class="bk-timer pl"><span class="lbl">TIME</span><span class="t num">0:00</span></div>
      <div class="bk-board pl"><div class="hd"><div class="pos"><span class="lbl">POS</span><span class="num pn">1</span><span class="of">/1</span></div><div class="pts"><span class="num you">0</span><span class="lbl">PTS</span></div></div><div class="list"></div></div>
      <div class="bk-feed"></div>
      <div class="bk-mini pl"><canvas width="312" height="312"></canvas><kbd class="mk">M</kbd></div>
      <div class="bk-mapbig"><div class="card"><div class="hd"><span class="lbl">Arena map</span><span class="hint"><kbd>M</kbd> close</span></div><canvas width="900" height="900"></canvas></div></div>
      <div class="bk-toasts"></div>
      <div class="bk-center">
        <div class="bk-item pl empty"></div>
        <div class="bk-hp pl"><div class="lb">HP</div><div class="bar"><div class="ghost"></div><div class="fill"></div><div class="seg"></div></div><div class="v">100</div></div>
      </div>
      <div class="bk-speed pl">
        <svg class="gauge" viewBox="0 0 120 120" aria-hidden="true">
          <defs><linearGradient id="bk-spd-g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#f2efe8"/><stop offset="0.55" stop-color="#ffae00"/><stop offset="1" stop-color="#ff5a14"/></linearGradient></defs>
          <circle class="trk" cx="60" cy="60" r="50" pathLength="100" stroke-dasharray="${ARC} 100"/>
          <circle class="tk" cx="60" cy="60" r="41" pathLength="100" stroke-dasharray="${arcTicks()}"/>
          <circle class="fl" cx="60" cy="60" r="50" pathLength="100" stroke-dasharray="0 100"/>
        </svg>
        <div class="kmh"><span class="num">0</span><span class="lbl">KM/H</span></div>
        <div class="dr"><div class="lb">DRIFT</div><div class="bar"><i></i></div></div>
      </div>
      <div class="bk-respawn"><div class="band"><div class="big">ELIMINATED</div><div class="sub"><span class="lbl">Back in</span><b>3</b></div><div class="prog"><i></i></div></div></div>`;
    root.appendChild(this.el);
    const q = (s: string) => this.el.querySelector(s) as HTMLElement;
    this.tagsEl = q('.bk-tags');
    this.timerEl = q('.bk-timer');
    this.timerT = q('.bk-timer .t');
    this.boardEl = q('.bk-board');
    this.boardList = q('.bk-board .list');
    this.posNum = q('.bk-board .hd .pn');
    this.posOf = q('.bk-board .hd .of');
    this.scoreEl = q('.bk-board .hd .you');
    this.feedEl = q('.bk-feed');
    this.mini = q('.bk-mini canvas') as HTMLCanvasElement;
    this.bigEl = q('.bk-mapbig');
    this.bigCv = q('.bk-mapbig canvas') as HTMLCanvasElement;
    window.addEventListener('keydown', this.onKey, true);
    mountTouch(this.el);
    this.itemEl = q('.bk-item');
    this.hpEl = q('.bk-hp');
    this.hpFill = q('.bk-hp .fill');
    this.hpGhost = q('.bk-hp .ghost');
    this.hpGhost.style.width = '100%';
    this.hpVal = q('.bk-hp .v');
    this.speedEl = q('.bk-speed');
    this.kmhEl = q('.bk-speed .kmh .num');
    this.arcFill = this.el.querySelector('.bk-speed .fl') as SVGCircleElement;
    this.driftEl = q('.bk-speed .dr');
    this.driftFill = q('.bk-speed .dr .bar i');
    this.driftLb = q('.bk-speed .dr .lb');
    this.toastsEl = q('.bk-toasts');
    this.respawnEl = q('.bk-respawn');
    this.respawnN = q('.bk-respawn .sub b');
    this.respawnBar = q('.bk-respawn .prog i');
    this.death = new DeathCam(this.el);
    this.ko = new KoMedal(this.el);
    this.renderItem(null, 0);
  }

  update(player: Kart, karts: Kart[], timeLeft: number, dt: number) {
    this.player = player;
    this.karts = karts;
    // timer
    const ts = Math.max(0, Math.ceil(timeLeft));
    if (ts !== this.last.time) {
      const prevT = this.last.time;
      this.last.time = ts;
      // time warnings, only when the clock runs down across the mark (never at a match that starts below it)
      if (prevT > 0 && ts < prevT) {
        if (prevT > 120 && ts <= 120) this.toast('2:00 LEFT', { tone: 'warn', size: 'normal', icon: CLOCK });
        else if (prevT > 60 && ts <= 60) this.toast('FINAL MINUTE', { tone: 'warn', size: 'big', icon: CLOCK });
        else if (prevT > 10 && ts <= 10) this.toast('10 SECONDS', { tone: 'bad', size: 'normal', icon: CLOCK });
      }
      this.timerT.textContent = fmtTime(ts);
      this.timerEl.classList.toggle('low', ts <= 30);
      const urgent = ts <= 10 && ts > 0;
      this.timerEl.classList.toggle('urgent', urgent);
      if (urgent) {
        // pulse once per second in the final ten (restart the CSS animation)
        this.timerEl.classList.remove('tick');
        void this.timerEl.offsetWidth;
        this.timerEl.classList.add('tick');
      }
    }

    // item
    const itemKey = player.item ?? '';
    if (itemKey !== this.last.item || player.ammo !== this.last.ammo) {
      const changed = itemKey !== this.last.item && itemKey !== '';
      this.last.item = itemKey;
      this.last.ammo = player.ammo;
      this.renderItem(player.item, player.ammo);
      if (changed) {
        this.itemEl.classList.remove('pop');
        void this.itemEl.offsetWidth;
        this.itemEl.classList.add('pop');
      }
    }

    // hp: drains over ~250ms (exponential tween), white damage ghost trails via CSS
    const hpT = Math.max(0, Math.min(100, player.hp));
    const shield = player.shieldTime > 0;
    if (hpT < this.hpTarget - 0.5) {
      this.hpEl.classList.remove('hit');
      void this.hpEl.offsetWidth;
      this.hpEl.classList.add('hit');
    }
    if (hpT !== this.hpTarget) {
      this.hpTarget = hpT;
      this.hpGhost.style.width = `${hpT}%`;
    }
    this.dispHp = tween(this.dispHp, hpT, dt, 0.25);
    const hp = Math.round(this.dispHp);
    if (hp !== this.last.hp || shield !== this.last.shield) {
      this.last.hp = hp;
      this.last.shield = shield;
      this.hpFill.style.width = `${this.dispHp}%`;
      this.hpVal.textContent = String(hp);
      this.hpEl.classList.toggle('mid', hp <= 60 && hp > 30);
      this.hpEl.classList.toggle('low', hp <= 30);
      this.hpEl.classList.toggle('shield', shield);
    }
    if (Math.abs(this.dispHp - hpT) > 0.01) this.hpFill.style.width = `${this.dispHp}%`;

    // score count-up
    this.dispScore = tween(this.dispScore, player.score, dt, 0.5);
    const sc = Math.round(this.dispScore);
    if (sc !== this.last.score && this.scoreEl) {
      this.last.score = sc;
      this.scoreEl.textContent = String(sc);
    }

    // speed + drift
    const kmh = Math.round(player.speed * 3.6);
    if (kmh !== this.last.kmh) {
      this.last.kmh = kmh;
      this.kmhEl.textContent = String(kmh);
      const f = Math.min(1, Math.max(0, player.speed / 36));
      this.arcFill.setAttribute('stroke-dasharray', `${(f * ARC).toFixed(2)} 100`);
    }
    this.speedEl.classList.toggle('boost', player.boostTime > 0);
    this.driftEl.classList.toggle('on', player.drifting);
    const ready = player.drifting && player.driftCharge > 0.7;
    if (ready !== this.driftEl.classList.contains('ready')) {
      this.driftEl.classList.toggle('ready', ready);
      this.driftLb.textContent = ready ? 'RELEASE' : 'DRIFT';
    }
    this.driftFill.style.width = `${Math.min(100, (player.driftCharge / 2.2) * 100)}%`;

    // leaderboard (rebuild only when it changes)
    const sorted = this.boardRank?.(karts) ?? rank(karts);
    this.leaderCallout(sorted[0], player);
    for (const k of karts) this.colors.set(k.name, this.teamColorOf?.(k) ?? kartColor(k));
    const top = sorted.slice(0, 5);
    const myPos = sorted.indexOf(player);
    const rows = top.map((k) => [k, sorted.indexOf(k)] as const);
    if (myPos >= 5) rows.push([player, myPos] as const);
    const sig = rows.map(([k, p]) => `${p}|${k.name}|${k.kills}|${k.score}|${k.netAway}|${k.alive}|${k === player}`).join(',') + `|${karts.length}`;
    if (sig !== this.last.board) {
      this.last.board = sig;
      const posTxt = String(myPos + 1);
      if (this.posNum.textContent !== posTxt) {
        this.posNum.textContent = posTxt;
        bump(this.posNum);
      }
      this.posOf.textContent = `/${karts.length}`;
      this.renderBoard(rows, player);
    }

    // minimap at ~20 Hz
    // minimap at ~30 Hz (layout bitmap is cached; only markers are redrawn)
    this.miniAcc += dt;
    if (this.miniAcc >= 1 / 30) {
      this.miniAcc = 0;
      this.minimap.setHalf(this.arenaHalf);
      this.minimap.draw(this.mini, player, karts, true);
      if (this.bigOpen) this.minimap.draw(this.bigCv, player, karts, false);
    }

    // respawn countdown (legacy band)
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      const n = Math.max(1, Math.ceil(this.respawnTimer));
      this.respawnN.textContent = String(n);
      if (this.respawnTimer <= 0) this.respawnEl.classList.remove('on');
    }
    if (this.death.active) {
      // the ring follows the kart's own (game-time) timer, so slow-mo / hit-stop never desync it
      const dk = this.deathKiller;
      this.death.update(player.respawnTimer, dk ? (dk.alive ? dk.hp : 0) : null, this.modeLine?.());
      if (player.alive) this.hideDeath();
    }
    if (player.alive) this.lifeT += dt;
    this.updateSpawnShield(player);
    if (player.alive && this.respawnTimer > 0) {
      this.respawnTimer = 0;
      this.respawnEl.classList.remove('on');
    }
  }

  /** Keyed standings rows; rows that change rank glide to their new slot (FLIP). */
  private renderBoard(rows: (readonly [Kart, number])[], player: Kart) {
    const before = new Map<HTMLElement, number>();
    for (const r of this.rowEls.values()) before.set(r, r.getBoundingClientRect().top);
    const keep = new Set<Kart>();
    rows.forEach(([k, p], i) => {
      keep.add(k);
      let r = this.rowEls.get(k);
      const fresh = !r;
      if (!r) {
        r = el('div', 'r', `<span class="p"><span></span></span><span class="c"></span><span class="n"></span><span class="k"></span><span class="s"></span>`);
        this.rowEls.set(k, r);
      }
      r.className = `r${k === player ? ' me' : ''}${p === 0 ? ' lead' : ''}${i === 5 ? ' sep' : ''}${fresh ? ' enter' : ''}`;
      const [pe, ce, ne, ke, se] = r.children as unknown as HTMLElement[];
      (pe.firstElementChild as HTMLElement).textContent = String(p + 1);
      ce.style.background = kartColor(k);
      const label = k.netAway ? (k.alive ? 'Away' : 'Offline') + ' · ' + k.name : k.name;
      if (ne.textContent !== label) ne.textContent = label;
      ke.textContent = `${k.kills} KO`;
      const sc = String(k.score);
      if (se.textContent !== sc) {
        if (!fresh) bump(se);
        se.textContent = sc;
      }
      // appendChild moves existing rows into rank order
      if (this.boardList.children[i] !== r) this.boardList.insertBefore(r, this.boardList.children[i] ?? null);
    });
    for (const [k, r] of this.rowEls) {
      if (!keep.has(k)) {
        r.remove();
        this.rowEls.delete(k);
      }
    }
    if (reducedMotion()) return;
    const moved: HTMLElement[] = [];
    for (const [r, top] of before) {
      if (!r.isConnected) continue;
      const dy = top - r.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) continue;
      r.style.transition = 'none';
      r.style.transform = `translateY(${dy.toFixed(1)}px)`;
      moved.push(r);
    }
    if (!moved.length) return;
    void this.boardList.offsetHeight;
    for (const r of moved) {
      r.style.transition = '';
      r.style.transform = '';
    }
  }

  /** item roulette landed: the slot flashes once in the weapon colour (it is live now) */
  flashItem() {
    this.itemEl.classList.remove('ready');
    void this.itemEl.offsetWidth;
    this.itemEl.classList.add('ready');
  }

  private renderItem(id: Kart['item'], ammo: number) {
    if (!id) {
      this.itemEl.className = 'bk-item pl empty';
      this.itemEl.style.removeProperty('--ic');
      this.itemEl.innerHTML = `<div class="ic">${ICONS.wall}</div><div class="tx"><div class="nm">No item</div><div class="hn">Find a crate</div></div>`;
      return;
    }
    const def = ITEMS[id];
    this.itemEl.className = 'bk-item pl';
    this.itemEl.style.setProperty('--ic', def.color);
    this.itemEl.innerHTML = `<div class="ic">${ICONS[id]}</div><div class="tx"><div class="nm">${def.name}</div><div class="hn">${isTouchDevice() ? '<kbd>TAP</kbd>Fire button' : '<kbd>SPACE</kbd>Fire'}</div></div><div class="am"><span class="num">${ammo}</span><span class="lbl">AMMO</span></div>`;
  }

  /** Arena layout, pickup spots and mode objectives for the minimap. Call once after the mode runner exists. */
  setMap(arena: Arena, pickups: { pos: { x: number; z: number }; active: boolean }[], runner?: RunnerLike | null, mapId?: string) {
    this.arenaHalf = arena.half;
    this.minimap.setMap(arena, pickups, runner, mapId);
  }

  /** Large north-up overview (M toggles; Esc closes without opening the pause menu). */
  toggleMap(open = !this.bigOpen) {
    this.bigOpen = open;
    this.bigEl.classList.toggle('on', open);
    document.documentElement.classList.toggle('bk-map-open', open); // the mode banner steps aside (hud.css)
    this.miniAcc = 1; // draw on the next update
  }

  private handleKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (e.code === 'KeyM' && !e.repeat) {
      if (document.querySelector('.bk-pause, .bk-results')) return;
      this.toggleMap();
    } else if (e.code === 'Escape' && this.bigOpen) {
      this.toggleMap(false);
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }

  /**
   * One kill feed line. Names are tinted with their team (team modes) or livery colour; the player's own
   * knock-outs get a KO / streak tag; self and arena deaths say why. `opts.streak`: the killer's streak.
   */
  killFeed(killer: string | null, victim: string, weapon: string, playerName?: string, opts: { streak?: number; ally?: string | null } = {}) {
    if (playerName && victim === playerName) this.lastDeath = { killer, weapon };
    const self = !killer || killer === victim;
    const icon = (ICONS as Record<string, string>)[self && weapon === 'wall' ? 'wall' : weapon] ?? ICONS.skull;
    const color = (ITEMS as Record<string, { color: string }>)[weapon]?.color ?? '#f2efe8';
    const e = el('div', 'e');
    const me = playerName && (killer === playerName || victim === playerName);
    if (me) e.classList.add('me');
    if (self) e.classList.add('self');
    if (opts.ally) {
      e.classList.add('ally');
      e.style.setProperty('--ally', opts.ally);
    }
    const kc = killer ? this.colors.get(killer) : undefined;
    const vc = this.colors.get(victim);
    if (kc) e.style.setProperty('--kc', kc);
    if (vc) e.style.setProperty('--vc', vc);
    const st = opts.streak ?? 0;
    const tag = !self && st >= 2 ? `<span class="ko">${skullGlyph()}${st >= 3 ? skullGlyph() : ''}${st >= 5 ? skullGlyph() : ''}<em>${st}</em></span>` : '';
    const sk = `<span class="sk">${skullGlyph()}</span>`;
    const why = self ? `<span class="why">${killer === victim ? 'own blast' : weapon === 'wall' ? 'wrecked' : 'arena'}</span>` : '';
    e.innerHTML = !self
      ? `<span class="kl">${esc(killer!)}</span>${tag}<span class="w" style="color:${color}">${icon}</span>${sk}<span class="x">${esc(victim)}</span>`
      : `<span class="w" style="color:${color}">${icon}</span>${sk}<span class="x">${esc(victim)}</span>${why}`;
    this.feedEl.prepend(e);
    // trim: the oldest live entries slide out instead of vanishing
    const live = [...this.feedEl.children].filter((c) => !c.classList.contains('out'));
    for (const old of live.slice(5)) {
      old.classList.add('out');
      setTimeout(() => old.remove(), 320);
    }
    setTimeout(() => e.classList.add('out'), 5200);
    setTimeout(() => e.remove(), 5600);
  }

  /** In-match callout (centre-top race plate, src/ui/notify.ts). Tone is guessed from the text when omitted. */
  toast(text: string, o?: CalloutTone | CalloutOpts) {
    callout(text, { ...(typeof o === 'string' ? { tone: o } : o), host: this.toastsEl });
  }

  /**
   * Logs one hit for the death recap. Call from the weapons onHit hook for every hit.
   * Only hits involving the player are kept; ids or karts are accepted, null attacker = arena.
   */
  recordDamage(attacker: number | Kart | null, victim: number | Kart, dmg: number, item?: string | null) {
    const P = this.player;
    if (!P || dmg <= 0) return;
    {
      const aid0 = attacker == null ? -1 : typeof attacker === 'number' ? attacker : attacker.id;
      const vid0 = typeof victim === 'number' ? victim : victim.id;
      if (aid0 >= 0 && aid0 !== P.id) this.minimap.noteShot(aid0, vid0 === P.id);
    }
    const aid = attacker == null ? -1 : typeof attacker === 'number' ? attacker : attacker.id;
    const vid = typeof victim === 'number' ? victim : victim.id;
    const add = (m: Map<number, DmgAgg>, id: number) => {
      let a = m.get(id);
      if (!a) m.set(id, (a = { hits: 0, dmg: 0, items: [] }));
      a.hits++;
      a.dmg += dmg;
      const it = item ?? (aid >= 0 ? (this.karts.find((k) => k.id === aid)?.item ?? 'unknown') : 'wall');
      if (!a.items.includes(it)) a.items.push(it);
    };
    if (vid === P.id && aid !== P.id) add(this.taken, aid);
    else if (aid === P.id && vid !== P.id) add(this.dealt, vid);
  }

  /** Death sequence overlay (kill cam banner + respawn panel). Hidden automatically when the player is alive again. */
  showDeath(o: DeathOpts = {}) {
    const P = this.player;
    const byId = (id: number | null | undefined) => (id == null || id < 0 || id === P?.id ? null : this.karts.find((k) => k.id === id) ?? null);
    const name = o.killerId !== undefined ? (o.killerName ?? null) : (o.killerName ?? this.lastDeath?.killer ?? null);
    const killer = byId(o.killerId) ?? (o.killerId === undefined && name && name !== P?.name ? this.karts.find((k) => k.name === name) ?? null : null);
    const item = o.item ?? this.lastDeath?.weapon ?? null;
    const seconds = o.respawnIn ?? 3;
    this.deathKiller = killer;
    let dealt = 0;
    for (const a of this.dealt.values()) dealt += a.dmg;
    const kname = killer ? killer.name : name && name !== P?.name ? name : null;
    const cause: DeathCause = o.cause ?? (kname ? 'kill' : 'arena');
    this.death.show({
      killer:
        cause === 'kill' && kname
          ? {
              name: kname,
              color: killer ? (this.teamColorOf?.(killer) ?? kartColor(killer)) : (this.colors.get(kname) ?? '#6c6b66'),
              hp: killer ? killer.hp : 0,
              number: killer ? (killer.mesh.look as { number?: number }).number : undefined,
              kos: killer ? killer.kills : undefined,
              streak: o.killerStreak,
            }
          : null,
      item,
      cause,
      life: { kos: Math.max(0, (P?.kills ?? 0) - this.lifeKills0), dmg: dealt, secs: this.lifeT },
      seconds,
      place: o.place,
      modeLine: this.modeLine?.() ?? '',
      teamColor: o.teamColor ?? null,
      side: o.side ?? 0,
    });
    this.el.classList.add('dead');
    this.respawnEl.classList.remove('on');
    this.respawnTimer = 0;
  }

  /** Kill cam over: tuck the banner away (the respawn panel stays). */
  skipKillCam() {
    this.death.skip();
  }

  get killCamSkipped() {
    return this.death.skipped;
  }

  /** Elimination modes: name of the kart the camera follows. */
  setSpectating(name: string | null) {
    this.death.setSpectating(name);
  }

  /** "YOU TAKE THE LEAD" / "X TAKES THE LEAD" when first place changes hands (scored, throttled to one per 4 s). */
  private leader: Kart | null = null;
  private leaderAt = 0;
  private leaderCallout(top: Kart | undefined, P: Kart) {
    if (!top || top === this.leader || top.score <= 0) return;
    const prev = this.leader;
    this.leader = top;
    const now = performance.now();
    if (!prev || now - this.leaderAt < 4000 || this.karts.length < 2) return;
    this.leaderAt = now;
    const color = this.teamColorOf?.(top) ?? kartColor(top);
    if (top === P) this.toast('YOU TAKE THE LEAD', { tone: 'reward', size: 'normal', icon: LEAD });
    else if (prev === P) this.toast(`${top.name.toUpperCase()} TAKES THE LEAD`, { tone: 'bad', size: 'normal', icon: LEAD, color });
    else this.toast(`${top.name.toUpperCase()} TAKES THE LEAD`, { size: 'minor', icon: LEAD, color });
  }

  /** The player's knock-out medal (streak, victim, weapon). */
  koMedal(streak: number, victim: Kart, item: string | null, medals: string[] = []) {
    holdCallouts(1700); // the medal stamps where the callout lane lives: other callouts wait it out
    this.ko.show(streak, victim.name, this.teamColorOf?.(victim) ?? kartColor(victim), { medals, item });
  }

  /** Respawn stamp: a big callout (skull block, "BACK IN", shield seconds) in the shared lane (src/ui/notify.ts). */
  backIn(shieldSecs: number) {
    this.toast('BACK IN', { size: 'big', tone: 'good', icon: skullGlyph('bi'), sub: `SHIELD ${Math.max(1, Math.round(shieldSecs))}s`, priority: 4, duration: 1600, sfx: null });
  }

  /** Spawn protection strip above the HP bar while the player's invulnerability runs. */
  private updateSpawnShield(P: Kart) {
    const t = P.alive ? P.invulnTime : 0;
    if (t <= 0) {
      if (this.spawnSh?.classList.contains('on')) this.spawnSh.classList.remove('on');
      this.spawnShMax = 0;
      return;
    }
    if (!this.spawnSh) {
      this.spawnSh = el('div', 'bk-spawnsh', '<span class="lbl">Spawn shield</span><div class="bar"><i></i></div>');
      this.el.querySelector('.bk-center')?.prepend(this.spawnSh);
      this.spawnShBar = this.spawnSh.querySelector('.bar i');
    }
    if (t > this.spawnShMax) this.spawnShMax = t;
    if (!this.spawnSh.classList.contains('on')) this.spawnSh.classList.add('on');
    this.spawnShBar!.style.transform = `scaleX(${(t / this.spawnShMax).toFixed(3)})`;
  }

  /** Clears the death card and starts a fresh damage log (call on respawn). */
  hideDeath() {
    this.death.hide();
    this.el.classList.remove('dead');
    this.deathKiller = null;
    this.lifeT = 0;
    this.lifeKills0 = this.player?.kills ?? 0;
    this.taken.clear();
    this.dealt.clear();
    this.lastDeath = null;
    this.respawnTimer = 0;
  }

  /**
   * Legacy entry point: plays the death sequence. The classic band overlay is kept in the DOM for API
   * compatibility but no longer shown.
   */
  showRespawn(seconds: number, killer?: string) {
    this.showDeath({ killerName: killer, respawnIn: seconds });
  }

  /** The classic eliminated band (unused by default; kept for callers that want the minimal overlay). */
  showRespawnBand(seconds: number, killer?: string) {
    this.respawnTimer = seconds;
    this.respawnN.textContent = String(Math.ceil(seconds));
    const band = this.respawnEl.querySelector('.band')!;
    band.querySelector('.by')?.remove();
    if (killer) band.querySelector('.sub')!.insertAdjacentHTML('beforebegin', `<div class="by">Taken out by <b>${esc(killer)}</b></div>`);
    // progress strip drains over the respawn time (transform only)
    this.respawnBar.style.animation = 'none';
    void this.respawnBar.offsetWidth;
    this.respawnBar.style.animation = '';
    this.respawnBar.style.animationDuration = `${seconds}s`;
    this.respawnEl.classList.add('on');
  }

  hideRespawn() {
    this.respawnTimer = 0;
    this.respawnEl.classList.remove('on');
    this.hideDeath();
  }

  /** Floating name + HP bars over other karts. Call after camera update each frame. */
  setHealthTags(karts: Kart[], camera: THREE.Camera, renderer: THREE.WebGLRenderer, player?: Kart) {
    const canvas = renderer.domElement;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    // phones: far tags stop shrinking at 0.78 so the 12px name never drops under ~9px (desktop keeps 0.55)
    const minS = this.el.classList.contains('bk-hud-touch') ? 0.78 : 0.55;
    for (const t of this.tags.values()) t.seen = false;
    for (const k of karts) {
      if (k === player) continue;
      let t = this.tags.get(k);
      if (!t) {
        const e = el('div', 'bk-tag', `<div class="n"></div><div class="b"><i></i></div>`);
        e.dataset.kid = String(k.id); // team tint matches the kart, not the name (src/game/modes/common.ts TagTinter)
        this.tagsEl.appendChild(e);
        t = { el: e, fill: e.querySelector('i')!, name: e.querySelector('.n')!, seen: false };
        t.name.textContent = k.name;
        t.name.style.color = '#fff';
        this.tags.set(k, t);
      }
      t.seen = true;
      this.v.set(k.pos.x, k.pos.y + 1.75, k.pos.z);
      const dist = camera.position.distanceTo(this.v);
      this.v.project(camera);
      const visible = k.alive && this.v.z < 1 && this.v.z > -1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1 && dist < 55;
      if (!visible) {
        t.el.style.display = 'none';
        continue;
      }
      t.el.style.display = '';
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      const s = THREE.MathUtils.clamp(14 / dist, minS, 1.15);
      t.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${s.toFixed(3)})`;
      t.el.style.opacity = String(THREE.MathUtils.clamp(1.4 - dist / 45, 0.25, 1));
      const hp = Math.max(0, k.hp);
      t.fill.style.width = `${hp}%`;
      t.el.classList.toggle('mid', hp <= 60 && hp > 30);
      t.el.classList.toggle('low', hp <= 30);
      t.el.classList.toggle('sh', k.shieldTime > 0);
      const label = k.netAway ? `${k.name} · AWAY` : k.name;
      if (t.name.textContent !== label) t.name.textContent = label;
    }
    for (const [k, t] of this.tags) {
      if (!t.seen) {
        t.el.remove();
        this.tags.delete(k);
      }
    }
  }

  destroy() {
    window.removeEventListener('keydown', this.onKey, true);
    unmountTouch();
    this.death.destroy();
    this.ko.destroy();
    document.documentElement.classList.remove('bk-map-open');
    this.el.remove();
    this.tags.clear();
  }
}

/** Standings order: score, then kills, then fewer deaths. */
export function rank(karts: Kart[]) {
  return [...karts].sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
}

/** Restarts a short scale pulse on a number that just changed. */
function bump(e: HTMLElement) {
  e.classList.remove('bump');
  void e.offsetWidth;
  e.classList.add('bump');
}

/** Frame-rate independent exponential approach; reaches ~95% of the way in `time` seconds. */
function tween(cur: number, target: number, dt: number, time: number) {
  if (Math.abs(target - cur) < 0.01) return target;
  return target + (cur - target) * Math.exp((-3 * dt) / time);
}
