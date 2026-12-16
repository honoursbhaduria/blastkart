import type { Kart } from '../game/kart';
import type { WreckSystem } from '../game/wreck';
import type { RemoteKartSync } from './client';

/**
 * Online remote karts' life cycle (shared by match.ts and the headless net tests in dev/net/):
 * snapshots drive them, a kill event knocks them down at once, a snapshot respawn hands the mesh back.
 */

/** Per frame, BEFORE WreckSystem.update: interpolate every remote; a kart that came back gets its mesh restored. */
export function driveRemotes(karts: Iterable<Kart>, sync: RemoteKartSync, wreck: WreckSystem, now: number) {
  for (const k of karts) {
    const was = k.alive;
    sync.apply(k, now);
    if (!was && k.alive) remoteRespawned(k, wreck);
  }
}

/**
 * A remote kill event arrived; returns true when the caller should play the wreck (+ explosion) for it.
 * - usual case (event ahead of the snapshots, drawn about a ping behind, which still say alive): hold it down now,
 *   so the wreck starts on a dead kart and plays once, in full;
 * - the snapshots already showed it dead: wreck it now if that death has not been wrecked yet;
 * - a duplicate (already wrecked / wrecked moments ago): nothing.
 * A kill can't arrive after the snapshots of the respawn that followed it: the victim sends it before any later
 * state and the server relays it at once, snapshots only at its next tick, over the same ordered socket.
 */
export function remoteDown(k: Kart, sync: RemoteKartSync, wreck: WreckSystem, now = performance.now()) {
  if (wreck.isWrecked(k) || wreck.startedWithin(k, 2.5)) return false;
  sync.markDead(k.id, now);
  k.alive = false;
  k.hp = 0;
  k.shieldTime = k.boostTime = k.spinTime = k.invulnTime = 0;
  k.item = null;
  return true;
}

/** A remote kart is alive again: drop any wreck, upright mesh with every wheel, no leftover effects, then the drop-in. */
export function remoteRespawned(k: Kart, wreck: WreckSystem) {
  wreck.release(k);
  wreck.restoreMesh(k);
  k.applyVisuals();
  wreck.dropIn(k, false);
}
