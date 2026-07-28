/**
 * Saída de programa.
 *
 * Três caminhos, porque nenhum sozinho cobre todos os cenários:
 *
 * - **AirPlay**: roteia o `<video>` alimentado pelo canvas direto para uma Apple
 *   TV. O telão recebe só o programa e a interface continua no iPad — é o
 *   equivalente mais próximo da saída dedicada do Resolume, e o único caminho
 *   sem fio que não sacrifica o console.
 * - **Janela de saída**: `window.open` same-origin recebendo o `captureStream()`.
 *   Só serve no desktop ou no Safari do iPad com Stage Manager e monitor por
 *   cabo; num navegador de iPad sem Stage Manager isso vira uma aba inútil, e o
 *   app avisa em vez de abrir.
 * - **Tela cheia**: esconde a interface e mostra só o programa. É o caminho do
 *   espelhamento de tela, onde o telão repete o que estiver no iPad.
 */

/** `<video>` com as extensões de AirPlay do WebKit. */
interface AirPlayVideo extends HTMLVideoElement {
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
}

export type AirPlayState = 'unsupported' | 'idle' | 'routing';

export class OutputManager {
  private win: Window | null = null;
  private stream: MediaStream | null = null;
  private airplayVideo: AirPlayVideo | null = null;
  private pollId = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private onStateChange: (open: boolean) => void,
    private onAirPlayChange: (state: AirPlayState) => void = () => {},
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

  // ------------------------------------------------------------------ AirPlay

  /**
   * Vídeo oculto que carrega o programa. Fica no documento principal (e não na
   * janela de saída) porque o seletor de AirPlay só roteia elementos da página
   * que recebeu o gesto do usuário.
   */
  private ensureAirPlayVideo(): AirPlayVideo {
    if (this.airplayVideo) return this.airplayVideo;

    const video = document.createElement('video') as AirPlayVideo;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('x-webkit-airplay', 'allow');
    video.setAttribute('disableremoteplayback', 'false');
    // Precisa estar no DOM para o WebKit considerá-lo roteável, mas não deve
    // ocupar espaço nem receber toques.
    video.style.cssText =
      'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px';
    video.srcObject = this.programStream();
    document.body.append(video);
    void video.play().catch(() => {
      /* o gate de toque da UI já garante o gesto; um retry vem no próximo clique */
    });

    video.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {
      this.onAirPlayChange(video.webkitCurrentPlaybackTargetIsWireless ? 'routing' : 'idle');
    });

    this.airplayVideo = video;
    return video;
  }

  get airplaySupported(): boolean {
    const probe = document.createElement('video') as AirPlayVideo;
    return typeof probe.webkitShowPlaybackTargetPicker === 'function';
  }

  /**
   * Abre o seletor de AirPlay. Precisa ser chamado de dentro de um gesto do
   * usuário — o WebKit ignora a chamada fora disso.
   */
  showAirPlayPicker(): void {
    const video = this.ensureAirPlayVideo();
    if (typeof video.webkitShowPlaybackTargetPicker !== 'function') {
      alert(
        'Este navegador não expõe o seletor de AirPlay.\n\n' +
          'No iPad, use o Safari. Alternativa que funciona em qualquer navegador: ' +
          'espelhamento de tela pela Central de Controle + o botão TELA CHEIA.',
      );
      return;
    }
    void video.play().catch(() => {});
    video.webkitShowPlaybackTargetPicker();
  }

  // --------------------------------------------------------- janela de saída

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
          '• AirPlay — botão AIRPLAY, mantém o console no iPad;\n' +
          '• Espelhamento de tela — Central de Controle + botão TELA CHEIA;\n' +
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
    // O stream não é parado: o vídeo de AirPlay pode continuar usando o mesmo.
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
