/**
 * Compositor WebGL2.
 *
 * Pipeline por frame:
 *   1. cada camada visível desenha seu clipe ativo num alvo (enquadramento + transform);
 *   2. a cadeia de efeitos do clipe roda em ping-pong sobre esse alvo;
 *   3. a cadeia de efeitos da camada roda em seguida;
 *   4. a camada é composta no acumulador do seu grupo (A, B ou master);
 *   5. crossfade entre A e B, master composto por cima, master fader no fim.
 *
 * As camadas do grupo `master` ficam sempre visíveis, acima do crossfader — é
 * onde vão logo, overlay e qualquer coisa que não pode sumir na virada.
 */

import { EFFECTS_BY_ID } from '../effects/registry';
import type { CompositionState, EffectInstance, FitMode, Layer } from '../types';
import { blendModeIndex } from '../types';
import { Program, RenderTarget, ScreenQuad, TargetPool, createContext } from './gl';
import {
  BLIT_FRAG,
  COMPOSITE_FRAG,
  CROSSFADE_FRAG,
  SOURCE_FRAG,
  VERT,
  buildEffectFragment,
} from './shaders';
import type { VideoSource } from '../media/VideoSource';

export interface FrameClock {
  /** Segundos desde o início da sessão. */
  time: number;
  /** Posição contínua em batidas. */
  beatPos: number;
  /** Envelope 1→0 dentro da batida corrente. */
  beatEnv: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private quad: ScreenQuad;
  private progSource: Program;
  private progComposite: Program;
  private progCrossfade: Program;
  private progBlit: Program;
  private effectPrograms = new Map<string, Program>();
  private pool: TargetPool;
  /** Buffers persistentes de realimentação, por instância de efeito. */
  private feedbackBuffers = new Map<string, RenderTarget>();
  private width: number;
  private height: number;

  constructor(
    readonly canvas: HTMLCanvasElement,
    width: number,
    height: number,
  ) {
    this.gl = createContext(canvas);
    this.width = width;
    this.height = height;
    canvas.width = width;
    canvas.height = height;
    this.quad = new ScreenQuad(this.gl);
    this.progSource = new Program(this.gl, VERT, SOURCE_FRAG);
    this.progComposite = new Program(this.gl, VERT, COMPOSITE_FRAG);
    this.progCrossfade = new Program(this.gl, VERT, CROSSFADE_FRAG);
    this.progBlit = new Program(this.gl, VERT, BLIT_FRAG);
    this.pool = new TargetPool(this.gl, width, height);
    this.gl.disable(this.gl.BLEND);
    this.gl.disable(this.gl.DEPTH_TEST);
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.pool.resize(width, height);
    // Buffers de feedback não passam pelo pool; realoca na marra.
    for (const [, buf] of this.feedbackBuffers) buf.resize(width, height);
  }

  /** Renderiza um frame completo no canvas de programa. */
  render(
    state: CompositionState,
    sources: Map<string, VideoSource>,
    clock: FrameClock,
  ): void {
    const gl = this.gl;
    this.resize(state.outputWidth, state.outputHeight);

    const groups: Record<'A' | 'B' | 'master', RenderTarget> = {
      A: this.pool.acquire(),
      B: this.pool.acquire(),
      master: this.pool.acquire(),
    };
    groups.A.clear();
    groups.B.clear();
    groups.master.clear();

    const anySolo = state.layers.some((l) => l.solo);

    // Ordem de composição: o primeiro da lista é a camada de cima na UI, então
    // percorremos de trás para frente para empilhar de baixo para cima.
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const layer = state.layers[i];
      if (layer.bypassed) continue;
      if (anySolo && !layer.solo) continue;
      if (layer.opacity <= 0.001) continue;

      const rendered = this.renderLayer(layer, sources, clock);
      if (!rendered) continue;

      const target = groups[layer.group];
      const composed = this.pool.acquire();
      composed.bind();
      this.progComposite.use();
      this.progComposite.tex('uBase', target.texture, 0);
      this.progComposite.tex('uTop', rendered.texture, 1);
      this.progComposite.f('uOpacity', layer.opacity);
      this.progComposite.i('uMode', blendModeIndex(layer.blendMode));
      this.quad.draw();

      // O acumulado vira o novo alvo do grupo.
      groups[layer.group] = composed;
      this.pool.release(target);
      this.pool.release(rendered);
    }

    const mixed = this.pool.acquire();
    mixed.bind();
    this.progCrossfade.use();
    this.progCrossfade.tex('uA', groups.A.texture, 0);
    this.progCrossfade.tex('uB', groups.B.texture, 1);
    this.progCrossfade.f('uMix', state.crossfade);
    this.progCrossfade.f('uMaster', state.master);
    this.quad.draw();

    // Master group por cima do crossfade, em normal.
    const final = this.pool.acquire();
    final.bind();
    this.progComposite.use();
    this.progComposite.tex('uBase', mixed.texture, 0);
    this.progComposite.tex('uTop', groups.master.texture, 1);
    this.progComposite.f('uOpacity', state.master);
    this.progComposite.i('uMode', 0);
    this.quad.draw();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    this.progBlit.use();
    this.progBlit.tex('uTex', final.texture, 0);
    this.quad.draw();

    this.pool.releaseAll();
  }

  /** Desenha o clipe ativo de uma camada com seus efeitos. Null se não há nada. */
  private renderLayer(
    layer: Layer,
    sources: Map<string, VideoSource>,
    clock: FrameClock,
  ): RenderTarget | null {
    const clip = layer.clips.find((c) => c && c.id === layer.activeClipId) ?? null;
    if (!clip) return null;
    const source = sources.get(layer.id);
    if (!source || !source.upload()) return null;

    let target = this.pool.acquire();
    target.clear();
    target.bind();

    const [fitX, fitY] = fitScale(
      clip.fit,
      source.video.videoWidth,
      source.video.videoHeight,
      this.width,
      this.height,
    );

    this.progSource.use();
    this.progSource.tex('uTex', source.texture, 0);
    this.progSource.v2('uFitScale', fitX, fitY);
    this.progSource.v2('uOffset', clip.offsetX, clip.offsetY);
    this.progSource.f('uScale', clip.scale);
    this.progSource.f('uRotation', clip.rotation);
    this.progSource.f('uOpacity', clip.opacity);
    this.progSource.f('uFlipY', 1);
    this.quad.draw();

    target = this.applyEffects(target, clip.effects, clock);
    target = this.applyEffects(target, layer.effects, clock);
    return target;
  }

  /** Roda uma cadeia de efeitos em ping-pong, devolvendo o alvo final. */
  private applyEffects(
    input: RenderTarget,
    effects: EffectInstance[],
    clock: FrameClock,
  ): RenderTarget {
    let current = input;
    for (const fx of effects) {
      if (!fx.enabled || fx.mix <= 0.001) continue;
      const def = EFFECTS_BY_ID.get(fx.type);
      if (!def) continue;

      const prog = this.effectProgram(fx.type);
      const output = this.pool.acquire();
      output.bind();
      prog.use();
      prog.tex('uTex', current.texture, 0);
      prog.v2('uResolution', this.width, this.height);
      prog.f('uTime', clock.time);
      prog.f('uBeatPos', clock.beatPos);
      prog.f('uBeatEnv', clock.beatEnv);
      prog.f('uMix', fx.mix);
      for (const p of fx.params) prog.f(`u_${p.id}`, p.value);

      if (def.usesFeedback) {
        prog.tex('uPrev', this.feedbackBuffer(fx.id).texture, 1);
      }
      this.quad.draw();

      if (def.usesFeedback) {
        // Guarda a saída para o próximo frame realimentar.
        const buf = this.feedbackBuffer(fx.id);
        buf.bind();
        this.progBlit.use();
        this.progBlit.tex('uTex', output.texture, 0);
        this.quad.draw();
      }

      this.pool.release(current);
      current = output;
    }
    return current;
  }

  private feedbackBuffer(id: string): RenderTarget {
    let buf = this.feedbackBuffers.get(id);
    if (!buf) {
      buf = new RenderTarget(this.gl, this.width, this.height);
      buf.clear();
      this.feedbackBuffers.set(id, buf);
    }
    return buf;
  }

  /** Programas de efeito são compilados na primeira vez que o efeito é usado. */
  private effectProgram(typeId: string): Program {
    let prog = this.effectPrograms.get(typeId);
    if (!prog) {
      const def = EFFECTS_BY_ID.get(typeId);
      if (!def) throw new Error(`Efeito desconhecido: ${typeId}`);
      prog = new Program(this.gl, VERT, buildEffectFragment(def));
      this.effectPrograms.set(typeId, prog);
    }
    return prog;
  }

  /** Descarta o buffer de realimentação de um efeito removido. */
  dropFeedback(instanceId: string): void {
    const buf = this.feedbackBuffers.get(instanceId);
    if (!buf) return;
    buf.dispose();
    this.feedbackBuffers.delete(instanceId);
  }

  dispose(): void {
    this.pool.dispose();
    for (const [, b] of this.feedbackBuffers) b.dispose();
    this.feedbackBuffers.clear();
    for (const [, p] of this.effectPrograms) p.dispose();
    this.effectPrograms.clear();
    this.progSource.dispose();
    this.progComposite.dispose();
    this.progCrossfade.dispose();
    this.progBlit.dispose();
  }
}

/** Escala aplicada ao UV centrado para obter o enquadramento pedido. */
function fitScale(
  fit: FitMode,
  vw: number,
  vh: number,
  ow: number,
  oh: number,
): [number, number] {
  if (!vw || !vh) return [1, 1];
  const va = vw / vh;
  const oa = ow / oh;
  switch (fit) {
    case 'stretch':
      return [1, 1];
    case 'native':
      return [vw / ow, vh / oh];
    case 'contain':
      // Vídeo inteiro visível: amostra além do quadro no eixo sobrando.
      return va > oa ? [1, va / oa] : [oa / va, 1];
    case 'cover':
    default:
      // Preenche a saída: corta o excedente no eixo maior.
      return va > oa ? [oa / va, 1] : [1, va / oa];
  }
}
