/**
 * Persistent player progression and economy: level / xp, coins + cores wallet, owned cosmetics,
 * level rewards, 7-day daily drop streak, challenges and the rotating shop.
 * Everything lives in localStorage under one key. UI listens via onProfileChange().
 */
import {
  FINISHES,
  HELMET_DESIGNS,
  HELMET_SHELLS,
  WINGS,
  NOSES,
  EXHAUSTS,
  LIVERIES,
  RIMS,
  SUITS,
  TRAILS,
  VISORS,
  VICTORIES,
  DEFAULT_VICTORY,
  KART_MODELS,
  DRIVER_MODELS,
  type CosmeticItem,
  type Rarity,
} from '../game/cosmetics';
import { loadSettings, saveSettings, type Settings } from '../settings';

// ------------------------------------------------------------------ types

export interface ChallengeState {
  id: string;
  progress: number;
  claimed: boolean;
}

export interface Profile {
  level: number;
  xp: number; // xp into the current level
  coins: number;
  cores: number; // premium currency
  xpBoost: number; // multiplier applied by addXp
  lastDaily: number; // epoch ms of last claimed daily reward
  unlocked: string[]; // owned item keys ("livery:flames") + legacy landing shop ids
  /** consecutive daily-drop days claimed (0 = none yet). Slot claimed next = streak % 7. */
  dailyStreak: number;
  /** local day number of the last claim (see dayNumber) */
  dailyDay: number;
  /** today's daily challenges (3, dealt per local day) */
  challenges: ChallengeState[];
  /** legacy rotation cursor (unused since daily dealing) */
  challengeCursor: number;
  /** local day the daily challenges were dealt for */
  chalDay: number;
  /** the week's challenge and the week number it belongs to */
  weekly: ChallengeState | null;
  chalWeek: number;
  /** local day the free reroll was used */
  rerollDay: number;
  /** local day the all-dailies bonus chest was opened */
  chalBonusDay: number;
  /** lifetime stats fed by recordMatch (podiums / streaks added later; old saves default to 0) */
  stats: { matches: number; wins: number; kills: number; driftSeconds: number; podiums: number; winStreak: number; bestStreak: number };
  /** last few finished matches, newest last (see recordMatch) */
  recent: RecentMatch[];
  /** item keys granted but not yet seen in the collection (shows a NEW tag) */
  fresh: string[];
}

export interface RecentMatch {
  mode: string;
  map?: string;
  /** final position, 0 = winner */
  position: number;
  kills: number;
  xp?: number;
  /** epoch ms */
  t: number;
}
const RECENT_MAX = 10;

export type Category = 'livery' | 'finish' | 'rim' | 'helmet' | 'shell' | 'suit' | 'visor' | 'trail' | 'wing' | 'nose' | 'exhaust' | 'victory' | 'kart' | 'driver';

export interface CategoryDef {
  id: Category;
  label: string; // tab label
  single: string; // singular noun
  items: CosmeticItem[];
  /** Settings field the equipped id is stored in */
  field: 'livery' | 'finish' | 'wheel' | 'helmetDesign' | 'helmetShell' | 'driverSuit' | 'visor' | 'trail' | 'wing' | 'nose' | 'exhaust' | 'victory' | 'kartBody' | 'driverModel';
}

export const CATEGORIES: CategoryDef[] = [
  { id: 'livery', label: 'Liveries', single: 'Livery', items: LIVERIES, field: 'livery' },
  { id: 'finish', label: 'Finishes', single: 'Finish', items: FINISHES, field: 'finish' },
  { id: 'rim', label: 'Rims', single: 'Rim', items: RIMS, field: 'wheel' },
  { id: 'helmet', label: 'Helmets', single: 'Helmet', items: HELMET_DESIGNS, field: 'helmetDesign' },
  { id: 'shell', label: 'Shells', single: 'Helmet shell', items: HELMET_SHELLS, field: 'helmetShell' },
  { id: 'suit', label: 'Suits', single: 'Suit', items: SUITS, field: 'driverSuit' },
  { id: 'visor', label: 'Visors', single: 'Visor', items: VISORS, field: 'visor' },
  { id: 'trail', label: 'Trails', single: 'Trail', items: TRAILS, field: 'trail' },
  { id: 'wing', label: 'Wings', single: 'Rear wing', items: WINGS, field: 'wing' },
  { id: 'nose', label: 'Noses', single: 'Nose', items: NOSES, field: 'nose' },
  { id: 'exhaust', label: 'Exhausts', single: 'Exhaust', items: EXHAUSTS, field: 'exhaust' },
  { id: 'victory', label: 'Victories', single: 'Victory animation', items: VICTORIES, field: 'victory' },
];
// imported 3D models (npm run models:import): kart bodies and driver figures join the catalogue only when present
if (KART_MODELS.length) CATEGORIES.push({ id: 'kart', label: 'Karts', single: 'Kart', items: KART_MODELS, field: 'kartBody' });
if (DRIVER_MODELS.length > 1) CATEGORIES.push({ id: 'driver', label: 'Drivers', single: 'Driver', items: DRIVER_MODELS, field: 'driverModel' });

/** Item key used for ownership: "category:id". Ids repeat across categories (e.g. 'gold'). */
export const itemKey = (cat: Category, id: string) => `${cat}:${id}`;

export function findCatalogItem(key: string): { cat: CategoryDef; item: CosmeticItem } | null {
  const [c, id] = key.split(':');
  const cat = CATEGORIES.find((x) => x.id === c);
  const item = cat?.items.find((i) => i.id === id);
  return cat && item ? { cat, item } : null;
}

export type ProfileEvent =
  | { type: 'save' }
  | { type: 'coins'; delta: number }
  | { type: 'cores'; delta: number }
  | { type: 'level'; level: number; coins: number; item?: string }
  | { type: 'purchase'; key: string; price: number }
  | { type: 'daily'; reward: DailyReward }
  | { type: 'challenge'; id: string; coins: number };

// ------------------------------------------------------------------ storage

const KEY = 'bka.profile.v1';
const defaults = (): Profile => ({
  level: 1,
  xp: 0,
  coins: 250,
  cores: 5,
  xpBoost: 1,
  lastDaily: 0,
  unlocked: [],
  dailyStreak: 0,
  dailyDay: -1,
  challenges: [],
  challengeCursor: 0,
  chalDay: -1,
  weekly: null,
  chalWeek: -1,
  rerollDay: -1,
  chalBonusDay: -1,
  stats: { matches: 0, wins: 0, kills: 0, driftSeconds: 0, podiums: 0, winStreak: 0, bestStreak: 0 },
  recent: [],
  fresh: [],
});

let cache: Profile | null = null;

export function getProfile(): Profile {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = { ...defaults(), ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    cache = defaults();
  }
  const p = cache!;
  if (!Array.isArray(p.unlocked)) p.unlocked = [];
  if (!Array.isArray(p.fresh)) p.fresh = [];
  if (!Array.isArray(p.challenges)) p.challenges = [];
  // corrupt storage must never break boot: coerce every numeric field back to a finite number
  const d = defaults() as unknown as Record<string, unknown>;
  const rec = p as unknown as Record<string, unknown>;
  for (const k of Object.keys(d)) {
    if (typeof d[k] === 'number' && (typeof rec[k] !== 'number' || !Number.isFinite(rec[k] as number))) rec[k] = d[k];
  }
  p.stats = { ...defaults().stats, ...(p.stats ?? {}) };
  for (const k of Object.keys(p.stats) as (keyof Profile['stats'])[]) if (!Number.isFinite(p.stats[k])) p.stats[k] = 0;
  if (!Array.isArray(p.recent)) p.recent = [];
  p.recent = p.recent.filter((r) => r && typeof r.mode === 'string' && Number.isFinite(r.position)).slice(-RECENT_MAX);
  // migrate the old single-claim daily into the streak track
  if (p.dailyDay < 0 && p.lastDaily > 0) {
    p.dailyDay = dayNumber(p.lastDaily);
    p.dailyStreak = 1;
  }
  fillChallenges(p);
  // dev only: ?coins=N / ?cores=N sets the wallet once, then the param is stripped from the URL
  if (import.meta.env.DEV && typeof location !== 'undefined') {
    const q = new URLSearchParams(location.search);
    const c = Number(q.get('coins')), k = Number(q.get('cores'));
    if (q.has('coins') || q.has('cores')) {
      if (q.has('coins') && Number.isFinite(c) && c >= 0) p.coins = Math.floor(c);
      if (q.has('cores') && Number.isFinite(k) && k >= 0) p.cores = Math.floor(k);
      try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
      q.delete('coins'); q.delete('cores');
      const qs = q.toString();
      history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
    }
  }
  return p;
}

type Listener = (p: Profile, e: ProfileEvent) => void;
const listeners = new Set<Listener>();

/** Subscribe to every profile change (wallet, unlocks, level, daily, challenges). Returns unsubscribe. */
export function onProfileChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function saveProfile(p: Profile = getProfile(), e: ProfileEvent = { type: 'save' }) {
  cache = p;
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent('bka:profile', { detail: p }));
  for (const l of [...listeners]) {
    try {
      l(p, e);
    } catch (err) {
      console.error(err);
    }
  }
}

// ------------------------------------------------------------------ xp + levels

/** XP required to go from `level` to `level + 1`. */
export function xpForLevel(level: number) {
  return 100 + (level - 1) * 50;
}

/** Coins granted on reaching `level`. */
export function levelCoins(level: number) {
  return 50 + level * 10;
}

/** Cosmetics granted on reaching specific levels (item keys). */
export const LEVEL_ITEMS: Record<number, string> = {
  2: 'visor:clear',
  3: 'livery:fade',
  5: 'finish:satin',
  7: 'suit:stealth',
  10: 'trail:blaze',
  12: 'helmet:wings',
  15: 'livery:hexcamo',
  20: 'finish:pearl',
  25: 'livery:flames',
  30: 'helmet:gold',
};

/** Adds xp (multiplied by xpBoost), handles level-ups and level rewards. Returns number of levels gained. */
export function addXp(amount: number): number {
  const p = getProfile();
  p.xp += Math.max(0, Math.round(amount * p.xpBoost));
  const ups: ProfileEvent[] = [];
  while (p.xp >= xpForLevel(p.level)) {
    p.xp -= xpForLevel(p.level);
    p.level++;
    const coins = levelCoins(p.level);
    p.coins += coins;
    const item = LEVEL_ITEMS[p.level];
    if (item && !p.unlocked.includes(item)) {
      p.unlocked.push(item);
      p.fresh.push(item);
    }
    ups.push({ type: 'level', level: p.level, coins, item });
  }
  if (!ups.length) saveProfile(p);
  else for (const e of ups) saveProfile(p, e);
  return ups.length;
}

export function addCoins(amount: number) {
  const p = getProfile();
  const before = p.coins;
  p.coins = Math.max(0, p.coins + Math.round(amount));
  saveProfile(p, { type: 'coins', delta: p.coins - before });
}

export function addCores(amount: number) {
  const p = getProfile();
  const before = p.cores;
  p.cores = Math.max(0, p.cores + Math.round(amount));
  saveProfile(p, { type: 'cores', delta: p.cores - before });
}

// ------------------------------------------------------------------ ownership + purchase

/** True if the item is free (price 0) or unlocked. Accepts "category:id". */
export function owns(key: string): boolean {
  const hit = findCatalogItem(key);
  if (hit && hit.item.price === 0) return true;
  return getProfile().unlocked.includes(key);
}

/** Grants an item without charging (rewards, bundles). Returns false if already owned/unknown. */
export function unlockItem(key: string): boolean {
  if (!findCatalogItem(key) || owns(key)) return false;
  const p = getProfile();
  p.unlocked.push(key);
  p.fresh.push(key);
  saveProfile(p);
  return true;
}

/** Marks NEW tags as seen. */
export function markSeen(keys?: string[]) {
  const p = getProfile();
  const before = p.fresh.length;
  p.fresh = keys ? p.fresh.filter((k) => !keys.includes(k)) : [];
  if (p.fresh.length !== before) saveProfile(p);
}

export type PurchaseResult =
  | { ok: true; key: string; price: number; coins: number }
  | { ok: false; key: string; reason: 'unknown' | 'owned' | 'funds'; price: number; coins: number };

/** Current coin price of an item, including today's featured discount. */
export function priceOf(key: string): number {
  const hit = findCatalogItem(key);
  if (!hit) return 0;
  const deal = getShopRotation().featured.find((f) => f.key === key);
  return deal ? deal.price : hit.item.price;
}

/** Buys a cosmetic with coins. Validates the key, ownership and funds; never goes negative. */
export function purchase(key: string): PurchaseResult {
  const p = getProfile();
  const price = priceOf(key);
  if (!findCatalogItem(key)) return { ok: false, key, reason: 'unknown', price, coins: p.coins };
  if (owns(key)) return { ok: false, key, reason: 'owned', price, coins: p.coins };
  if (p.coins < price) return { ok: false, key, reason: 'funds', price, coins: p.coins };
  p.coins -= price;
  p.unlocked.push(key);
  saveProfile(p, { type: 'purchase', key, price });
  return { ok: true, key, price, coins: p.coins };
}

/** Collection progress: owned / total per category and overall. */
export function collectionProgress() {
  const per = CATEGORIES.map((c) => ({
    cat: c.id,
    owned: c.items.filter((i) => owns(itemKey(c.id, i.id))).length,
    total: c.items.length,
  }));
  return { per, owned: per.reduce((a, b) => a + b.owned, 0), total: per.reduce((a, b) => a + b.total, 0) };
}

// ------------------------------------------------------------------ shop rotation + bundles

const DAY = 24 * 3600 * 1000;

/** Local calendar day number (changes at local midnight). */
export function dayNumber(t = Date.now()) {
  return Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / DAY);
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface FeaturedItem {
  key: string;
  base: number;
  price: number;
  /** percentage off (0 = none) */
  off: number;
}
export interface Bundle {
  id: string;
  name: string;
  blurb: string;
  items: string[];
  price: number;
  rarity: Rarity;
}

export const BUNDLES: Bundle[] = [
  { id: 'podium', name: 'Podium Set', blurb: 'Sovereign lid, Regent suit, gold trail.', items: ['helmet:sovereign', 'suit:regent', 'trail:gold'], price: 7200, rarity: 'legendary' },
  { id: 'nightshift', name: 'Night Shift Kit', blurb: 'Black suit, raw carbon lid, smoke-clear visor.', items: ['suit:stealth', 'helmet:carbon', 'visor:clear'], price: 1500, rarity: 'epic' },
  { id: 'pitwall', name: 'Pit Wall Pack', blurb: 'Hazard livery, marshal suit, satin finish.', items: ['livery:hazard', 'suit:marshal', 'finish:satin'], price: 2200, rarity: 'epic' },
];

export function bundleValue(b: Bundle) {
  return b.items.reduce((a, k) => a + (findCatalogItem(k)?.item.price ?? 0), 0);
}

/** Today's featured items (4, seeded by date; first one is the deal of the day at 30% off). */
export function getShopRotation(t = Date.now()) {
  const day = dayNumber(t);
  const r = rng(day * 7919 + 13);
  // retired first-season lines (plain recoloured helmets, old suits/shells) stay owned + wearable but never rotate in
  const pool = CATEGORIES.flatMap((c) => c.items.filter((i) => i.price > 0 && !i.retired).map((i) => ({ key: itemKey(c.id, i.id), item: i })));
  const picks: FeaturedItem[] = [];
  while (picks.length < 4 && pool.length) {
    const { key, item } = pool.splice(Math.floor(r() * pool.length), 1)[0];
    const off = picks.length === 0 ? 30 : 0;
    picks.push({ key, base: item.price, price: Math.round((item.price * (100 - off)) / 100 / 10) * 10, off });
  }
  const nextReset = (day + 1) * DAY + new Date(t).getTimezoneOffset() * 60000;
  return { featured: picks, resetsIn: nextReset - t };
}

export function purchaseBundle(id: string): PurchaseResult {
  const p = getProfile();
  const b = BUNDLES.find((x) => x.id === id);
  if (!b) return { ok: false, key: id, reason: 'unknown', price: 0, coins: p.coins };
  if (b.items.every(owns)) return { ok: false, key: id, reason: 'owned', price: b.price, coins: p.coins };
  if (p.coins < b.price) return { ok: false, key: id, reason: 'funds', price: b.price, coins: p.coins };
  p.coins -= b.price;
  for (const k of b.items) if (!owns(k)) p.unlocked.push(k);
  saveProfile(p, { type: 'purchase', key: 'bundle:' + id, price: b.price });
  return { ok: true, key: id, price: b.price, coins: p.coins };
}

// ------------------------------------------------------------------ daily drop (7-day streak)

export interface DailyReward {
  day: number; // 1..7
  coins: number;
  cores: number;
  item?: string; // item key, day 7 only
}

/** The 7-day calendar. Day 7 adds a rare/epic item that isn't owned yet (or extra coins if all owned). */
export const DAILY_TRACK: DailyReward[] = [
  { day: 1, coins: 100, cores: 0 },
  { day: 2, coins: 150, cores: 0 },
  { day: 3, coins: 200, cores: 1 },
  { day: 4, coins: 250, cores: 0 },
  { day: 5, coins: 300, cores: 1 },
  { day: 6, coins: 400, cores: 0 },
  { day: 7, coins: 600, cores: 3 },
];
const DAY7_ITEMS = ['visor:ice', 'trail:ion', 'livery:chevron', 'helmet:crest', 'finish:metallic', 'rim:mesh', 'livery:digicamo', 'trail:volt'];

export interface DailyState {
  available: boolean;
  /** 0-based slot of the reward that is (or was today) claimed */
  slot: number;
  /** current streak length (days) */
  streak: number;
  /** true if a day was missed and the streak will restart at day 1 */
  broken: boolean;
  track: DailyReward[];
  /** ms until the next drop unlocks (0 if available) */
  nextIn: number;
}

export function getDailyState(t = Date.now()): DailyState {
  const p = getProfile();
  const today = dayNumber(t);
  const available = p.dailyDay < today;
  const broken = available && p.dailyStreak > 0 && p.dailyDay < today - 1;
  const streak = broken ? 0 : p.dailyStreak;
  const slot = available ? streak % 7 : Math.max(0, streak - 1) % 7;
  const nextReset = (today + 1) * DAY + new Date(t).getTimezoneOffset() * 60000;
  const track = DAILY_TRACK.map((r) => (r.day === 7 ? { ...r, item: day7Item() } : r));
  return { available, slot, streak, broken, track, nextIn: available ? 0 : nextReset - t };
}

function day7Item() {
  return DAY7_ITEMS.find((k) => !owns(k));
}

export function dailyAvailable() {
  return getDailyState().available;
}

/** Claims today's drop on the 7-day track. Returns the reward, or null if already claimed today. */
export function claimDailyDrop(): DailyReward | null {
  const st = getDailyState();
  if (!st.available) return null;
  const p = getProfile();
  const reward = { ...st.track[st.slot] };
  if (reward.day === 7 && !reward.item) reward.coins += 400;
  p.dailyStreak = st.streak + 1;
  p.dailyDay = dayNumber();
  p.lastDaily = Date.now();
  p.coins += reward.coins;
  p.cores += reward.cores;
  if (reward.item && !p.unlocked.includes(reward.item)) {
    p.unlocked.push(reward.item);
    p.fresh.push(reward.item);
  }
  saveProfile(p, { type: 'daily', reward });
  return reward;
}

/** Legacy: claims the daily drop and returns coins granted (0 if not available). */
export function claimDaily(): number {
  return claimDailyDrop()?.coins ?? 0;
}

// ------------------------------------------------------------------ challenges

export interface MatchStats {
  /** game mode id ('ffa' | 'team' | 'royale' | 'hotbomb' | 'flag' | 'coins') */
  mode: string;
  /** final position, 0 = winner */
  position: number;
  kills: number;
  /** seconds spent drifting this match */
  driftSeconds?: number;
  /** coins picked up in Coin Rush */
  pickups?: number;
  /** coins earned from the match (results payout) */
  coins?: number;
  /** boosts landed from drifts */
  boosts?: number;
  /** map id (history only) */
  map?: string;
  /** xp granted for the match (history only) */
  xp?: number;
}

export type ChallengeIcon = 'ko' | 'win' | 'play' | 'podium' | 'coin' | 'coins' | 'hotbomb' | 'flag' | 'royale' | 'team';

export interface ChallengeDef {
  id: string;
  /** one short imperative line, e.g. "Get 5 KOs" */
  title: string;
  target: number;
  /** coins paid on claim */
  reward: number;
  /** xp paid on claim */
  xp: number;
  icon: ChallengeIcon;
  /** progress gained from one match */
  measure(m: MatchStats): number;
  /** if true, progress is the best single match instead of a running total */
  best?: boolean;
  /** needs a specific mode (at most one of these per day) */
  mode?: string;
}

/** Daily pool: 3 are dealt each local day. Only stats the match actually reports (kills, position, mode, coins). */
export const CHALLENGE_POOL: ChallengeDef[] = [
  { id: 'ko5', title: 'Get 5 KOs', target: 5, reward: 150, xp: 60, icon: 'ko', measure: (m) => m.kills },
  { id: 'ko10', title: 'Get 10 KOs', target: 10, reward: 250, xp: 90, icon: 'ko', measure: (m) => m.kills },
  { id: 'ko3one', title: 'Get 3 KOs in one match', target: 3, reward: 200, xp: 70, icon: 'ko', best: true, measure: (m) => m.kills },
  { id: 'win1', title: 'Win 1 match', target: 1, reward: 200, xp: 80, icon: 'win', measure: (m) => (m.position === 0 ? 1 : 0) },
  { id: 'play3', title: 'Play 3 matches', target: 3, reward: 100, xp: 50, icon: 'play', measure: () => 1 },
  { id: 'podium2', title: 'Finish top 3 twice', target: 2, reward: 180, xp: 60, icon: 'podium', measure: (m) => (m.position >= 0 && m.position < 3 ? 1 : 0) },
  { id: 'coins300', title: 'Collect 300 coins', target: 300, reward: 150, xp: 50, icon: 'coin', measure: (m) => Math.floor(m.coins ?? 0) },
  { id: 'coinrush', title: 'Win a Coin Rush', target: 1, reward: 250, xp: 80, icon: 'coins', mode: 'coins', measure: (m) => (m.mode === 'coins' && m.position === 0 ? 1 : 0) },
  { id: 'hotbomb', title: 'Play 2 Hot Bomb', target: 2, reward: 120, xp: 50, icon: 'hotbomb', mode: 'hotbomb', measure: (m) => (m.mode === 'hotbomb' ? 1 : 0) },
  { id: 'core', title: 'Win Capture the Core', target: 1, reward: 250, xp: 80, icon: 'flag', mode: 'flag', measure: (m) => (m.mode === 'flag' && m.position === 0 ? 1 : 0) },
  { id: 'royale', title: 'Top 3 in Last Kart', target: 1, reward: 200, xp: 70, icon: 'royale', mode: 'royale', measure: (m) => (m.mode === 'royale' && m.position >= 0 && m.position < 3 ? 1 : 0) },
  { id: 'team2', title: 'Play 2 Team Battles', target: 2, reward: 120, xp: 50, icon: 'team', mode: 'team', measure: (m) => (m.mode === 'team' ? 1 : 0) },
];

/** Weekly pool: one per week (weeks start Monday, local time). */
export const WEEKLY_POOL: ChallengeDef[] = [
  { id: 'wk_ko40', title: 'Get 40 KOs', target: 40, reward: 1000, xp: 400, icon: 'ko', measure: (m) => m.kills },
  { id: 'wk_win7', title: 'Win 7 matches', target: 7, reward: 1000, xp: 400, icon: 'win', measure: (m) => (m.position === 0 ? 1 : 0) },
  { id: 'wk_play15', title: 'Play 15 matches', target: 15, reward: 800, xp: 350, icon: 'play', measure: () => 1 },
  { id: 'wk_coins2k', title: 'Collect 2,000 coins', target: 2000, reward: 900, xp: 350, icon: 'coin', measure: (m) => Math.floor(m.coins ?? 0) },
];

const DAILY_COUNT = 3;
const weekNumber = (t = Date.now()) => Math.floor((dayNumber(t) + 3) / 7); // epoch day 0 is a Thursday: +3 starts weeks on Monday
const defOf = (id: string) => CHALLENGE_POOL.find((d) => d.id === id) ?? WEEKLY_POOL.find((d) => d.id === id);

/** Deals the day's three (max one mode-specific) from a day-seeded shuffle. */
function dealDaily(day: number, exclude: string[] = []): ChallengeDef[] {
  const r = rng(day * 2654435761);
  const pool = CHALLENGE_POOL.filter((d) => !exclude.includes(d.id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const out: ChallengeDef[] = [];
  for (const d of pool) {
    if (out.length >= DAILY_COUNT) break;
    if (d.mode && out.some((o) => o.mode)) continue;
    if (out.some((o) => o.icon === d.icon && o.icon === 'ko')) continue; // never two KO counters on one day
    out.push(d);
  }
  return out;
}

/** Rolls the daily set / weekly at local midnight / Monday. Returns true if anything changed. */
function rollChallenges(p: Profile, t = Date.now()): boolean {
  let changed = false;
  const day = dayNumber(t);
  const valid = p.challenges.filter((c) => CHALLENGE_POOL.some((d) => d.id === c.id));
  if (p.chalDay !== day || valid.length !== p.challenges.length || !p.challenges.length) {
    p.challenges = dealDaily(day).map((d) => ({ id: d.id, progress: 0, claimed: false }));
    p.chalDay = day;
    changed = true;
  }
  const wk = weekNumber(t);
  if (p.chalWeek !== wk || !p.weekly || !WEEKLY_POOL.some((d) => d.id === p.weekly!.id)) {
    const d = WEEKLY_POOL[((wk % WEEKLY_POOL.length) + WEEKLY_POOL.length) % WEEKLY_POOL.length];
    p.weekly = { id: d.id, progress: 0, claimed: false };
    p.chalWeek = wk;
    changed = true;
  }
  return changed;
}
/** kept for older call sites (getProfile) */
function fillChallenges(p: Profile) {
  rollChallenges(p);
}

export interface ChallengeView extends ChallengeState {
  def: ChallengeDef;
  /** complete and not yet claimed (ready to claim) */
  done: boolean;
  weekly: boolean;
}

const view = (c: ChallengeState, weekly: boolean): ChallengeView | null => {
  const def = defOf(c.id);
  return def ? { ...c, def, weekly, done: !c.claimed && c.progress >= def.target } : null;
};

/** The day's 3 dailies followed by the weekly. Rolls over at midnight (persisted quietly). */
export function getChallenges(): ChallengeView[] {
  const p = getProfile();
  if (rollChallenges(p)) persistQuiet(p);
  const list = p.challenges.map((c) => view(c, false));
  if (p.weekly) list.push(view(p.weekly, true));
  return list.filter((v): v is ChallengeView => !!v);
}

/** ms until the daily challenges reset (local midnight) and the weekly (Monday 00:00). */
export function challengeResets(t = Date.now()) {
  const off = new Date(t).getTimezoneOffset() * 60000;
  const day = dayNumber(t);
  const wk = weekNumber(t);
  return { daily: (day + 1) * DAY + off - t, weekly: ((wk + 1) * 7 - 3) * DAY + off - t };
}

/** Claims a completed challenge: pays coins + xp and marks it claimed. Returns coins (0 if not claimable). */
export function claimChallenge(id: string): number {
  const p = getProfile();
  rollChallenges(p);
  const c = p.challenges.find((x) => x.id === id) ?? (p.weekly?.id === id ? p.weekly : undefined);
  const def = defOf(id);
  if (!c || !def || c.claimed || c.progress < def.target) return 0;
  c.claimed = true;
  p.coins += def.reward;
  saveProfile(p, { type: 'challenge', id, coins: def.reward });
  if (def.xp) addXp(def.xp);
  return def.reward;
}

/** One free swap per day: replaces an unfinished daily with a fresh one. Returns the new def or null. */
export function rerollChallenge(id: string): ChallengeDef | null {
  const p = getProfile();
  rollChallenges(p);
  const today = dayNumber();
  if (p.rerollDay === today) return null;
  const i = p.challenges.findIndex((c) => c.id === id);
  const old = CHALLENGE_POOL.find((d) => d.id === id);
  if (i < 0 || !old || p.challenges[i].claimed || p.challenges[i].progress >= old.target) return null;
  const others = p.challenges.filter((_, k) => k !== i).map((c) => defOf(c.id)!).filter(Boolean);
  const r = rng(today * 7919 + p.challenges.length);
  const pick = CHALLENGE_POOL.filter(
    (d) => !p.challenges.some((c) => c.id === d.id) && !(d.mode && others.some((o) => o.mode)) && !(d.icon === 'ko' && others.some((o) => o.icon === 'ko')),
  );
  if (!pick.length) return null;
  const nd = pick[Math.floor(r() * pick.length)];
  p.challenges[i] = { id: nd.id, progress: 0, claimed: false };
  p.rerollDay = today;
  saveProfile(p);
  return nd;
}

/** Bonus chest for clearing all of the day's dailies. */
export const CHALLENGE_BONUS = { coins: 300, cores: 1 };

export interface ChallengeBonusState {
  /** dailies claimed today */
  claimed: number;
  total: number;
  /** all dailies claimed, chest not opened yet */
  ready: boolean;
  /** chest already opened today */
  taken: boolean;
}

export function challengeBonusState(): ChallengeBonusState {
  const p = getProfile();
  if (rollChallenges(p)) persistQuiet(p);
  const claimed = p.challenges.filter((c) => c.claimed).length;
  const total = p.challenges.length;
  const taken = p.chalBonusDay === dayNumber();
  return { claimed, total, taken, ready: !taken && total > 0 && claimed >= total };
}

/** Opens today's bonus chest. Returns the reward, or null if not ready. */
export function claimChallengeBonus(): { coins: number; cores: number } | null {
  if (!challengeBonusState().ready) return null;
  const p = getProfile();
  p.chalBonusDay = dayNumber();
  p.coins += CHALLENGE_BONUS.coins;
  p.cores += CHALLENGE_BONUS.cores;
  saveProfile(p, { type: 'challenge', id: 'bonus', coins: CHALLENGE_BONUS.coins });
  return { ...CHALLENGE_BONUS };
}

export function canReroll() {
  return getProfile().rerollDay !== dayNumber();
}

function persistQuiet(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

/** Challenges a match with these stats would complete right now (live, for the in-match toast). Pure: changes nothing. */
export function previewChallenges(stats: MatchStats): ChallengeDef[] {
  const p = getProfile();
  const out: ChallengeDef[] = [];
  for (const c of [...p.challenges, ...(p.weekly ? [p.weekly] : [])]) {
    const def = defOf(c.id);
    if (!def || c.claimed || c.progress >= def.target) continue;
    const v = Math.max(0, def.measure(stats));
    const next = def.best ? Math.max(c.progress, v) : c.progress + v;
    if (next >= def.target) out.push(def);
  }
  return out;
}

export interface MatchRecordResult {
  /** challenge ids whose progress moved */
  progressed: string[];
  /** challenge ids that became complete with this match (ready to claim) */
  completed: string[];
}

/**
 * Feed a finished match. Updates lifetime stats and challenge progress (does NOT grant xp/coins;
 * main.ts keeps doing that with addXp/addCoins).
 */
export function recordMatch(stats: MatchStats): MatchRecordResult {
  const p = getProfile();
  p.stats.matches++;
  if (stats.position === 0) p.stats.wins++;
  if (stats.position >= 0 && stats.position < 3) p.stats.podiums++;
  p.stats.winStreak = stats.position === 0 ? p.stats.winStreak + 1 : 0;
  p.stats.bestStreak = Math.max(p.stats.bestStreak, p.stats.winStreak);
  p.stats.kills += Math.max(0, stats.kills | 0);
  p.stats.driftSeconds += Math.max(0, stats.driftSeconds ?? 0);
  p.recent.push({ mode: stats.mode, map: stats.map, position: stats.position, kills: Math.max(0, stats.kills | 0), xp: stats.xp, t: Date.now() });
  if (p.recent.length > RECENT_MAX) p.recent.splice(0, p.recent.length - RECENT_MAX);
  const progressed: string[] = [];
  const completed: string[] = [];
  rollChallenges(p);
  for (const c of [...p.challenges, ...(p.weekly ? [p.weekly] : [])]) {
    const def = defOf(c.id);
    if (!def || c.claimed || c.progress >= def.target) continue;
    const v = Math.max(0, def.measure(stats));
    if (!v) continue;
    const next = Math.min(def.target, def.best ? Math.max(c.progress, v) : c.progress + v);
    if (next === c.progress) continue;
    c.progress = next;
    progressed.push(c.id);
    if (next >= def.target) completed.push(c.id);
  }
  saveProfile(p);
  return { progressed, completed };
}

// ------------------------------------------------------------------ victory animations

/** Buys a victory animation (VICTORIES id) with coins. Same rules / events as purchase(). */
export function buyVictory(id: string): PurchaseResult {
  return purchase(itemKey('victory', id));
}

/** Equipped victory animation id (falls back to the free default if the saved one isn't owned). */
export function equippedVictory(s: Settings = loadSettings()): string {
  return owns(itemKey('victory', s.victory)) ? s.victory : DEFAULT_VICTORY;
}

/**
 * Equips an owned victory animation. Pass the live Settings object the menus share (so a later saveSettings
 * doesn't write the old choice back); without one the stored settings are updated. Returns false if not owned.
 */
export function equipVictory(id: string, s: Settings = loadSettings()): boolean {
  if (!VICTORIES.some((v) => v.id === id) || !owns(itemKey('victory', id))) return false;
  s.victory = id;
  saveSettings(s);
  window.dispatchEvent(new CustomEvent('bka:victory', { detail: id }));
  return true;
}
