// Pipeline de composição — porta dos shaders GLSL do app web para MSL.
// A ordem dos blend modes e dos parâmetros de efeito é contrato com o Swift.

#include <metal_stdlib>
using namespace metal;

constexpr sampler smp(mag_filter::linear, min_filter::linear, address::clamp_to_edge);

// GLSL mod() difere de fmod() para negativos; os efeitos dependem do primeiro.
static inline float gmod(float x, float y) { return x - y * floor(x / y); }

struct VOut {
    float4 position [[position]];
    float2 uv;
};

/// Triângulo de tela cheia para passes offscreen.
vertex VOut fullscreenVertex(uint vid [[vertex_id]]) {
    float2 pos[3] = { float2(-1, -1), float2(3, -1), float2(-1, 3) };
    VOut out;
    out.position = float4(pos[vid], 0, 1);
    // Origem do UV no canto superior esquerdo, alinhado às texturas de vídeo.
    out.uv = float2(pos[vid].x * 0.5 + 0.5, 1.0 - (pos[vid].y * 0.5 + 0.5));
    return out;
}

// ------------------------------------------------------------------ blit fit

struct FitUniforms {
    float2 scale;
};

/// Quad com aspect-fit para desenhar o programa dentro de uma view.
vertex VOut fitVertex(uint vid [[vertex_id]], constant FitUniforms& u [[buffer(0)]]) {
    float2 pos[4] = { float2(-1, -1), float2(1, -1), float2(-1, 1), float2(1, 1) };
    VOut out;
    out.position = float4(pos[vid] * u.scale, 0, 1);
    out.uv = float2(pos[vid].x * 0.5 + 0.5, 1.0 - (pos[vid].y * 0.5 + 0.5));
    return out;
}

fragment float4 blitFragment(VOut in [[stage_in]], texture2d<float> tex [[texture(0)]]) {
    return float4(tex.sample(smp, in.uv).rgb, 1.0);
}

// ------------------------------------------------------------------- source

struct SourceUniforms {
    float2 fitScale;
    float2 offset;
    float scale;
    float rotation;
    float opacity;
    float pad;
};

fragment float4 sourceFragment(VOut in [[stage_in]],
                               texture2d<float> tex [[texture(0)]],
                               constant SourceUniforms& u [[buffer(0)]]) {
    float2 c = in.uv - 0.5;
    float s = sin(u.rotation), co = cos(u.rotation);
    c = float2x2(float2(co, -s), float2(s, co)) * c;
    c /= max(u.scale, 0.001);
    c *= u.fitScale;
    c -= u.offset * 0.5;
    float2 q = c + 0.5;
    // Fora do quadro o clipe é transparente, não estica a borda.
    float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
    float4 src = tex.sample(smp, clamp(q, 0.0, 1.0));
    return float4(src.rgb, src.a * u.opacity) * inside;
}

// ---------------------------------------------------------------- composite

struct CompositeUniforms {
    float opacity;
    int mode;
};

static inline float3 blendOverlay(float3 b, float3 t) {
    return mix(2.0 * b * t, 1.0 - 2.0 * (1.0 - b) * (1.0 - t), step(0.5, b));
}
static inline float3 blendSoftLight(float3 b, float3 t) {
    return mix(2.0 * b * t + b * b * (1.0 - 2.0 * t),
               sqrt(b) * (2.0 * t - 1.0) + 2.0 * b * (1.0 - t),
               step(0.5, t));
}
static inline float3 blendHardLight(float3 b, float3 t) {
    return mix(2.0 * b * t, 1.0 - 2.0 * (1.0 - b) * (1.0 - t), step(0.5, t));
}

fragment float4 compositeFragment(VOut in [[stage_in]],
                                  texture2d<float> baseTex [[texture(0)]],
                                  texture2d<float> topTex [[texture(1)]],
                                  constant CompositeUniforms& u [[buffer(0)]]) {
    float4 base = baseTex.sample(smp, in.uv);
    float4 top = topTex.sample(smp, in.uv);
    float a = top.a * u.opacity;
    float3 b = base.rgb;
    float3 t = top.rgb;
    float3 mixed;

    switch (u.mode) {
        case 1: mixed = b + t; break;
        case 2: mixed = 1.0 - (1.0 - b) * (1.0 - t); break;
        case 3: mixed = b * t; break;
        case 4: mixed = blendOverlay(b, t); break;
        case 5: mixed = max(b, t); break;
        case 6: mixed = min(b, t); break;
        case 7: mixed = abs(b - t); break;
        case 8: mixed = b + t - 2.0 * b * t; break;
        case 9: mixed = blendSoftLight(b, t); break;
        case 10: mixed = blendHardLight(b, t); break;
        case 11: mixed = b - t; break;
        default: mixed = t; break;
    }

    float3 rgb = mix(b, clamp(mixed, 0.0, 1.0), a);
    return float4(rgb, max(base.a, a));
}

// ---------------------------------------------------------------- crossfade

struct CrossfadeUniforms {
    float mixAB;
    float master;
};

fragment float4 crossfadeFragment(VOut in [[stage_in]],
                                  texture2d<float> texA [[texture(0)]],
                                  texture2d<float> texB [[texture(1)]],
                                  constant CrossfadeUniforms& u [[buffer(0)]]) {
    float4 a = texA.sample(smp, in.uv);
    float4 b = texB.sample(smp, in.uv);
    // Curva de potência constante: o meio do curso não perde brilho.
    float ga = cos(u.mixAB * 1.5707963);
    float gb = sin(u.mixAB * 1.5707963);
    float4 c = a * ga + b * gb;
    return float4(c.rgb * u.master, 1.0);
}

// ------------------------------------------------------------------ efeitos
// Uniforms comuns; params[] segue a ordem declarada no EffectRegistry.

struct FxUniforms {
    float2 resolution;
    float time;
    float beatPos;
    float beatEnv;
    float mix_;
    float params[8];
};

static inline float4 fxMix(float4 dry, float4 wet, float m) {
    return mix(dry, wet, m);
}

fragment float4 fx_rgbshift(VOut in [[stage_in]],
                            texture2d<float> tex [[texture(0)]],
                            constant FxUniforms& u [[buffer(0)]]) {
    // params: amount, angle, pulse
    float amt = u.params[0] * mix(1.0, u.beatEnv, u.params[2]);
    float2 dir = float2(cos(u.params[1]), sin(u.params[1])) * amt;
    float4 dry = tex.sample(smp, in.uv);
    float r = tex.sample(smp, in.uv + dir).r;
    float b = tex.sample(smp, in.uv - dir).b;
    return fxMix(dry, float4(r, dry.g, b, dry.a), u.mix_);
}

fragment float4 fx_kaleido(VOut in [[stage_in]],
                           texture2d<float> tex [[texture(0)]],
                           constant FxUniforms& u [[buffer(0)]]) {
    // params: sides, rotate, zoom
    float2 c = in.uv - 0.5;
    c.x *= u.resolution.x / u.resolution.y;
    float a = atan2(c.y, c.x) + u.params[1];
    float r = length(c) / max(u.params[2], 0.001);
    float seg = 6.28318530718 / max(u.params[0], 1.0);
    a = gmod(a, seg);
    a = abs(a - seg * 0.5);
    float2 q = float2(cos(a), sin(a)) * r;
    q.x *= u.resolution.y / u.resolution.x;
    float4 wet = tex.sample(smp, clamp(q + 0.5, 0.0, 1.0));
    return fxMix(tex.sample(smp, in.uv), wet, u.mix_);
}

static inline float hash11(float n) { return fract(sin(n) * 43758.5453123); }

fragment float4 fx_glitch(VOut in [[stage_in]],
                          texture2d<float> tex [[texture(0)]],
                          constant FxUniforms& u [[buffer(0)]]) {
    // params: amount, blocks, speed, color
    float t = floor(u.time * u.params[2]);
    float row = floor(in.uv.y * u.params[1]);
    float rnd = hash11(row * 31.7 + t * 7.3);
    float torn = step(1.0 - u.params[0], rnd);
    float shift = (hash11(row * 3.1 + t) - 0.5) * 0.3 * u.params[0] * torn;
    float2 q = float2(fract(in.uv.x + shift), in.uv.y);
    float cs = u.params[3] * 0.02 * torn;
    float4 g = tex.sample(smp, q);
    float r = tex.sample(smp, q + float2(cs, 0.0)).r;
    float b = tex.sample(smp, q - float2(cs, 0.0)).b;
    return fxMix(tex.sample(smp, in.uv), float4(r, g.g, b, g.a), u.mix_);
}

fragment float4 fx_blur(VOut in [[stage_in]],
                        texture2d<float> tex [[texture(0)]],
                        constant FxUniforms& u [[buffer(0)]]) {
    // params: radius
    float2 px = u.params[0] / u.resolution;
    float4 sum = tex.sample(smp, in.uv) * 0.227;
    sum += (tex.sample(smp, in.uv + float2(px.x, 0)) + tex.sample(smp, in.uv - float2(px.x, 0))) * 0.146;
    sum += (tex.sample(smp, in.uv + float2(0, px.y)) + tex.sample(smp, in.uv - float2(0, px.y))) * 0.146;
    sum += (tex.sample(smp, in.uv + px * 0.7071) + tex.sample(smp, in.uv - px * 0.7071)) * 0.084;
    sum += (tex.sample(smp, in.uv + float2(px.x, -px.y) * 0.7071)
          + tex.sample(smp, in.uv + float2(-px.x, px.y) * 0.7071)) * 0.084;
    return fxMix(tex.sample(smp, in.uv), sum, u.mix_);
}

static inline float3 rgb2hsv(float3 c) {
    float4 K = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    float4 p = mix(float4(c.bg, K.wz), float4(c.gb, K.xy), step(c.b, c.g));
    float4 q = mix(float4(p.xyw, c.r), float4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    return float3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
static inline float3 hsv2rgb(float3 c) {
    float4 K = float4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    float3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

fragment float4 fx_colorize(VOut in [[stage_in]],
                            texture2d<float> tex [[texture(0)]],
                            constant FxUniforms& u [[buffer(0)]]) {
    // params: hue, saturation, brightness, contrast
    float4 src = tex.sample(smp, in.uv);
    float3 hsv = rgb2hsv(src.rgb);
    hsv.x = fract(hsv.x + u.params[0]);
    hsv.y *= u.params[1];
    float3 rgb = hsv2rgb(hsv) * u.params[2];
    rgb = (rgb - 0.5) * u.params[3] + 0.5;
    return fxMix(src, float4(clamp(rgb, 0.0, 1.0), src.a), u.mix_);
}

fragment float4 fx_strobe(VOut in [[stage_in]],
                          texture2d<float> tex [[texture(0)]],
                          constant FxUniforms& u [[buffer(0)]]) {
    // params: rate, duty, sync
    float phase = mix(u.time, u.beatPos, u.params[2]) * u.params[0];
    float gate = step(fract(phase), u.params[1]);
    float4 src = tex.sample(smp, in.uv);
    return fxMix(src, float4(src.rgb * gate, src.a * gate), u.mix_);
}

fragment float4 fx_feedback(VOut in [[stage_in]],
                            texture2d<float> tex [[texture(0)]],
                            texture2d<float> prev [[texture(1)]],
                            constant FxUniforms& u [[buffer(0)]]) {
    // params: decay, zoom, rotate, hueShift
    float2 c = in.uv - 0.5;
    float s = sin(u.params[2]), co = cos(u.params[2]);
    c = float2x2(float2(co, -s), float2(s, co)) * c / max(u.params[1], 0.001);
    float4 p = prev.sample(smp, clamp(c + 0.5, 0.0, 1.0));
    p.rgb = mix(p.rgb, p.gbr, abs(u.params[3]) * 10.0);
    float4 src = tex.sample(smp, in.uv);
    return fxMix(src, max(src, p * u.params[0]), u.mix_);
}

fragment float4 fx_mirror(VOut in [[stage_in]],
                          texture2d<float> tex [[texture(0)]],
                          constant FxUniforms& u [[buffer(0)]]) {
    // params: horizontal, vertical, flip
    float2 q = in.uv;
    if (u.params[0] > 0.5) {
        q.x = u.params[2] > 0.5 ? 1.0 - abs(q.x - 0.5) * 2.0 : abs(q.x - 0.5) * 2.0;
    }
    if (u.params[1] > 0.5) {
        q.y = u.params[2] > 0.5 ? 1.0 - abs(q.y - 0.5) * 2.0 : abs(q.y - 0.5) * 2.0;
    }
    float4 wet = tex.sample(smp, clamp(q, 0.0, 1.0));
    return fxMix(tex.sample(smp, in.uv), wet, u.mix_);
}

fragment float4 fx_pixelate(VOut in [[stage_in]],
                            texture2d<float> tex [[texture(0)]],
                            constant FxUniforms& u [[buffer(0)]]) {
    // params: size
    float2 cells = u.resolution / max(u.params[0], 1.0);
    float4 wet = tex.sample(smp, (floor(in.uv * cells) + 0.5) / cells);
    return fxMix(tex.sample(smp, in.uv), wet, u.mix_);
}

fragment float4 fx_posterize(VOut in [[stage_in]],
                             texture2d<float> tex [[texture(0)]],
                             constant FxUniforms& u [[buffer(0)]]) {
    // params: levels, invert
    float4 src = tex.sample(smp, in.uv);
    float3 q = floor(src.rgb * u.params[0]) / max(u.params[0] - 1.0, 1.0);
    q = mix(q, 1.0 - q, u.params[1]);
    return fxMix(src, float4(clamp(q, 0.0, 1.0), src.a), u.mix_);
}

fragment float4 fx_scanlines(VOut in [[stage_in]],
                             texture2d<float> tex [[texture(0)]],
                             constant FxUniforms& u [[buffer(0)]]) {
    // params: density, depth, vignette, roll
    float4 src = tex.sample(smp, in.uv);
    float4 wet = src;
    float lines = sin((in.uv.y + u.time * u.params[3] * 0.05) * u.params[0] * 3.14159);
    wet.rgb *= 1.0 - u.params[1] * 0.5 * (0.5 + 0.5 * lines);
    float2 c = in.uv - 0.5;
    wet.rgb *= 1.0 - u.params[2] * dot(c, c) * 2.0;
    return fxMix(src, wet, u.mix_);
}

fragment float4 fx_transform(VOut in [[stage_in]],
                             texture2d<float> tex [[texture(0)]],
                             constant FxUniforms& u [[buffer(0)]]) {
    // params: zoom, panX, panY, rotate, tile
    float2 c = in.uv - 0.5;
    float s = sin(u.params[3]), co = cos(u.params[3]);
    c = float2x2(float2(co, -s), float2(s, co)) * c;
    c /= max(u.params[0], 0.001);
    c += float2(u.params[1], u.params[2]) * 0.5;
    float2 q = c + 0.5;
    float2 tiled = fract(q);
    float2 clamped = clamp(q, 0.0, 1.0);
    float2 f = mix(clamped, tiled, step(0.5, u.params[4]));
    float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
    float keep = max(inside, step(0.5, u.params[4]));
    float4 wet = tex.sample(smp, f) * keep;
    return fxMix(tex.sample(smp, in.uv), wet, u.mix_);
}

fragment float4 fx_threshold(VOut in [[stage_in]],
                             texture2d<float> tex [[texture(0)]],
                             constant FxUniforms& u [[buffer(0)]]) {
    // params: level, softness, tintR, tintG, tintB
    float4 src = tex.sample(smp, in.uv);
    float lum = dot(src.rgb, float3(0.299, 0.587, 0.114));
    float m = smoothstep(u.params[0] - u.params[1], u.params[0] + u.params[1], lum);
    float4 wet = float4(float3(m) * float3(u.params[2], u.params[3], u.params[4]), src.a);
    return fxMix(src, wet, u.mix_);
}
