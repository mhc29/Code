/** Fontes GLSL fixas do pipeline e o montador de shaders de efeito. */

import type { EffectDef } from '../effects/registry';

/** Vertex shader único: gera UV a partir do triângulo de tela cheia. */
export const VERT = /* glsl */ `#version 300 es
in vec2 aPosition;
out vec2 vUV;
void main() {
  vUV = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const HEADER = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 fragColor;
`;

/**
 * Passe de origem: desenha o vídeo no canvas de composição aplicando o modo de
 * enquadramento e a transformação do clipe.
 */
export const SOURCE_FRAG = /* glsl */ `${HEADER}
uniform sampler2D uTex;
/** xy = escala aplicada ao UV centrado, para cover/contain/stretch. */
uniform vec2 uFitScale;
uniform vec2 uOffset;
uniform float uScale;
uniform float uRotation;
uniform float uOpacity;
uniform float uFlipY;

void main() {
  vec2 uv = vUV;
  uv.y = mix(uv.y, 1.0 - uv.y, uFlipY);
  vec2 c = uv - 0.5;

  float s = sin(uRotation), co = cos(uRotation);
  c = mat2(co, -s, s, co) * c;
  c /= max(uScale, 0.001);
  c *= uFitScale;
  c -= uOffset * 0.5;

  vec2 q = c + 0.5;
  // Fora do quadro o clipe é transparente, não estica a borda.
  float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
  vec4 src = texture(uTex, clamp(q, 0.0, 1.0));
  fragColor = vec4(src.rgb, src.a * uOpacity) * inside;
}
`;

/**
 * Composição de uma camada sobre o acumulado.
 *
 * A ordem dos modos segue `BLEND_MODES` em types.ts.
 */
export const COMPOSITE_FRAG = /* glsl */ `${HEADER}
uniform sampler2D uBase;
uniform sampler2D uTop;
uniform float uOpacity;
uniform int uMode;

vec3 blendOverlay(vec3 b, vec3 t) {
  return mix(2.0 * b * t, 1.0 - 2.0 * (1.0 - b) * (1.0 - t), step(0.5, b));
}
vec3 blendSoftLight(vec3 b, vec3 t) {
  return mix(
    2.0 * b * t + b * b * (1.0 - 2.0 * t),
    sqrt(b) * (2.0 * t - 1.0) + 2.0 * b * (1.0 - t),
    step(0.5, t));
}
vec3 blendHardLight(vec3 b, vec3 t) {
  return mix(2.0 * b * t, 1.0 - 2.0 * (1.0 - b) * (1.0 - t), step(0.5, t));
}

void main() {
  vec4 base = texture(uBase, vUV);
  vec4 top = texture(uTop, vUV);
  float a = top.a * uOpacity;

  vec3 b = base.rgb;
  vec3 t = top.rgb;
  vec3 mixed;

  if      (uMode == 1) mixed = b + t;
  else if (uMode == 2) mixed = 1.0 - (1.0 - b) * (1.0 - t);
  else if (uMode == 3) mixed = b * t;
  else if (uMode == 4) mixed = blendOverlay(b, t);
  else if (uMode == 5) mixed = max(b, t);
  else if (uMode == 6) mixed = min(b, t);
  else if (uMode == 7) mixed = abs(b - t);
  else if (uMode == 8) mixed = b + t - 2.0 * b * t;
  else if (uMode == 9) mixed = blendSoftLight(b, t);
  else if (uMode == 10) mixed = blendHardLight(b, t);
  else if (uMode == 11) mixed = b - t;
  else                 mixed = t;

  // Todos os modos respeitam o alfa da camada: sem cobertura, nada muda.
  vec3 rgb = mix(b, clamp(mixed, 0.0, 1.0), a);
  fragColor = vec4(rgb, max(base.a, a));
}
`;

/** Crossfade entre os grupos A e B, com o master aplicado no fim. */
export const CROSSFADE_FRAG = /* glsl */ `${HEADER}
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform float uMaster;

void main() {
  vec4 a = texture(uA, vUV);
  vec4 b = texture(uB, vUV);
  // Curva de potência constante: o meio do curso não perde brilho.
  float ga = cos(uMix * 1.5707963);
  float gb = sin(uMix * 1.5707963);
  vec4 c = a * ga + b * gb;
  fragColor = vec4(c.rgb * uMaster, 1.0);
}
`;

/** Cópia simples, usada para preview e para o passe final na tela. */
export const BLIT_FRAG = /* glsl */ `${HEADER}
uniform sampler2D uTex;
void main() {
  fragColor = vec4(texture(uTex, vUV).rgb, 1.0);
}
`;

/**
 * Monta o fragment shader completo de um efeito: header, uniforms comuns,
 * uniforms dos parâmetros, o corpo do registro e o `main` que aplica o mix.
 */
export function buildEffectFragment(def: EffectDef): string {
  const params = def.params.map((p) => `uniform float u_${p.id};`).join('\n');
  const prev = def.usesFeedback ? 'uniform sampler2D uPrev;' : '';
  return `${HEADER}
uniform sampler2D uTex;
${prev}
uniform vec2 uResolution;
uniform float uTime;
/** Posição contínua em batidas desde o início do transporte. */
uniform float uBeatPos;
/** Envelope 1→0 decaindo a cada batida, para pulsos. */
uniform float uBeatEnv;
uniform float uMix;
${params}

${def.glsl}

void main() {
  vec4 src = texture(uTex, vUV);
  vec4 wet = effect(vUV);
  fragColor = mix(src, wet, uMix);
}
`;
}
