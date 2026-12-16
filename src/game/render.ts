import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import type { Quality } from '../settings';
import { applyShadowMode, gfxPixelRatio, type Gfx } from '../gfx';

/** Per-map bloom: threshold is in linear HDR (pre tone-map), strength before the player's glare scale. */
export interface BloomLook {
  strength: number;
  threshold: number;
  radius: number;
}
export const DEFAULT_BLOOM: BloomLook = { strength: 0.22, threshold: 2.4, radius: 0.35 };

/**
 * Final-look shader: colour grade (split-tone, contrast, saturation), vignette,
 * boost speed effects (radial blur + chromatic aberration), damage flash, film grain.
 * Runs AFTER OutputPass so it works in display (sRGB) space.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSpeed: { value: 0 }, // 0..1 boost/speed effect strength
    uDamage: { value: 0 }, // 0..1 red edge flash
    uHeal: { value: 0 }, // 0..1 green edge flash
    uLines: { value: 0 }, // 0..1 radial speed lines
    uDmgDir: { value: new THREE.Vector2(0, 1) }, // screen-space direction toward the attacker
    uDmgDirAmt: { value: 0 }, // 0..1 directional damage arc
    uContrast: { value: 1.08 },
    uSaturation: { value: 1.04 },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.035 },
    uShadowTint: { value: new THREE.Color(0.93, 0.98, 1.06) },
    uHighTint: { value: new THREE.Color(1.05, 1.0, 0.93) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uSpeed, uDamage, uHeal, uContrast, uSaturation, uVignette, uGrain, uLines, uDmgDirAmt;
    uniform vec2 uDmgDir;
    uniform vec3 uShadowTint, uHighTint;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r = length(c);
      vec3 col;
      if (uSpeed > 0.001) {
        // radial blur toward the centre, stronger at the edges
        vec3 acc = vec3(0.0);
        float amt = uSpeed * 0.045 * smoothstep(0.15, 0.7, r);
        for (int i = 0; i < 8; i++) {
          float t = float(i) / 7.0;
          vec2 o = c * (1.0 - amt * t);
          float ca = uSpeed * 0.004 * r;
          acc.r += texture2D(tDiffuse, 0.5 + o * (1.0 + ca)).r;
          acc.g += texture2D(tDiffuse, 0.5 + o).g;
          acc.b += texture2D(tDiffuse, 0.5 + o * (1.0 - ca)).b;
        }
        col = acc / 8.0;
      } else {
        col = texture2D(tDiffuse, uv).rgb;
      }

      // split toning: cool shadows, warm highlights
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(uShadowTint, uHighTint, smoothstep(0.15, 0.85, l));
      // contrast around mid grey and saturation
      col = (col - 0.5) * uContrast + 0.5;
      l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);

      // vignette
      float v = smoothstep(0.85, 0.2, r * (1.0 + uSpeed * 0.25));
      col *= mix(1.0 - uVignette, 1.0, v);

      // damage / heal edge flash
      float edge = smoothstep(0.25, 0.75, r);
      col = mix(col, vec3(0.9, 0.08, 0.12), uDamage * edge * 0.65);
      col = mix(col, vec3(0.2, 1.0, 0.6), uHeal * edge * 0.35);

      // directional damage: a red arc on the screen edge facing the attacker
      if (uDmgDirAmt > 0.001) {
        vec2 cd = normalize(c + 1e-5);
        float facing = pow(max(0.0, dot(cd, uDmgDir)), 6.0);
        float rim = smoothstep(0.3, 0.72, r);
        col = mix(col, vec3(1.0, 0.12, 0.08), clamp(uDmgDirAmt * facing * rim * 0.85, 0.0, 0.85));
      }

      // speed lines: thin streaks rushing outward at the screen edges (high speed / boost)
      if (uLines > 0.001) {
        float ang = atan(c.y, c.x) / 6.2831853 + 0.5;
        float bands = 70.0;
        float band = floor(ang * bands);
        float h = hash(vec2(band, 3.7));
        float lane = abs(fract(ang * bands) - 0.5) * 2.0; // 0 at the lane centre
        float seg = fract(r * 2.2 - uTime * (1.6 + h * 1.4) + h * 7.0);
        float streak = step(0.62, h) * smoothstep(0.35, 0.0, lane) * smoothstep(0.0, 0.08, seg) * smoothstep(0.45, 0.1, seg);
        col += vec3(0.85, 0.92, 1.0) * streak * smoothstep(0.34, 0.62, r) * uLines * 0.32;
      }

      // grain
      col += (hash(uv * 1000.0 + uTime) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/**
 * Clamps the linear HDR scene before bloom + tone mapping. The scene renders into a half-float target:
 * anything over 65504 (a sun texel, a near-mirror sun glint, additive stacks) becomes Inf, ACES turns
 * Inf / Inf into NaN, and bloom's blur smears that NaN into a black disc ("black circle in the sky").
 * 256 is far above anything that should read as "white"; NaN from the scene shader is zeroed too.
 */
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      // NaN fails every comparison: route it to 0, then clamp Inf / huge values
      vec3 v = vec3(c.r == c.r ? c.r : 0.0, c.g == c.g ? c.g : 0.0, c.b == c.b ? c.b : 0.0);
      gl_FragColor = vec4(clamp(v, 0.0, 256.0), c.a);
    }
  `,
};

const FX_KEYS = ['speed', 'damage', 'heal', 'lines', 'dmgDirAmt'] as const;

export interface Look {
  /** sets env-driven exposure etc. */
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  setQuality(q: Quality): void;
  /** graphics settings (shadows, bloom, glare, resolution, AA, post, particles); safe to call any time */
  applyGfx(g: Gfx): void;
  /** the current map's bloom look (glare / bloom settings scale it) */
  setBloom(b: BloomLook): void;
  setScene(scene: THREE.Scene, camera: THREE.Camera): void;
  resize(w: number, h: number): void;
  render(dt: number): void;
  /** gameplay-driven effect strengths (they ease automatically) */
  fx: { speed: number; damage: number; heal: number; lines: number; dmgDirAmt: number; dmgDir: THREE.Vector2 };
}

export function createRenderer(host: HTMLElement, quality: Quality): Look {
  const renderer = new THREE.WebGLRenderer({
    antialias: false, // SMAA in post
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);

  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.5, 2.2);
  const output = new OutputPass();
  const grade = new ShaderPass(GradeShader);
  const smaa = new SMAAPass();
  composer.addPass(renderPass);
  composer.addPass(new ShaderPass(SanitizeShader));
  composer.addPass(bloom);
  composer.addPass(output);
  composer.addPass(grade);
  composer.addPass(smaa);

  let gfx: Gfx | null = null;
  let bloomBase: BloomLook = { ...DEFAULT_BLOOM };
  let scene: THREE.Scene | null = null;
  let camera: THREE.Camera | null = null;
  /** no pass enabled but the output transform: skip the composer and draw straight to the canvas */
  let direct = false;
  const applyBloom = () => {
    const g = gfx;
    const mode = g ? (g.bloom === 'off' ? 0 : g.bloom === 'low' ? 0.55 : 1) : 1;
    // glare slider: 0 = no bloom at all, 50 = the map's tuned look, 100 = 1.8x
    const glare = g ? (g.glare <= 0.5 ? g.glare * 2 : 1 + (g.glare - 0.5) * 1.6) : 1;
    const k = mode * glare;
    bloom.enabled = k > 0.01;
    bloom.strength = bloomBase.strength * k;
    // more glare also lets slightly dimmer emitters bloom; less glare keeps it to the hottest lamps
    bloom.threshold = bloomBase.threshold * (g ? 1.25 - g.glare * 0.4 : 1);
    bloom.radius = bloomBase.radius;
  };
  const applyShadows = (root: THREE.Object3D | null) => applyShadowMode(renderer, root, gfx?.shadows ?? 'high');

  const fx = { speed: 0, damage: 0, heal: 0, lines: 0, dmgDirAmt: 0, dmgDir: new THREE.Vector2(0, 1) };
  const cur = { speed: 0, damage: 0, heal: 0, lines: 0, dmgDirAmt: 0 };
  let time = 0;

  const look: Look = {
    renderer,
    composer,
    bloom,
    grade,
    fx,
    setQuality(q) {
      // legacy entry point: only used until applyGfx() has been called once
      if (gfx) return;
      const dpr = window.devicePixelRatio || 1;
      renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.25) : 0.85);
      renderer.shadowMap.enabled = q !== 'low';
      bloom.enabled = q !== 'low';
      smaa.enabled = q !== 'low';
      grade.uniforms.uGrain.value = q === 'low' ? 0 : 0.035;
      look.resize(window.innerWidth, window.innerHeight);
    },
    applyGfx(g) {
      gfx = g;
      renderer.setPixelRatio(gfxPixelRatio(g));
      applyShadows(scene);
      applyBloom();
      smaa.enabled = g.aa;
      grade.enabled = g.post;
      grade.uniforms.uGrain.value = g.tier === 'low' ? 0 : 0.035;
      direct = !bloom.enabled && !g.post && !g.aa;
      look.resize(window.innerWidth, window.innerHeight);
    },
    setBloom(b) {
      bloomBase = { ...b };
      applyBloom();
      if (!gfx) return;
      const was = direct;
      direct = !bloom.enabled && !gfx.post && !gfx.aa;
      if (was !== direct) look.resize(window.innerWidth, window.innerHeight);
    },
    setScene(sc, cam) {
      scene = sc;
      camera = cam;
      renderPass.scene = sc;
      renderPass.camera = cam;
      applyShadows(sc);
    },
    resize(w, h) {
      renderer.setSize(w, h);
      composer.setPixelRatio(renderer.getPixelRatio());
      // direct path (Low): the composer's half-float targets + bloom mips are unused, so keep them 1x1 (~15-30 MB of GPU memory)
      if (direct) composer.setSize(1, 1);
      else composer.setSize(w, h);
    },
    render(dt) {
      time += dt;
      // ease effect strengths: rise fast, fall slow (feels punchy, not flickery)
      for (const k of FX_KEYS) {
        const target = fx[k];
        const rate = target > cur[k] ? 14 : k === 'speed' || k === 'lines' ? 3 : 2.2;
        cur[k] += (target - cur[k]) * Math.min(1, dt * rate);
      }
      // damage/heal are impulses: decay the request itself
      fx.damage = Math.max(0, fx.damage - dt * 2.5);
      fx.heal = Math.max(0, fx.heal - dt * 2.5);
      fx.dmgDirAmt = Math.max(0, fx.dmgDirAmt - dt * 1.6);
      const u = grade.uniforms;
      u.uTime.value = time % 100;
      u.uSpeed.value = cur.speed;
      u.uDamage.value = cur.damage;
      u.uHeal.value = cur.heal;
      u.uLines.value = cur.lines;
      u.uDmgDirAmt.value = cur.dmgDirAmt;
      u.uDmgDir.value.copy(fx.dmgDir);
      if (direct && scene && camera) renderer.render(scene, camera);
      else composer.render(dt);
    },
  };
  look.setQuality(quality);
  return look;
}
