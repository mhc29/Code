/**
 * Registro de efeitos.
 *
 * Cada efeito é um passe de fragment shader sobre a textura de entrada. O corpo
 * GLSL declara `vec4 effect(vec2 uv)` e recebe uniforms comuns injetados pelo
 * renderer (uTex, uResolution, uTime, uBeat, uBar, uMix). Parâmetros próprios
 * viram `uniform float u_<id>`.
 */

import type { EffectInstance, EffectParam } from '../types';

export interface EffectParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  default: number;
  percent?: boolean;
}

export interface EffectDef {
  id: string;
  label: string;
  category: 'transform' | 'color' | 'distort' | 'stylize' | 'time';
  params: EffectParamDef[];
  /** Precisa da textura do frame anterior (uPrev) para realimentação. */
  usesFeedback?: boolean;
  /** Corpo GLSL: deve definir `vec4 effect(vec2 uv)`. */
  glsl: string;
}

const p = (
  id: string,
  label: string,
  min: number,
  max: number,
  def: number,
  percent = false,
): EffectParamDef => ({ id, label, min, max, default: def, percent });

export const EFFECTS: EffectDef[] = [
  {
    id: 'rgbshift',
    label: 'RGB Shift',
    category: 'distort',
    params: [
      p('amount', 'Amount', 0, 0.2, 0.02),
      p('angle', 'Angle', 0, 6.2832, 0),
      p('pulse', 'Beat Pulse', 0, 1, 0, true),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        float amt = u_amount * mix(1.0, uBeatEnv, u_pulse);
        vec2 dir = vec2(cos(u_angle), sin(u_angle)) * amt;
        float r = texture(uTex, uv + dir).r;
        vec4  g = texture(uTex, uv);
        float b = texture(uTex, uv - dir).b;
        return vec4(r, g.g, b, g.a);
      }
    `,
  },
  {
    id: 'kaleido',
    label: 'Kaleidoscope',
    category: 'distort',
    params: [
      p('sides', 'Sides', 2, 24, 6),
      p('rotate', 'Rotate', -3.1416, 3.1416, 0),
      p('zoom', 'Zoom', 0.2, 3, 1),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec2 c = uv - 0.5;
        c.x *= uResolution.x / uResolution.y;
        float a = atan(c.y, c.x) + u_rotate;
        float r = length(c) / max(u_zoom, 0.001);
        float seg = 6.28318530718 / max(u_sides, 1.0);
        a = mod(a, seg);
        a = abs(a - seg * 0.5);
        vec2 q = vec2(cos(a), sin(a)) * r;
        q.x *= uResolution.y / uResolution.x;
        return texture(uTex, clamp(q + 0.5, 0.0, 1.0));
      }
    `,
  },
  {
    id: 'glitch',
    label: 'Glitch',
    category: 'stylize',
    params: [
      p('amount', 'Amount', 0, 1, 0.3, true),
      p('blocks', 'Blocks', 2, 64, 16),
      p('speed', 'Speed', 0, 20, 6),
      p('color', 'Color Tear', 0, 1, 0.5, true),
    ],
    glsl: /* glsl */ `
      float hash11(float n) { return fract(sin(n) * 43758.5453123); }

      vec4 effect(vec2 uv) {
        float t = floor(uTime * u_speed);
        float row = floor(uv.y * u_blocks);
        float rnd = hash11(row * 31.7 + t * 7.3);
        // Só uma fração das faixas rasga, senão vira ruído uniforme.
        // ("active" é palavra reservada em GLSL ES, daí o nome.)
        float torn = step(1.0 - u_amount, rnd);
        float shift = (hash11(row * 3.1 + t) - 0.5) * 0.3 * u_amount * torn;
        vec2 q = vec2(fract(uv.x + shift), uv.y);
        float cs = u_color * 0.02 * torn;
        float r = texture(uTex, q + vec2(cs, 0.0)).r;
        vec4  g = texture(uTex, q);
        float b = texture(uTex, q - vec2(cs, 0.0)).b;
        return vec4(r, g.g, b, g.a);
      }
    `,
  },
  {
    id: 'blur',
    label: 'Blur',
    category: 'stylize',
    params: [p('radius', 'Radius', 0, 24, 4)],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        // Gaussiana 9-tap separável aproximada em cruz + diagonais.
        vec2 px = u_radius / uResolution;
        vec4 sum = texture(uTex, uv) * 0.227;
        sum += (texture(uTex, uv + vec2(px.x, 0.0)) + texture(uTex, uv - vec2(px.x, 0.0))) * 0.146;
        sum += (texture(uTex, uv + vec2(0.0, px.y)) + texture(uTex, uv - vec2(0.0, px.y))) * 0.146;
        sum += (texture(uTex, uv + px * 0.7071) + texture(uTex, uv - px * 0.7071)) * 0.084;
        sum += (texture(uTex, uv + vec2(px.x, -px.y) * 0.7071)
              + texture(uTex, uv + vec2(-px.x, px.y) * 0.7071)) * 0.084;
        return sum;
      }
    `,
  },
  {
    id: 'colorize',
    label: 'Colorize',
    category: 'color',
    params: [
      p('hue', 'Hue', -1, 1, 0),
      p('saturation', 'Saturation', 0, 3, 1),
      p('brightness', 'Brightness', 0, 3, 1),
      p('contrast', 'Contrast', 0, 3, 1),
    ],
    glsl: /* glsl */ `
      vec3 rgb2hsv(vec3 c) {
        vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
        vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
        vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
        float d = q.x - min(q.w, q.y);
        return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
      }
      vec3 hsv2rgb(vec3 c) {
        vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
        vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
        return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
      }
      vec4 effect(vec2 uv) {
        vec4 src = texture(uTex, uv);
        vec3 hsv = rgb2hsv(src.rgb);
        hsv.x = fract(hsv.x + u_hue);
        hsv.y *= u_saturation;
        vec3 rgb = hsv2rgb(hsv) * u_brightness;
        rgb = (rgb - 0.5) * u_contrast + 0.5;
        return vec4(clamp(rgb, 0.0, 1.0), src.a);
      }
    `,
  },
  {
    id: 'strobe',
    label: 'Strobe',
    category: 'time',
    params: [
      p('rate', 'Rate', 0.25, 16, 4),
      p('duty', 'Duty', 0.05, 0.95, 0.5, true),
      p('sync', 'Beat Sync', 0, 1, 1, true),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        // Em sync o gate anda no relógio de batidas; livre, no relógio de parede.
        float phase = mix(uTime, uBeatPos, u_sync) * u_rate;
        float gate = step(fract(phase), u_duty);
        vec4 src = texture(uTex, uv);
        return vec4(src.rgb * gate, src.a * gate);
      }
    `,
  },
  {
    id: 'feedback',
    label: 'Feedback',
    category: 'time',
    usesFeedback: true,
    params: [
      p('decay', 'Decay', 0, 0.99, 0.85, true),
      p('zoom', 'Zoom', 0.9, 1.1, 1.02),
      p('rotate', 'Rotate', -0.1, 0.1, 0),
      p('hueShift', 'Hue Drift', -0.1, 0.1, 0),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec2 c = uv - 0.5;
        float s = sin(u_rotate), co = cos(u_rotate);
        c = mat2(co, -s, s, co) * c / max(u_zoom, 0.001);
        vec4 prev = texture(uPrev, clamp(c + 0.5, 0.0, 1.0));
        // Deriva de matiz barata: rotaciona os canais parcialmente.
        prev.rgb = mix(prev.rgb, prev.gbr, abs(u_hueShift) * 10.0);
        vec4 src = texture(uTex, uv);
        return max(src, prev * u_decay);
      }
    `,
  },
  {
    id: 'mirror',
    label: 'Mirror',
    category: 'transform',
    params: [
      p('horizontal', 'Horizontal', 0, 1, 1),
      p('vertical', 'Vertical', 0, 1, 0),
      p('flip', 'Flip Side', 0, 1, 0),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec2 q = uv;
        if (u_horizontal > 0.5) {
          q.x = u_flip > 0.5 ? 1.0 - abs(q.x - 0.5) * 2.0 : abs(q.x - 0.5) * 2.0;
        }
        if (u_vertical > 0.5) {
          q.y = u_flip > 0.5 ? 1.0 - abs(q.y - 0.5) * 2.0 : abs(q.y - 0.5) * 2.0;
        }
        return texture(uTex, clamp(q, 0.0, 1.0));
      }
    `,
  },
  {
    id: 'pixelate',
    label: 'Pixelate',
    category: 'stylize',
    params: [p('size', 'Size', 1, 200, 32)],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec2 cells = uResolution / max(u_size, 1.0);
        return texture(uTex, (floor(uv * cells) + 0.5) / cells);
      }
    `,
  },
  {
    id: 'posterize',
    label: 'Posterize',
    category: 'color',
    params: [
      p('levels', 'Levels', 2, 32, 6),
      p('invert', 'Invert', 0, 1, 0, true),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec4 src = texture(uTex, uv);
        vec3 q = floor(src.rgb * u_levels) / max(u_levels - 1.0, 1.0);
        q = mix(q, 1.0 - q, u_invert);
        return vec4(clamp(q, 0.0, 1.0), src.a);
      }
    `,
  },
  {
    id: 'scanlines',
    label: 'CRT Scanlines',
    category: 'stylize',
    params: [
      p('density', 'Density', 50, 1200, 400),
      p('depth', 'Depth', 0, 1, 0.5, true),
      p('vignette', 'Vignette', 0, 1, 0.4, true),
      p('roll', 'Roll', -4, 4, 0),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec4 src = texture(uTex, uv);
        float lines = sin((uv.y + uTime * u_roll * 0.05) * u_density * 3.14159);
        src.rgb *= 1.0 - u_depth * 0.5 * (0.5 + 0.5 * lines);
        vec2 c = uv - 0.5;
        src.rgb *= 1.0 - u_vignette * dot(c, c) * 2.0;
        return src;
      }
    `,
  },
  {
    id: 'transform',
    label: 'Transform',
    category: 'transform',
    params: [
      p('zoom', 'Zoom', 0.1, 4, 1),
      p('panX', 'Pan X', -1, 1, 0),
      p('panY', 'Pan Y', -1, 1, 0),
      p('rotate', 'Rotate', -3.1416, 3.1416, 0),
      p('tile', 'Tile', 0, 1, 0, true),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec2 c = uv - 0.5;
        float s = sin(u_rotate), co = cos(u_rotate);
        c = mat2(co, -s, s, co) * c;
        c /= max(u_zoom, 0.001);
        c += vec2(u_panX, u_panY) * 0.5;
        vec2 q = c + 0.5;
        vec2 tiled = fract(q);
        vec2 clamped = clamp(q, 0.0, 1.0);
        vec2 f = mix(clamped, tiled, step(0.5, u_tile));
        // Fora do quadro e sem tile, devolve transparente em vez de esticar a borda.
        float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
        float keep = max(inside, step(0.5, u_tile));
        return texture(uTex, f) * keep;
      }
    `,
  },
  {
    id: 'threshold',
    label: 'Threshold',
    category: 'color',
    params: [
      p('level', 'Level', 0, 1, 0.5, true),
      p('softness', 'Softness', 0.001, 0.5, 0.05),
      p('tintR', 'Tint R', 0, 1, 1, true),
      p('tintG', 'Tint G', 0, 1, 1, true),
      p('tintB', 'Tint B', 0, 1, 1, true),
    ],
    glsl: /* glsl */ `
      vec4 effect(vec2 uv) {
        vec4 src = texture(uTex, uv);
        float lum = dot(src.rgb, vec3(0.299, 0.587, 0.114));
        float m = smoothstep(u_level - u_softness, u_level + u_softness, lum);
        return vec4(vec3(m) * vec3(u_tintR, u_tintG, u_tintB), src.a);
      }
    `,
  },
];

export const EFFECTS_BY_ID = new Map(EFFECTS.map((e) => [e.id, e]));

let instanceCounter = 0;

/** Instancia um efeito com os valores padrão do registro. */
export function createEffectInstance(typeId: string): EffectInstance | null {
  const def = EFFECTS_BY_ID.get(typeId);
  if (!def) return null;
  const params: EffectParam[] = def.params.map((d) => ({
    id: d.id,
    label: d.label,
    min: d.min,
    max: d.max,
    value: d.default,
    percent: d.percent,
  }));
  return {
    id: `fx${++instanceCounter}_${typeId}`,
    type: typeId,
    enabled: true,
    mix: 1,
    params,
  };
}
