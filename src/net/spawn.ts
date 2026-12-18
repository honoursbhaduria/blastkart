/**
 * Online free-for-all start position (pure: unit tested in dev/net/client.test.ts).
 *
 * Every player's game places only its own kart; the others receive it. The spot therefore has to come from things
 * all players share, never from local order or a local shuffle: with those, real players regularly started inside
 * each other (bots never did, because the one game that drives them hands out their spots).
 *
 * Room ids are handed out one by one, so `id + shift` over the spawn list gives every player in the room a
 * different slot (as long as the room has no more players than spawns); the shift comes from the room code and
 * the round, so each round starts everyone somewhere else.
 */
export function netSpawnSlot(id: number, room: string, round: number, n: number): number {
  if (!(n > 0)) return 0;
  let h = 2166136261 ^ (round | 0);
  for (let i = 0; i < room.length; i++) h = Math.imul(h ^ room.charCodeAt(i), 16777619);
  const shift = (h >>> 0) % n;
  return (((Math.trunc(id) + shift) % n) + n) % n;
}
