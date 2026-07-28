/**
 * Saída de programa.
 *
 * Dois caminhos, porque nenhum sozinho cobre o iPad:
 *
 * - **Janela de saída**: `window.open` same-origin recebendo o `captureStream()`
 *   do canvas de programa. Com Stage Manager e um monitor USB-C/HDMI, essa
 *   janela vai para a tela externa e fica limpa, sem UI. É o equivalente mais
 *   próximo da saída dedicada do Resolume.
 * - **Tela cheia**: esconde a interface e mostra só o programa. É o que serve
 *   quando a projeção é por espelhamento/AirPlay.
 */

export class OutputManager {
  private win: Window | null = null;
  private stream: MediaStream | null = null;
  private pollId = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private onStateChange: (open: boolean) => void,
  ) {}

  get isOpen(): boolean {
    return this.win !== null && !this.win.closed;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.isOpen) {
      this.win?.focus();
      return;
    }
    const win = window.open('', 'arena-vj-output', 'width=1280,height=720');
    if (!win) {
      alert(
        'O navegador bloqueou a janela de saída. Libere pop-ups para este site, ' +
          'ou use o botão de tela cheia.',
      );
      return;
    }
    this.win = win;

    const stream = this.canvas.captureStream(60);
    this.stream = stream;

    win.document.title = 'Arena VJ — Output';
    win.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden;height:100vh';
    win.document.head.insertAdjacentHTML(
      'beforeend',
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    );

    const video = win.document.createElement('video');
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.style.cssText = 'width:100vw;height:100vh;object-fit:contain;background:#000;display:block';
    video.srcObject = stream;
    win.document.body.append(video);
    void video.play().catch(() => {
      // Alguns contextos exigem gesto na própria janela; um toque resolve.
      video.controls = true;
    });

    // Dois cliques na saída alternam tela cheia na tela externa.
    video.addEventListener('dblclick', () => {
      if (win.document.fullscreenElement) void win.document.exitFullscreen();
      else void video.requestFullscreen?.();
    });

    // `unload` não é confiável em popups; um poll curto detecta o fechamento.
    this.pollId = window.setInterval(() => {
      if (this.win && this.win.closed) this.close();
    }, 1000);

    this.onStateChange(true);
  }

  close(): void {
    window.clearInterval(this.pollId);
    this.pollId = 0;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    if (this.win && !this.win.closed) this.win.close();
    this.win = null;
    this.onStateChange(false);
  }
}

/** Alterna o modo tela cheia da própria página, escondendo toda a interface. */
export function createFullscreenToggle(app: HTMLElement): () => void {
  return () => {
    const entering = !app.classList.contains('fullscreen-output');
    app.classList.toggle('fullscreen-output', entering);
    if (entering) {
      void document.documentElement.requestFullscreen?.().catch(() => {
        // iPadOS não expõe Fullscreen API na página; a classe já esconde a UI.
      });
    } else if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
  };
}
