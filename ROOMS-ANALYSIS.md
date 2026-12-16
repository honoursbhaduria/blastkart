# Rooms analysis: create, join, waiting lobby (online versus)

Snapshot of the code on 2026-12-15 ~22:40 (files were still being edited by the rooms agent: server/server.js 22:30,
src/net/client.ts 22:32, src/ui/lobby.ts 22:34, src/ui/landing.ts 22:38). Nothing in those files was edited by this
analysis. Every gap below has a file/function reference and a concrete fix to relay.

Files read: `server/server.js`, `src/net/protocol.ts`, `src/net/client.ts`, `src/ui/lobby.ts`,
`src/ui/landing.ts` (openHost / openJoin / toMatch), `src/main.ts` (openMenu, start, onlineLobby, finish),
`src/game/match.ts` (net handlers), `src/game/modes/team.ts` (rank), `src/ui/results.ts`, `src/ui/popup.ts`.

---

## (a) Flow as built today

```
HOME (landing.ts)
 |-- [Create] -> openHost() popup: Mode / Arena / Time / "Teams NvN" (from local settings) -> [Create room]
 |      toMatch(): launch animation + showMatchIntro(LOCAL mode/map, auto 2600 ms)
 |      main.openMenu.onCreateRoom: code = Math.random().toString(36).slice(2,7).toUpperCase()   <- CLIENT picks code
 |      start('online', s, code, create = {mode,map,duration} if mode is team/flag else undefined)
 |      NetClient.connect -> hello{room:code, create}
 |      server.findRoom: room exists? JOIN IT (whatever kind) : new Room(code, cfg)
 |         - cfg null (mode not team/flag)  -> private FREE-FOR-ALL code room, match already running
 |         - cfg set                         -> versus room, phase 'lobby', creator = host
 |-- [Join]  -> openJoin() popup: code input (A-Z0-9, maxlength 5, min 4) -> [Join]
 |      toMatch(): same launch animation + intro of the JOINER'S OWN local mode/map
 |      start('online', s, CODE) -> hello{room:CODE}
 |      server.findRoom: room exists? join : CREATE A NEW FREE-FOR-ALL ROOM WITH THAT CODE   <- no "not found"
 |      server errors: 'room full' (close 4002), 'protocol version mismatch' (4000)
 |      client: any connect failure -> toast "Server offline. Starting a solo match instead." -> SOLO MATCH
 |
 v  welcome{versus: RoomInfo}  (team auto-assigned: smaller side, ties -> BLAZE; first player = host)
WAITING LOBBY (main.onlineLobby -> lobby.ts openTeamLobby({online}))
 |  header: mode name, "NvM", ROOM CODE + [COPY] (copies code only), [LEAVE/ESC]
 |  columns BLAZE / ION: rows = larger side + 1 open seat (max 8); YOU / HOST tags; host sees move arrows
 |  footer: [SWITCH TO X / TAB]  status ("WAITING FOR ION" | "02/03 READY")  [READY UP / ENTER]  [START / S] (host only)
 |  server 'room' message on every change -> lobby.setRoom()
 |  ready all + both sides >= 1  -> server auto 'countdown' (3 s)
 |  host START (both sides >= 1) -> 'countdown' even if not all ready
 |  during countdown: any un-ready / switch / move -> abort to lobby; a side emptying -> abort
 |  phase 'countdown' -> lobby runs the 5-light gantry
 |  LEAVE / ESC -> disconnect -> openMenu()
 |  socket close -> toast "Connection lost" -> openMenu()
 v  match{phase:'playing'}  (server clock = duration + 4 s intro)
MATCH (match.ts)  late joiners (welcome phase 'playing') skip the lobby and drop straight in
 |  host leaves -> lowest id becomes host (no UI message)
 |  one side empties -> server endVs() (walkover, no flag)
 |  team target (team 25 elims / flag 3 caps) or timer -> 'ended'
 v  match{phase:'ended', results, teams}
END: finish() DISCONNECTS the versus socket immediately -> results screen (Menu / Race again)
 |  server: 'ended' 10 s -> toLobby(resetReady) ... but every client already left -> room deleted
 |  "Race again": host -> hello{room:code, create:lastCreate}; guest -> hello{room:code} (no create)
 |     whoever arrives first decides the room kind: a guest first => FREE-FOR-ALL room with that code
 v
HOME
```

Deep link: `NetClient.connect` falls back to `?room=` from the URL when no room is passed, but nothing in
landing/main reads `?room=`, no link is ever produced (COPY copies the bare code), and the param is never cleared.

---

## (b) UX spec: what each step should show

Labels are <= 4 words. "Toast" = transient line; "inline" = inside the current panel.

### 1. Home: Rooms card
| State | Show |
|---|---|
| idle | Two buttons: `Create room`, `Join room` |
| arrived via `?room=CODE` | Auto-open Join popup prefilled with CODE, focus `Join`; after use `history.replaceState` drops the param |
| server unreachable (probe /health on hover/open) | Buttons stay enabled; popup shows inline `Server offline` |

### 2. Create popup (host)
| Element | Spec |
|---|---|
| Mode | Segmented `Team Battle` / `Capture the Core` (only versus modes; FFA has its own Online Play) |
| Arena | Map chips + `Random` |
| Length | 12 / 15 / 20 / 30 min chips |
| Teams | Static copy `Up to 8v8` (rooms are dynamic; never show local `4v4`) |
| Primary | `Create room` -> button shows spinner `Creating...`, popup stays open until `welcome` |
| Errors (inline, popup stays) | `Server offline` / `Server busy` / `Try again` |
| No launch animation / match intro until the lobby is actually open |

### 3. Room created: lobby, host alone
| Element | Spec |
|---|---|
| Code | Big, monospace, unambiguous alphabet (no 0/O/1/I) |
| Share | `Copy code` and `Copy link` (`origin/?room=CODE`); feedback `Copied` 1.4 s |
| Status | `Waiting for players` + hint `Share the code` |
| START | Visible, disabled, tooltip `Needs both sides` |
| READY | Visible but secondary while alone |

### 4. Join popup
| State | Spec |
|---|---|
| typing | Uppercase, strip non-alnum, `maxlength` = server code length (5) |
| too short | inline `Code too short` (exists) |
| submitting | Button `Joining...`, input disabled, popup stays open |
| not found | inline `Room not found`, input shakes, stays open |
| full | inline `Room is full` (16/16) |
| already started | join anyway (late join is supported) but inline/notice `Match in progress` then drop in |
| ended (results) | `Room finishing up` then lobby |
| timeout (8 s) | inline `No answer. Retry?` |
| version mismatch | inline `Update the game` (reload) |
| Never fall back to a solo match from an explicit Join/Create. |

### 5. Waiting lobby (all players)
| Element | Spec |
|---|---|
| Header | Mode name, `NvM`, map, length (`12 min`), code + copy |
| Slots | Name, number, `YOU`, `HOST`, ready pill (`READY` / `NOT READY`), ping dot (green/amber/red) |
| Status line | `Waiting for ION` / `3/5 ready` / `Host can start` / `Starting...` |
| READY | Toggle; disabled ~250 ms after each click (debounce) |
| SWITCH | `Switch to ION`; disabled with tooltip `ION is full` at 8 |
| START (host) | Enabled when both sides >= 1; label `Start now` when not all ready |
| Host tools | Move arrow per player, `Kick` per player, (later) `Lock room` |
| Leave | `Leave` / ESC; confirm only for the host: `Leave and pass host?` |
| Events (toasts) | `X joined`, `X left`, `You are host`, `X is host`, `Moved to ION`, `Kicked by host` |
| Countdown | Gantry lights + `Starting in 3`; any abort shows toast `Start cancelled` with reason (`X left`, `X unreadied`) |
| Connection drop | Overlay `Reconnecting...` up to 15 s, then `Connection lost` -> Home |
| AFK | After 3 min no input in lobby: `Still there?` prompt; 60 s later auto-leave |
| Duplicate tab | Second tab: `Already in this room` (or allowed but name suffixed `(2)`) |
| Browser back / refresh | `beforeunload` prompt in lobby and match; on reload with saved `{code, token}` offer `Rejoin room` |

### 6. Start / countdown / match
* Lights only after server `countdown`; the match intro shows the ROOM's mode/map (server RoomInfo), never local settings.
* Late joiner: intro subtitle `Joining in progress`.
* Host left mid-match: toast `X is host` (relevant only for the lobby after).

### 7. End
* Results banner: `BLAZE wins 25-18` / `Draw` / `ION wins (forfeit)`.
* Buttons: `Back to lobby` (stay connected; server already returns to lobby after 10 s), `Leave room`.
* Rematch keeps the same code, host, teams; ready flags reset.

---

## (c) Protocol / state-machine review

Server room phases: `lobby -> countdown(3 s) -> playing(duration + 4 s) -> ended(10 s) -> lobby`.

| Area | Finding |
|---|---|
| Room identity | `findRoom()` treats "code" as join-or-create for both kinds. A code-only hello to a missing room creates a FFA room. A `create` hello to an existing code silently joins that room (any kind). |
| Code source | Host code is generated on the client (`main.ts openMenu.onCreateRoom`, base36 incl. 0/O/1/I, can be < 5 chars in rare cases); the server's `randomCode()` (unambiguous, collision-checked) is bypassed. |
| Error channel | Only `room full`, `team full`, `protocol version mismatch` exist. No `not found`, `started`, `kicked`. Lobby `start` refusal is silent. |
| Client error handling | `main.ts start()` catch-all maps every connect error to "Server offline" + solo match. |
| Host | `vsJoin` first player hosts; `vsLeave` migrates to lowest id. Works (test T13/U09). No client notice. |
| Rate limits | 80 msgs/s socket window with strikes; lobby actions 8/s silently dropped (T07: 21 rapid ready toggles left server state `false` though the last click was `true`; UI mirrors server so no desync, but clicks feel dead). No per-IP connection or room-creation cap (T24: 40 rooms from one IP). |
| Abort griefing | During a host-forced countdown any player can ready->unready, switch, or (host) move to abort; repeatable 8x/s. No kick to stop it. |
| Countdown and late joins | Joiners during countdown are carried into the match (T10). OK. |
| Team counts | `teamCounts()` derived from live players, max 8 enforced on join/switch/move; 16 total = 8v8 (T16-T18). Consistent. Lobby UI derives counts from the same RoomInfo. |
| Scores by team | Team Battle: killer's team +1; self/env deaths give the other side +1. Flag: client-reported `cap` (4 s cooldown, trusted). Team score survives a player leaving (kept in `teamScore`); the leaver's personal row disappears from `scores`. Mid-match switching is blocked. |
| Walkover | `vsLeave` -> `endVs()` with teams possibly 0-0 (T14); no `winner`/`reason` field. Client `TeamMode.rank` uses `teamScore[0] >= teamScore[1]`, so a 0-0 walkover or draw is ranked as a BLAZE win even if BLAZE walked out. |
| End -> lobby | Server returns to lobby after 10 s, but `main.ts finish()` disconnects every versus client at match end, so rooms die and the server's lobby-return path is never used. Rematch depends on arrival order (T21: guest-first produced a FFA room). |
| Reconnect | None. Drop = new id, lost seat/host (T22). Heartbeat terminates a dead socket within ~10 s (ping every 5 s). |
| Cleanup | Room deleted when last player leaves (T15). No idle timeout: a single open tab keeps a lobby alive forever. Stale `p.state` from the previous match keeps being snapshotted at 20 Hz in the lobby (minor bandwidth). |
| Hello | 5 s hello deadline enforced (T23). Name sanitized (16 chars) but duplicates allowed (two `P1`s, two tabs). |
| Late-match load | Server starts the match clock 4 s after lights; a slow client (heavy load, 10+ s to build) can be shot before its match exists. |
| Deep link | `?room=` fallback in `NetClient.connect` is never cleared; after visiting a link any later online Play joins that room. |

---

## (d) Prioritized gap list

### P0 (broken / blocking)
1. **Wrong code silently creates a FFA room.** `server/server.js findRoom()`; test T04 + U03.
   Fix: add `join: true` to the hello for Join (`protocol.ts CHello`, `client.ts connect` opts, `main.ts onJoinRoom`);
   in `findRoom`, when `join && !rooms.has(c)` return `'notfound'`; in `onMessage` send `{t:'error', msg:'room not found'}` and close 4004.
   (Simplest equivalent: a code-only hello never creates a room; only FFA matchmaking or `create` makes rooms.)
2. **Every room error becomes "Server offline" + a solo match.** `src/main.ts start()` catch.
   Fix: `catch (e)`: if `room` was given (explicit Create/Join), map `e.message` -> `room not found`/`room full`/`connect timeout`/version, toast `Room not found` / `Room is full` / `No answer from server`, then `openMenu()`; keep the solo fallback only for quick online Play. Better: keep the Join popup open and show the error inline (needs `onJoinRoom` to return the promise to landing).
3. **Rematch splits the party / lands in FFA.** `src/main.ts finish()` disconnects versus sockets; guests' "Race again" has no `create`. Test T21.
   Fix: do not disconnect in `finish()` for versus rooms; results `again` for a versus room re-opens `onlineLobby(net, s)` on the same connection (server already does `ended -> lobby` after 10 s with ready reset). With P0-1 in place, a guest arriving at a dead room gets `Room closed` instead of a FFA room.
4. **Host code chosen on the client.** `src/main.ts openMenu.onCreateRoom` passes `Math.random().toString(36)...`; collision with an existing room joins it as a guest (T20). Fix: pass `''` as room with `create` so the server's `randomCode()` picks it (`''` also stops the `?room=` fallback). Server: when `create` is set and the code exists, generate a new code instead of joining.

### P1
5. **Launch intro shows local mode/map before the room is known.** `src/ui/landing.ts toMatch()` used for Host/Join. A joiner with FFA/Harbor settings sees a "Free-for-all, Harbor, 4v4" intro, then a Team Battle Stadium lobby. Fix: Host/Join call `ctx.onCreateRoom/onJoinRoom` directly (no `toMatch`), show a spinner in the popup; the real intro runs in `main.start()` from `net.room`.
6. **Host popup says "Teams 4v4"** from `s.teamSize` and allows FFA mode (creates a FFA code room). `landing.ts openHost()`. Fix: show `Up to 8v8`; let the host pick Team Battle / Capture the Core, map, length inside the popup.
7. **No share link / deep link.** `lobby.ts` `.tlb-copy` copies the code only; no `?room=` reader. Fix: add `Copy link` (`${location.origin}${location.pathname}?room=${code}`); in `landing.ts` boot, if `?room=` open `openJoin()` prefilled; `history.replaceState` to drop it; remove the implicit `params.get('room')` fallback from `client.ts connect` (or only use it when called from that path).
8. **No kick, and countdown griefing.** Add `{t:'lobby', a:'kick', id}` (host only) -> server sends `{t:'error', msg:'kicked'}` then closes 4005; client toast `Removed by host`. For host-forced starts, ignore un-ready during `countdown` (only switches/leaves abort), or require host start to be confirmed after abort.
9. **Walkover/draw ranked as BLAZE win; no team result banner.** `server.js endVs()` + `src/game/modes/team.ts rank()`. Fix: `endVs(reason)` broadcasts `winner: 0|1|-1` and `reason: 'target'|'time'|'forfeit'`; `rank()` uses `winner` (tie = no team first); results header `BLAZE wins 25-18` / `Draw` / `ION wins (forfeit)`.
10. **No reconnect.** Lobby drop -> menu; mid-match drop -> match ends. Fix: server issues `token` in `welcome`; on close keep the seat 15 s (phase-agnostic) and accept `hello{room, token}` to restore id/team/host/score; client retries 3x with backoff and shows `Reconnecting...`.
11. **No feedback for silent refusals.** Lobby `start` refused, lobby action rate-dropped, host migration. Fix: server `error` messages `need both sides`; client toasts `You are host` when `room.hostId` changes to `myId`.

### P2
12. Lobby action limit 8/s drops the last toggle (T07). Client: disable READY/SWITCH for ~250 ms after click. Server: on drop, re-send `room` so the UI settles.
13. Per-IP caps: max ~8 sockets and ~3 versus rooms per IP in `wss.on('connection')` / `findRoom` (T24).
14. Lobby idle cleanup: close a versus room after 30 min in `lobby` with no lobby action; per-player AFK prompt client-side.
15. Duplicate names / duplicate tab: suffix `(2)` in `onMessage` hello; optional `BroadcastChannel` check client-side for a second tab in the same room.
16. `beforeunload` confirm while in lobby/match; on reload offer `Rejoin room` from `sessionStorage {code, token}` (with P1-10).
17. Clear `p.state` in `toLobby()` so lobby snapshots stop.
18. Join popup `maxlength=5` hard-codes the code length; keep in sync with `randomCode()` (5) or export a constant.
19. Late-match load: start the server clock on the slowest client's `loaded` ack (cap 10 s) instead of a fixed 4 s.
20. Joining during `ended`: show `Match ending` in the lobby status instead of `WAITING`.

---

## Verification

### Protocol simulation (node ws, own server on :8931)
Script: scratchpad `rooms/sim.mjs` (not in the repo). Results:

| # | Case | Result | Evidence |
|---|---|---|---|
| T01 | create versus room (server code) | PASS | code ELWX3, host=1, phase lobby |
| T02 | join: auto-balance | PASS | host 0, guest 1, guest2 0 |
| T03 | lowercase code | PASS | |
| T04 | non-existent code -> error | **FAIL** | welcome into new FFA room QQQQ9, phase playing |
| T05 | non-host start/move ignored | PASS | |
| T06 | start with 1 player refused | PASS (silent) | no error message sent |
| T07 | ready spam final state | **FAIL** | 21 toggles, server false, last click true |
| T08 | all ready -> countdown; unready aborts | PASS | |
| T09 | host START -> 3 s -> playing | PASS | timeLeft 724 (720 + 4 intro) |
| T10 | join during countdown carried in | PASS | |
| T11 | join while playing -> straight in | PASS | |
| T12 | switch during match ignored | PASS | |
| T13 | host leaves -> lowest id hosts | PASS | |
| T14 | side empties -> ended | PASS (gap) | teams [0,0], no winner/forfeit flag |
| T15 | empty room cleanup | PASS | rooms 0 |
| T16 | 16 players = 8v8 | PASS | |
| T17 | 17th -> room full 4002 | PASS | |
| T18 | switch to full side -> team full | PASS | |
| T19 | config sanitize | PASS | duration 5 -> 720, random -> concrete map |
| T20 | create on taken code | **FAIL** | joined existing FFA room as guest |
| T21 | rematch after finish() | **FAIL** | guest first -> FFA room, host joins it |
| T22 | reconnect keeps seat/host | **FAIL** | new id, host moved to other player |
| T23 | no hello -> 4003 | PASS | |
| T24 | per-IP room flood cap | **FAIL** | 40 rooms from one IP |

### Browser run (Playwright, 3 contexts, own vite :5181 no HMR -> ws :8931)
Status: NOT COMPLETED at hand-off. Under load average ~75-104 the landing page took ~300 s to attach in headless
Chromium (screenshot confirms the Rooms card with Create / Join renders). The first run died because a second agent
sharing the scratchpad folder replaced my vite on :5181; it was restarted from scratchpad `rooms-qa/` and the
3-context script (`rooms-qa/ui.mjs`: Host via UI -> bad code join -> good code join -> switch -> ready -> lights ->
match -> host leave -> refresh) was still running. Screenshots land at `step42-rooms-qa-*.png` when it finishes.
Static review of the UI path (main.ts start/onlineLobby, landing.ts toMatch/openJoin) predicts U03 (bad code) FAIL
for the same reason as T04 plus the solo-match fallback in P0-2.
