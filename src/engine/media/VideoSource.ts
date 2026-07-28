/**
 * Fonte de vídeo: um `<video>` por camada ativa, com upload de textura sob demanda.
 *
 * O iPadOS limita quantos vídeos decodificam ao mesmo tempo, então o engine
 * mantém uma fonte por camada e reaproveita o mesmo elemento ao trocar de clipe,
 * em vez de criar um elemento por clipe da grade.
 */

import { createVideoTexture } from '../render/gl';
import type { Clip, MediaItem } from '../types';

export class VideoSource {
  readonly video: HTMLVideoElement;
  readonly texture: WebGLTexture;
  private mediaId: string | null = null;
  private lastFrameTime = -1;
  private frameCallbackId = 0;
  private hasNewFrame = false;
  private ready = false;
  /** `requestVideoFrameCallback` existe no Safari 15.4+; senão, comparamos currentTime. */
  private usesFrameCallback = false;

  constructor(private gl: WebGL2RenderingContext) {
    const v = document.createElement('video');
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.autoplay = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    // Fora do fluxo de layout, mas presente no DOM: o Safari pausa a decodificação
    // de elementos totalmente destacados do documento.
    v.style.cssText =
      'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px';
    document.body.appendChild(v);
    this.video = v;
    this.texture = createVideoTexture(gl);
    this.watchFrames();
  }

  get isReady(): boolean {
    return this.ready && this.video.readyState >= 2;
  }

  get currentMediaId(): string | null {
    return this.mediaId;
  }

  /** Aponta a fonte para outra mídia. Sem efeito se já for a mesma. */
  load(media: MediaItem | null): void {
    if (!media || !media.objectUrl) {
      if (this.mediaId !== null) {
        this.mediaId = null;
        this.ready = false;
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      }
      return;
    }
    if (media.id === this.mediaId) return;
    this.mediaId = media.id;
    this.ready = false;
    this.video.src = media.objectUrl;
    this.video.load();
    void this.play();
  }

  async play(): Promise<void> {
    try {
      await this.video.play();
      this.ready = true;
    } catch {
      // Autoplay bloqueado até o primeiro toque; o gate da UI chama de novo.
      this.ready = false;
    }
  }

  pause(): void {
    this.video.pause();
  }

  /**
   * Aplica velocidade e sincronismo do clipe.
   *
   * @param beatPos posição contínua em batidas desde o início do transporte
   * @param beatsPerBar batidas por compasso
   * @param bpm andamento corrente
   */
  applySync(clip: Clip, beatPos: number, beatsPerBar: number, bpm: number): void {
    const v = this.video;
    if (!this.isReady) return;

    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const inT = duration * Math.min(clip.trimIn, clip.trimOut);
    const outT = duration * Math.max(clip.trimIn, clip.trimOut);
    const span = Math.max(outT - inT, 0.05);

    switch (clip.syncMode) {
      case 'stretch': {
        // Encaixa o trecho recortado em `syncBars` compassos.
        const targetSeconds = (clip.syncBars * beatsPerBar * 60) / Math.max(bpm, 1);
        const rate = span / Math.max(targetSeconds, 0.05);
        v.playbackRate = clamp(rate * clip.speed, 0.0625, 16);
        break;
      }
      case 'beat':
      case 'bar': {
        v.playbackRate = clamp(clip.speed, 0.0625, 16);
        break;
      }
      default:
        v.playbackRate = clamp(clip.speed, 0.0625, 16);
    }

    // Respeita o recorte independentemente do modo.
    if (duration > 0 && (v.currentTime < inT - 0.05 || v.currentTime > outT)) {
      const wrapped = clip.playMode === 'once' ? outT : inT;
      this.seek(wrapped);
    }
    void beatPos;
  }

  /** Reinicia no ponto de entrada — usado pelos modos de sync por batida/compasso. */
  retrigger(clip: Clip): void {
    const v = this.video;
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    this.seek(duration * Math.min(clip.trimIn, clip.trimOut));
    if (v.paused) void this.play();
  }

  private seek(t: number): void {
    if (!Number.isFinite(t)) return;
    try {
      this.video.currentTime = t;
    } catch {
      // Seek antes do buffer estar pronto: ignorável, o próximo frame corrige.
    }
  }

  /**
   * Sobe o quadro corrente para a GPU.
   *
   * @returns true se a textura tem conteúdo utilizável
   */
  upload(): boolean {
    const gl = this.gl;
    const v = this.video;
    if (v.readyState < 2 || v.videoWidth === 0) return false;

    // Sem quadro novo, o texImage2D anterior continua válido.
    if (this.usesFrameCallback) {
      if (!this.hasNewFrame) return true;
    } else if (v.currentTime === this.lastFrameTime) {
      return true;
    } else {
      this.lastFrameTime = v.currentTime;
    }
    this.hasNewFrame = false;

    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
    return true;
  }

  private watchFrames(): void {
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof v.requestVideoFrameCallback !== 'function') return;
    this.usesFrameCallback = true;
    const tick = () => {
      this.hasNewFrame = true;
      this.frameCallbackId = v.requestVideoFrameCallback!(tick);
    };
    this.frameCallbackId = v.requestVideoFrameCallback(tick);
  }

  dispose(): void {
    const v = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void };
    if (this.frameCallbackId && typeof v.cancelVideoFrameCallback === 'function') {
      v.cancelVideoFrameCallback(this.frameCallbackId);
    }
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.video.remove();
    this.gl.deleteTexture(this.texture);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}
