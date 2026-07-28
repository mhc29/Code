# Arena VJ — versão nativa (iPadOS)

Porta do engine para SwiftUI + Metal. A razão de existir: **tela externa de
verdade**. Um app nativo enxerga o espelhamento AirPlay (e o cabo) como uma
segunda tela e desenha conteúdo diferente nela — o telão recebe só o programa,
o console fica no iPad. É o que o navegador não pode fazer.

## Rodando no seu Mac

Pré-requisitos: Xcode 16 ou mais novo, um Apple ID (o gratuito serve), o iPad
com cabo USB.

1. `git clone https://github.com/mhc29/Code.git`
2. Abra `native/ArenaVJ/ArenaVJ.xcodeproj`
3. Xcode → Settings → Accounts → adicione seu Apple ID
4. No projeto, target **ArenaVJ** → aba *Signing & Capabilities* → escolha seu
   **Team** (Personal Team). Se o bundle id conflitar, troque
   `com.arenavj.ipad` por qualquer outro.
5. Conecte o iPad por cabo e selecione-o como destino no topo do Xcode
6. **⌘R**

No primeiro run o iPad pede duas coisas, uma vez só:

- **Modo do Desenvolvedor**: Ajustes → Privacidade e Segurança → Modo do
  Desenvolvedor → ativar (o iPad reinicia)
- **Confiar no desenvolvedor**: Ajustes → Geral → VPN e Gerenciamento de
  Dispositivo → seu Apple ID → Confiar

Com Apple ID gratuito o app expira em 7 dias — basta rodar ⌘R de novo para
reinstalar. Com conta paga de desenvolvedor, 1 ano.

## O momento que importa

Com o app aberto: Central de Controle → **Espelhamento de Tela** → sua Apple
TV. O app detecta a tela externa e passa a desenhar **só o programa** nela; o
badge no transporte vira "● TELÃO LIGADO" e o console continua no iPad. O
mesmo vale para um cabo USB-C→HDMI, com latência menor.

## Estado desta porta

Primeira versão funcional, escrita a partir do engine web
(`src/engine/` → `ArenaVJ/Engine/` + `Render/`):

- grade de camadas × colunas com disparo por clipe e por coluna
- 12 blend modes, opacidade/bypass/solo, grupos A/B/master com crossfade
- 13 efeitos portados de GLSL para MSL, cadeias por clipe e por camada
- relógio de BPM com tap tempo, retrigger por batida/compasso, stretch,
  autopilot
- importação da Fototeca e do Files, biblioteca persistida no sandbox
- composição salva em JSON, restaurada na abertura

**Este código foi escrito sem passar por um compilador** — o ambiente onde foi
gerado não tem Xcode. Erros de compilação na primeira abertura são esperados e
normais; cole-os de volta na conversa que os consertos saem rápido.

Não portado ainda (existe no web): trim de clipe, resolução de saída
configurável, atalhos de teclado, reordenar/adicionar/remover camadas e
colunas pela UI.
