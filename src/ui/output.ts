/**
 * Saída de programa.
 *
 * Dois caminhos, porque o iPadOS não oferece um terceiro:
 *
 * - **Janela de saída**: `window.open` same-origin recebendo o `captureStream()`.
 *   Só serve no desktop ou no Safari do iPad com Stage Manager e monitor por
 *   cabo; num navegador de iPad sem Stage Manager isso vira uma aba inútil, e o
 *   app avisa em vez de abrir.
 * - **Tela cheia**: esconde a interface e mostra só o programa. É o caminho do
 *   espelhamento de tela, onde o telão repete o que estiver no iPad.
 *
 * Já houve aqui um caminho de AirPlay (`webkitShowPlaybackTargetPicker` num
 * `<video>` alimentado pelo canvas). Foi removido depois de testado em
 * hardware real: o seletor abre, mas o WebKit não roteia fontes `MediaStream`
 * — AirPlay de vídeo envia uma URL para a Apple TV buscar, e um stream ao vivo
 * de canvas não tem URL — então o iPadOS cai no espelhamento da tela inteira.
 * Sem fio, o fluxo real é espelhamento + tela cheia, e é isso que a UI guia.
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

  /**
   * O canvas é capturado uma única vez: cada `captureStream()` cria um track
   * novo, e vários tracks do mesmo canvas multiplicam o custo de composição.
   */
  private programStream(): MediaStream {
    if (!this.stream) this.stream = this.canvas.captureStream(60);
    return this.stream;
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

    // Num navegador de iPad sem Stage Manager, `window.open` produz uma aba que
    // some atrás da interface — pior que não fazer nada, então explicamos.
    if (isTabOnlyBrowser()) {
      alert(
        'Neste navegador a janela de saída viraria apenas uma aba, sem ir para a ' +
          'tela externa.\n\n' +
          'Para projetar:\n' +
          '• Sem fio — botão PROJETAR (espelhamento + tela cheia);\n' +
          '• Monitor por cabo — abra no Safari com Stage Manager ligado e use este botão.',
      );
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
    video.srcObject = this.programStream();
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
    if (this.win && !this.win.closed) this.win.close();
    this.win = null;
    // O stream fica vivo para reabrir a janela sem recapturar o canvas.
    this.onStateChange(false);
  }
}

/**
 * Navegador que não consegue abrir uma janela de verdade.
 *
 * iPadOS moderno se identifica como Mac, então o sinal confiável é a presença
 * de toque múltiplo somado à ausência de suporte a `window.open` posicionado.
 */
function isTabOnlyBrowser(): boolean {
  const touch = navigator.maxTouchPoints > 1;
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const iPadAsMac = /Macintosh/.test(navigator.userAgent) && touch;
  return appleMobile || iPadAsMac;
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
