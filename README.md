# Arena VJ

> **Versão nativa (iPadOS):** em [`native/`](native/README.md) há a porta
> SwiftUI + Metal, cujo diferencial é a tela externa de verdade — com
> espelhamento AirPlay ou cabo, o telão recebe só o programa e o console fica
> no iPad. Requer um Mac com Xcode para compilar.

Console de VJ para iPad, no navegador. Grade de clipes com camadas, mistura em
tempo real na GPU, efeitos encadeáveis, relógio de BPM com autopilot e saída
limpa para projetor.

Roda no Safari do iPadOS como app de tela cheia (Adicionar à Tela de Início).
Toda a composição fica no dispositivo — os vídeos importados são guardados em
IndexedDB, então fechar a aba não custa o set.

## Rodando

```bash
npm install
npm run dev -- --host      # abra o IP mostrado no Safari do iPad
```

Para produção:

```bash
npm run build
npm run preview
```

O workflow em `.github/workflows/deploy.yml` publica no GitHub Pages
(Settings → Pages → Source: GitHub Actions). Depois é só abrir a URL no iPad,
Compartilhar → Adicionar à Tela de Início, e ele passa a abrir em tela cheia.

## Usando

**Importar** — `+ IMPORTAR VÍDEOS` na coluna da esquerda (MP4, MOV, WebM).
Também dá para arrastar arquivos para a coluna, no desktop.

**Preencher a grade** — toque numa mídia para armá-la (fica laranja), depois
toque num slot vazio. O slot vira um clipe.

**Tocar** — toque num clipe para dispará-lo naquela camada. Toque no número da
coluna para disparar a coluna inteira: cada camada assume seu clipe daquela
posição, e camadas sem clipe ali continuam como estavam.

**Camadas** — a camada de cima da lista é a de cima na imagem. Cada uma tem
opacidade, modo de mistura (12 modos), bypass (`B`), solo (`S`) e um grupo de
crossfader:

| Grupo | Comportamento |
| --- | --- |
| `A` / `B` | Lados do crossfader — o fader cruza entre eles |
| `M` | Master: sempre visível, composto por cima do crossfade |

**BPM** — `TAP` marca o andamento (4+ toques), `RESYNC` recoloca o "1" agora,
`+`/`−` ajustam de 1 em 1. Os pontinhos são o metrônomo, com o downbeat em
verde.

**Sync do clipe** — no painel inferior, com um clipe selecionado:

| Modo | O que faz |
| --- | --- |
| Livre | Roda na velocidade nativa |
| Reinicia por compasso | Volta ao início a cada compasso |
| Reinicia por batida | Volta ao início a cada batida |
| Estica p/ compassos | Ajusta a velocidade para caber em N compassos |

**Autopilot** — avança de coluna sozinho a cada N compassos, para frente, para
trás ou aleatório. Colunas vazias são puladas.

**Efeitos** — toque num clipe (ou no nome da camada) e adicione efeitos pelo
seletor. A cadeia roda na ordem em que aparece; cada efeito tem `Mix` seco/molhado
e pode ser desligado sem perder os ajustes. Efeitos no clipe rodam antes dos da
camada.

### Saída para projetor

| Botão | Como projeta | Console continua visível? |
| --- | --- | --- |
| `PROJETAR` | Guia o fluxo sem fio: espelhamento + tela cheia | Não |
| `OUTPUT` | Segunda janela, monitor por cabo com Stage Manager | Sim |
| `TELA CHEIA` | Só esconde a interface (usado pelo `PROJETAR`) | Não |

**Sem fio (Apple TV)** o único caminho é espelhamento: Central de Controle →
Espelhamento de Tela, e depois tela cheia para o telão mostrar só o programa.
`PROJETAR` explica e executa esse fluxo. O custo é operar às cegas enquanto
projeta — limitação do iPadOS, não do app (ver abaixo).

**Com cabo (USB-C→HDMI)** dá para ter saída dedicada de verdade: Safari com
Stage Manager, botão `OUTPUT` abre uma segunda janela só com a imagem, e você a
arrasta para o monitor externo. O console fica no iPad, e a latência é bem menor
que AirPlay. É o setup recomendado para apresentação.

**Por que não AirPlay direto?** Foi implementado e testado em hardware real: o
seletor (`webkitShowPlaybackTargetPicker`) abre, mas o WebKit não roteia fontes
`MediaStream` — AirPlay de vídeo envia uma URL para a Apple TV buscar, e um
stream ao vivo de canvas não tem URL. O iPadOS cai no espelhamento da tela
inteira, então o app guia esse fluxo honestamente em vez de oferecer um botão
que não cumpre o que promete.

### Atalhos de teclado

Com um teclado acoplado:

| Tecla | Ação |
| --- | --- |
| `1`–`9` | Dispara a coluna |
| `espaço` | Play/pause do relógio |
| `T` | Tap tempo |
| `R` | Resync |
| `A` | Liga/desliga autopilot |
| `O` | Janela de saída |
| `F` | Tela cheia |
| `Esc` | Para tudo |

## Arquitetura

A divisão entre `engine/` e `ui/` é o ponto principal do projeto: a intenção
declarada é portar isto para SwiftUI + Metal depois, e o que deve sobreviver é
o engine.

```
src/
  engine/                 # sem DOM de interface, sem CSS
    types.ts              # modelo: Clip, Layer, Column, efeitos, blend modes
    store.ts              # store observável por tópico
    clock.ts              # BPM, tap tempo, eventos de batida/compasso
    VJEngine.ts           # estado + ações + loop de render
    effects/registry.ts   # catálogo de efeitos (params + GLSL)
    media/library.ts      # importação e persistência em IndexedDB
    media/VideoSource.ts  # um <video> por camada, upload de textura
    render/gl.ts          # helpers WebGL2: programas, FBOs, pool, quad
    render/shaders.ts     # shaders fixos + montador dos efeitos
    render/Renderer.ts    # o compositor
  ui/                     # a camada descartável na porta para Swift
```

`types.ts`, `clock.ts` e a lógica de disparo/autopilot do `VJEngine` são
transcrição quase direta para Swift. `registry.ts` mantém os efeitos como GLSL
declarativo, o que reduz a porta para Metal a traduzir os corpos de shader —
os parâmetros, a ordem da cadeia e a semântica do mix já estão descritos em
dados.

### Pipeline de renderização

Por frame, para cada camada visível (de baixo para cima):

1. o clipe ativo é desenhado num alvo, com enquadramento e transform;
2. a cadeia de efeitos do clipe roda em ping-pong entre alvos do pool;
3. a cadeia da camada roda em seguida;
4. a camada é composta no acumulador do seu grupo (A, B ou master).

No fim: crossfade A/B com curva de potência constante, grupo master por cima, e
o master fader. O resultado vai para o canvas de programa, que também alimenta a
janela de saída via `captureStream()`.

Os alvos de render vêm de um pool de tamanho fixo — alocar por frame estoura a
memória de vídeo do iPad rápido. Efeitos de realimentação (`Feedback`) guardam
um buffer persistente por instância, liberado quando o efeito é removido.

Só o clipe ativo de cada camada decodifica vídeo: a composição padrão de 4
camadas mantém no máximo 4 decoders vivos, que é o que o iPad aguenta com folga.

## Testes

```bash
npm run fixtures     # gera clipes de teste (usa o Chromium do Playwright)
npm run build
npm run preview &    # em outro terminal
npm test
```

`test/smoke.mjs` sobe o app num Chromium real e exercita o caminho completo:
importa mídia, preenche a grade, dispara coluna, confere que o canvas de programa
tem pixels, que o master zera a saída, que o crossfader troca a imagem, que
**todos** os efeitos do registro compilam e renderizam, que o tap tempo converge,
que o autopilot avança, e que composição e mídia sobrevivem a um reload.

Esse teste existe porque erro de shader não aparece em `tsc` — só em runtime, e
normalmente no meio do show. Foi ele que pegou o `active` (palavra reservada em
GLSL ES) no efeito de glitch.

O FPS reportado ao rodar os testes é baixo porque o CI renderiza por software
(swiftshader). Num iPad a composição é feita pela GPU.

## Limites conhecidos

- **Codecs**: o app toca o que o Safari toca. H.264 em MP4 é o caminho seguro;
  HAP e ProRes, que o Resolume usa para muitas camadas, não existem no navegador.
- **Sem MIDI/DMX**: o Web MIDI API não existe no Safari do iOS. Controle é por
  toque e teclado.
- **Sem áudio**: os clipes tocam mudos. Análise de espectro para reagir ao som
  ficaria para uma versão futura, ou para a porta nativa.
- **Saída externa**: não há API de tela secundária no Safari como no iPadOS
  nativo. AirPlay não roteia `MediaStream` (só espelha), então sem fio o console
  se perde; a janela do `OUTPUT` depende de Stage Manager e cabo. Uma saída
  dedicada sem essas ressalvas é o argumento mais forte para a porta nativa.
