/**
 * Blastkart Arena wire protocol (JSON over WebSocket at /ws).
 * server/server.js implements exactly these shapes — keep them in sync.
 *
 * Model: client-authoritative movement. Each client sends its own kart state at 20 Hz;
 * the server aggregates the latest state of every player into a room snapshot at 20 Hz.
 * The server owns: match timer, scoreboard (from kill events), crate pickup claims.
 *
 * Timestamps: all `t`/`st` fields are SERVER clock ms. Clients estimate the offset from pong.
 * Limits: max message 4 KB, ~80 msgs/s per socket (excess dropped, sustained abuse = kick).
 */
import type { KartLook } from '../game/kart';
import type { ItemId } from '../game/items';

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 12;
/** versus rooms (Team Battle / Capture the Core): up to 8 per side, uneven sides allowed */
export const MAX_PLAYERS_VS = 16;
export const MAX_TEAM = 8;
export const VS_COUNTDOWN_SECONDS = 3;
export const STATE_HZ = 20;
export const MATCH_SECONDS = 180;
export const RESULTS_SECONDS = 10;
export const CRATE_RESPAWN_SECONDS = 6;
export const MAX_CRATES = 64;

/** Bit flags in NetState.f */
export const F_DRIFT = 1;
export const F_SHIELD = 2;
export const F_BOOST = 4;
export const F_SPIN = 8;
export const F_INVULN = 16;
/** the player's tab is hidden / their game stopped: still on the track, the attackers report the hits on them */
export const F_AWAY = 64;

/** Compact per-kart state (client -> server, and inside snapshots). */
export interface NetState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hp: number;
  alive: boolean;
  /** steering visual -1..1 */
  st: number;
  /** F_* bit flags */
  f: number;
  item: ItemId | null;
  /**
   * Optional (additive): the sender's estimate of SERVER-clock ms when this state was sampled. Receivers time the
   * interpolation with it (jitter-free); absent from older clients / stripped by older servers, the receipt time is used.
   */
  ts?: number;
}

export interface PlayerInfo {
  id: number;
  name: string;
  look: KartLook;
  /** versus rooms only: 0 = BLAZE, 1 = ION */
  team?: number;
  /** versus rooms only: lobby ready flag */
  ready?: boolean;
  /** versus rooms only: a bot seat (always ready; the room host's client drives it) */
  bot?: boolean;
  /** the player's game is not running (tab hidden / stopped) */
  away?: boolean;
}

export interface ScoreRow {
  id: number;
  name: string;
  kills: number;
  deaths: number;
  score: number;
  /** damage dealt (server tally from victims' hit reports); absent from older servers */
  dmg?: number;
  aliveSeconds?: number;
  captures?: number;
  /** Included on departed rows so a late joiner can render the same podium. */
  look?: KartLook;
  /** the player left during this round (kept for the results) */
  left?: boolean;
  /** the player's game is not running right now */
  away?: boolean;
  /** versus rooms only */
  team?: number;
}

/** free-for-all rooms: playing <-> results. Versus rooms: lobby -> countdown -> playing -> ended -> lobby. */
export type MatchPhase = 'playing' | 'results' | 'lobby' | 'countdown' | 'ended';

export type VersusModeId = 'team' | 'flag';

/**
 * Host's setup for a new private room. mode 'ffa' = private free-for-all code room; team/flag = versus room
 * (server clamps duration 720..1800 s; unknown map = random, resolved server-side). The server picks the code.
 */
export interface RoomConfig {
  mode: VersusModeId | 'ffa';
  map: string;
  duration: number;
  /** versus: seats per side FILL WITH BOTS fills to (1..8, default 4) */
  size?: number;
  /** crate pool: item ids random crates may roll (>= 2; absent = every item). Server drops unknown ids. */
  items?: ItemId[];
}

/** Full versus-room state, re-sent on every lobby change. */
export interface RoomInfo {
  mode: VersusModeId;
  map: string;
  duration: number;
  code: string;
  hostId: number;
  phase: MatchPhase;
  /** seconds left in the current phase (0 in lobby) */
  timeLeft: number;
  /** team scores [BLAZE, ION] */
  teams: [number, number];
  maxTeam: number;
  /** seats per side the room fills to with bots (a side that already has more raises it) */
  size: number;
  /** crate pool chosen by the host (absent = every item) */
  items?: ItemId[];
  players: Array<Required<Omit<PlayerInfo, 'bot'>> & { bot?: boolean }>;
}

export interface MatchInfo {
  phase: MatchPhase;
  /** seconds remaining in the current phase */
  timeLeft: number;
  /** increments on every restart */
  round: number;
  /** private free-for-all code rooms: the host's arena id and round length (s). Absent for quick play / versus. */
  map?: string;
  duration?: number;
  /** private rooms: the host's crate pool (absent = every item) */
  items?: ItemId[];
}

// ---------------- gameplay events (client -> server -> other clients) ----------------
export type Vec3 = [number, number, number];

export interface FireEvent { type: 'fire'; weapon: ItemId; origin: Vec3; dir: Vec3; targetId?: number }
/** Sent by the attacker; the victim applies the damage locally. */
/** sent by the VICTIM (or the host for a bot it drives): damage taken from attackerId since the last report */
export interface HitEvent { type: 'hit'; attackerId: number; victimId: number; dmg: number; weapon?: ItemId }
/** Sent by the VICTIM when it dies (server only accepts kill where sender == victimId). killerId -1 = self/environment. */
/** `away` (server only): knocked out while their game was not running (the server counted the attacker's hits) */
export interface KillEvent { type: 'kill'; killerId: number; victimId: number; weapon: ItemId | 'wall'; away?: boolean }
/** Claim request; the server answers with a ServerCrate message (first claim wins). */
export interface PickupEvent { type: 'pickup'; crateIndex: number }
/** Capture the Core (versus): the carrier reports its own capture; the server scores it (rate limited) and relays {type:'cap', team}. */
export interface CapEvent { type: 'cap'; team?: number }

/**
 * Capture the Core (versus): a player's own game reports ITS OWN action on core `core` (0 | 1 = the owning team);
 * the room host reports for the bots it drives. The server accepts or refuses and tells everyone (SCore).
 * grab: take the enemy core (pedestal or ground). return: touch your own dropped core. drop: knocked loose at x,z.
 * hand: pass it to teammate `to`. Deaths, leaving and tabbing away drop it server-side.
 */
export interface CoreEvent { type: 'core'; a: 'grab' | 'return' | 'drop' | 'hand'; core: number; x?: number; z?: number; to?: number }
/** one core as the server holds it. carrier: room id (0 = nobody). left: seconds until a dropped core returns. */
export interface CoreState { team: number; state: 'home' | 'carried' | 'dropped'; carrier: number; x: number; z: number; left: number }

export type GameEvent = FireEvent | HitEvent | KillEvent | PickupEvent | CapEvent | CoreEvent;

// ---------------- client -> server ----------------
/**
 * Room selection: `create` = open a private room (server picks the code; with `room` naming an existing versus room
 * and a versus `create`, that room is joined instead: rematch). `room` alone = join; an unknown code gets
 * error 'room not found' + close 4004 (never creates). Neither = free-for-all matchmaking.
 * `join` marks an explicit Join (informational). `token` = welcome.token from an earlier connection to this room:
 * reclaims the seat (id, side, host, score) for 15 s after a drop.
 */
/**
 * `auth` = account token (src/net/account.ts): the server uses the account's name and reclaims a dropped seat by
 * account id; a bad token gets error 'auth failed' + close 4009. `queue` (no room / create) = quick-play
 * matchmaking: 'queue' updates until the server forms a room (real players first, bots after the wait).
 */
export interface CHello { t: 'hello'; v: number; name: string; look: KartLook; room?: string; create?: RoomConfig; join?: boolean; token?: string; auth?: string; queue?: boolean }
/** First message of a presence-only socket (friends / invites). The server answers SSocial, then pushes. */
export interface CSocial { t: 'social'; v: number; auth: string }
/** `b` (room host only): states of the bots it drives, relayed in snapshots under the bots' ids. */
export interface CState { t: 'state'; s: NetState; b?: Array<{ id: number; s: NetState }> }
/** `as` (room host only): the event comes from that bot (fire / kill / cap are scored and relayed as the bot). */
export interface CEvent { t: 'ev'; e: GameEvent; as?: number }
export interface CPing { t: 'ping'; c: number }
/**
 * Versus lobby actions (max 8/s; only in lobby/countdown phase). A human joining a room that is full, or already at
 * RoomInfo.size on both sides, takes a bot's seat (the bot on the smaller side leaves: 'leave' message). ready: own flag. team: switch own side (refused if
 * that side has 8). move: host moves a player. start: host starts the 3 s lights once both sides have >= 1 player.
 * Everyone ready (both sides >= 1) starts the lights automatically. Any change during the lights aborts them.
 */
export type CLobby =
  | { t: 'lobby'; a: 'ready'; ready: boolean }
  | { t: 'lobby'; a: 'team'; team: 0 | 1 }
  | { t: 'lobby'; a: 'move'; id: number; team: 0 | 1 }
  /** host: remove a player (they get error 'kicked' + close 4005); a bot id just removes the bot */
  | { t: 'lobby'; a: 'kick'; id: number }
  /** host: one bot (default side: the smaller one) / bots into every open seat up to RoomInfo.size a side / drop a bot */
  | { t: 'lobby'; a: 'addBot'; team?: 0 | 1 }
  | { t: 'lobby'; a: 'fillBots' }
  | { t: 'lobby'; a: 'removeBot'; id: number }
  | { t: 'lobby'; a: 'start' }
  /** host: crate pool for the room (fewer than 2 valid ids = every item) */
  | { t: 'lobby'; a: 'items'; items: ItemId[] };
/** Quick chat phrase ids (server/chat.js keeps the same list). Fixed lines only: there is no free text. */
export const QUICK_CHAT = ['ready', 'wait', 'go', 'need1', 'fill', 'team', 'gg', 'nice', 'brb', 'host', 'thumbs', 'laugh', 'fire', 'salute'] as const;
export type QuickChatId = (typeof QUICK_CHAT)[number];
/** Quick chat line to the room (rate limited: burst 3, then 1 per 1.2 s). `as`: room host speaking for one of its bots. */
export interface CChat { t: 'chat'; q: QuickChatId; as?: number }
export type ClientMsg = CHello | CState | CEvent | CPing | CLobby | CSocial | CChat;

// ---------------- server -> client ----------------
export interface SWelcome {
  t: 'welcome';
  id: number;
  room: string;
  players: PlayerInfo[];
  match: MatchInfo;
  scores: ScoreRow[];
  /** crate indices currently taken */
  taken: number[];
  st: number;
  /** versus rooms only */
  versus?: RoomInfo;
  teams?: [number, number];
  /** seat token for a reconnect (CHello.token) */
  token?: string;
  /** Capture the Core rooms with a match running: where the cores are */
  cores?: CoreState[];
  /** quick-play rooms: the player whose client drives the bot seats (changes arrive as SHost) */
  host?: number;
}
/**
 * Errors: 'room not found' (4004), 'room full' (4002), 'server busy' (4006: too many rooms from this address),
 * 'protocol version mismatch' (4000), 'kicked' (4005), 'room idle' (4007), 'team full' (socket stays open).
 */
export interface SError { t: 'error'; msg: string }
/** Informational line for the player (e.g. a refused START: 'Both teams need a pilot'). */
export interface SNotice { t: 'notice'; msg: string }
export interface SJoin { t: 'join'; p: PlayerInfo }
export interface SLeave { t: 'leave'; id: number }
/** Snapshot: latest state of every player that has sent one. `t` = server receipt time of that state. */
export interface SSnap { t: 'snap'; st: number; k: Array<{ id: number; t: number; s: NetState }> }
/** Relayed event (`from` = sender id). Kill events are relayed after scoring. */
export interface SEvent { t: 'ev'; from: number; e: GameEvent }
/**
 * Crate state change. taken=true + by=<id>: claimed by that player (if by === you, grant the item).
 * denied=true is sent only to a requester who lost the race. taken=false: crate respawned.
 */
/** Capture the Core: the server's word on both cores, sent on every change (and at match start) */
export interface SCore { t: 'core'; cores: CoreState[] }
export interface SCrate { t: 'crate'; index: number; taken: boolean; by?: number; denied?: boolean }
/** `teams` (versus rooms): authoritative team scores [BLAZE, ION]. */
export interface SScore { t: 'score'; scores: ScoreRow[]; teams?: [number, number] }
/** Versus room state (lobby roster, teams, ready flags, host, phase). */
export interface SRoom { t: 'room'; room: RoomInfo }
/** Phase change. On 'results', `results` is the final sorted table. On 'playing' (restart) clients should respawn and reset stats. */
/** versus 'ended': winner 0 | 1 (-1 = draw), reason 'target' | 'time' | 'forfeit' (a side emptied). */
export interface SMatch { t: 'match'; match: MatchInfo; results?: ScoreRow[]; teams?: [number, number]; winner?: number; reason?: 'target' | 'time' | 'forfeit' }
export interface SPong { t: 'pong'; c: number; st: number }
/** Quick-play queue: `found` real players so far (names), `seats` karts per room, `left` seconds until bots fill in. */
export interface SQueue { t: 'queue'; found: number; seats: number; left: number; names: string[] }
/** Quick-play room: a new bot driver (the previous one left). */
export interface SHost { t: 'host'; id: number }
export type PresenceStatus = 'online' | 'lobby' | 'match' | 'offline';
/** Presence socket: accepted (own account). */
export interface SSocial { t: 'social'; player: { gameId: string; name: string; email: string | null; emailVerified: boolean } }
/** Presence socket: a friend's status; `room` (+ mode) when they are in a private room you can join. */
export interface SPresence { t: 'presence'; gameId: string; status: PresenceStatus; room?: string; mode?: string }
/** Presence socket: friend request in / accepted / removed (or declined). */
export interface SFriend { t: 'friend'; kind: 'request' | 'accepted' | 'removed'; from: { gameId: string; name: string } }
/** Presence socket: a friend invites you to their private room. */
export interface SInvite { t: 'invite'; from: { gameId: string; name: string }; room: string; mode: string; map?: string }
/** Quick chat line relayed to the room (`from` = speaker id, may be a bot). */
export interface SChat { t: 'chat'; from: number; q: QuickChatId }
export type ServerMsg = { t: 'health'; hp: number } | SChat | SWelcome | SError | SJoin | SLeave | SSnap | SEvent | SCrate | SCore | SScore | SMatch | SPong | SRoom | SNotice | SQueue | SHost | SSocial | SPresence | SFriend | SInvite;
export type ServerMsgType = ServerMsg['t'];
