import './modes.css';
import type { GameMode } from './types';
import { FreeForAll } from './ffa';
import { TeamBattle } from './team';
import { Royale } from './royale';
import { HotBomb } from './hotbomb';
import { CaptureCore } from './flag';
import { CoinRush } from './coins';
import { Spotlight } from './spotlight';
import { TurfBurn } from './turf';
import { FuelHaul } from './haul';

export type { GameMode, ModeContext, BotHint } from './types';
export { ModeRunner } from './runner';
export { isEnemy, teamOf, TEAMS, MAX_TEAM_SIZE, botsForTeamSize } from './common';

const FACTORIES: Record<string, () => GameMode> = {
  ffa: () => new FreeForAll(),
  team: () => new TeamBattle(),
  royale: () => new Royale(),
  hotbomb: () => new HotBomb(),
  flag: () => new CaptureCore(),
  coins: () => new CoinRush(),
  spotlight: () => new Spotlight(),
  turf: () => new TurfBurn(),
  haul: () => new FuelHaul(),
};

/** Catalogue for menus (id / name / description / teams). Use getMode() to get a fresh instance per match. */
export const MODES: GameMode[] = Object.values(FACTORIES).map((f) => f());

/** Two-sided team modes for the landing's VS section (Team Battle, Capture the Core). Up to 5v5: pass settings.bots = botsForTeamSize(n). */
export const VERSUS_MODES: GameMode[] = MODES.filter((m) => m.versus);

/** A NEW mode instance (modes are stateful) — unknown ids fall back to Free-For-All. */
export function getMode(id: string | undefined | null): GameMode {
  return (FACTORIES[id ?? ''] ?? FACTORIES.ffa)();
}
