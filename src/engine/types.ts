/**
 * Modelo de dados da composição.
 *
 * Esta camada é deliberadamente pura: sem DOM, sem WebGL, sem UI. É o contrato
 * que o renderer consome e que a UI edita. Ao portar para SwiftUI/Metal, estes
 * tipos viram `struct`s e o resto do engine segue a mesma forma.
 */

/** Modos de mesclagem entre uma camada e o que já foi composto abaixo dela. */
export const BLEND_MODES = [
  'normal',
  'add',
  'screen',
  'multiply',
  'overlay',
  'lighten',
  'darken',
  'difference',
  'exclusion',
  'softlight',
  'hardlight',
  'subtract',
] as const;

export type BlendMode = (typeof BLEND_MODES)[number];

/** Índice do modo no shader de composição — a ordem acima é o contrato. */
export function blendModeIndex(mode: BlendMode): number {
  const i = BLEND_MODES.indexOf(mode);
  return i < 0 ? 0 : i;
}

/** Como o clipe preenche o canvas de saída. */
export type FitMode = 'cover' | 'contain' | 'stretch' | 'native';

/** Grupo do crossfader ao qual uma camada pertence. */
export type CrossfadeGroup = 'A' | 'B' | 'master';

/** Comportamento do clipe ao chegar no fim. */
export type PlayMode = 'loop' | 'once' | 'pingpong';

/** Como o clipe se relaciona com o relógio de BPM. */
export type SyncMode =
  /** Roda livre na velocidade nativa. */
  | 'free'
  /** Reinicia no início de cada compasso. */
  | 'bar'
  /** Reinicia a cada batida. */
  | 'beat'
  /** Ajusta playbackRate para caber em `syncBars` compassos. */
  | 'stretch';

/** Um parâmetro de efeito, com faixa e valor corrente. */
export interface EffectParam {
  id: string;
  label: string;
  min: number;
  max: number;
  value: number;
  /** Quando true, a UI mostra o valor como porcentagem. */
  percent?: boolean;
}

/** Instância de um efeito na cadeia de um clipe ou camada. */
export interface EffectInstance {
  /** Id único desta instância (não do tipo de efeito). */
  id: string;
  /** Id do tipo registrado em `effects/registry.ts`. */
  type: string;
  enabled: boolean;
  /** Mistura seco/molhado, 0..1. */
  mix: number;
  params: EffectParam[];
}

export interface Clip {
  id: string;
  name: string;
  /** Id do item na biblioteca de mídia. Vazio = slot ocupado por gerador. */
  mediaId: string | null;
  /** Miniatura em data URL, gerada na importação. */
  thumbnail: string | null;
  playMode: PlayMode;
  syncMode: SyncMode;
  /** Duração alvo em compassos quando `syncMode === 'stretch'`. */
  syncBars: number;
  /** Velocidade base, multiplicada pelo sync. */
  speed: number;
  /** Recorte temporal, 0..1 sobre a duração do vídeo. */
  trimIn: number;
  trimOut: number;
  fit: FitMode;
  /** Transformações do clipe. */
  scale: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
  /** Opacidade própria do clipe, 0..1. */
  opacity: number;
  effects: EffectInstance[];
}

export interface Layer {
  id: string;
  name: string;
  /** `null` = nada tocando nesta camada. */
  activeClipId: string | null;
  opacity: number;
  blendMode: BlendMode;
  /** Camada ignorada na renderização. */
  bypassed: boolean;
  /** Quando alguma camada está em solo, só camadas em solo renderizam. */
  solo: boolean;
  group: CrossfadeGroup;
  /** Slots da camada — comprimento igual ao número de colunas. */
  clips: (Clip | null)[];
  effects: EffectInstance[];
}

export interface Column {
  id: string;
  name: string;
}

export interface MediaItem {
  id: string;
  name: string;
  /** Tipo MIME original. */
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  thumbnail: string | null;
  /** Preenchido em runtime a partir do IndexedDB; não é serializado. */
  objectUrl?: string;
}

export interface AutopilotState {
  enabled: boolean;
  /** A cada quantos compassos avançar de coluna. */
  everyBars: number;
  /** Ordem de avanço entre as colunas. */
  mode: 'forward' | 'backward' | 'random';
  /** Só dispara colunas que tenham ao menos um clipe. */
  skipEmpty: boolean;
}

export interface ClockState {
  bpm: number;
  running: boolean;
  /** Compassos de 4 tempos; fixo por ora. */
  beatsPerBar: number;
}

export interface CompositionState {
  layers: Layer[];
  columns: Column[];
  /** Master fader global, 0..1. */
  master: number;
  /** 0 = só grupo A, 1 = só grupo B. */
  crossfade: number;
  /** Resolução interna de composição. */
  outputWidth: number;
  outputHeight: number;
  clock: ClockState;
  autopilot: AutopilotState;
  /** Coluna disparada por último, para destaque na UI. */
  activeColumn: number | null;
}

/** Seleção corrente da UI — o que o painel de efeitos está editando. */
export type Selection =
  | { kind: 'none' }
  | { kind: 'clip'; layerId: string; clipId: string }
  | { kind: 'layer'; layerId: string };
