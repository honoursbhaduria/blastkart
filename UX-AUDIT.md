# Blastkart Arena — UX / anti-slop audit

Method: `.claude/skills/anti-slop-design`. Every finding comes from a screenshot (`ux-before-*.png`, 1920×1080 unless noted), not from code alone.
Severity: **H** = reads as template/AI or breaks the brand; **M** = weakens hierarchy or feel; **L** = polish.

## 0. Global (affects every screen)

| # | Sev | Finding | Fix |
|---|---|---|---|
| G1 | H | **Wrong fonts / fallback fonts.** `ui.css` sets `--bk-head: 'Russo One'` and `--bk-body: 'Rubik'`. The real game (`/`) only loads the brand kit, so every heading, button, tile, the HUD and the old logo render in a **fallback system sans** (landing PLAY, SHOP, NEWS…, `ux-before-landing.png`). The `dev/ui.html` bench imports Russo One/Rubik itself, so it hides the bug. | Point `--bk-head`/`--bk-body` at `--font-display`/`--font-text`, add `--font-label` usage for small caps, and delete the Russo/Rubik imports from `dev/ui.ts`. Remove `@fontsource/russo-one` and `@fontsource/rubik` once no game code uses them (see "outside my files"). |
| G2 | H | **Logo is slop.** Metallic chrome gradient text, gradient "ARENA" band with letter-spaced `A R E N A`, animated motion-streaks, drop shadow, no mark. It's plain text plus effects. | New `src/brand/logo.ts`: a slanted number-plate mark with a negative-space "B" whose bowls are forward chevrons; flat off-white wordmark in Saira Extra Condensed 900 at 12°; ARENA in tracked Barlow Condensed behind one blaze rule. One-colour mode works, and the mark reads at 16–24px (`dev/ui-brand.html`). |
| G3 | H | **Two token sets and too many accents.** `ui.css` redefines blaze `#ff6a1a`/volt/ion with different values from `brand.css` (`#ff5a14`…). The landing uses orange, green (Daily tile, XP chip), cyan (region dot), red (badges), and purple, blue and green (news thumbs, the "core" gem), all at the same weight. | One source of truth: `brand.css`. `ui.css` aliases only. Blaze is the only hero accent (CTA, player, brand). Volt only for ready/positive states, ion for shield/online, gold for rewards/1st place. Daily tile and XP chip become neutral with a gold reward hint; news thumbnails get a single ink+blaze duotone treatment. |
| G4 | M | **Generic shape language.** *(Fix revised after user feedback "too edgy, add some curves": see section 6.)* 10–14px radii everywhere: pill mode switch, round icon buttons, round glossy swatches, pill toasts, bubble badges. Nothing says motorsport. | Radii 2–4px max. Parallelogram (−12°) buttons, tags, tabs and section headers. Notched corners (`clip-path`) on panels and the CTA. Number-plate chips. Swatches become slanted paint chips. |
| G5 | M | **Glass on glass.** Every panel has `backdrop-filter: blur(12–14px)` plus a heavy shadow. Modals blur again over blurred panels. Under SwiftShader the shop modal can't even be captured inside 90 s (`page.screenshot` timeout), a real perf smell on low-end machines. | Solid ink panels at 92–96% with a 1px top highlight. Blur only on the modal scrim, and only once. Drop the per-panel shadows. |
| G6 | M | **Decorative noise.** Animated diagonal speed lines, a hex mesh, a breathing orange flare, an additive glow disc under the kart, PLAY shine sweep plus two stripe pairs plus a glow ring, badges that ping forever, a scanline overlay on menus. | Keep one atmosphere layer: a static asphalt-noise vignette plus a single kerb-stripe band. Kart sits on a hard shadow. CTA gets one effect: a hover slide. Badges are static. |
| G7 | M | **Type has no scale.** Labels are all 11–12px tracked +0.2em caps; headings are one weight of the fallback font; page titles are Title Case ("Garage", "Settings") at 40px. | Real scale: hero 96–160 (logo/result), H1 48 display, H2 28, label 12–13 Barlow Condensed 700 at +8%, body 15 Barlow. Tabular numbers for every count, timer and score. |
| G8 | L | **Copy.** "Come back every day", "Unlockables", "Enter a name", Title Case buttons ("Quit to Menu", "Main Menu", "Play Again", "Podium Finish"), the "Blastkart Arena" eyebrow above every page title, and Credits listing "Russo One, Rubik". | Terse game copy: "DAILY DROP · DAY 1 OF 7", "LIVERIES", "RESUME", "QUIT MATCH", "RACE AGAIN", "P2 · PODIUM". Credits list the actual brand fonts. |

## 1. Landing (`ux-before-landing.png`, `-720.png`)
| # | Sev | Finding | Fix |
|---|---|---|---|
| L1 | H | Logo and PLAY label render in a fallback sans (G1) and the logo has a chrome gradient (G2). | Brand fonts plus the new logo. |
| L2 | M | PLAY is the focal point but is over-decorated (gradient + shine + 4 stripes + glow ring) and centred under a pill toggle that reads like a web form. | Notched blaze slab, PLAY in display 900 italic at about 64px, sub-line in label font. Mode switch becomes two slanted tabs fused to the top of the slab. |
| L3 | M | Left column is four identical rounded glass cards with equal gaps, so nothing groups. The news feed is "thumbnail + tag + title + blurb" ×5 with clip-art (flame, doc icon, purple car). | Pilot card (level plate + name + number plate) as one unit; wallet as a slim strip. News: one featured headline, the rest as a dense text list with a blaze date stamp. No clip-art thumbs. |
| L4 | M | Shop/Daily top-right tiles: icon over label in a rounded glass square with bubble badges (classic mobile-template look). Daily icon is green, which competes. | Slanted tab buttons with a text label and a small solid badge. One colour. |
| L5 | L | Round utility buttons bottom-right (globe/gear/fullscreen/info) with hover rotate. | Square-cut 2px-radius buttons, no rotate. |
| L6 | L | Tagline is a full-width tracked caps line. | Shorter tag: "SEASON 01 · IGNITION" in label font. |

## 2. Garage (`ux-before-garage.png`)
| # | Sev | Finding | Fix |
|---|---|---|---|
| R1 | H | Title "Garage" in Russo mixed case with a "BLASTKART ARENA" eyebrow; stacked identical rounded cards. | Display 900 italic "GARAGE" at 56px; eyebrow removed (or a breadcrumb "LOBBY / GARAGE"). Panels get a slanted section-header tab. |
| R2 | M | Chassis stats: 9px labels, thin pills; the selected card uses an orange fill plus border plus inset bar (three signals). | 12px label font with segmented slanted bars (like the HUD). Selected = blaze left edge and white title only. |
| R3 | M | Swatches are glossy round balls (stock colour-picker look). | Slanted paint chips with a hard 2px selection frame. |
| R4 | M | Duplicate navigation: a ‹ button top-left and a BACK button bottom-left. | Keep the top back button (with ESC hint). The footer holds the one primary action. |
| R5 | L | "#7" plate top-right has no backing; the plinth ring is a thin orange line. | Number plate block (white plate, ink number, livery stripe). |

## 3. Settings (`ux-before-settings.png`)
| # | Sev | Finding | Fix |
|---|---|---|---|
| S1 | M | Mixed casing ("Low/Medium/High" vs "ROOKIE/PRO/ACE"); segmented controls are rounded pills with gradient fill. | All label font, caps, slanted segments; selected = blaze, rest ink. |
| S2 | M | The controls card floats mid-right over an empty, dimmed 3D scene; settings has no focal point. | Two aligned columns from the same top line; controls become a key-cap legend. |
| S3 | L | Slider thumbs are round white knobs with an orange ring (default-looking). | Slim rectangular thumbs, slanted. |

## 4. Modals: join / daily / shop (`ux-before-join.png`, `ux-before-daily.png`)
| # | Sev | Finding | Fix |
|---|---|---|---|
| M1 | M | Generic centred dialog: rounded glass, round × button, Title Case heading ("Join room", "Daily reward"). | Notched panel with a blaze top rule, display heading in caps, square × with ESC hint. |
| M2 | M | Daily: 7 identical rounded day cards with coin icons. Today is highlighted in green with a glow. | Day strip as a kerb-like row; today in gold (reward), claimed days struck through. |
| M3 | M | Shop: 6-column card grid with glossy swatch blobs (screenshot timed out under SwiftShader, G5). | Livery chips plus a price plate; no blur stacking. |
| M4 | L | Join code input is fine, but the placeholder uses wide 0.5em tracking and the font falls back. | Display font, fixed character cells. |

## 5. HUD / pause / results (`ux-before-hud*.png`, `ux-before-pause.png`, `ux-before-results.png`)

| # | Sev | Finding | Fix | Status |
|---|---|---|---|---|
| H1 | H | Every HUD block was the same rounded dark glass rectangle with blur, so nothing had hierarchy. | One plate primitive (`.bk-hud .pl`). Information is carried by colour tabs, big italic numerals and tracked labels. | Fixed (`ux-after-game-hud.png`) |
| H2 | H | Speedo was huge and clipped; the standings header showed a stray big "1". Old `ui.css` HUD rules stacked with new ones. | All HUD CSS now lives only in `src/ui/hud.css`, em-scaled from `.bk-hud` font-size (clamp 10.5–19px). | Fixed |
| H3 | M | Standings were a plain table; leader and player were not distinguishable at a glance. | Rows with a position plate. Leader plate is gold, and the player row uses the blaze gradient. Header plate shows POS n/N and PTS. | Fixed |
| H4 | M | Item card was generic: no item colour, and the hint overflowed into the ammo column. | Card tinted with `ITEMS[id].color`, SPACE keycap first, ellipsis on the hint, ammo as a numeral in the item colour, and an empty state ("No item / Hit a crate to arm up"). | Fixed |
| H5 | M | HP bar was a flat pill; shield state was invisible. | Segmented bar going volt→gold→danger with a white damage ghost, and an ion outline when shielded. | Fixed |
| H6 | M | Kill feed was text only, with no kart colours. | Chips with the killer in kart colour and the weapon icon in the item colour; the player's own kills are highlighted. | Fixed (`ux-after-hud.png`) |
| H7 | M | The "Eliminated" state was a small grey line. | Full-width band with a danger edge, 5.6em ELIMINATED and a respawn count. | Fixed (`ux-after-hud-dead.png`) |
| P1 | M | Pause was a centred glass box with Title Case buttons and no brand. | Left-aligned: logo, 112px PAUSED, RESUME (ESC keycap) primary and QUIT MATCH secondary, then the controls list with keycaps. | Fixed (`ux-after-pause.png`) |
| R1 | H | Results were a table plus two buttons, with no moment for winning and no reward feedback. Buttons fell off-screen at 768px or less (QA U1). | Rebuilt: logo, hero placement number (gold on a win), headline, 4 stat cards (KO / Wrecked / K/D / Score), and a rewards card with an XP bar fill animation and XP/coin count-up. Podium for the top 3 uses each kart's colour band, plus a full standings table. RACE AGAIN is primary and MENU secondary, in a sticky action bar; the layout compacts below 820px tall. | Fixed (`ux-after-results.png`) |
| R2 | L | Copy errors such as "1 KILLS" (QA U5). | "KO" label, and PT/PTS pluralisation. | Fixed |

## 6. Shape language: revision after user feedback ("too edgy, add some curves")

The first pass used 2px corners, 45° clip-path notches and slanted card outlines. The user found this too aggressive. The current system is:

- **Cards and panels are upright and rounded.** `--r-card: 12px` for panels and cards, `--r-chip: 8px` for buttons, chips, rows, inputs and segments, `--r-hero: 14px` for hero buttons (PLAY, RACE AGAIN, pause actions). Tiny count badges are the only pills.
- **No clip-path notches anywhere.**
- **The slant (−12°) is kept for motorsport identity only in type and accents:** italic display numerals and headings, the tagline tag, bar fills (XP, HP, drift, stat bars, speedo ticks), the level-up tag, coin glyphs and the kerb ticks on PLAY. Card outlines are never skewed.
- **Surfaces:** a smooth vertical ink gradient (`--plate`, `--plate-petrol`, `--chip`), a 1px top highlight (`--line-hi`), and a soft `--shadow: 0 8px 24px rgba(0,0,0,.35)`. No blur. The carbon weave texture was dropped from cards because it read as noise once corners were rounded.

## 7. Colour tokens (src/brand/brand.css, the single source of truth)

| Token | Value | Use |
|---|---|---|
| `--text` | #f2efe8 | warm off-white text, logo ink |
| `--text-dim` / `--text-mute` | #9a9890 / #6c6b66 | labels, secondary |
| `--ink-900…500` | #080a0e, #0d1118, #141a24, #1c2430, #2a3442 | blue-black ink and petrol/graphite surfaces |
| `--blaze` → `--blaze-hot` (`--grad-blaze`) | #ff5a14 → #ffae00 | the **only** hero accent: CTA, player row, brand mark |
| `--gold` | #ffc83d | 1st place and rewards only |
| `--volt` | #36e08a | state: healthy / ready / positive |
| `--ion` | #3cc4f0 | state: shield / online |
| `--danger` | #ff2d48 | state: damage, low HP, eliminations |

Cyan and purple are not used decoratively. Mode widgets (`src/game/modes/modes.css`) now map their `--md-*` variables onto these tokens and use the same plate, radius and font system.

## 8. Logo

Three concepts were drawn on a custom glyph grid (`src/brand/letters.ts`, no font dependency) and compared large, at 24px and in one colour (`ux-logo-concepts.png`):

1. **Grid face (picked):** the kart seen head-on (rear wing, helmet with visor slot, tyres, nose cone) as a solid mark.
2. Circuit B.
3. Blast tyre.

Grid face is the only one that says "kart" at 16–24px without colour. It survives as a one-colour favicon, and its symmetric silhouette pairs with the slanted wordmark instead of fighting it.

The wordmark is custom-lettered: BLAST has a speed slit, and KART uses a KA ligature (redrawn K so it does not read as "NART"). ARENA sits behind one blaze rule.

Lockups: `logoSvg` (horizontal), `logoStackSvg`, `logoMarkSvg` (app icon), `public/favicon.svg`. The logo is used on landing, pause and results; the loading screen is owned by `main.ts`.

## 9. Status

All H findings in sections 0–5 are fixed. The open items are in files outside UX ownership (see the report to the lead): `Russo One` canvas fonts in `src/game/arena.ts`, `maps/desert.ts` and `maps/helpers.ts`; `@fontsource/russo-one` and `@fontsource/rubik` in package.json; countdown and global toast styling in `src/style.css`; `hud.arenaHalf` wiring in `match.ts`; passing rewards and mode/map to `showResults`.
