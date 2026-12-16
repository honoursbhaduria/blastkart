import type * as THREE from 'three';
import type { Kart } from '../kart';
import type { Arena } from '../arena';
import type { WeaponSystem } from '../weapons';
import type { FX } from '../fx';
import type { ItemId } from '../items';
import type { CalloutOpts } from '../../ui/notify';

/** What a mode can see and do inside a running match (provided by src/game/match.ts). */
export interface ModeContext {
  scene: THREE.Scene;
  arena: Arena;
  karts: Kart[];
  player: Kart;
  weapons: WeaponSystem;
  fx: FX;
  /** in-match callout (src/ui/notify.ts): size / tone / team colour are guessed from the text unless given */
  toast(text: string, opts?: CalloutOpts): void;
  /** play a one-shot sound: see SfxName in src/audio/audio.ts */
  sound(name: string, pos?: THREE.Vector3): void;
  /** end the match now (results screen will show) */
  end(): void;
  /** HTML layer for mode-specific HUD widgets (absolutely positioned, pointer-events none) */
  hudLayer: HTMLElement;
}

export interface GameMode {
  id: string;
  name: string;
  description: string;
  /** team count (0 = free for all). Teams are stored on kart.team by the mode. */
  teams: number;
  /** two-sided team mode: listed in the landing's VS section (see VERSUS_MODES in index.ts) */
  versus?: boolean;
  /** most karts (player + bots) the mode supports; team modes: 2 x MAX_TEAM_SIZE */
  maxPlayers?: number;
  /** bot count the menu should preselect for this mode (team modes: a full 5v5 = 9 bots) */
  defaultBots?: number;
  /** called once after karts are spawned */
  setup(ctx: ModeContext): void;
  /** per frame, after physics + weapons */
  update(dt: number, ctx: ModeContext): void;
  /** called by match when a kill happens; return false to suppress default scoring */
  onKill?(killer: Kart | null, victim: Kart, weapon: ItemId | 'wall', ctx: ModeContext): boolean | void;
  /** should this kart respawn after dying? (default true) */
  canRespawn?(k: Kart, ctx: ModeContext): boolean;
  /** may `attacker` damage `victim`? (team modes block friendly fire) */
  canDamage?(attacker: Kart | null, victim: Kart): boolean;
  /** ranking used for results/standings (default by score) */
  rank?(karts: Kart[]): Kart[];
  /** short status line for HUD (e.g. "RED 12 — 9 BLUE") */
  status?(ctx: ModeContext): string;
  dispose?(ctx: ModeContext): void;

  // ---- optional extensions (src/game/modes/runner.ts wires these; all optional) ----
  /** are a and b on opposing sides? (default: any other kart) — bots only hunt enemies */
  isEnemy?(a: Kart, b: Kart): boolean;
  /** called after weapons respawn a kart (team modes move it next to their base) */
  onRespawn?(k: Kart, ctx: ModeContext): void;
  /** objective hint for a bot: drive to `goal` (no firing while doing so) and/or only hunt `targets` */
  botHint?(k: Kart, ctx: ModeContext): BotHint | null;
  /** kart to follow with the camera while the local player is dead and cannot respawn */
  spectateTarget?: Kart | null;
  /** team / role colour for a kart's name tag (css colour) */
  kartColor?(k: Kart): string | null;
  /** objective markers for the HUD minimap (world x/z). Optional: the HUD reads known modes directly otherwise. */
  minimapMarkers?(): { x: number; z: number; kind: 'zone' | 'base' | 'core' | 'carrier' | 'bay' | 'bomb' | 'coin' | 'can' | 'objective' | 'wall'; color?: string; r?: number; active?: boolean }[];
}

export interface BotHint {
  goal?: THREE.Vector3 | null;
  targets?: Kart[] | null;
}
