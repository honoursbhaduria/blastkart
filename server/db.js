// Account storage for the game server: Neon Postgres (DATABASE_URL) or an in-memory store with the same interface
// (local dev / tests without a database). Every method is async and returns plain objects:
//   player = { id, gameId, name, email, emailVerified, createdAt }
// Tables live in DB_SCHEMA (default public); every statement names the schema explicitly because the Neon pooler
// (PgBouncer, transaction mode) does not keep a session-level search_path.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'db', 'migrations');
const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,40}$/;

/** @returns {Promise<Store>} pg store when DATABASE_URL is set (unless STORE=memory), else memory */
export async function createStore(env = process.env, log = console.log) {
  if (env.STORE !== 'memory' && env.DATABASE_URL) {
    const s = new PgStore(env.DATABASE_URL, env.DB_SCHEMA || 'public', log);
    await s.migrate();
    return s;
  }
  log('[db] no DATABASE_URL: in-memory account store (accounts vanish on restart)');
  return new MemStore();
}

const rowPlayer = (r) =>
  r
    ? { id: r.id, gameId: r.game_id, name: r.name, email: r.email ?? null, emailVerified: !!r.email_verified, hasPassword: !!r.password_hash, createdAt: new Date(r.created_at).getTime() }
    : null;

export class PgStore {
  constructor(url, schema, log) {
    if (!SCHEMA_RE.test(schema)) throw new Error('bad DB_SCHEMA');
    this.kind = 'pg';
    this.schema = schema;
    this.log = log;
    this.s = `"${schema}"`;
    this.url = url;
    this.pool = null;
  }
  async init() {
    const { default: pg } = await import('pg');
    // sslmode=require is treated as verify-full by pg 8 (with a warning); say so explicitly
    const url = this.url.replace(/sslmode=(require|prefer|verify-ca)/, 'sslmode=verify-full');
    this.pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX) || 8, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 });
    this.pool.on('error', (e) => this.log(`[db] idle client error: ${e.message}`)); // a dropped idle connection must not crash the server
  }
  q(text, params) {
    return this.pool.query(text, params);
  }
  async migrate() {
    if (!this.pool) await this.init();
    const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    const c = await this.pool.connect();
    try {
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${this.s}`);
      await c.query(`CREATE TABLE IF NOT EXISTS ${this.s}.bk_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
      for (const f of files) {
        await c.query('BEGIN');
        try {
          // one migrator at a time (several server instances starting together)
          await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`bk-migrate-${this.schema}`]);
          const done = await c.query(`SELECT 1 FROM ${this.s}.bk_migrations WHERE name = $1`, [f]);
          if (!done.rowCount) {
            await c.query(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8').replaceAll('{{schema}}', this.s));
            await c.query(`INSERT INTO ${this.s}.bk_migrations (name) VALUES ($1)`, [f]);
            this.log(`[db] applied migration ${f}`);
          }
          await c.query('COMMIT');
        } catch (e) {
          await c.query('ROLLBACK').catch(() => undefined);
          throw e;
        }
      }
    } finally {
      c.release();
    }
    this.log(`[db] postgres ready (schema ${this.schema})`);
  }
  async close() {
    await this.pool?.end();
  }

  async createPlayer({ gameId, name, tokenHash }) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await c.query(`INSERT INTO ${this.s}.players (game_id, name, name_lower) VALUES ($1, $2, $3) RETURNING *`, [gameId, name, name.toLowerCase()]);
      await c.query(`INSERT INTO ${this.s}.sessions (token_hash, player_id) VALUES ($1, $2)`, [tokenHash, r.rows[0].id]);
      await c.query('COMMIT');
      return { player: rowPlayer(r.rows[0]) };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      if (e.code === '23505') return { error: String(e.constraint || '').includes('game_id') ? 'gameid_taken' : 'name_taken' };
      throw e;
    } finally {
      c.release();
    }
  }
  async playerBySession(tokenHash) {
    const r = await this.q(
      `UPDATE ${this.s}.sessions s SET last_used = now() FROM ${this.s}.players p WHERE s.token_hash = $1 AND p.id = s.player_id RETURNING p.*`,
      [tokenHash],
    );
    return rowPlayer(r.rows[0]);
  }
  async addSession(playerId, tokenHash) {
    await this.q(`INSERT INTO ${this.s}.sessions (token_hash, player_id) VALUES ($1, $2)`, [tokenHash, playerId]);
  }
  async deleteSession(tokenHash) {
    await this.q(`DELETE FROM ${this.s}.sessions WHERE token_hash = $1`, [tokenHash]);
  }
  async playerById(id) {
    return rowPlayer((await this.q(`SELECT * FROM ${this.s}.players WHERE id = $1`, [id])).rows[0]);
  }
  async playerByGameId(gameId) {
    return rowPlayer((await this.q(`SELECT * FROM ${this.s}.players WHERE game_id = $1`, [gameId])).rows[0]);
  }
  async playerByName(name) {
    return rowPlayer((await this.q(`SELECT * FROM ${this.s}.players WHERE name_lower = $1`, [name.toLowerCase()])).rows[0]);
  }
  async playerByEmail(email) {
    return rowPlayer((await this.q(`SELECT * FROM ${this.s}.players WHERE email = $1`, [email])).rows[0]);
  }
  /** which of these lower-cased names are taken */
  async takenNames(lowers) {
    const r = await this.q(`SELECT name_lower FROM ${this.s}.players WHERE name_lower = ANY($1::text[])`, [lowers]);
    return new Set(r.rows.map((x) => x.name_lower));
  }
  async rename(id, name) {
    try {
      const r = await this.q(`UPDATE ${this.s}.players SET name = $2, name_lower = $3 WHERE id = $1 RETURNING *`, [id, name, name.toLowerCase()]);
      return { player: rowPlayer(r.rows[0]) };
    } catch (e) {
      if (e.code === '23505') return { error: 'name_taken' };
      throw e;
    }
  }
  async setEmail(id, email, verified = true) {
    try {
      const r = await this.q(`UPDATE ${this.s}.players SET email = $2, email_verified = $3 WHERE id = $1 RETURNING *`, [id, email, verified]);
      return { player: rowPlayer(r.rows[0]) };
    } catch (e) {
      if (e.code === '23505') return { error: 'email_taken' };
      throw e;
    }
  }
  async touch(id) {
    await this.q(`UPDATE ${this.s}.players SET last_seen = now() WHERE id = $1`, [id]);
  }

  /** {player, hash} for an email (hash null when the account has no password), or null */
  async authByEmail(email) {
    const r = (await this.q(`SELECT * FROM ${this.s}.players WHERE email = $1`, [email])).rows[0];
    return r ? { player: rowPlayer(r), hash: r.password_hash ?? null } : null;
  }
  async passwordHash(id) {
    return (await this.q(`SELECT password_hash FROM ${this.s}.players WHERE id = $1`, [id])).rows[0]?.password_hash ?? null;
  }
  async setPassword(id, hash) {
    const r = await this.q(`UPDATE ${this.s}.players SET password_hash = $2 WHERE id = $1 RETURNING *`, [id, hash]);
    return rowPlayer(r.rows[0]);
  }
  /** sign every device of this player out */
  async deleteSessions(playerId) {
    await this.q(`DELETE FROM ${this.s}.sessions WHERE player_id = $1`, [playerId]);
  }
  async deletePlayer(id) {
    await this.q(`DELETE FROM ${this.s}.players WHERE id = $1`, [id]);
  }

  /** the whole profile jsonb ({pub: public snapshot, demo?: true, demoStatus?}) */
  async getProfile(id) {
    const r = await this.q(`SELECT profile FROM ${this.s}.players WHERE id = $1`, [id]);
    return r.rows[0]?.profile ?? null;
  }
  /** replace the public snapshot only (demo flags stay) */
  async setPublicProfile(id, pub) {
    await this.q(`UPDATE ${this.s}.players SET profile = jsonb_set(profile, '{pub}', $2::jsonb) WHERE id = $1`, [id, JSON.stringify(pub)]);
  }
  /** private touch-control settings (profile.controls), or null */
  async getControls(id) {
    const r = await this.q(`SELECT profile->'controls' AS c FROM ${this.s}.players WHERE id = $1`, [id]);
    return r.rows[0]?.c ?? null;
  }
  /** replace the private touch-control settings only */
  async setControls(id, controls) {
    await this.q(`UPDATE ${this.s}.players SET profile = jsonb_set(COALESCE(profile, '{}'::jsonb), '{controls}', $2::jsonb) WHERE id = $1`, [id, JSON.stringify(controls)]);
  }
  /** accepted-friendship date (ms) between a and b, or null */
  async friendsSince(a, b) {
    const r = await this.q(
      `SELECT updated_at FROM ${this.s}.friendships WHERE status = 'accepted' AND ((requester = $1 AND addressee = $2) OR (requester = $2 AND addressee = $1))`,
      [a, b],
    );
    return r.rows[0] ? new Date(r.rows[0].updated_at).getTime() : null;
  }

  /** the friendship row between a and b (either direction) */
  async relation(a, b) {
    const r = await this.q(
      `SELECT requester, addressee, status FROM ${this.s}.friendships WHERE (requester = $1 AND addressee = $2) OR (requester = $2 AND addressee = $1)`,
      [a, b],
    );
    return r.rows[0] ?? null;
  }
  async addRequest(from, to) {
    try {
      await this.q(`INSERT INTO ${this.s}.friendships (requester, addressee, status) VALUES ($1, $2, 'pending')`, [from, to]);
      return true;
    } catch (e) {
      if (e.code === '23505') return false;
      throw e;
    }
  }
  async acceptRequest(requester, addressee) {
    const r = await this.q(
      `UPDATE ${this.s}.friendships SET status = 'accepted', updated_at = now() WHERE requester = $1 AND addressee = $2 AND status = 'pending'`,
      [requester, addressee],
    );
    return r.rowCount > 0;
  }
  async deleteFriendship(a, b) {
    const r = await this.q(`DELETE FROM ${this.s}.friendships WHERE (requester = $1 AND addressee = $2) OR (requester = $2 AND addressee = $1)`, [a, b]);
    return r.rowCount > 0;
  }
  /** every row involving `id`, with the other player */
  async friendRows(id) {
    const r = await this.q(
      `SELECT f.requester, f.status, f.updated_at, p.*
         FROM ${this.s}.friendships f
         JOIN ${this.s}.players p ON p.id = CASE WHEN f.requester = $1 THEN f.addressee ELSE f.requester END
        WHERE f.requester = $1 OR f.addressee = $1
        ORDER BY p.name_lower`,
      [id],
    );
    return r.rows.map((x) => ({ other: rowPlayer(x), status: x.status, outgoing: x.requester === id, since: new Date(x.updated_at).getTime(), profile: x.profile ?? {} }));
  }
  async countRows(id) {
    const r = await this.q(
      `SELECT count(*) FILTER (WHERE status = 'accepted')::int AS friends, count(*) FILTER (WHERE status = 'pending' AND requester = $1)::int AS outgoing
         FROM ${this.s}.friendships WHERE requester = $1 OR addressee = $1`,
      [id],
    );
    return r.rows[0];
  }
  async friendIds(id) {
    const r = await this.q(
      `SELECT CASE WHEN requester = $1 THEN addressee ELSE requester END AS id FROM ${this.s}.friendships WHERE (requester = $1 OR addressee = $1) AND status = 'accepted'`,
      [id],
    );
    return r.rows.map((x) => x.id);
  }

  async putCode({ email, purpose, playerId, codeHash, expires }) {
    await this.q(
      `INSERT INTO ${this.s}.login_codes (email, purpose, player_id, code_hash, expires_at, attempts, created_at)
       VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), 0, now())
       ON CONFLICT (email, purpose) DO UPDATE SET player_id = EXCLUDED.player_id, code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, created_at = now()`,
      [email, purpose, playerId, codeHash, expires],
    );
  }
  /** one attempt at a code: ok + the player it was issued for, or 'none' | 'expired' | 'bad' | 'too_many' */
  async checkCode(email, purpose, codeHash, maxAttempts) {
    const r = await this.q(
      `UPDATE ${this.s}.login_codes SET attempts = attempts + 1 WHERE email = $1 AND purpose = $2
       RETURNING player_id, code_hash, attempts, (expires_at < now()) AS expired`,
      [email, purpose],
    );
    const row = r.rows[0];
    if (!row) return { error: 'none' };
    if (row.expired) return { error: 'expired' };
    if (row.attempts > maxAttempts) return { error: 'too_many' };
    if (row.code_hash !== codeHash) return { error: 'bad' };
    await this.q(`DELETE FROM ${this.s}.login_codes WHERE email = $1 AND purpose = $2`, [email, purpose]);
    return { ok: true, playerId: row.player_id };
  }
}

/** Same interface, process memory only (dev / tests). */
export class MemStore {
  constructor() {
    this.kind = 'memory';
    this.players = new Map(); // id -> row
    this.sessions = new Map(); // tokenHash -> playerId
    this.friends = []; // {requester, addressee, status, updated}
    this.codes = new Map(); // email|purpose -> row
  }
  async migrate() {}
  async close() {}
  pub(r) {
    return r ? { id: r.id, gameId: r.gameId, name: r.name, email: r.email ?? null, emailVerified: r.emailVerified ?? !!r.email, hasPassword: !!r.passwordHash, createdAt: r.createdAt } : null;
  }
  find(fn) {
    for (const r of this.players.values()) if (fn(r)) return r;
    return null;
  }
  async createPlayer({ gameId, name, tokenHash }) {
    if (this.find((r) => r.gameId === gameId)) return { error: 'gameid_taken' };
    if (this.find((r) => r.name.toLowerCase() === name.toLowerCase())) return { error: 'name_taken' };
    const r = { id: randomUUID(), gameId, name, email: null, createdAt: Date.now() };
    this.players.set(r.id, r);
    this.sessions.set(tokenHash, r.id);
    return { player: this.pub(r) };
  }
  async playerBySession(h) {
    return this.pub(this.players.get(this.sessions.get(h)));
  }
  async addSession(id, h) {
    this.sessions.set(h, id);
  }
  async deleteSession(h) {
    this.sessions.delete(h);
  }
  async playerById(id) {
    return this.pub(this.players.get(id));
  }
  async playerByGameId(g) {
    return this.pub(this.find((r) => r.gameId === g));
  }
  async playerByName(n) {
    return this.pub(this.find((r) => r.name.toLowerCase() === n.toLowerCase()));
  }
  async playerByEmail(e) {
    return this.pub(this.find((r) => r.email === e));
  }
  async takenNames(lowers) {
    const all = new Set([...this.players.values()].map((r) => r.name.toLowerCase()));
    return new Set(lowers.filter((n) => all.has(n)));
  }
  async rename(id, name) {
    const o = this.find((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase());
    if (o) return { error: 'name_taken' };
    const r = this.players.get(id);
    r.name = name;
    return { player: this.pub(r) };
  }
  async setEmail(id, email, verified = true) {
    if (this.find((r) => r.id !== id && r.email === email)) return { error: 'email_taken' };
    const r = this.players.get(id);
    r.email = email;
    r.emailVerified = verified;
    return { player: this.pub(r) };
  }
  async touch() {}
  async authByEmail(email) {
    const r = this.find((x) => x.email === email);
    return r ? { player: this.pub(r), hash: r.passwordHash ?? null } : null;
  }
  async passwordHash(id) {
    return this.players.get(id)?.passwordHash ?? null;
  }
  async setPassword(id, hash) {
    const r = this.players.get(id);
    if (!r) return null;
    r.passwordHash = hash;
    return this.pub(r);
  }
  async deleteSessions(playerId) {
    for (const [h, id] of this.sessions) if (id === playerId) this.sessions.delete(h);
  }
  async deletePlayer(id) {
    this.players.delete(id);
    for (const [h, pid] of this.sessions) if (pid === id) this.sessions.delete(h);
    this.friends = this.friends.filter((f) => f.requester !== id && f.addressee !== id);
  }
  async getProfile(id) {
    const r = this.players.get(id);
    return r ? (r.profile ?? {}) : null;
  }
  async setPublicProfile(id, pub) {
    const r = this.players.get(id);
    if (r) r.profile = { ...(r.profile ?? {}), pub };
  }
  async getControls(id) {
    return this.players.get(id)?.profile?.controls ?? null;
  }
  async setControls(id, controls) {
    const r = this.players.get(id);
    if (r) r.profile = { ...(r.profile ?? {}), controls };
  }
  async friendsSince(a, b) {
    const f = this.friends[this.pairIdx(a, b)];
    return f && f.status === 'accepted' ? f.updated : null;
  }
  pairIdx(a, b) {
    return this.friends.findIndex((f) => (f.requester === a && f.addressee === b) || (f.requester === b && f.addressee === a));
  }
  async relation(a, b) {
    const f = this.friends[this.pairIdx(a, b)];
    return f ? { requester: f.requester, addressee: f.addressee, status: f.status } : null;
  }
  async addRequest(from, to) {
    if (this.pairIdx(from, to) >= 0) return false;
    this.friends.push({ requester: from, addressee: to, status: 'pending', updated: Date.now() });
    return true;
  }
  async acceptRequest(requester, addressee) {
    const f = this.friends.find((x) => x.requester === requester && x.addressee === addressee && x.status === 'pending');
    if (!f) return false;
    f.status = 'accepted';
    f.updated = Date.now();
    return true;
  }
  async deleteFriendship(a, b) {
    const i = this.pairIdx(a, b);
    if (i < 0) return false;
    this.friends.splice(i, 1);
    return true;
  }
  async friendRows(id) {
    return this.friends
      .filter((f) => f.requester === id || f.addressee === id)
      .map((f) => {
        const o = this.players.get(f.requester === id ? f.addressee : f.requester);
        return { other: this.pub(o), status: f.status, outgoing: f.requester === id, since: f.updated, profile: o.profile ?? {} };
      })
      .sort((a, b) => a.other.name.toLowerCase().localeCompare(b.other.name.toLowerCase()));
  }
  async countRows(id) {
    const mine = this.friends.filter((f) => f.requester === id || f.addressee === id);
    return { friends: mine.filter((f) => f.status === 'accepted').length, outgoing: mine.filter((f) => f.status === 'pending' && f.requester === id).length };
  }
  async friendIds(id) {
    return this.friends.filter((f) => f.status === 'accepted' && (f.requester === id || f.addressee === id)).map((f) => (f.requester === id ? f.addressee : f.requester));
  }
  async putCode({ email, purpose, playerId, codeHash, expires }) {
    this.codes.set(`${email}|${purpose}`, { playerId, codeHash, expires, attempts: 0 });
  }
  async checkCode(email, purpose, codeHash, maxAttempts) {
    const k = `${email}|${purpose}`;
    const c = this.codes.get(k);
    if (!c) return { error: 'none' };
    c.attempts++;
    if (Date.now() > c.expires) return { error: 'expired' };
    if (c.attempts > maxAttempts) return { error: 'too_many' };
    if (c.codeHash !== codeHash) return { error: 'bad' };
    this.codes.delete(k);
    return { ok: true, playerId: c.playerId };
  }
}
