/**
 * Accounts + friends UI: first-launch name picker, account popup (game ID, link email, restore on another device),
 * the FRIENDS sheet (search by game ID / exact name, requests, friends with live status, Invite / Join), toasts and
 * inbox rows for requests and invites, and the INVITE button in a versus room lobby.
 * Data + server calls: src/net/account.ts. Joining a room goes through window 'bka:join-room' (main.ts).
 */
import './friends.css';
import { esc } from './dom';
import { UI_ICONS as I } from './icons';
import { X_ICONS as X } from './icons-extra';
import { notify, achievement, pushInbox, removeInbox } from './notify';
import { openPopup, touchKeyboard, type PopupHandle } from './popup';
import { MODES } from '../game/modes';
import { MAPS } from '../game/maps';
import { BODIES } from '../game/cosmetics';
import { staticThumb } from './thumbStatic';
import { rankEmblem } from './landing';
import {
  apiBase,
  loginWithPassword,
  registerWithPassword,
  resetStart,
  resetFinish,
  changePassword,
  checkName,
  createAccount,
  emailStart,
  emailVerify,
  friendAction,
  getAccount,
  getFriends,
  getPlayerCard,
  inviteFriend,
  loadFriends,
  queueInvite,
  searchPlayers,
  serverConfig,
  signOut,
  type FriendRow,
  type PlayerCard,
  type SearchResult,
} from '../net/account';
import type { SFriend, SInvite } from '../net/client';

const NAME_OK = /^[A-Za-z0-9_.-]+(?: [A-Za-z0-9_.-]+)*$/;
/** same rule as the server: 2-14 letters / digits / _ . - with single inner spaces */
export const cleanPilotName = (raw: string) => {
  const v = raw.replace(/\s+/g, ' ').trim();
  return v.length >= 2 && v.length <= 14 && NAME_OK.test(v) ? v : null;
};
const STATUS_LABEL: Record<string, string> = { match: 'In a match', lobby: 'In a lobby', online: 'Online', offline: 'Offline' };
const modeName = (id?: string) => (id === 'ffa' ? 'Free-for-all' : (MODES.find((m) => m.id === id)?.name ?? 'Private room'));
const mapName = (id?: string) => MAPS.find((m) => m.id === id)?.name ?? '';
const ERR: Record<string, string> = {
  offline: 'Server unreachable. Try again in a moment',
  rate_limited: 'Too many tries. Wait a minute',
  not_found: 'No pilot with that game ID or name',
  bad_game_id: 'Game IDs look like BK-7F3Q2',
  self: 'That is you',
  too_many_friends: 'Friends list is full (200)',
  too_many_requests: 'Too many pending requests',
  not_friends: 'Only friends can be invited',
  not_in_room: 'Open a private room first',
  unauthorized: 'Sign in again',
  name_taken: 'That name is taken',
  invalid_name: '2-14 letters, numbers, _ . -',
  reserved: 'That name is reserved',
  email_unavailable: 'Email login is coming soon',
  email_taken: 'That email is linked to another pilot',
  bad_email: 'Check the email address',
  bad_code: 'Wrong code',
  code_expired: 'Code expired. Send a new one',
  too_many_attempts: 'Too many tries. Send a new code',
  email_failed: 'Could not send the email. Try later',
  accounts_unavailable: 'Accounts are offline right now',
  starting: 'Server is starting. Try again in a moment',
};
const errLine = (code?: string) => ERR[code ?? ''] ?? 'Something went wrong';

export async function copyText(t: string) {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
/** a COPY button: flips to COPIED for a moment */
export function bindCopy(btn: HTMLElement, text: () => string) {
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const ok = await copyText(text());
    const was = btn.dataset.label ?? btn.textContent ?? 'Copy';
    btn.dataset.label = was;
    btn.textContent = ok ? 'Copied' : 'Copy failed';
    btn.classList.add('done');
    setTimeout(() => {
      btn.textContent = was;
      btn.classList.remove('done');
    }, 1400);
  });
}

export const joinRoom = (code: string) => window.dispatchEvent(new CustomEvent('bka:join-room', { detail: code }));

// ------------------------------------------------------------------ toasts + inbox for live pushes
window.addEventListener('bka:social', (e) => {
  const m = (e as CustomEvent<SFriend | SInvite>).detail;
  if (m.t === 'invite') {
    const where = [modeName(m.mode), mapName(m.map)].filter(Boolean).join(' · ');
    notify({
      kind: 'social',
      eyebrow: 'Race invite',
      icon: X.friends,
      title: `${m.from.name} invited you`,
      body: where || 'Private room',
      sub: `ROOM ${m.room}`,
      duration: 15000,
      important: true,
      actions: [
        { label: 'Join', primary: true, run: () => joinRoom(m.room) },
        { label: 'Decline', run: () => removeInbox(`inv-${m.room}`) },
      ],
    });
    pushInbox({ id: `inv-${m.room}`, kind: 'social', title: `${m.from.name} invited you`, body: `${where} · Room ${m.room}`, action: `join:${m.room}`, actionLabel: 'Join' });
  } else if (m.kind === 'request') {
    notify({
      kind: 'social',
      eyebrow: 'Friend request',
      icon: X.friends,
      title: `${m.from.name} wants to race`,
      sub: m.from.gameId,
      duration: 10000,
      actions: [
        { label: 'Accept', primary: true, run: () => void friendAction('accept', m.from.gameId) },
        { label: 'Later' },
      ],
    });
    pushInbox({ id: `fr-${m.from.gameId}`, kind: 'social', title: 'Friend request', body: `${m.from.name} · ${m.from.gameId}`, action: 'friends', actionLabel: 'Open' });
  } else if (m.kind === 'accepted') {
    notify({ kind: 'social', eyebrow: 'New friend', icon: X.friends, title: `${m.from.name} is your friend now`, sub: m.from.gameId });
    removeInbox(`fr-${m.from.gameId}`);
  } else removeInbox(`fr-${m.from.gameId}`);
});
// friends coming online / going offline: short toasts, rate-limited (per friend every 10 min, at most 3 a minute)
const seenPresence = new Map<string, number>();
let presenceBurst: number[] = [];
window.addEventListener('bka:presence', (e) => {
  const d = (e as CustomEvent<{ gameId: string; name: string; from: string; to: string }>).detail;
  const came = d.from === 'offline' && d.to !== 'offline';
  const went = d.from !== 'offline' && d.to === 'offline';
  if (!came && !went) return;
  const now = Date.now();
  presenceBurst = presenceBurst.filter((t) => now - t < 60000);
  if (now - (seenPresence.get(d.gameId) ?? 0) < 600000 || presenceBurst.length >= 3) return;
  seenPresence.set(d.gameId, now);
  presenceBurst.push(now);
  notify({ kind: 'social', eyebrow: came ? 'Friend online' : 'Friend offline', icon: X.friends, title: came ? `${d.name} is online` : `${d.name} went offline`, duration: 3500 });
});
// requests answered elsewhere drop their inbox row
window.addEventListener('bka:friends', () => {
  const inc = new Set(getFriends().incoming.map((x) => x.gameId));
  if (!getFriends().loaded) return;
  try {
    const raw = JSON.parse(localStorage.getItem('bka.inbox.v1') ?? '[]') as { id: string }[];
    for (const r of raw) if (r.id.startsWith('fr-') && !inc.has(r.id.slice(3))) removeInbox(r.id);
  } catch {
    /* ignore */
  }
});

// ------------------------------------------------------------------ name picker = create your pilot (sign up)
const PENDING = 'bka.pendingName';
/** a name picked while the accounts server was away: claimed automatically once it answers */
export const pendingName = () => {
  try {
    return localStorage.getItem(PENDING);
  } catch {
    return null;
  }
};
const setPending = (v: string | null) => {
  try {
    if (v) localStorage.setItem(PENDING, v);
    else localStorage.removeItem(PENDING);
  } catch {
    /* storage blocked */
  }
};
/** new pilot: the big achievement moment (name + game ID with COPY); signing in to an existing one: a toast */
const signedInNote = (created = true) => {
  const a = getAccount();
  if (!a) return;
  if (created) achievement({ eyebrow: 'Pilot created', title: a.name, body: 'Friends find you with your game ID', sub: a.gameId, copy: a.gameId, icon: I.user });
  else notify({ kind: 'success', eyebrow: 'Signed in', icon: I.user, title: a.name, body: 'Friends find you with your game ID', sub: a.gameId, copy: a.gameId, important: true });
};
/** accounts are "down" (old server without /api, 404/5xx) vs merely asleep / unreachable (status 0) */
const unavailable = (e?: string) => !e || e === 'bad_response' || e === 'not found' || e === 'accounts_unavailable' || e === 'no_account';

/**
 * Boot: a name saved locally while accounts were offline gets claimed as soon as the server answers.
 * Taken by now -> the picker opens with suggestions. Resolves true when an account now exists.
 */
export async function claimPendingName(o: { onLocal?(name: string): void; onDone?(name: string): void } = {}) {
  const v = pendingName();
  if (!v || getAccount()) return !!getAccount();
  if (!(await serverConfig())) return false;
  const r = await createAccount(v);
  if (r.ok) {
    setPending(null);
    signedInNote();
    o.onDone?.(v);
    return true;
  }
  if (r.error === 'name_taken' || r.error === 'reserved' || r.error === 'invalid_name') {
    setPending(null);
    openNamePicker({ initial: v, onDone: o.onDone, onLocal: o.onLocal, why: r.error === 'name_taken' ? `${v} was taken while you were offline. Pick another` : undefined });
  }
  return false;
}

/** is the accounts API there? ok / missing (old server build, 404, not JSON) / asleep (no answer: cold start, offline) */
export async function accountsProbe(): Promise<'ok' | 'missing' | 'asleep'> {
  if (await serverConfig()) return 'ok';
  try {
    const r = await fetch(`${apiBase()}/config`, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    return r.status >= 500 ? 'asleep' : 'missing'; // 404 / index.html: no accounts on this server
  } catch {
    return 'asleep';
  }
}

let pickerOpen: PopupHandle | null = null;
/**
 * Create your pilot: a unique name IS the account (guest sign-up; email can be linked later to sign in elsewhere).
 * Live availability check with suggestions. When the accounts server is unavailable the name is saved on this
 * device (onLocal) and claimed automatically later. onDone(name) after the account exists.
 */
export function openNamePicker(o: { initial?: string; onDone?(name: string): void; onLocal?(name: string): void; title?: string; why?: string } = {}) {
  if (pickerOpen) return pickerOpen;
  const start = cleanPilotName(o.initial ?? '') && !/^pilot$/i.test(o.initial ?? '') ? o.initial! : '';
  let seq = 0;
  let busy = false;
  let local = false; // accounts unavailable: save on this device
  let waking = 0; // performance.now() when "waking up" retries started
  const p = openPopup({
    title: o.title ?? 'Create your pilot',
    kicker: 'Sign up · free',
    icon: I.user,
    size: 'sm',
    className: 'np-pop',
    body: `<p class="pp-p np-lead">${o.why ? esc(o.why) : 'Pick the name every other pilot sees. Names are one of a kind, and the name is your account: you get a game ID friends can add.'}</p>
      <div class="np-field"><input class="np-in" maxlength="14" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Pilot name" placeholder="Your name" value="${esc(start)}"/><span class="np-state" aria-live="polite"></span></div>
      <div class="np-sug" hidden><span class="np-k">Free</span><span class="np-chips"></span></div>
      <div class="pp-err" aria-live="polite"></div>
      <p class="np-alt">Already have a pilot? <button type="button" class="np-link">Sign in with email</button></p>`,
    actions: [
      { label: 'Later', id: 'later' },
      {
        label: 'Create pilot',
        id: 'go',
        primary: true,
        run: () => {
          void submit();
          return false;
        },
      },
    ],
    onClose: () => {
      pickerOpen = null;
      seq++;
    },
  });
  pickerOpen = p;
  const input = p.q<HTMLInputElement>('.np-in');
  const state = p.q('.np-state');
  const sug = p.q('.np-sug');
  const chips = p.q('.np-chips');
  const err = p.q('.pp-err');
  const lead = p.q('.np-lead');
  const go = p.el.querySelector<HTMLButtonElement>('[data-x=go]');
  const setState = (cls: string, text: string) => {
    state.className = `np-state ${cls}`;
    state.innerHTML = cls === 'wait' ? `<i class="np-spin" aria-hidden="true"></i>${esc(text)}` : esc(text);
  };
  const setGo = (label: string, dis = false) => {
    if (!go) return;
    const sp = go.querySelector('span');
    (sp ?? go).textContent = label;
    go.disabled = dis;
    go.classList.toggle('busy', dis && busy);
  };
  const goLocal = () => {
    local = true;
    lead.innerHTML = '<b>Online accounts are offline right now.</b> Your name is saved on this device and claimed for you as soon as they are back.';
    p.el.querySelector('.np-alt')?.setAttribute('hidden', '');
    setGo('Save name');
    check();
  };
  const showSug = (list: string[]) => {
    sug.hidden = !list.length;
    chips.innerHTML = list.map((x) => `<button type="button" class="np-chip">${esc(x)}</button>`).join('');
    chips.querySelectorAll<HTMLButtonElement>('.np-chip').forEach((b) =>
      b.addEventListener('click', () => {
        input.value = b.textContent ?? '';
        check();
        input.focus();
      }),
    );
  };
  let t = 0;
  const RULE = '2-14 letters, numbers, _ . -';
  const check = () => {
    clearTimeout(t);
    err.textContent = '';
    const v = cleanPilotName(input.value);
    if (!input.value.trim()) return setState('', '');
    if (!v) {
      showSug([]);
      return setState('bad', RULE);
    }
    if (local) return setState('ok', 'Saved on this device');
    setState('wait', 'Checking');
    const my = ++seq;
    t = window.setTimeout(async () => {
      const r = await checkName(v);
      if (my !== seq || !p.el.isConnected) return;
      if (r.ok) {
        showSug([]);
        setState('ok', 'Available');
      } else if (r.reason === 'offline') {
        // asleep (free host cold start): keep asking quietly
        setState('wait', 'Server is waking up');
        t = window.setTimeout(() => my === seq && p.el.isConnected && check(), 5000);
      } else {
        showSug(r.suggestions);
        setState('bad', r.reason === 'taken' ? 'Taken' : r.reason === 'reserved' ? 'Reserved' : RULE);
      }
    }, 280);
  };
  input.addEventListener('input', check);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') void submit();
  });
  const saveLocal = (v: string) => {
    setPending(v);
    p.close();
    o.onLocal?.(v);
    notify({ kind: 'warn', eyebrow: 'Name saved offline', icon: I.user, title: v, body: 'Accounts are offline. We claim it when you connect', important: true });
  };
  const submit = async () => {
    if (busy) return;
    const v = cleanPilotName(input.value);
    if (!v) {
      err.textContent = RULE;
      input.focus();
      return;
    }
    if (local) return saveLocal(v);
    busy = true;
    setGo('Creating', true);
    err.textContent = '';
    const r = await createAccount(v);
    busy = false;
    if (!p.el.isConnected) return;
    setGo('Create pilot');
    if (r.ok) {
      setPending(null);
      p.close();
      signedInNote();
      o.onDone?.(v);
      return;
    }
    if (r.error === 'offline') {
      // free host cold start: retry for up to ~60 s with a visible spinner
      if (!waking) waking = performance.now();
      if (performance.now() - waking < 60000) {
        setState('wait', 'Server is waking up');
        err.textContent = 'Server is waking up, this can take up to a minute…';
        setGo('Waiting', true);
        t = window.setTimeout(() => p.el.isConnected && void submit(), 4000);
        return;
      }
      waking = 0;
      err.textContent = 'Server is not answering. Try again in a moment, or race solo now';
      return;
    }
    waking = 0;
    if (r.error === 'name_taken') {
      setState('bad', 'Taken');
      showSug(r.suggestions);
      err.textContent = r.suggestions.length ? 'That name is taken. Pick a free one below' : 'That name is taken';
      return;
    }
    if (r.error === 'reserved') return void ((err.textContent = 'That name is reserved. Try another'), setState('bad', 'Reserved'), showSug(r.suggestions));
    if (r.error === 'invalid_name') return void ((err.textContent = RULE), setState('bad', RULE));
    if (r.error === 'rate_limited') return void (err.textContent = 'Too many new pilots from this network. Try again later');
    if (unavailable(r.error) || r.error === 'starting') {
      if (r.error === 'starting') {
        setState('wait', 'Server is starting');
        t = window.setTimeout(() => p.el.isConnected && void submit(), 3000);
        return;
      }
      // accounts server missing (old build / 404): keep the name on this device instead of a dead end
      return saveLocal(v);
    }
    err.textContent = errLine(r.error);
  };
  p.q('.np-link').addEventListener('click', () => {
    p.close();
    openRestore(o.onDone);
  });
  // ask once up front: no accounts server -> local mode straight away (never a form that cannot succeed)
  setGo('Create pilot', false);
  const t0 = performance.now();
  const probe = () =>
    void accountsProbe().then((st) => {
      if (!p.el.isConnected || local) return;
      if (st === 'ok') {
        if (input.value.trim()) check();
        else setState('', '');
      } else if (st === 'missing') goLocal();
      else if (performance.now() - t0 > 60000) goLocal();
      else {
        setState('wait', 'Server is waking up');
        setTimeout(probe, 4000);
      }
    });
  probe();
  setTimeout(() => input.focus(), 60);
  return p;
}

// ------------------------------------------------------------------ email: link / restore
function emailFlow(box: HTMLElement, mode: 'link' | 'login', done: () => void, onCancel?: () => void, x: { onNew?(email: string): void; prefill?: string; autoSend?: boolean } = {}) {
  const draw = (step: 'email' | 'code', email = '') => {
    box.innerHTML =
      step === 'email'
        ? `<div class="em-row"><input class="em-in" type="email" inputmode="email" autocomplete="email" spellcheck="false" placeholder="you@example.com" aria-label="Email" value="${esc(email)}"/><button type="button" class="pp-btn em-send">Send code</button></div><div class="pp-err" aria-live="polite"></div>${onCancel ? '<button type="button" class="np-link em-cancel">Not now</button>' : ''}`
        : `<p class="pp-p">Code sent to <b>${esc(email)}</b>. It works for 10 minutes.</p><div class="em-row"><input class="em-in em-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" aria-label="Code"/><button type="button" class="pp-btn primary em-ok">${mode === 'link' ? 'Link' : 'Restore'}</button></div><div class="pp-err" aria-live="polite"></div><button type="button" class="np-link em-back">Use another email</button>${mode === 'login' && x.onNew ? '<p class="np-alt em-none">No code after a minute? This email may not have a pilot yet. <button type="button" class="np-link em-new">Create a pilot with it</button></p>' : ''}`;
    const inp = box.querySelector<HTMLInputElement>('.em-in')!;
    const err = box.querySelector<HTMLElement>('.pp-err')!;
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') box.querySelector<HTMLButtonElement>('.em-send, .em-ok')?.click();
    });
    setTimeout(() => inp.focus(), 40);
    box.querySelector('.em-cancel')?.addEventListener('click', () => onCancel?.());
    if (step === 'email') {
      const btn = box.querySelector<HTMLButtonElement>('.em-send')!;
      btn.addEventListener('click', async () => {
        const v = inp.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(v)) return void (err.textContent = errLine('bad_email'));
        if (btn.disabled) return;
        btn.disabled = true;
        btn.classList.add('busy');
        err.textContent = '';
        const r = await emailStart(v, mode);
        btn.disabled = false;
        btn.classList.remove('busy');
        if (!r.ok) return void (err.textContent = r.status === 0 ? 'Server unreachable. It may be waking up, try again in a moment' : errLine(r.data.error));
        draw('code', v);
      });
    } else {
      const btn = box.querySelector<HTMLButtonElement>('.em-ok')!;
      box.querySelector('.em-back')!.addEventListener('click', () => draw('email', email));
      box.querySelector('.em-new')?.addEventListener('click', () => x.onNew?.(email));
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        const code = inp.value.replace(/\D/g, '');
        if (code.length !== 6) return void (err.textContent = 'Enter the 6-digit code');
        btn.disabled = true;
        btn.classList.add('busy');
        err.textContent = '';
        const r = await emailVerify(email, code, mode);
        btn.disabled = false;
        btn.classList.remove('busy');
        if (!r.ok) return void (err.textContent = r.status === 0 ? 'Server unreachable. Try again in a moment' : errLine(r.data.error));
        done();
      });
    }
  };
  draw('email', x.prefill ?? '');
  if (x.prefill && x.autoSend) box.querySelector<HTMLButtonElement>('.em-send')?.click();
}

/** password rule shared with the server: 8+ chars, a letter and a digit */
const pwProblem = (v: string) => (v.length < 8 ? 'At least 8 characters' : !/[A-Za-z]/.test(v) ? 'Add a letter' : !/\d/.test(v) ? 'Add a number' : '');
const pwStrength = (v: string) => {
  if (pwProblem(v)) return 0;
  let n = 1;
  if (v.length >= 12) n++;
  if (/[^A-Za-z0-9]/.test(v) || (/[a-z]/.test(v) && /[A-Z]/.test(v))) n++;
  return n; // 1 ok, 2 good, 3 strong
};
const AUTH_ERR: Record<string, string> = {
  bad_login: 'Email or password is incorrect',
  weak_password: 'Password needs 8+ characters with a letter and a number',
  bad_email: 'Check the email address',
  email_taken: 'That email already has a pilot. Sign in instead',
  email_mismatch: 'Use the email already linked to this pilot',
  has_password: 'This pilot already has a password. Sign in instead',
  name_taken: 'That pilot name is taken',
  invalid_name: 'Pilot name: 2-14 letters, numbers, _ . -',
  reserved: 'That pilot name is reserved',
  bad_code: 'Wrong code',
  code_expired: 'Code expired. Send a new one',
  too_many_attempts: 'Too many tries. Send a new code',
  email_unavailable: 'Password reset by email arrives soon',
  email_failed: 'Could not send the email. Try later',
  rate_limited: 'Too many tries. Wait a few minutes',
  offline: 'Server is waking up or unreachable. Try again in a moment',
  accounts_unavailable: 'Online accounts are offline right now',
  starting: 'Server is starting. Try again in a moment',
  unauthorized: 'Signed out. Sign in again',
};
const authErr = (r: { error: string; retryIn?: number }) =>
  r.error === 'locked' ? `Too many wrong passwords. Try again in ${r.retryIn ?? 60} s` : (AUTH_ERR[r.error] ?? 'Something failed on the server. Try again');

/** a password input with show/hide + caps-lock hint (and a strength meter when `meter`) */
const pwField = (cls: string, label: string, auto: string, meter = false) =>
  `<label class="si-f"><span>${label}</span><span class="si-pw"><input class="si-in ${cls}" type="password" autocomplete="${auto}" maxlength="128" spellcheck="false" autocapitalize="off"/><button type="button" class="si-eye" aria-label="Show password" aria-pressed="false">Show</button></span>${
    meter ? '<span class="si-meter" data-s="0"><i></i><i></i><i></i><em>8+ characters, a letter and a number</em></span>' : ''
  }<small class="si-caps" hidden>Caps Lock is on</small></label>`;
function wirePw(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>('.si-pw').forEach((w) => {
    const inp = w.querySelector<HTMLInputElement>('input')!;
    const eye = w.querySelector<HTMLButtonElement>('.si-eye')!;
    eye.addEventListener('click', () => {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      eye.textContent = show ? 'Hide' : 'Show';
      eye.setAttribute('aria-pressed', String(show));
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      inp.focus();
    });
    const caps = w.parentElement!.querySelector<HTMLElement>('.si-caps');
    const meter = w.parentElement!.querySelector<HTMLElement>('.si-meter');
    const onKey = (e: KeyboardEvent) => {
      if (caps && typeof e.getModifierState === 'function') caps.hidden = !e.getModifierState('CapsLock');
    };
    inp.addEventListener('keydown', onKey);
    inp.addEventListener('keyup', onKey);
    inp.addEventListener('blur', () => caps && (caps.hidden = true));
    if (meter)
      inp.addEventListener('input', () => {
        const v = inp.value;
        const st = pwStrength(v);
        meter.dataset.s = String(st);
        meter.querySelector('em')!.textContent = !v ? '8+ characters, a letter and a number' : st === 0 ? pwProblem(v) : ['', 'OK', 'Good', 'Strong'][st];
      });
  });
}

/**
 * SIGN IN: email + password. Tabs SIGN IN / CREATE ACCOUNT, "Forgot password?" (code by email, then a new password),
 * and PLAY AS GUEST. A guest pilot gets CREATE ACCOUNT pre-selected: it saves THIS pilot (same game ID, friends,
 * progress). No accounts server -> only guest play is offered; no email provider -> reset says it arrives soon.
 */
let signInOpen: PopupHandle | null = null;
export function openSignIn(o: { onGuest?(): void; onDone?(name: string): void; first?: boolean; tab?: 'signin' | 'create' } = {}) {
  if (signInOpen) return signInOpen;
  const a = getAccount();
  const guest = !!a && !a.hasPassword;
  let tab: 'signin' | 'create' | 'forgot' = o.tab ?? (guest ? 'create' : 'signin');
  let busy = false;
  let canReset = false;
  const p = openPopup({
    title: guest ? `Save ${a!.name}` : o.first ? 'Welcome, pilot' : 'Sign in',
    kicker: 'Blastkart Arena',
    icon: I.user,
    size: 'md',
    className: 'np-pop si-pop',
    body: `<div class="si-tabs" role="tablist"><button type="button" role="tab" data-st="signin">Sign in</button><button type="button" role="tab" data-st="create">${guest ? 'Save pilot' : 'Create account'}</button></div>
      <form class="si-form" novalidate></form>
      ${o.onGuest && !a ? '<div class="si-or"><span>or</span></div><button type="button" class="si-guest" data-si="guest"><b>Play as guest</b><small>Pick a name and race now. Progress stays on this device; create an account later to keep it</small></button>' : ''}`,
    actions: [{ label: o.first ? 'Not now' : 'Close' }],
    onClose: () => (signInOpen = null),
  });
  signInOpen = p;
  const form = p.q<HTMLFormElement>('.si-form');
  const tabs = [...p.el.querySelectorAll<HTMLButtonElement>('[data-st]')];
  p.el.querySelector('[data-si=guest]')?.addEventListener('click', () => {
    p.close();
    o.onGuest?.();
  });
  const done = (title: string) => {
    const acc = getAccount();
    p.close();
    notify({ kind: 'success', eyebrow: title, icon: I.user, title: acc?.name ?? 'Pilot', sub: acc?.gameId, copy: acc?.gameId, important: true });
    if (acc) o.onDone?.(acc.name);
  };
  const setBusy = (b: HTMLButtonElement, on: boolean, label: string) => {
    busy = on;
    b.disabled = on;
    b.classList.toggle('busy', on);
    b.textContent = label;
  };
  const draw = (keepEmail = '') => {
    tabs.forEach((t) => {
      const on = t.dataset.st === tab || (tab === 'forgot' && t.dataset.st === 'signin');
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
    });
    p.el.classList.toggle('si-forgotmode', tab === 'forgot');
    const emailIn = (auto = 'email') => `<label class="si-f"><span>Email</span><input class="si-in si-email" type="email" inputmode="email" autocomplete="${auto}" maxlength="254" spellcheck="false" autocapitalize="off" value="${esc(keepEmail)}"/></label>`;
    if (tab === 'signin') {
      form.innerHTML = `${emailIn('username')}${pwField('si-pass', 'Password', 'current-password')}
        <div class="pp-err si-err" aria-live="polite"></div>
        <div class="si-row"><button type="submit" class="ac-btn primary si-go">Sign in</button><button type="button" class="np-link si-forgot">Forgot password?</button></div>
        ${guest ? `<p class="si-note">Signing in to another pilot replaces <b>${esc(a!.name)}</b> on this device. Save it first if you want to keep it.</p>` : ''}`;
    } else if (tab === 'create') {
      const needName = !a;
      form.innerHTML = `${needName ? `<label class="si-f"><span>Pilot name</span><span class="si-name"><input class="si-in si-pname" maxlength="14" spellcheck="false" autocomplete="nickname" autocapitalize="off" value="${esc(cleanPilotName(pendingName() ?? '') ?? '')}"/><em class="np-state" aria-live="polite"></em></span></label>` : `<p class="si-note">Keeps <b>${esc(a!.name)}</b> · ${esc(a!.gameId)}, friends and progress. Sign in with this email and password on any device.</p>`}
        ${emailIn()}${pwField('si-pass', 'Password', 'new-password', true)}
        <div class="pp-err si-err" aria-live="polite"></div>
        <div class="si-row"><button type="submit" class="ac-btn primary si-go">${needName ? 'Create account' : 'Save pilot'}</button></div>`;
      const nameIn = form.querySelector<HTMLInputElement>('.si-pname');
      if (nameIn) {
        const st = form.querySelector<HTMLElement>('.np-state')!;
        let t = 0;
        let seq = 0;
        const chk = () => {
          clearTimeout(t);
          const v = cleanPilotName(nameIn.value);
          st.className = 'np-state';
          if (!nameIn.value.trim()) return void (st.textContent = '');
          if (!v) return void ((st.className = 'np-state bad'), (st.textContent = '2-14 letters, numbers'));
          const my = ++seq;
          st.textContent = '…';
          t = window.setTimeout(async () => {
            const r = await checkName(v);
            if (my !== seq || !p.el.isConnected) return;
            st.className = `np-state ${r.ok ? 'ok' : 'bad'}`;
            st.textContent = r.ok ? 'Free' : r.reason === 'taken' ? `Taken${r.suggestions[0] ? ` · try ${r.suggestions[0]}` : ''}` : r.reason === 'offline' ? '' : 'Not allowed';
          }, 320);
        };
        nameIn.addEventListener('input', chk);
        if (nameIn.value) chk();
      }
    } else {
      form.innerHTML = canReset
        ? `<p class="si-note">We email you a 6-digit code. Then pick a new password; every other device is signed out.</p>${emailIn()}
          <div class="si-code" hidden><label class="si-f"><span>Code</span><input class="si-in si-cin" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 digits"/></label>${pwField('si-npass', 'New password', 'new-password', true)}</div>
          <div class="pp-err si-err" aria-live="polite"></div>
          <div class="si-row"><button type="submit" class="ac-btn primary si-go">Send code</button><button type="button" class="np-link si-back">Back to sign in</button></div>`
        : `<p class="si-note"><b>Password reset by email arrives soon.</b> Until then, sign in on a device that still has your pilot and change the password from the Account tab.</p><div class="si-row"><button type="button" class="np-link si-back">Back to sign in</button></div>`;
    }
    wirePw(form);
    form.querySelector('.si-forgot')?.addEventListener('click', () => {
      tab = 'forgot';
      draw(form.querySelector<HTMLInputElement>('.si-email')?.value ?? '');
    });
    form.querySelector('.si-back')?.addEventListener('click', () => {
      tab = 'signin';
      draw(form.querySelector<HTMLInputElement>('.si-email')?.value ?? keepEmail);
    });
    form.querySelectorAll('input').forEach((i) => {
      i.addEventListener('keydown', (e) => e.stopPropagation());
      // a stale error goes as soon as the player edits
      i.addEventListener('input', () => {
        const er = form.querySelector<HTMLElement>('.si-err');
        if (er) er.textContent = '';
      });
    });
    // touch: no auto-focus (it would pop the keyboard over the form); the player taps the field they want
    if (!touchKeyboard()) setTimeout(() => (form.querySelector<HTMLInputElement>(keepEmail ? '.si-pass, .si-cin' : 'input') ?? form.querySelector<HTMLInputElement>('input'))?.focus(), 40);
  };
  tabs.forEach((t) =>
    t.addEventListener('click', () => {
      const em = form.querySelector<HTMLInputElement>('.si-email')?.value ?? '';
      tab = t.dataset.st as 'signin' | 'create';
      draw(em);
    }),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = form.querySelector<HTMLElement>('.si-err')!;
    const go = form.querySelector<HTMLButtonElement>('.si-go')!;
    const email = (form.querySelector<HTMLInputElement>('.si-email')?.value ?? '').trim();
    const pass = form.querySelector<HTMLInputElement>('.si-pass')?.value ?? '';
    err.textContent = '';
    if (!/^\S+@\S+\.\S+$/.test(email)) return void ((err.textContent = 'Check the email address'), form.querySelector<HTMLInputElement>('.si-email')?.focus());
    if (tab === 'signin') {
      if (!pass) return void (err.textContent = 'Enter your password');
      setBusy(go, true, 'Signing in');
      const r = await loginWithPassword(email, pass);
      if (!p.el.isConnected) return;
      setBusy(go, false, 'Sign in');
      if (r.ok) return done('Signed in');
      err.textContent = authErr(r);
      if (r.error === 'bad_login') form.querySelector<HTMLInputElement>('.si-pass')!.select();
    } else if (tab === 'create') {
      const nameIn = form.querySelector<HTMLInputElement>('.si-pname');
      const name = nameIn ? cleanPilotName(nameIn.value) : null;
      if (nameIn && !name) return void ((err.textContent = 'Pilot name: 2-14 letters, numbers, _ . -'), nameIn.focus());
      const pr = pwProblem(pass);
      if (pr) return void ((err.textContent = `Password: ${pr.toLowerCase()}`), form.querySelector<HTMLInputElement>('.si-pass')!.focus());
      const label = nameIn ? 'Create account' : 'Save pilot';
      setBusy(go, true, nameIn ? 'Creating' : 'Saving');
      const r = await registerWithPassword(email, pass, name ?? undefined);
      if (!p.el.isConnected) return;
      setBusy(go, false, label);
      if (r.ok) {
        setPending(null);
        return done(nameIn ? 'Account created' : 'Pilot saved');
      }
      err.textContent = authErr(r) + (r.error === 'name_taken' && r.suggestions.length ? `. Try ${r.suggestions.slice(0, 2).join(' or ')}` : '');
    } else {
      const codeBox = form.querySelector<HTMLElement>('.si-code')!;
      if (codeBox.hidden) {
        setBusy(go, true, 'Sending');
        const r = await resetStart(email);
        if (!p.el.isConnected) return;
        setBusy(go, false, 'Send code');
        if (!r.ok) return void (err.textContent = authErr(r));
        codeBox.hidden = false;
        go.textContent = 'Set password';
        form.querySelector<HTMLInputElement>('.si-email')!.readOnly = true;
        form.querySelector<HTMLInputElement>('.si-cin')!.focus();
        err.textContent = '';
        form.querySelector('.si-note')!.innerHTML = `If <b>${esc(email)}</b> has a pilot, a code is on its way. It works for 10 minutes.`;
        return;
      }
      const code = (form.querySelector<HTMLInputElement>('.si-cin')!.value || '').replace(/\D/g, '');
      const np = form.querySelector<HTMLInputElement>('.si-npass')!.value;
      if (code.length !== 6) return void (err.textContent = 'Enter the 6-digit code');
      const pr = pwProblem(np);
      if (pr) return void (err.textContent = `New password: ${pr.toLowerCase()}`);
      setBusy(go, true, 'Saving');
      const r = await resetFinish(email, code, np);
      if (!p.el.isConnected) return;
      setBusy(go, false, 'Set password');
      if (r.ok) return done('Password changed');
      err.textContent = authErr(r);
    }
  });
  draw(a?.email ?? '');
  // no accounts server: only guest play (local name) makes sense
  void accountsProbe().then(async (st) => {
    if (!p.el.isConnected) return;
    if (st === 'ok') {
      canReset = !!(await serverConfig())?.email;
      if (tab === 'forgot') draw();
      return;
    }
    form.innerHTML = `<div class="fr-state ${st === 'asleep' ? '' : 'bad'}"><b>${st === 'asleep' ? 'Server is waking up' : 'Online accounts are offline right now'}</b><small>${
      st === 'asleep' ? 'Free hosting sleeps when idle; it can take up to a minute. Try again shortly, or race as a guest now.' : 'Race as a guest now: your name is kept on this device and claimed when accounts are back.'
    }</small></div>`;
    tabs.forEach((t) => (t.disabled = true));
  });
  return p;
}

/** another device: sign in with email + password (forgot password -> code) */
export function openRestore(onDone?: (name: string) => void) {
  return openSignIn({ tab: 'signin', onDone });
}

/**
 * The pilot's ACCOUNT block (pilot sheet + top-bar popup): game ID (copy), sign-in state. Guests: SAVE PROGRESS
 * (create an email + password account for this pilot). Password accounts: email (verify by code when the server
 * sends email), CHANGE PASSWORD (other devices signed out), sign out. No accounts server: says so, never fakes it.
 */
export function mountAccountBlock(box: HTMLElement, o: { onPick(): void; onClose?(): void }) {
  let mode: '' | 'verify' | 'password' = '';
  let cfg: { email: boolean } | null | undefined; // undefined = still asking
  const draw = () => {
    if (!box.isConnected) return;
    const a = getAccount();
    const down = cfg === null;
    box.classList.toggle('ac-busyform', mode !== '');
    const signInBtn = `<button type="button" class="ac-btn" data-ac="signin" ${down ? 'disabled' : ''}>${I.key}<span>${a ? 'Sign in to another pilot' : 'Sign in'}</span></button>`;
    if (!a) {
      box.innerHTML = `<div class="ac-row ac-none"><span class="ac-l"><b>Guest · not signed in</b><small>${pendingName() ? `${esc(pendingName()!)} is saved on this device and claimed when online accounts are back` : 'Create a pilot to get a game ID friends can add, or sign in with email + password'}</small></span><button type="button" class="ac-btn primary" data-ac="pick">${I.user}<span>Create pilot</span></button></div>
        <div class="ac-row ac-foot">${signInBtn}${down ? '<small class="ac-soon">Online accounts are offline right now</small>' : ''}</div>`;
    } else if (!a.hasPassword) {
      box.innerHTML = `<div class="ac-row ac-idrow"><span class="ac-l"><span class="fr-k">Game ID</span><b class="ac-gid">${esc(a.gameId)}</b></span><button type="button" class="fr-copy" data-ac="copy">Copy</button></div>
        <div class="ac-row ac-save"><span class="ac-l"><b>Guest pilot</b><small class="ac-warn">${a.email ? `Linked to ${esc(a.email)} · add a password to sign in anywhere` : 'Progress lives on this device only. Save it with an email + password'}</small></span><button type="button" class="ac-btn primary" data-ac="save" ${down ? 'disabled' : ''}><span>Save progress</span></button></div>
        <div class="ac-row ac-foot">${signInBtn}<button type="button" class="ac-btn ac-out" data-ac="out"><span>Sign out</span></button></div>`;
    } else {
      const verifyOk = !!cfg?.email;
      box.innerHTML = `<div class="ac-row ac-idrow"><span class="ac-l"><span class="fr-k">Game ID</span><b class="ac-gid">${esc(a.gameId)}</b></span><button type="button" class="fr-copy" data-ac="copy">Copy</button></div>
        <div class="ac-row ac-mailrow"><span class="ac-l"><span class="fr-k">Signed in</span><b class="ac-mail">${esc(a.email ?? '')}</b><small class="${a.emailVerified ? 'ac-okline' : 'ac-warn'}">${a.emailVerified ? `${I.check}Email verified · sign in on any device` : 'Email not verified yet'}</small></span>${
          !a.emailVerified && verifyOk && mode !== 'verify' ? '<button type="button" class="ac-btn" data-ac="verify"><span>Verify</span></button>' : ''
        }</div>
        ${mode === 'verify' ? '<div class="em-flow ac-flow"></div>' : ''}
        ${
          mode === 'password'
            ? `<form class="ac-flow ac-pwf" novalidate>${pwField('ac-cur', 'Current password', 'current-password')}${pwField('ac-new', 'New password', 'new-password', true)}<div class="pp-err ac-err" aria-live="polite"></div><div class="si-row"><button type="submit" class="ac-btn primary ac-pwgo">Change password</button><button type="button" class="np-link" data-ac="cancel">Cancel</button></div><small class="si-note">Every other device gets signed out.</small></form>`
            : ''
        }
        <div class="ac-row ac-foot">${mode === 'password' ? '' : '<button type="button" class="ac-btn" data-ac="password"><span>Change password</span></button>'}<button type="button" class="ac-btn ac-out" data-ac="out"><span>Sign out</span></button></div>`;
      if (mode === 'verify')
        emailFlow(
          box.querySelector('.ac-flow')!,
          'link',
          () => {
            mode = '';
            notify({ kind: 'success', eyebrow: 'Account', icon: I.check, title: 'Email verified', body: getAccount()?.email ?? '' });
            draw();
          },
          () => {
            mode = '';
            draw();
          },
          { prefill: a.email ?? '', autoSend: true },
        );
      const f = box.querySelector<HTMLFormElement>('.ac-pwf');
      if (f) {
        wirePw(f);
        f.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => e.stopPropagation()));
        setTimeout(() => f.querySelector<HTMLInputElement>('.ac-cur')?.focus(), 40);
        f.addEventListener('input', () => (f.querySelector<HTMLElement>('.ac-err')!.textContent = ''));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const err = f.querySelector<HTMLElement>('.ac-err')!;
          const go = f.querySelector<HTMLButtonElement>('.ac-pwgo')!;
          if (go.disabled) return;
          const cur = f.querySelector<HTMLInputElement>('.ac-cur')!.value;
          const nw = f.querySelector<HTMLInputElement>('.ac-new')!.value;
          const pr = pwProblem(nw);
          if (!cur) return void (err.textContent = 'Enter your current password');
          if (pr) return void (err.textContent = `New password: ${pr.toLowerCase()}`);
          go.disabled = true;
          go.textContent = 'Saving';
          const r = await changePassword(cur, nw);
          go.disabled = false;
          go.textContent = 'Change password';
          if (!r.ok) return void (err.textContent = r.error === 'bad_login' ? 'Current password is incorrect' : authErr(r));
          mode = '';
          notify({ kind: 'success', eyebrow: 'Account', icon: I.check, title: 'Password changed', body: 'Other devices were signed out' });
          draw();
        });
      }
    }
    const cp = box.querySelector<HTMLElement>('[data-ac=copy]');
    if (cp && a) bindCopy(cp, () => a.gameId);
    box.querySelectorAll<HTMLButtonElement>('[data-ac]').forEach((b) => {
      const k = b.dataset.ac!;
      if (k === 'copy') return;
      b.addEventListener('click', () => {
        if (k === 'pick') o.onPick();
        else if (k === 'signin') {
          o.onClose?.();
          openSignIn({ tab: 'signin' });
        } else if (k === 'save') {
          o.onClose?.();
          openSignIn({ tab: 'create' });
        } else if (k === 'verify' || k === 'password') {
          mode = k;
          draw();
        } else if (k === 'cancel') {
          mode = '';
          draw();
        } else if (k === 'out') confirmSignOut();
      });
    });
  };
  const ask = async () => {
    cfg = await serverConfig();
    draw();
  };
  const onAcc = () => (box.isConnected ? draw() : window.removeEventListener('bka:account', onAcc));
  window.addEventListener('bka:account', onAcc);
  draw();
  void ask();
  return () => window.removeEventListener('bka:account', onAcc);
}

/** sign out with a clear warning: an unlinked guest pilot cannot come back */
export function confirmSignOut() {
  const a = getAccount();
  if (!a) return;
  openPopup({
    title: 'Sign out?',
    kicker: a.name,
    icon: I.user,
    size: 'sm',
    className: 'np-pop',
    body: a.email
      ? `<p class="pp-p">${a.hasPassword ? `Sign back in any time with <b>${esc(a.email)}</b> and your password.` : `To come back, use <b>Forgot password?</b> with <b>${esc(a.email)}</b>.`} Coins and unlocks stay in this browser.</p>`
      : `<p class="pp-p ac-danger"><b>No email is linked.</b> Signing out loses the name <b>${esc(a.name)}</b>, game ID <b>${esc(a.gameId)}</b> and your friends list for good. Save progress with an email + password first to keep them.</p><p class="pp-p">Coins and unlocks stay in this browser.</p>`,
    actions: [
      { label: 'Cancel', primary: true },
      {
        label: a.email ? 'Sign out' : 'Sign out anyway',
        run: () => {
          signOut(true);
          sessionStorage.setItem('bka.namePick', '1'); // do not pop the name picker straight back up
          notify({ kind: 'info', eyebrow: 'Signed out', icon: I.user, title: a.name, body: a.email ? 'Restore with email to come back' : 'See you on the grid' });
        },
      },
    ],
  });
}

/** top-bar account button: who you are, your game ID, email link state */
export function openAccountPopup(o: { onNamePicked?(name: string): void } = {}) {
  const a = getAccount();
  if (!a) return openNamePicker({ initial: '', onDone: o.onNamePicked });
  const p = openPopup({
    title: a.name,
    kicker: 'Pilot account',
    icon: I.user,
    size: 'sm',
    className: 'np-pop ac-pop',
    body: `<div class="ac-block"></div>`,
    actions: [{ label: 'Close', primary: true }],
  });
  const off = mountAccountBlock(p.q('.ac-block'), { onPick: () => undefined, onClose: () => p.close() });
  const close = p.close;
  p.close = () => {
    off();
    close();
  };
  // signed out from inside: the popup has nothing left to show
  const gone = () => {
    if (!getAccount()) {
      window.removeEventListener('bka:account', gone);
      if (p.el.isConnected) p.close();
    }
  };
  window.addEventListener('bka:account', gone);
  return p;
}

// ------------------------------------------------------------------ player profile card
const fmtN = (n: number) => n.toLocaleString('en-US');
const ago = (t: number) => {
  const d = Math.floor((Date.now() - t) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 31 ? `${d} days ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const placeTxt = (n: number) => (n === 0 ? '1st' : n === 1 ? '2nd' : n === 2 ? '3rd' : `${n + 1}th`);
const activity = (c: { status: string; mode?: string; room?: string }) =>
  c.status === 'match' ? `In a match${c.mode ? ` · ${modeName(c.mode)}` : ''}` : c.status === 'lobby' ? (c.room ? `In lobby ${c.room}` : `In a lobby${c.mode ? ` · ${modeName(c.mode)}` : ''}`) : STATUS_LABEL[c.status] ?? 'Offline';

let cardOpen: PopupHandle | null = null;
/**
 * A pilot's profile card: identity (name, game ID, rank, level), live activity with JOIN, their kart, career, last
 * matches, badges, friends since / mutual friends, and the actions that fit the relation (invite / join / remove /
 * add / accept). Opened from friends rows and search results.
 */
export function openPlayerCard(gameId: string, o: { onInvite?(f: FriendRow): void } = {}) {
  cardOpen?.close();
  const p = openPopup({
    title: 'Pilot',
    kicker: gameId,
    icon: I.user,
    size: 'lg',
    className: 'np-pop pc-pop',
    body: '<div class="pcd"><div class="fr-state"><span class="fr-spin" aria-hidden="true"></span><b>Loading pilot…</b></div></div>',
    actions: [{ label: 'Close' }],
    onClose: () => (cardOpen = null),
  });
  cardOpen = p;
  const box = p.q('.pcd');
  let armed = false;
  let busy = false;
  const load = async () => {
    const r = await getPlayerCard(gameId);
    if (!p.el.isConnected) return;
    if (!r.ok) {
      box.innerHTML = `<div class="fr-state bad"><b>${esc(r.error === 'not_found' ? 'No pilot with that game ID' : errLine(r.error))}</b>${r.error === 'not_found' ? '' : '<button type="button" class="fr-btn" data-pc="retry">Retry</button>'}</div>`;
      box.querySelector('[data-pc=retry]')?.addEventListener('click', () => void load());
      return;
    }
    draw(r.card);
  };
  const draw = (c: PlayerCard) => {
    const pr = c.profile;
    const rank = pr?.rank || 'Rookie';
    const st = pr?.stats;
    const body = pr ? BODIES[pr.kart.body] ?? BODIES[0] : null;
    const kartImg = body ? staticThumb(`body:${body.id}@kart`) : null;
    const pct = pr ? Math.min(100, (pr.xp / Math.max(1, pr.xpNext)) * 100) : 0;
    const winPct = st && st.matches ? `${Math.round((st.wins / st.matches) * 100)}%` : '—';
    const friendRow: FriendRow = { gameId: c.gameId, name: c.name, status: c.status, room: c.room, mode: c.mode };
    const canJoin = c.relation === 'friend' && !!c.room;
    const acts =
      c.relation === 'self'
        ? '<span class="fr-tag">This is you</span>'
        : c.relation === 'friend'
          ? `${canJoin ? `<button type="button" class="ac-btn primary" data-pc="join">Join ${esc(c.room!)}</button>` : ''}${c.status !== 'offline' && !canJoin ? '<button type="button" class="ac-btn primary" data-pc="invite">Invite to room</button>' : ''}<button type="button" class="ac-btn ac-out${armed ? ' armed' : ''}" data-pc="remove">${armed ? 'Tap again to remove' : 'Remove friend'}</button>`
          : c.relation === 'incoming'
            ? '<button type="button" class="ac-btn primary" data-pc="accept">Accept request</button><button type="button" class="ac-btn" data-pc="decline">Decline</button>'
            : c.relation === 'outgoing'
              ? '<span class="fr-tag">Request sent</span><button type="button" class="ac-btn" data-pc="cancel">Cancel request</button>'
              : '<button type="button" class="ac-btn primary" data-pc="add">Add friend</button>';
    p.el.querySelector('.pp-head h3')!.textContent = c.name;
    p.el.querySelector('.pp-kick')!.textContent = c.demo ? 'Demo pilot' : 'Pilot profile';
    box.innerHTML = `
      <div class="pcd-hero st-${c.status}" data-rank="${esc(rank.toLowerCase())}" style="--pc:${esc(pr?.kart.paint ?? '#2a313b')}">
        <span class="pcd-num" aria-hidden="true">${pr ? pr.kart.number : ''}</span>
        ${kartImg ? `<img class="pcd-kart" src="${esc(kartImg)}" alt="" draggable="false">` : ''}
        <div class="pcd-id">
          <b class="pcd-name">${esc(c.name)}</b>
          <span class="pcd-rank" data-rank="${esc(rank.toLowerCase())}">${rankEmblem(rank)}<span>${esc(rank)}</span>${pr ? `<em>LV ${pr.level}</em>` : ''}</span>
          <span class="pcd-gid"><b>${esc(c.gameId)}</b><button type="button" class="fr-copy" data-pc="copy">Copy</button></span>
        </div>
      </div>
      ${pr ? `<span class="ps-bar pcd-bar"><i style="--f:${pct / 100}"></i></span>` : ''}
      <div class="pcd-live st-${c.status}"><i class="fr-dot"></i><b>${esc(c.relation === 'friend' || c.relation === 'self' ? activity(c) : STATUS_LABEL[c.status] ?? 'Offline')}</b>${
        c.since ? `<small>Friends since ${esc(ago(c.since))}</small>` : ''
      }${c.relation !== 'self' ? `<small>${c.mutual ? `${c.mutual} mutual friend${c.mutual > 1 ? 's' : ''}` : 'No mutual friends'}</small>` : ''}</div>
      ${
        pr
          ? `<div class="pcd-grid">
        <div class="pcd-stats">${[
          ['Matches', st!.matches ? fmtN(st!.matches) : '—'],
          ['Wins', st!.wins ? fmtN(st!.wins) : '—'],
          ['Win %', winPct],
          ['KOs', st!.kills ? fmtN(st!.kills) : '—'],
        ]
          .map(([k, v]) => `<div class="ps-tile"><b>${v}</b><small>${k}</small></div>`)
          .join('')}</div>
        <div class="pcd-recent"><span class="ps-k">Last matches</span>${
          pr.recent.length
            ? `<ol>${pr.recent
                .map((m) => `<li><b class="ps-pl p${Math.min(m.position, 3)}">${placeTxt(m.position)}</b><span>${esc(modeName(m.mode))}<small>${esc(mapName(m.map) || m.map)}</small></span><em>${m.kills} KO</em></li>`)
                .join('')}</ol>`
            : '<p class="ps-muted">No matches yet</p>'
        }</div>
      </div>
      ${pr.badges.length ? `<div class="pcd-badges"><span class="ps-k">Badges <b>${pr.badges.length}</b></span><span class="pcd-bl">${pr.badges.map((b) => `<em>${esc(b)}</em>`).join('')}</span></div>` : ''}`
          : '<p class="pp-p pcd-none">This pilot has not shared a profile yet. Stats show up after their next race.</p>'
      }
      <div class="pcd-acts">${acts}</div>`;
    bindCopy(box.querySelector('[data-pc=copy]')!, () => c.gameId);
    box.querySelectorAll<HTMLButtonElement>('.pcd-acts [data-pc]').forEach((b) =>
      b.addEventListener('click', async () => {
        const k = b.dataset.pc!;
        if (busy) return;
        if (k === 'join') return p.close(), joinRoom(c.room!);
        if (k === 'invite') return p.close(), o.onInvite?.(friendRow);
        if (k === 'remove' && !armed) {
          armed = true;
          draw(c);
          setTimeout(() => {
            if (armed && p.el.isConnected) {
              armed = false;
              draw(c);
            }
          }, 4000);
          return;
        }
        const kind = k === 'add' ? 'request' : k === 'cancel' ? 'remove' : (k as 'accept' | 'decline' | 'remove');
        busy = true;
        b.disabled = true;
        const r = await friendAction(kind, c.gameId);
        busy = false;
        armed = false;
        if (!r.ok) {
          b.disabled = false;
          return void notify({ kind: 'warn', title: errLine(r.data.error), important: true });
        }
        if (k === 'remove') notify({ kind: 'info', icon: X.friends, title: `${c.name} removed from friends` });
        if (k === 'add') notify({ kind: 'success', icon: X.friends, title: `Request sent to ${c.name}` });
        void load();
      }),
    );
  };
  void load();
  return p;
}

// ------------------------------------------------------------------ friends sheet
export interface FriendsPanel {
  draw(): void;
  destroy(): void;
}
type FrTab = 'friends' | 'requests' | 'sent';
const ROW_H = 62; // .fr-row min-height 58 + 4 gap: used to fit a whole page without scrolling
/** BK-XXXXX typed in any spacing / case: a full game ID searches at once, names wait for a pause */
const looksLikeGid = (v: string) => /^(bk)?[a-z0-9]{5}$/i.test(v.replace(/[\s-]/g, '')) && /^bk/i.test(v.trim());
/**
 * The FRIENDS sheet body. onInvite: the player pressed Invite in the menu (queue the invite, open a private room).
 * onNeedAccount: no account yet (open the name picker).
 * Static frame (game ID, search, tabs) is built once so typing never loses focus; lists repaint underneath.
 * Long lists page instead of scrolling the sheet.
 */
export function mountFriends(host: HTMLElement, o: { onInvite(f: FriendRow): void; onNeedAccount(): void }): FriendsPanel {
  let results: SearchResult[] | null = null;
  let resultsFor = '';
  let searchErr = '';
  let searching = false;
  let tab: FrTab = 'friends';
  let page = 0;
  let loadErr = false;
  let loading = false;
  const cache = new Map<string, { at: number; r: SearchResult[] }>();
  const armed = new Map<string, number>(); // remove buttons waiting for the second click
  const busy = new Set<string>();
  let framed = '';
  let searchT = 0;
  let searchSeq = 0;

  const btn = (act: string, label: string, primary = false, extra = '') =>
    `<button type="button" class="fr-btn${primary ? ' primary' : ''}" data-act="${act}" ${extra}>${label}</button>`;
  const row = (f: { gameId: string; name: string }, right: string, sub: string, status = '') =>
    `<li class="fr-row${status ? ` st-${status}` : ''}" data-gid="${esc(f.gameId)}">
      <i class="fr-dot" aria-hidden="true"></i>
      <button type="button" class="fr-who" data-act="card" title="View profile"><b>${esc(f.name)}</b><small>${sub}</small></button>
      <span class="fr-acts">${right}</span>
    </li>`;
  const statusLine = (f: FriendRow) => {
    const st = `<em class="fr-st">${esc(f.status === 'offline' || f.status === 'online' ? STATUS_LABEL[f.status] : activity(f))}</em>`;
    const lv = f.level ? `LV ${f.level}${f.rank ? ` ${esc(f.rank)}` : ''}` : esc(f.gameId);
    if (f.room) return `${st} · ${esc(modeName(f.mode))} · ${lv}`;
    return `${st} · ${lv}`;
  };
  const removeBtn = (f: FriendRow) =>
    armed.has(f.gameId)
      ? `<button type="button" class="fr-x armed" data-act="remove" aria-label="Confirm remove ${esc(f.name)}">Remove?</button><button type="button" class="fr-x" data-act="keep" aria-label="Keep ${esc(f.name)}">Keep</button>`
      : `<button type="button" class="fr-x" data-act="remove" aria-label="Remove ${esc(f.name)}" title="Remove friend">${I.close}</button>`;
  const friendActs = (f: FriendRow) =>
    armed.has(f.gameId)
      ? removeBtn(f)
      : (f.room ? btn('join', 'Join', true) : '') + (f.status !== 'offline' && !f.room ? btn('invite', 'Invite', false, 'title="Opens a private room and invites"') : '') + removeBtn(f);
  const relBtn = (r: SearchResult) =>
    r.relation === 'self'
      ? '<span class="fr-tag">That is you</span>'
      : r.relation === 'friend'
        ? `<span class="fr-tag ok">${I.check}Friends</span>`
        : r.relation === 'outgoing'
          ? '<span class="fr-tag">Request sent</span>' + btn('cancel', 'Cancel')
          : r.relation === 'incoming'
            ? btn('accept', 'Accept', true) + btn('decline', 'Decline')
            : btn('request', 'Add friend', true);

  /** the fixed frame: game ID card, search, tabs, list view, pager */
  function frame(a: { gameId: string }) {
    if (framed === a.gameId && host.querySelector('.fr-view')) return;
    framed = a.gameId;
    host.innerHTML = `
      <div class="fr-me"><span class="fr-k">Your game ID</span><b class="fr-gid">${esc(a.gameId)}</b><button type="button" class="fr-copy">Copy</button></div>
      <form class="fr-search" autocomplete="off" role="search">
        <input class="fr-q" maxlength="24" spellcheck="false" autocapitalize="off" placeholder="Game ID (BK-7F3Q2) or exact name" aria-label="Find a pilot by game ID or exact name"/>
        <button type="submit" class="fr-btn fr-go">Find</button>
      </form>
      <div class="fr-tabs" role="tablist" aria-label="Friends lists">
        <button type="button" role="tab" data-tab="friends">Friends <b class="n"></b></button>
        <button type="button" role="tab" data-tab="requests">Requests <b class="n"></b></button>
        <button type="button" role="tab" data-tab="sent">Sent <b class="n"></b></button>
        <span class="fr-online" aria-live="polite"></span>
      </div>
      <div class="fr-view" aria-live="polite"></div>
      <div class="fr-pager" hidden><button type="button" class="fr-pg" data-pg="-1" aria-label="Previous page">${I.back}</button><span class="fr-pgn"></span><button type="button" class="fr-pg" data-pg="1" aria-label="Next page">${I.next}</button></div>`;
    bindCopy(host.querySelector('.fr-copy')!, () => getAccount()?.gameId ?? '');
    const form = host.querySelector<HTMLFormElement>('.fr-search')!;
    const q = host.querySelector<HTMLInputElement>('.fr-q')!;
    q.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && (q.value || results || searchErr)) {
        e.preventDefault();
        clearSearch();
      }
    });
    q.addEventListener('input', () => {
      clearTimeout(searchT);
      const v = q.value.trim();
      if (!v) return clearSearch(false);
      // a full game ID goes at once; names wait for a typing pause (the server allows 30 searches a minute)
      if (looksLikeGid(v)) searchT = window.setTimeout(() => void runSearch(v), 200);
      else if (v.length >= 2) searchT = window.setTimeout(() => void runSearch(v), 750);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(searchT);
      const v = q.value.trim();
      if (!v) return clearSearch();
      void runSearch(v, true);
    });
    host.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        tab = b.dataset.tab as FrTab;
        page = 0;
        if (results || searchErr) clearSearch(false);
        else paint();
      }),
    );
    // arrow keys move between tabs
    host.querySelector('.fr-tabs')!.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowLeft' && k !== 'ArrowRight') return;
      const tabs = [...host.querySelectorAll<HTMLButtonElement>('[data-tab]')];
      const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
      if (i < 0) return;
      e.preventDefault();
      const n = tabs[(i + (k === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      n.focus();
      n.click();
    });
    host.querySelectorAll<HTMLButtonElement>('[data-pg]').forEach((b) =>
      b.addEventListener('click', () => {
        page += Number(b.dataset.pg);
        paint();
      }),
    );
    // one delegated handler for every row button: lists repaint often (presence), handlers never go stale
    host.querySelector('.fr-view')!.addEventListener('click', (e) => void onAct(e));
  }

  function clearSearch(clearInput = true) {
    clearTimeout(searchT);
    searchSeq++;
    results = null;
    searchErr = '';
    searching = false;
    resultsFor = '';
    const q = host.querySelector<HTMLInputElement>('.fr-q');
    if (q && clearInput) q.value = '';
    paint();
  }

  async function runSearch(v: string, force = false) {
    const key = v.toLowerCase();
    const hit = cache.get(key);
    if (!force && hit && performance.now() - hit.at < 15000) {
      results = hit.r;
      resultsFor = v;
      searchErr = '';
      return paint();
    }
    const my = ++searchSeq;
    searching = true;
    resultsFor = v;
    paint();
    const r = await searchPlayers(v);
    if (my !== searchSeq) return;
    searching = false;
    results = r.ok ? r.results : null;
    searchErr = r.ok ? '' : r.error === 'not_found' ? '' : errLine(r.error);
    if (r.ok) cache.set(key, { at: performance.now(), r: r.results });
    if (!r.ok && r.error === 'not_found') results = [];
    paint();
  }

  async function onAct(e: Event) {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!b || b.disabled) return;
    e.stopPropagation();
    const act = b.dataset.act!;
    if (act === 'retry') return void reload();
    if (act === 'pick') return o.onNeedAccount();
    if (act === 'clear') return clearSearch();
    const gid = b.closest<HTMLElement>('[data-gid]')?.dataset.gid;
    if (!gid || busy.has(gid)) return;
    const f = getFriends().friends.find((x) => x.gameId === gid);
    if (act === 'card') return void openPlayerCard(gid, { onInvite: o.onInvite });
    if (act === 'join' && f?.room) return joinRoom(f.room);
    if (act === 'invite' && f) return o.onInvite(f);
    if (act === 'keep') {
      clearTimeout(armed.get(gid));
      armed.delete(gid);
      return paint();
    }
    if (act === 'remove' && !armed.has(gid)) {
      armed.set(
        gid,
        window.setTimeout(() => {
          armed.delete(gid);
          paint();
        }, 4000),
      );
      paint();
      host.querySelector<HTMLButtonElement>(`[data-gid="${CSS.escape(gid)}"] [data-act=remove]`)?.focus();
      return;
    }
    clearTimeout(armed.get(gid));
    armed.delete(gid);
    busy.add(gid);
    paint();
    const kind = act === 'cancel' ? 'remove' : (act as 'request' | 'accept' | 'decline' | 'remove');
    const name = f?.name ?? results?.find((x) => x.gameId === gid)?.name ?? [...getFriends().incoming, ...getFriends().outgoing].find((x) => x.gameId === gid)?.name ?? gid;
    const r = await friendAction(kind, gid);
    busy.delete(gid);
    if (!r.ok) notify({ kind: 'error', eyebrow: 'Friends', title: errLine(r.data.error), important: true });
    else {
      const rel = (r.data as { relation?: SearchResult['relation'] }).relation;
      const hit = results?.find((x) => x.gameId === gid);
      if (hit && rel) hit.relation = rel;
      cache.clear();
      if (kind === 'request') notify({ kind: 'social', eyebrow: rel === 'friend' ? 'New friend' : 'Request sent', icon: X.friends, title: rel === 'friend' ? `${name} is your friend now` : `Request sent to ${name}`, sub: gid });
      else if (kind === 'remove' && act === 'remove') notify({ kind: 'info', eyebrow: 'Friends', icon: X.friends, title: `${name} removed from friends` });
    }
    paint();
  }

  /** how many rows fit the view without scrolling */
  const perPage = () => {
    const v = host.querySelector<HTMLElement>('.fr-view');
    const h = v?.clientHeight ?? 0;
    const rh = matchMedia('(max-height: 520px)').matches ? 54 : ROW_H;
    return h > 0 ? Math.max(2, Math.floor((h + 4) / rh)) : 6;
  };

  function paint() {
    const a = getAccount();
    if (!a) {
      framed = '';
      host.innerHTML = `<div class="fr-empty"><i>${X.friends}</i><b>Pick a pilot name first</b><small>Your name and game ID let friends find you</small>${btn('pick', 'Pick a name', true)}</div>`;
      host.querySelector('[data-act=pick]')?.addEventListener('click', () => o.onNeedAccount());
      return;
    }
    frame(a);
    const fs = getFriends();
    const on = fs.friends.filter((f) => f.status !== 'offline').length;
    const searchMode = !!(results || searchErr || searching);
    const counts: Record<FrTab, number> = { friends: fs.friends.length, requests: fs.incoming.length, sent: fs.outgoing.length };
    host.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      const t = b.dataset.tab as FrTab;
      const sel = !searchMode && t === tab;
      b.classList.toggle('on', sel);
      b.setAttribute('aria-selected', String(sel));
      b.tabIndex = t === tab ? 0 : -1;
      b.classList.toggle('hot', t === 'requests' && counts.requests > 0);
      b.querySelector('.n')!.textContent = counts[t] ? String(counts[t]) : '';
    });
    host.querySelector('.fr-online')!.innerHTML = fs.loaded && fs.friends.length ? `<i class="fr-dot"></i>${on} online` : '';
    const go = host.querySelector<HTMLButtonElement>('.fr-go')!;
    go.textContent = searching ? 'Finding' : 'Find';
    go.classList.toggle('busy', searching);
    const view = host.querySelector<HTMLElement>('.fr-view')!;
    const pager = host.querySelector<HTMLElement>('.fr-pager')!;
    const dis = (gid: string) => (busy.has(gid) ? ' fr-busy' : '');
    let items: string[] = [];
    let empty = '';
    let head = '';
    if (searchMode) {
      head = `<div class="fr-rhead"><span class="fr-k">${searching ? 'Finding' : 'Result for'} <b>${esc(resultsFor)}</b></span>${btn('clear', 'Clear')}</div>`;
      if (searching) empty = '<p class="fr-note">Looking up that pilot…</p>';
      else if (searchErr) empty = `<div class="fr-state bad"><b>${esc(searchErr)}</b>${btn('retry-search', 'Try again')}</div>`;
      else if (!results!.length)
        empty = `<div class="fr-state"><b>No pilot found</b><small>Check the game ID (looks like BK-7F3Q2) or type the full name exactly</small></div>`;
      else items = results!.map((r) => row(r, relBtn(r), `${r.relation === 'friend' || r.relation === 'self' ? `<em class="fr-st">${STATUS_LABEL[r.status] ?? 'Offline'}</em> · ` : ''}${esc(r.gameId)}`, r.relation === 'friend' || r.relation === 'self' ? r.status : '').replace('class="fr-row', `class="fr-row${dis(r.gameId)}`));
    } else if (!fs.loaded) {
      empty = loadErr
        ? `<div class="fr-state bad"><b>Friends server is not answering</b><small>It may be waking up (can take up to a minute). Your game still works offline.</small>${btn('retry', 'Retry', true)}</div>`
        : `<div class="fr-state"><span class="fr-spin" aria-hidden="true"></span><b>Loading friends…</b><small>The server may take a moment to wake up</small></div>`;
    } else if (tab === 'friends') {
      if (!fs.friends.length)
        empty = `<div class="fr-state"><b>No friends yet</b><small>Share your ID <b class="fr-gid-s">${esc(a.gameId)}</b> or find a pilot above by their game ID</small></div>`;
      else items = fs.friends.map((f) => row(f, friendActs(f), statusLine(f), f.status).replace('class="fr-row', `class="fr-row${dis(f.gameId)}${armed.has(f.gameId) ? ' armed' : ''}`));
    } else if (tab === 'requests') {
      if (!fs.incoming.length) empty = '<div class="fr-state"><b>No requests</b><small>When a pilot adds you, it shows up here</small></div>';
      else items = fs.incoming.map((f) => row(f, btn('accept', 'Accept', true) + btn('decline', 'Decline'), `Wants to be friends · ${esc(f.gameId)}`).replace('class="fr-row', `class="fr-row${dis(f.gameId)}`));
    } else {
      if (!fs.outgoing.length) empty = '<div class="fr-state"><b>No pending requests</b><small>Requests you send wait here until they answer</small></div>';
      else items = fs.outgoing.map((f) => row(f, btn('cancel', 'Cancel'), `Waiting for answer · ${esc(f.gameId)}`).replace('class="fr-row', `class="fr-row${dis(f.gameId)}`));
    }
    // paginate: as many rows as fit the view (header row eats one slot)
    view.innerHTML = head + (empty || '<ul class="fr-list"></ul>');
    let pages = 1;
    if (items.length) {
      const per = Math.max(1, perPage() - (head ? 1 : 0));
      pages = Math.max(1, Math.ceil(items.length / per));
      page = Math.min(Math.max(0, page), pages - 1);
      view.querySelector('.fr-list')!.innerHTML = items.slice(page * per, page * per + per).join('');
    }
    pager.hidden = pages <= 1;
    if (pages > 1) {
      pager.querySelector('.fr-pgn')!.textContent = `${page + 1} / ${pages}`;
      pager.querySelector<HTMLButtonElement>('[data-pg="-1"]')!.disabled = page === 0;
      pager.querySelector<HTMLButtonElement>('[data-pg="1"]')!.disabled = page >= pages - 1;
    }
    view.querySelectorAll<HTMLElement>('.fr-busy button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    view.querySelector('[data-act=retry-search]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void runSearch(resultsFor, true);
    });
  }

  async function reload() {
    if (loading || !getAccount()) return;
    loading = true;
    loadErr = false;
    paint();
    await loadFriends();
    loading = false;
    loadErr = !getFriends().loaded;
    paint();
  }

  const onChange = () => {
    if (getFriends().loaded) loadErr = false;
    paint();
  };
  const onAccount = () => {
    if (getAccount()?.gameId !== framed) {
      framed = '';
      results = null;
      searchErr = '';
      cache.clear();
    }
    paint();
    void reload();
  };
  let rt = 0;
  const onResize = () => {
    clearTimeout(rt);
    rt = window.setTimeout(paint, 120);
  };
  window.addEventListener('bka:friends', onChange);
  window.addEventListener('bka:account', onAccount);
  window.addEventListener('resize', onResize);
  paint();
  void reload();
  return {
    draw() {
      paint();
      // the view has its real height once the sheet is visible: fit the page then
      requestAnimationFrame(() => paint());
      void reload();
    },
    destroy() {
      window.removeEventListener('bka:friends', onChange);
      window.removeEventListener('bka:account', onAccount);
      window.removeEventListener('resize', onResize);
      clearTimeout(searchT);
    },
  };
}

// ------------------------------------------------------------------ versus lobby: INVITE
/** adds INVITE next to the lobby's COPY / LINK (online versus room): pick online friends to invite */
export function attachLobbyInvite(): () => void {
  const host = document.querySelector('.tlb-copies');
  if (!host || !getAccount() || host.querySelector('.tlb-invite')) return () => undefined;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tlb-copy tlb-invite';
  b.textContent = 'INVITE';
  b.title = 'Invite friends to this room';
  host.appendChild(b);
  let pop: PopupHandle | null = null;
  b.addEventListener('click', () => {
    pop?.close();
    const sent = new Set<string>();
    pop = openPopup({
      title: 'Invite friends',
      kicker: 'Private room',
      icon: X.friends,
      size: 'sm',
      className: 'np-pop fr-invpop',
      root: document.body,
      body: '<p class="pp-p fr-invsum"></p><ul class="fr-list fr-inv"><li class="fr-note">Loading…</li></ul>',
      actions: [{ label: 'Done', primary: true }],
      onClose: () => (pop = null),
    });
    const p = pop;
    const draw = () => {
      if (!p.el.isConnected) return;
      const code = host.closest('.tlb-code')?.querySelector('b')?.textContent?.trim() ?? '';
      // here first, then online (invitable), then offline
      const order = (f: FriendRow) => (code && f.room === code ? 0 : f.status === 'offline' ? 2 : 1);
      const list = [...getFriends().friends].sort((a, b) => order(a) - order(b));
      const ul = p.q('.fr-inv');
      const on = list.filter((f) => f.status !== 'offline').length;
      p.q('.fr-invsum').textContent = list.length ? `${on} of ${list.length} friends online` : '';
      ul.innerHTML = list.length
        ? list
            .slice(0, 8)
            .map((f) => {
              const here = !!code && f.room === code;
              const right = here
                ? `<span class="fr-tag ok">${I.check}In this room</span>`
                : sent.has(f.gameId)
                  ? '<span class="fr-tag">Invite sent</span>'
                  : f.status === 'offline'
                    ? '<span class="fr-tag">Offline</span>'
                    : '<button type="button" class="fr-btn primary" data-act="inv">Invite</button>';
              const sub = here ? 'Joined' : f.status === 'offline' ? 'Offline' : esc(activity(f));
              return `<li class="fr-row st-${f.status}" data-gid="${esc(f.gameId)}"><i class="fr-dot"></i><span class="fr-who"><b>${esc(f.name)}</b><small>${sub}</small></span><span class="fr-acts">${right}</span></li>`;
            })
            .join('')
        : '<li class="fr-note">No friends yet. Add pilots from FRIENDS in the menu, or share the room code</li>';
      ul.querySelectorAll<HTMLButtonElement>('[data-act=inv]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          const gid = btn.closest<HTMLElement>('[data-gid]')!.dataset.gid!;
          btn.disabled = true;
          const r = await inviteFriend(gid);
          if (r.ok) sent.add(gid);
          else notify({ kind: 'error', eyebrow: 'Invite', title: errLine(r.data.error), important: true });
          draw();
        }),
      );
    };
    const off = () => window.removeEventListener('bka:friends', draw);
    window.addEventListener('bka:friends', draw);
    const close = p.close;
    p.close = () => {
      off();
      close();
    };
    void loadFriends().then(draw);
  });
  return () => {
    pop?.close();
    b.remove();
  };
}

/** pending menu invites go out once the room is up: toast who got one */
export function toastInvitesSent(names: string[]) {
  if (names.length) notify({ kind: 'social', eyebrow: 'Invite sent', icon: X.friends, title: names.length === 1 ? names[0] : `${names.length} pilots`, body: 'They get a JOIN button', important: true });
}
export { queueInvite };
