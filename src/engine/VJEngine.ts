/**
 * Engine.
 *
 * Dono do estado da composição, do relógio, da biblioteca de mídia, das fontes
 * de vídeo e do loop de renderização. A UI só chama métodos daqui — nenhuma
 * parte da interface toca WebGL ou `<video>` diretamente, o que é o que torna
 * a porta para SwiftUI/Metal um exercício de reescrever a camada `ui/`.
 */

import { BpmClock } from './clock';
import { createEffectInstance, EFFECTS_BY_ID } from './effects/registry';
import { MediaLibrary } from './media/library';
import { VideoSource } from './media/VideoSource';
import { Renderer } from './render/Renderer';
import { Store } from './store';
import type {
  BlendMode,
  Clip,
  CompositionState,
  CrossfadeGroup,
  EffectInstance,
  Layer,
  Selection,
} from './types';

const STORAGE_KEY = 'arena-vj:composition';
const DEFAULT_LAYERS = 4;
const DEFAULT_COLUMNS = 8;

let idCounter = 0;
const uid = (prefix: string) => `${prefix}${++idCounter}_${Math.random().toString(36).slice(2, 7)}`;

export function createClip(name: string, mediaId: string | null): Clip {
  return {
    id: uid('c'),
    name,
    mediaId,
    thumbnail: null,
    playMode: 'loop',
    syncMode: 'free',
    syncBars: 4,
    speed: 1,
    trimIn: 0,
    trimOut: 1,
    fit: 'cover',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
    opacity: 1,
    effects: [],
  };
}

function createLayer(index: number, columns: number, group: CrossfadeGroup): Layer {
  return {
    id: uid('l'),
    name: `Layer ${index}`,
    activeClipId: null,
    opacity: 1,
    blendMode: index === 1 ? 'normal' : 'add',
    bypassed: false,
    solo: false,
    group,
    clips: Array.from({ length: columns }, () => null),
    effects: [],
  };
}

export function createDefaultComposition(): CompositionState {
  const layers: Layer[] = [];
  for (let i = DEFAULT_LAYERS; i >= 1; i--) {
    // Alterna os grupos para que o crossfader tenha o que cruzar de saída.
    const group: CrossfadeGroup = i === DEFAULT_LAYERS ? 'A' : i % 2 === 0 ? 'B' : 'A';
    layers.push(createLayer(i, DEFAULT_COLUMNS, group));
  }
  return {
    layers,
    columns: Array.from({ length: DEFAULT_COLUMNS }, (_, i) => ({
      id: uid('col'),
      name: `${i + 1}`,
    })),
    master: 1,
    crossfade: 0,
    outputWidth: 1280,
    outputHeight: 720,
    clock: { bpm: 128, running: true, beatsPerBar: 4 },
    autopilot: { enabled: false, everyBars: 4, mode: 'forward', skipEmpty: true },
    activeColumn: null,
  };
}

export interface EngineState extends CompositionState {
  selection: Selection;
}

export class VJEngine {
  readonly store: Store<EngineState>;
  readonly clock = new BpmClock();
  readonly media = new MediaLibrary();
  private renderer: Renderer | null = null;
  private sources = new Map<string, VideoSource>();
  private rafId = 0;
  private barsSinceAdvance = 0;
  /** Fica false até o primeiro toque liberar o autoplay no iOS. */
  private unlocked = false;

  constructor() {
    const composition = loadComposition() ?? createDefaultComposition();
    this.store = new Store<EngineState>({ ...composition, selection: { kind: 'none' } });
    this.clock.bpm = composition.clock.bpm;
    this.clock.running = composition.clock.running;
    this.clock.beatsPerBar = composition.clock.beatsPerBar;
    this.clock.onBeat(() => this.onBeat());
    this.clock.onBar((bar) => this.onBar(bar));
  }

  get state(): EngineState {
    return this.store.state;
  }

  async init(canvas: HTMLCanvasElement): Promise<void> {
    await this.media.init();
    this.renderer = new Renderer(canvas, this.state.outputWidth, this.state.outputHeight);
    // A composição salva referencia mídias por id; as fontes só carregam agora
    // que a biblioteca terminou de restaurar os object URLs.
    for (const layer of this.state.layers) this.syncLayerSource(layer);
    this.store.emit('media', 'layers');
    this.start();
  }

  start(): void {
    if (this.rafId) return;
    const loop = (ts: number) => {
      this.rafId = requestAnimationFrame(loop);
      this.frame(ts);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    if (!this.rafId) return;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private frame(ts: number): void {
    this.clock.update(ts);
    const state = this.state;
    state.clock.bpm = this.clock.bpm;
    state.clock.running = this.clock.running;

    for (const layer of state.layers) {
      const clip = this.activeClip(layer);
      const source = this.sources.get(layer.id);
      if (clip && source) {
        source.applySync(clip, this.clock.beatPos, this.clock.beatsPerBar, this.clock.bpm);
      }
    }

    this.renderer?.render(state, this.sources, {
      time: this.clock.time,
      beatPos: this.clock.beatPos,
      beatEnv: this.clock.beatEnv,
    });
  }

  // ---------------------------------------------------------------- transporte

  /** Libera a reprodução após o primeiro gesto do usuário (exigência do iOS). */
  async unlock(): Promise<void> {
    if (this.unlocked) return;
    this.unlocked = true;
    await Promise.all([...this.sources.values()].map((s) => s.play()));
  }

  tapTempo(): void {
    this.clock.tap();
    this.state.clock.bpm = this.clock.bpm;
    this.store.emit('transport');
  }

  setBpm(bpm: number): void {
    this.clock.setBpm(bpm);
    this.state.clock.bpm = this.clock.bpm;
    this.store.emit('transport');
    this.persist();
  }

  toggleTransport(): void {
    this.clock.running = !this.clock.running;
    this.state.clock.running = this.clock.running;
    this.store.emit('transport');
  }

  resync(): void {
    this.clock.resync();
    this.barsSinceAdvance = 0;
    for (const layer of this.state.layers) {
      const clip = this.activeClip(layer);
      const source = this.sources.get(layer.id);
      if (clip && source) source.retrigger(clip);
    }
    this.store.emit('transport');
  }

  setCrossfade(v: number): void {
    this.state.crossfade = clamp01(v);
    this.store.emit('transport');
  }

  setMaster(v: number): void {
    this.state.master = clamp01(v);
    this.store.emit('transport');
  }

  setAutopilot(patch: Partial<CompositionState['autopilot']>): void {
    Object.assign(this.state.autopilot, patch);
    this.barsSinceAdvance = 0;
    this.store.emit('transport');
    this.persist();
  }

  private onBeat(): void {
    for (const layer of this.state.layers) {
      const clip = this.activeClip(layer);
      if (clip?.syncMode !== 'beat') continue;
      this.sources.get(layer.id)?.retrigger(clip);
    }
  }

  private onBar(_bar: number): void {
    for (const layer of this.state.layers) {
      const clip = this.activeClip(layer);
      if (clip?.syncMode !== 'bar') continue;
      this.sources.get(layer.id)?.retrigger(clip);
    }

    const ap = this.state.autopilot;
    if (!ap.enabled) return;
    this.barsSinceAdvance++;
    if (this.barsSinceAdvance < ap.everyBars) return;
    this.barsSinceAdvance = 0;
    this.advanceColumn();
  }

  private advanceColumn(): void {
    const { columns, autopilot } = this.state;
    const total = columns.length;
    if (total === 0) return;

    const candidates: number[] = [];
    for (let i = 0; i < total; i++) {
      if (!autopilot.skipEmpty || this.columnHasClips(i)) candidates.push(i);
    }
    if (candidates.length === 0) return;

    const current = this.state.activeColumn ?? -1;
    let next: number;
    if (autopilot.mode === 'random') {
      // Evita repetir a coluna atual quando há alternativa.
      const pool = candidates.length > 1 ? candidates.filter((c) => c !== current) : candidates;
      next = pool[Math.floor(Math.random() * pool.length)];
    } else {
      const dir = autopilot.mode === 'backward' ? -1 : 1;
      const pos = candidates.indexOf(current);
      const idx = pos < 0 ? (dir > 0 ? 0 : candidates.length - 1) : pos + dir;
      next = candidates[((idx % candidates.length) + candidates.length) % candidates.length];
    }
    this.triggerColumn(next);
  }

  private columnHasClips(index: number): boolean {
    return this.state.layers.some((l) => l.clips[index] != null);
  }

  // ------------------------------------------------------------------- disparo

  triggerClip(layerId: string, clipId: string | null): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return;
    layer.activeClipId = clipId;
    this.syncLayerSource(layer);
    void this.unlock();
    this.store.emit('layers', 'clips');
    this.persist();
  }

  /** Dispara a coluna inteira: cada camada assume seu clipe daquela posição. */
  triggerColumn(index: number): void {
    for (const layer of this.state.layers) {
      const clip = layer.clips[index];
      // Camada sem clipe na coluna mantém o que está tocando — o comportamento
      // que se espera ao montar colunas parciais.
      if (!clip) continue;
      layer.activeClipId = clip.id;
      this.syncLayerSource(layer);
    }
    this.state.activeColumn = index;
    void this.unlock();
    this.store.emit('layers', 'clips', 'transport');
    this.persist();
  }

  clearLayer(layerId: string): void {
    this.triggerClip(layerId, null);
  }

  clearAll(): void {
    for (const layer of this.state.layers) {
      layer.activeClipId = null;
      this.syncLayerSource(layer);
    }
    this.state.activeColumn = null;
    this.store.emit('layers', 'clips', 'transport');
    this.persist();
  }

  private activeClip(layer: Layer): Clip | null {
    if (!layer.activeClipId) return null;
    return layer.clips.find((c) => c?.id === layer.activeClipId) ?? null;
  }

  /** Garante que a fonte da camada aponta para a mídia do clipe ativo. */
  private syncLayerSource(layer: Layer): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const clip = this.activeClip(layer);
    let source = this.sources.get(layer.id);

    if (!clip || !clip.mediaId) {
      source?.load(null);
      return;
    }
    if (!source) {
      source = new VideoSource(renderer.gl);
      this.sources.set(layer.id, source);
    }
    source.load(this.media.get(clip.mediaId) ?? null);
    source.retrigger(clip);
  }

  // -------------------------------------------------------------------- mídia

  async importFiles(files: FileList | File[]): Promise<void> {
    const list = [...files].filter((f) => f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(f.name));
    for (const file of list) {
      await this.media.add(file);
      this.store.emit('media');
    }
  }

  /** Coloca uma mídia num slot da grade, criando o clipe. */
  assignMedia(layerId: string, column: number, mediaId: string): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    const item = this.media.get(mediaId);
    if (!layer || !item) return;
    const clip = createClip(item.name, mediaId);
    clip.thumbnail = item.thumbnail;
    layer.clips[column] = clip;
    this.store.emit('clips');
    this.persist();
  }

  removeClip(layerId: string, column: number): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return;
    const clip = layer.clips[column];
    if (clip && layer.activeClipId === clip.id) {
      layer.activeClipId = null;
      this.syncLayerSource(layer);
    }
    if (clip) for (const fx of clip.effects) this.renderer?.dropFeedback(fx.id);
    layer.clips[column] = null;
    if (this.state.selection.kind === 'clip' && this.state.selection.clipId === clip?.id) {
      this.state.selection = { kind: 'none' };
      this.store.emit('selection');
    }
    this.store.emit('clips');
    this.persist();
  }

  // ------------------------------------------------------------ camadas/colunas

  addLayer(): void {
    const layer = createLayer(this.state.layers.length + 1, this.state.columns.length, 'A');
    this.state.layers.unshift(layer);
    this.store.emit('layers', 'clips');
    this.persist();
  }

  removeLayer(layerId: string): void {
    const i = this.state.layers.findIndex((l) => l.id === layerId);
    if (i < 0 || this.state.layers.length <= 1) return;
    const [layer] = this.state.layers.splice(i, 1);
    for (const fx of layer.effects) this.renderer?.dropFeedback(fx.id);
    this.sources.get(layer.id)?.dispose();
    this.sources.delete(layer.id);
    this.store.emit('layers', 'clips');
    this.persist();
  }

  moveLayer(layerId: string, delta: number): void {
    const layers = this.state.layers;
    const i = layers.findIndex((l) => l.id === layerId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= layers.length) return;
    [layers[i], layers[j]] = [layers[j], layers[i]];
    this.store.emit('layers', 'clips');
    this.persist();
  }

  setLayerProp<K extends keyof Layer>(layerId: string, key: K, value: Layer[K]): void {
    const layer = this.state.layers.find((l) => l.id === layerId);
    if (!layer) return;
    layer[key] = value;
    this.store.emit('layers');
    this.persist();
  }

  setLayerBlend(layerId: string, mode: BlendMode): void {
    this.setLayerProp(layerId, 'blendMode', mode);
  }

  addColumn(): void {
    this.state.columns.push({ id: uid('col'), name: `${this.state.columns.length + 1}` });
    for (const layer of this.state.layers) layer.clips.push(null);
    this.store.emit('clips');
    this.persist();
  }

  removeColumn(index: number): void {
    if (this.state.columns.length <= 1) return;
    this.state.columns.splice(index, 1);
    for (const layer of this.state.layers) {
      const [clip] = layer.clips.splice(index, 1);
      if (clip && layer.activeClipId === clip.id) {
        layer.activeClipId = null;
        this.syncLayerSource(layer);
      }
    }
    if (this.state.activeColumn === index) this.state.activeColumn = null;
    this.store.emit('clips', 'layers');
    this.persist();
  }

  // -------------------------------------------------------------------- seleção

  select(selection: Selection): void {
    this.state.selection = selection;
    this.store.emit('selection');
  }

  /** Resolve a seleção corrente para o dono da cadeia de efeitos. */
  selectedEffectHost(): { effects: EffectInstance[]; label: string } | null {
    const sel = this.state.selection;
    if (sel.kind === 'layer') {
      const layer = this.state.layers.find((l) => l.id === sel.layerId);
      return layer ? { effects: layer.effects, label: layer.name } : null;
    }
    if (sel.kind === 'clip') {
      const layer = this.state.layers.find((l) => l.id === sel.layerId);
      const clip = layer?.clips.find((c) => c?.id === sel.clipId) ?? null;
      return clip ? { effects: clip.effects, label: clip.name } : null;
    }
    return null;
  }

  selectedClip(): Clip | null {
    const sel = this.state.selection;
    if (sel.kind !== 'clip') return null;
    const layer = this.state.layers.find((l) => l.id === sel.layerId);
    return layer?.clips.find((c) => c?.id === sel.clipId) ?? null;
  }

  // -------------------------------------------------------------------- efeitos

  addEffect(typeId: string): void {
    const host = this.selectedEffectHost();
    if (!host) return;
    const fx = createEffectInstance(typeId);
    if (!fx) return;
    host.effects.push(fx);
    this.store.emit('selection');
    this.persist();
  }

  removeEffect(instanceId: string): void {
    const host = this.selectedEffectHost();
    if (!host) return;
    const i = host.effects.findIndex((f) => f.id === instanceId);
    if (i < 0) return;
    const [fx] = host.effects.splice(i, 1);
    if (EFFECTS_BY_ID.get(fx.type)?.usesFeedback) this.renderer?.dropFeedback(fx.id);
    this.store.emit('selection');
    this.persist();
  }

  moveEffect(instanceId: string, delta: number): void {
    const host = this.selectedEffectHost();
    if (!host) return;
    const i = host.effects.findIndex((f) => f.id === instanceId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= host.effects.length) return;
    [host.effects[i], host.effects[j]] = [host.effects[j], host.effects[i]];
    this.store.emit('selection');
    this.persist();
  }

  setEffectParam(instanceId: string, paramId: string, value: number): void {
    const host = this.selectedEffectHost();
    const fx = host?.effects.find((f) => f.id === instanceId);
    const param = fx?.params.find((p) => p.id === paramId);
    if (!param) return;
    param.value = value;
    // Sem emit: o slider já se desenhou e o renderer lê o estado a cada frame.
    this.persistDebounced();
  }

  setEffectMix(instanceId: string, mix: number): void {
    const host = this.selectedEffectHost();
    const fx = host?.effects.find((f) => f.id === instanceId);
    if (!fx) return;
    fx.mix = clamp01(mix);
    this.persistDebounced();
  }

  toggleEffect(instanceId: string): void {
    const host = this.selectedEffectHost();
    const fx = host?.effects.find((f) => f.id === instanceId);
    if (!fx) return;
    fx.enabled = !fx.enabled;
    this.store.emit('selection');
    this.persist();
  }

  // --------------------------------------------------------------------- clipe

  setClipProp<K extends keyof Clip>(clipId: string, key: K, value: Clip[K]): void {
    for (const layer of this.state.layers) {
      const clip = layer.clips.find((c) => c?.id === clipId);
      if (!clip) continue;
      clip[key] = value;
      if (layer.activeClipId === clipId) this.syncLayerSource(layer);
      this.store.emit('clips', 'selection');
      this.persistDebounced();
      return;
    }
  }

  setOutputResolution(width: number, height: number): void {
    this.state.outputWidth = width;
    this.state.outputHeight = height;
    this.store.emit('output');
    this.persist();
  }

  // --------------------------------------------------------------- persistência

  private persistTimer = 0;

  private persistDebounced(): void {
    if (this.persistTimer) return;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = 0;
      this.persist();
    }, 500);
  }

  persist(): void {
    try {
      const { selection: _sel, ...composition } = this.state;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(composition));
    } catch (err) {
      console.warn('[engine] falha ao salvar composição', err);
    }
  }

  resetComposition(): void {
    localStorage.removeItem(STORAGE_KEY);
    const fresh = createDefaultComposition();
    Object.assign(this.state, fresh, { selection: { kind: 'none' } as Selection });
    for (const [, s] of this.sources) s.dispose();
    this.sources.clear();
    this.store.emit('layers', 'clips', 'transport', 'selection');
  }
}

function loadComposition(): CompositionState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CompositionState;
    // Uma composição salva por uma versão anterior pode não ter todos os campos.
    if (!Array.isArray(parsed.layers) || !Array.isArray(parsed.columns)) return null;
    const base = createDefaultComposition();
    return { ...base, ...parsed, clock: { ...base.clock, ...parsed.clock }, autopilot: { ...base.autopilot, ...parsed.autopilot } };
  } catch (err) {
    console.warn('[engine] composição salva inválida, começando do zero', err);
    return null;
  }
}

function clamp01(v: number): number {
  return Math.min(Math.max(v, 0), 1);
}
