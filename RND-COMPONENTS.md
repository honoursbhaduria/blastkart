# R&D: helmets and kart components

This pass covers helmet shells and interchangeable kart parts (rear wing, nose and exhaust) for Blastkart Arena.
Everything here is an original design. Real motorsport supplies only the general design language. No real
brand, product shape or existing game's design is referenced or copied.

---

## 1. Research notes (general design language)

### Helmets
| Element | What it does in real racing | What reads at chase-cam distance (2–8 m) |
|---|---|---|
| **Full-face shell** | One-piece shell with the chin bar built in. Rear lower edge flares out over the neck roll. | An egg silhouette taller than it is wide, plus the dark visor band. |
| **Visor** | Clear or tinted lens on two side pivots. A lift tab sits low on one side. Stacked tear-off films carry small pull tabs at the edges. | The visor band's shape (flat or wrapped) and the pivot bosses on each side. |
| **Chin bar** | Front jaw guard, often with a breath vent or grille. | Small dark slots below the visor. |
| **Crown vents** | Intake scoops on top and exhaust ports at the back to cool the head. | Raised bumps on the crown: the most visible "pro" cue from behind. |
| **Rear spoiler / aero fins** | A lip at the back of the crown cuts buffeting at speed. Small side strakes steady the head. | A strong rear-view cue, perfect for a chase camera. |
| **Neck roll** | Padded ring at the base of the shell. | Dark band between the shell and the collar. |
| **Head restraint posts** | Tether anchors on the shell sides, low and behind the ears. | Tiny dark studs. |
| **Open-face** | Short shell, exposed face, goggles on a strap. Historic and off-road. | Goggle lenses plus a strap round the shell. Very readable as a different era. |
| **Peak** | Sun visor or roost guard on off-road lids. | A flat blade above the visor that extends the silhouette forward. |
| **Paint zones** | Crown, sides, chin and rear: designers paint each separately. | Patterns have to follow the shell's own UV layout. |

### Kart components
| Component | Variants in general motorsport | Readability notes |
|---|---|---|
| **Rear wing** | None, low ducktail, single high plane, two-element or biplane, swan-neck (hung from above) | The wing is the biggest rear silhouette, so variants must differ in height and stack. |
| **End plates** | Flat, cut-away, or louvred | Add mass to the wing and frame it from behind. |
| **Nose / front** | Short stub, needle cone with canards, full-width bumper | Changes the side profile length and the front 3/4 silhouette. |
| **Exhaust** | Single, twin, quad cluster, side pipes, vertical stacks | Stacks and side pipes read from far away; quad reads from close up. Each tip also anchors boost FX. |
| **Mirrors** | Stalk mirrors on the pods | Cheap, but tiny at game distance. Deferred. |

---

## 2. Ideation (game-design-ideation lenses, cosmetic edition)

Raw ideas, scored 1–5 on Fun, Readability, Skill (here: depth of expression), Uniqueness, Feel and Feasibility.
Ideas totalling under 20 are cut.

| # | Idea | Lens | F | R | S | U | Fe | Fz | Σ |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Shell silhouettes as the main helmet choice (paint designs stay separate) | Motorsport | 4 | 5 | 4 | 4 | 4 | 5 | **26** |
| 2 | Aero shell with rear spoiler and fins visible from the chase cam | Physics/readability | 4 | 5 | 3 | 4 | 4 | 5 | **25** |
| 3 | Open-face plus goggles "heritage" lid | Motorsport | 4 | 5 | 3 | 4 | 4 | 4 | **24** |
| 4 | Wrap-visor "pilot" shell (visor runs ear to ear, no chin seam) | Spectacle | 4 | 5 | 3 | 4 | 4 | 4 | **24** |
| 5 | Vented Pro shell with crown intakes and rear exhaust ports | Motorsport | 3 | 4 | 3 | 3 | 4 | 5 | 22 |
| 6 | Rally peak lid (off-road peak over the visor) | Motorsport | 4 | 5 | 3 | 4 | 4 | 4 | **24** |
| 7 | Tear-off stack that visibly "peels" when the driver is hit | Comedy | 5 | 3 | 2 | 5 | 5 | 2 | 22 (later: needs FX) |
| 8 | Interchangeable rear wings on every body | Readability | 5 | 5 | 4 | 3 | 4 | 4 | **25** |
| 9 | Swan-neck wing hung from above (structure over the wing) | Motorsport | 4 | 5 | 3 | 4 | 4 | 4 | **24** |
| 10 | Nose variants (needle, bumper) changing the front profile | Readability | 4 | 4 | 3 | 3 | 4 | 4 | 22 |
| 11 | Exhaust variants that move the boost flame (stacks shoot fire upward) | Spectacle | 5 | 5 | 3 | 4 | 5 | 4 | **26** |
| 12 | Mirrors that reflect live (render target) | Physics | 2 | 1 | 1 | 3 | 2 | 1 | 10: cut |
| 13 | Wing that animates (DRS-style flap opens while boosting) | Physics | 5 | 4 | 3 | 4 | 5 | 3 | 24 (later, needs per-frame hook) |
| 14 | Full kit "loadout" presets (wing + nose + exhaust themed) | Economy | 3 | 3 | 3 | 3 | 3 | 4 | 19: cut for now |

---

## 3. Three directions

**A. Era kit.** Every part ties to an era: heritage (open-face lid, no wing, stub nose, side pipes), modern (full-face, twin wing, needle nose) and future (wrap visor, swan-neck, bumper).
- Strong theming.
- But it locks combinations and fights free mix-and-match.

**B. Silhouette-first modular.** Each slot (shell, wing, nose, exhaust) gets 3–6 variants built to differ mainly in *outline* from the chase cam (height, stack, overhang). Paint and decals stay in the existing pattern cosmetics, so variants multiply rather than duplicate.
- Free mixing.
- Best readability per triangle.

**C. Functional-look aero.** Parts imply a stat bias (bigger wing = "grip"), shown in flavour text only.
- Expressive.
- But it invites confusion about whether they change physics. They do not: hitboxes and stats are fixed.

**Pick: B, using A's era flavour in names and blurbs only.** B gives the most distinct chase-cam silhouettes,
mixes freely with existing cosmetics, and stays purely cosmetic.

---

## 4. Specs (built)

### Helmet shells (`look.helmetShell`; HELMET_DESIGNS still paints them)
Every shell is a deformed sphere that keeps the shared helmet UV layout (u: 0 = left side, .25 = front, .5 = right side, .75 = back; v: crown to base),
so each paint design maps cleanly. Common parts: visor with a raised bevelled rim, two pivot screw bosses, a lift tab, tear-off pull tabs, a neck roll and head-restraint studs.

| id | Name | Silhouette cue | Rarity / price |
|---|---|---|---|
| `classic` | Grid Classic | Egg shell, flat visor band, chin vent slots | common / 0 |
| `aero` | Slipstream | Long tail with a rear spoiler lip and two side strakes | rare / 900 |
| `vented` | Crownvent | Raised crown intake scoops plus rear exhaust ports | rare / 700 |
| `wrap` | Panorama | Visor wraps ear to ear, smooth chinless profile, dorsal ridge | epic / 1600 |
| `openface` | Heritage | Short open shell, dark balaclava face, twin-lens goggles on a strap | epic / 1400 |
| `peak` | Ridgeline | Rally peak over the visor, chin guard | rare / 800 |

### Rear wing (`look.wing`)
`stock` (the body's own), `none`, `ducktail` (low lip on short posts), `high` (single plane on tall pylons),
`biplane` (two stacked planes with tall end plates), and `swan` (plane hung from curved necks above).

### Nose (`look.nose`)
`stock`, `needle` (long carbon cone with canards), and `bumper` (wrap-around padded bumper with tow eye).

### Exhaust (`look.exhaust`)
`stock`, `twin` (two rear tips), `quad` (2×2 cluster), `side` (pipes exiting ahead of the rear wheels), and `stacks` (vertical towers; the boost flame shoots up).

**Constraints:**
- Each variant's exhaust tips become the kart's `exhausts` markers, so boost FX follow the variant.
- Components merge into the body's per-material meshes, so the draw-call count is unchanged.
- Results are cached per (body, wing, nose, exhaust).
- Medium detail stays at or under 10k triangles per kart.

### Later (scored but deferred)
- Tear-off film peel on hit (#7).
- Boost-activated wing flap (#13).
