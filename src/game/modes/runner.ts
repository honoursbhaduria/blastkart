import * as THREE from 'three';
import type { Kart } from '../kart';
import type { BotBrain, BotWorld } from '../bot';
import type { Controls } from '../../input';
import type { GameMode, ModeContext } from './types';
import { isEnemy as defaultIsEnemy, rankByScore } from './common';

/**
 * Glue between a running match and a GameMode. The match creates one after its own
 * WeaponSystem callbacks are wired (it chains them), then:
 *   - uses runner.botThink(brain, dt, botWorld) instead of brain.think(dt, botWorld)
 *   - calls runner.update(dt) after weapons/fx update
 *   - checks runner.canRespawn(kart) before showing the respawn countdown
 *   - follows runner.spectateTarget with the camera while the player is out
 *   - calls runner.dispose() when the match is torn down
 */
export class ModeRunner {
  private origDamage: ModeContext['weapons']['damage'];
  private prevKill: ModeContext['weapons']['onKill'];
  private prevRespawn: ModeContext['weapons']['onRespawn'];
  private goalPickup = { pos: new THREE.Vector3(), active: true };

  constructor(readonly mode: GameMode, readonly ctx: ModeContext) {
    const w = ctx.weapons;
    const m = mode;

    // friendly-fire filter: patch the instance so splash / mines / rockets all go through it
    this.origDamage = w.damage;
    const orig = w.damage.bind(w);
    w.damage = (attacker, victim, dmg, weapon, kx, kz) => {
      if (attacker && attacker !== victim && m.canDamage && !m.canDamage(attacker, victim)) return false;
      return orig(attacker, victim, dmg, weapon, kx, kz);
    };

    this.prevKill = w.onKill;
    w.onKill = (killer, victim, weapon) => {
      const r = m.onKill?.(killer, victim, weapon, ctx);
      if (r === false && killer) killer.score -= 1; // undo WeaponSystem's default +1
      if (m.canRespawn && !m.canRespawn(victim, ctx)) victim.respawnTimer = Infinity;
      this.prevKill?.(killer, victim, weapon);
    };

    this.prevRespawn = w.onRespawn;
    w.onRespawn = (k) => {
      m.onRespawn?.(k, ctx);
      this.prevRespawn?.(k);
    };

    m.setup(ctx);
  }

  /** Bot decision with mode filters: only hunts enemies, follows objective goals. */
  botThink(brain: BotBrain, dt: number, world: BotWorld): Controls {
    const k = brain.kart;
    const enemyFn = this.mode.isEnemy ?? defaultIsEnemy;
    const hint = k.alive ? this.mode.botHint?.(k, this.ctx) : null;
    const targets = hint?.targets ?? world.karts.filter((o) => o !== k && enemyFn(k, o));
    if (hint?.goal) {
      // drive to the objective: present it as the only "pickup" and hide the item so the brain seeks it
      this.goalPickup.pos.copy(hint.goal);
      const item = k.item;
      const ammo = k.ammo;
      k.item = null;
      k.ammo = 0;
      const c = brain.think(dt, { karts: targets, pickups: [this.goalPickup], arena: world.arena });
      k.item = item;
      k.ammo = ammo;
      return c;
    }
    return brain.think(dt, { karts: targets, pickups: world.pickups, arena: world.arena });
  }

  update(dt: number) {
    this.mode.update(dt, this.ctx);
  }

  canRespawn(k: Kart) {
    return this.mode.canRespawn ? this.mode.canRespawn(k, this.ctx) : true;
  }

  canDamage(a: Kart | null, v: Kart) {
    return !a || a === v || !this.mode.canDamage || this.mode.canDamage(a, v);
  }

  isEnemy(a: Kart, b: Kart) {
    return (this.mode.isEnemy ?? defaultIsEnemy)(a, b);
  }

  get spectateTarget(): Kart | null {
    return this.mode.spectateTarget ?? null;
  }

  rank(karts: Kart[]) {
    return this.mode.rank ? this.mode.rank(karts) : rankByScore(karts);
  }

  status() {
    return this.mode.status?.(this.ctx) ?? '';
  }

  kartColor(k: Kart) {
    return this.mode.kartColor?.(k) ?? null;
  }

  dispose() {
    const w = this.ctx.weapons;
    w.damage = this.origDamage;
    w.onKill = this.prevKill;
    w.onRespawn = this.prevRespawn;
    this.mode.dispose?.(this.ctx);
  }
}
