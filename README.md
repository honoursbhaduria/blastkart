# Blastkart Arena

**A fast browser kart-combat game.** Pick a kart, grab weapon crates and wreck the other karts in arena modes like Free-for-All, Team Battle and Capture the Core. Play solo against bots or online with friends in private rooms (up to 8v8). Everything runs in the browser: no install, no plugins.

**Play:** https://smash-orpin-theta.vercel.app

![Home screen](docs/screenshots/01-home.jpg)

---

## Gameplay

![In a match](docs/screenshots/02-match.jpg)

- **Arcade kart handling:** drift with **Shift** to charge blue → orange → purple mini-turbos. Karts slide along walls instead of sticking, and **R** resets you if you ever get wedged.
- **Weapon crates:** drive through a crate and a roulette lands on your weapon. Each weapon has a clear role and a counter. Hosts can choose which weapons drop in their room.
- **Health, KOs and respawns:** a full-screen death sequence shows who wrecked you and with what. KO streaks stamp skulls on screen (Double KO → Triple KO → … → King of the Pit) and earn medals like First Blood, Payback, Close Call and Long Shot.

![Weapon pickup](docs/screenshots/15-weapon-pickup.jpg)

| Death screen | KO streak |
|---|---|
| ![Death](docs/screenshots/10-death.jpg) | ![KO streak](docs/screenshots/11-ko-streak.jpg) |

### Modes
Free-for-All · Last Kart Standing · Hot Bomb · Coin Rush · Spotlight · Turf · Haul · **Team Battle** · **Capture the Core**

### Maps
Proving Grounds · Neon Stadium · Iron Foundry · Dockside Harbor · Canyon Outpost, plus three big two-base team maps:

| Sluice Dam | Tidebreak Fort |
|---|---|
| ![Sluice Dam](docs/screenshots/06-map-sluice.jpg) | ![Tidebreak Fort](docs/screenshots/07-map-tidebreak.jpg) |

**Junction Nine:** an unfinished motorway interchange at night, with tunnels, flyovers and a roundabout between the two team bases.

![Junction Nine](docs/screenshots/08-map-junction.jpg)

Team maps have a red base and a blue base joined by several routes, including a centre lane, enclosed tunnels and flank roads. Bots path-find between the bases.

---

## Multiplayer

- **Private rooms:** create a room, share the 5-letter code or link, and friends join. Uneven teams work, from 1v2 up to 8v8, and the host can **fill empty seats with bots**.
- **Waiting lobby:** both teams' karts face off on a stage, with ready lights and quick chat ("Ready!", "Go go go!", "GG"…).
- **Quick play:** real players first; if not enough join within 10 seconds, bots fill the seats.
- **Accounts and friends:** play as a guest or sign in. Every pilot gets a unique name and a game ID (like `BK-7F3Q2`). Search friends by ID, see who's online or in a match, invite them to your room, or join theirs.

![Waiting lobby](docs/screenshots/09-lobby.jpg)

![Friend profile](docs/screenshots/14-friend-profile.jpg)

---

## Garage, shop and progression

- **19 kart bodies**, each with its own handling and its own saved look.
- **Customise** paint, finish, livery, wheels, rim colour, parts (wings, noses, exhausts), trails, helmet, visor and suit.
- **Shop** with daily deals, real 3D item previews, a buy preview on your own kart, and an "UNLOCKED" reveal.
- **Victory animations** you can buy and equip; they play when you win.
- **Daily drop**, **daily and weekly challenges** with a bonus chest, levels, XP and badges.

| Garage | Shop |
|---|---|
| ![Garage](docs/screenshots/03-garage.jpg) | ![Shop](docs/screenshots/04-shop.jpg) |

| Buy preview | Challenges |
|---|---|
| ![Buy](docs/screenshots/05-shop-buy.jpg) | ![Challenges](docs/screenshots/13-challenges.jpg) |

| Helmets | Kart liveries |
|---|---|
| ![Helmets](docs/screenshots/17-helmets.jpg) | ![Liveries](docs/screenshots/18-liveries.jpg) |

| Loading screen | Victory | Pause |
|---|---|---|
| ![Loading](docs/screenshots/19-loading.jpg) | ![Victory](docs/screenshots/12-victory.jpg) | ![Pause](docs/screenshots/16-pause.jpg) |

---

## Controls

| Action | Keyboard |
|---|---|
| Drive / steer | **W A S D** or arrow keys |
| Drift (release for a mini-turbo) | **Shift** |
| Fire weapon | **Space** |
| Reset when stuck | **R** |
| Pause | **Esc** |

Touch controls for phones in landscape are being added.

Graphics presets (Low / Medium / High / Ultra / Auto) and shadow, bloom and glare options are under **Settings → Graphics**, so the game can run on low-end devices.

---

## Tech

- **Client:** [three.js](https://threejs.org/) + TypeScript, built with [Vite](https://vitejs.dev/). All art, kart models, maps and sounds are generated in code (procedural geometry and Web Audio synthesis).
- **Game server:** Node.js + [`ws`](https://github.com/websockets/ws). It relays room state, lobby actions and match events between players.
- **Accounts:** Postgres on [Neon](https://neon.tech/), through the game server's `/api` routes. Without a database it falls back to an in-memory store.
- **Hosting:** the web client is on **Vercel** (`vercel.json`) and the game server on **Render** (`render.yaml`).

### Project layout

```
src/
  game/        match, karts, physics, weapons, bots, maps/, modes/, bodies/
  ui/          home screen, garage, shop, lobby, HUD, death screen, results, friends…
  net/         WebSocket client, protocol, account API
  audio/       synthesised sound effects and music
server/        game server (rooms, lobby, matchmaking, accounts, chat)
dev/           tooling: QA suites, map renders, thumbnail builder, model import
docs/          README screenshots
```

---

## Run it locally

Requires **Node.js 22+**.

```bash
npm install

# terminal 1: game server (in-memory accounts)
npm run server
#   …or with a Postgres database for persistent accounts:
#   put DATABASE_URL=postgres://… in server/.env, then
npm run server:db

# terminal 2: web client
npm run dev
```

Open **http://localhost:5173**. The dev server proxies `/ws` and `/api` to the game server on port 8787.

Useful scripts:

| Command | What it does |
|---|---|
| `npm run build` | Typecheck + production build into `dist/` |
| `npm run typecheck` | TypeScript check only |
| `npm run thumbs:build` | Re-render the pre-built item thumbnails in `public/thumbs/` |
| `npm run test:accounts` | Accounts / friends server tests |
| `npm run models:import` | Import licensed 3D models from `incoming-models/` (see its README) |

### Environment variables (game server)

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default 8787) |
| `DATABASE_URL` | Postgres connection string for persistent accounts (optional) |
| `ALLOWED_ORIGINS` | Comma-separated web origins allowed to call `/api` |
| `TRUST_PROXY` | Set to `1` behind a hosting proxy (Render, Fly, Railway) |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | Email codes for sign-in (optional) |

The web client reads `VITE_WS_URL` (for example `wss://your-server/ws`) at build time to find the game server.

---

## Credits

Blastkart Arena is an original game. Its art, models, maps, UI and sound are made for this project and generated in code. Third-party libraries are listed in `package.json`.
