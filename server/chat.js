// Quick chat (room lobby + match): fixed phrase ids only, no free text.
// Client -> server {t:'chat', q, as?}: `as` = the room host speaking for one of its bots.
// Server -> room {t:'chat', from, q}. Rate limit per speaker: burst 3, then one line per 1.2 s.
// Keep the id list in sync with src/net/protocol.ts QUICK_CHAT.
export const QUICK_CHAT = ['ready', 'wait', 'go', 'need1', 'fill', 'team', 'gg', 'nice', 'brb', 'host', 'thumbs', 'laugh', 'fire', 'salute'];
const IDS = new Set(QUICK_CHAT);
const BURST = 3;
const REFILL_MS = 1200;

/** token bucket on the speaker (a client or a bot member); true = may speak now */
function take(p, t) {
  if (p.chatTokens === undefined) {
    p.chatTokens = BURST;
    p.chatAt = t;
  }
  p.chatTokens = Math.min(BURST, p.chatTokens + (t - p.chatAt) / REFILL_MS);
  p.chatAt = t;
  if (p.chatTokens < 1) return false;
  p.chatTokens -= 1;
  return true;
}

/** c: sending client (already in a room). Relays to that room only. */
export function handleChat(c, m) {
  const room = c.room;
  if (!room || typeof m.q !== 'string' || !IDS.has(m.q)) return;
  let speaker = c;
  if (m.as !== undefined) {
    const b = Number.isInteger(m.as) && room.hostId === c.id ? room.players.get(m.as) : null;
    if (!b?.bot) return;
    speaker = b;
  }
  if (!take(speaker, Date.now())) return;
  room.broadcast({ t: 'chat', from: speaker.id, q: m.q });
}
