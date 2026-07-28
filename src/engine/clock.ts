/**
 * Relógio de BPM.
 *
 * Mantém uma posição contínua em batidas e avisa nas viradas de batida e de
 * compasso. Tudo que é rítmico no app — retrigger de clipe, strobe, autopilot —
 * lê daqui, para não haver dois conceitos de tempo se descolando ao vivo.
 */

export type BeatListener = (beat: number) => void;
export type BarListener = (bar: number) => void;

const MIN_BPM = 20;
const MAX_BPM = 300;
/** Taps separados por mais que isso começam uma nova medição. */
const TAP_TIMEOUT_MS = 2000;
/** Acima disso, um intervalo entre frames é tratado como interrupção, não lentidão. */
const GAP_SECONDS = 0.5;

export class BpmClock {
  bpm = 128;
  beatsPerBar = 4;
  running = true;

  /** Posição contínua em batidas desde o último resync. */
  beatPos = 0;
  /** Segundos desde a criação do relógio — base de tempo dos shaders. */
  time = 0;

  private lastTimestamp = 0;
  private taps: number[] = [];
  private beatListeners = new Set<BeatListener>();
  private barListeners = new Set<BarListener>();
  private lastBeat = -1;
  private lastBar = -1;

  /** Avança o relógio. `timestampMs` é o valor cru do requestAnimationFrame. */
  update(timestampMs: number): void {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = timestampMs;
      return;
    }
    const dt = (timestampMs - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestampMs;
    if (dt <= 0) return;
    this.time += dt;
    if (!this.running) return;

    // A posição em batidas acompanha o relógio de parede sem clamp: quem está
    // tocando junto com uma música não perdoa o beat grid atrasar porque o
    // dispositivo engasgou num frame.
    this.beatPos += (dt * this.bpm) / 60;

    const beat = Math.floor(this.beatPos);
    if (beat === this.lastBeat) return;

    // Um salto grande (aba em segundo plano) avança o relógio mas não deve
    // disparar de uma vez todos os retriggers das batidas que passaram.
    const burst = beat - this.lastBeat > 1 && dt > GAP_SECONDS;
    this.lastBeat = beat;
    const bar = Math.floor(beat / this.beatsPerBar);
    const barChanged = bar !== this.lastBar;
    this.lastBar = bar;
    if (burst) return;

    for (const fn of [...this.beatListeners]) fn(beat);
    if (barChanged) for (const fn of [...this.barListeners]) fn(bar);
  }

  /** Envelope 1→0 dentro da batida corrente, com queda acentuada. */
  get beatEnv(): number {
    const frac = this.beatPos - Math.floor(this.beatPos);
    return Math.pow(1 - frac, 3);
  }

  /** Batida corrente dentro do compasso, base 1. */
  get beatInBar(): number {
    return (Math.floor(this.beatPos) % this.beatsPerBar) + 1;
  }

  get bar(): number {
    return Math.floor(this.beatPos / this.beatsPerBar);
  }

  /** Registra um tap e recalcula o BPM pela média dos intervalos recentes. */
  tap(nowMs = performance.now()): void {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && nowMs - last > TAP_TIMEOUT_MS) this.taps.length = 0;
    this.taps.push(nowMs);
    // Janela deslizante: acompanha uma banda que acelera sem exigir recomeço.
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length < 2) {
      this.resync();
      return;
    }
    let sum = 0;
    for (let i = 1; i < this.taps.length; i++) sum += this.taps[i] - this.taps[i - 1];
    const avgMs = sum / (this.taps.length - 1);
    const bpm = 60000 / avgMs;
    if (bpm >= MIN_BPM && bpm <= MAX_BPM) this.bpm = Math.round(bpm * 10) / 10;
    this.resync();
  }

  setBpm(bpm: number): void {
    this.bpm = Math.min(Math.max(bpm, MIN_BPM), MAX_BPM);
  }

  /** Recoloca o "1" na posição atual. */
  resync(): void {
    this.beatPos = 0;
    this.lastBeat = -1;
    this.lastBar = -1;
  }

  onBeat(fn: BeatListener): () => void {
    this.beatListeners.add(fn);
    return () => this.beatListeners.delete(fn);
  }

  onBar(fn: BarListener): () => void {
    this.barListeners.add(fn);
    return () => this.barListeners.delete(fn);
  }
}
