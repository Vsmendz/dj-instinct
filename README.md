# Instinct Console

Mesa de DJ para Windows com dois decks independentes, integração com o YouTube Music e suporte à Hercules DJControl Instinct.

**[Baixar o instalador para Windows x64](https://github.com/Vsmendz/dj-instinct/releases/download/v1.10.1/Instinct-Console-1.10.1-Setup-x64.exe)** · [Releases](https://github.com/Vsmendz/dj-instinct/releases) · [Relatar um problema](https://github.com/Vsmendz/dj-instinct/issues)

![Mesa do Instinct Console com o Deck A em âmbar, o Deck B em ciano, busca e filas independentes](docs/mesa.png)

## Instalação

1. Em um PC com Windows 10 ou 11 de 64 bits, baixe o arquivo **Instinct-Console-1.10.1-Setup-x64.exe** nos [arquivos da versão](https://github.com/Vsmendz/dj-instinct/releases/tag/v1.10.1).
2. Feche a mesa se estiver aberta. Execute o instalador e escolha se deseja criar o atalho na Área de Trabalho.
3. Abra **Instinct Console** pelo menu Iniciar. Conecte a controladora USB ou use o mouse e o teclado.

A instalação é por usuário e inclui o runtime do Electron. Reserve cerca de 600 MB livres para o instalador e o aplicativo, além do espaço usado pelo cache. A reprodução requer internet. Anúncios, login, disponibilidade do catálogo e recomendações dependem do YouTube Music.

O instalador não tem assinatura digital. Antes de executar, compare o resultado do comando abaixo com o [SHA-256 da versão](https://github.com/Vsmendz/dj-instinct/releases/download/v1.10.1/SHA256SUMS.txt). Execute o comando no PowerShell na pasta do download.

```powershell
Get-FileHash .\Instinct-Console-1.10.1-Setup-x64.exe -Algorithm SHA256
```

Para remover o programa, abra **Configurações → Aplicativos** do Windows e procure **Instinct Console**. A desinstalação preserva os dados pessoais do perfil.

## Primeiro set

1. Em **Busca & Fila**, pesquise uma música. Use **A** ou **B** para preparar uma faixa no deck desejado. Clique em **Tocar** para iniciar.
2. Para montar uma sequência, clique em **+ Fila** na busca ou **+** na biblioteca e escolha o deck. Cada fila tem sua própria ordem. Use as setas para reordenar.
3. Em um deck parado, escolha **Tocar fila**. Se já estiver tocando, a fila começa ao terminar a faixa atual. Com a fila vazia, a reprodução automática segue as recomendações do YouTube Music quando ativada.
4. Ajuste volume, graves, médios, agudos e crossfader. Em **Configurações**, confira o MIDI, escolha o modo da jog wheel e controle a reprodução automática por deck.

A proteção de reprodução vem ligada. Pause o deck antes de substituir a faixa manualmente. Adicionar músicas à fila mantém a música atual tocando.

| Controle | Deck A | Deck B |
| --- | --- | --- |
| Tocar ou pausar | Q | O |
| Marcar ou voltar ao CUE | W | P |
| Apagar CUE | Shift + W | Shift + P |

Use `[` e `]` para mover o crossfader e `\` para centralizar. Os atalhos ficam suspensos durante a digitação na busca.

## Desenvolvimento no Windows

Os fontes da mesa estão em [Instinct Console/app](Instinct%20Console/app). O processo principal gerencia as views do YouTube Music e a comunicação com os decks. O motor de áudio fica em `engine.js`, o scratch em `vinyl.js` e a interface em `desk.html`, `desk.css` e `desk.js`.

Para testar, use Node.js recente com suporte a `node --test`. Para gerar o pacote, use também Git, Python 3.11 ou superior, npm com npx e Inno Setup 6.3 ou superior com o idioma Português do Brasil. A partir da raiz do repositório, execute os comandos em ordem.

```powershell
node --test "Instinct Console/tests/*.test.mjs"
python "Instinct Console/build/windows.py"
python "Instinct Console/build/installer.py" --iscc "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
```

O primeiro build baixa a revisão fixada do Pear Desktop, aplica [mumusic.patch](Instinct%20Console/build/mumusic.patch) e compila o host. O script aceita `--built-host` para reutilizar um checkout compatível já compilado. O atalho `Abrir DJ.cmd` usa a pasta portátil gerada. O instalador e o arquivo de verificação ficam em `Instinct Console/release`.

## Créditos

O aplicativo usa [Electron](https://www.electronjs.org/) e um host adaptado do [Pear Desktop](https://github.com/pear-devs/pear-desktop) ([licença MIT do host](docs/MuMusic-LICENSE.txt)). A distribuição inclui as licenças do Electron, do Chromium e do host. Instinct Console é um projeto independente, sem vínculo oficial com Google, YouTube ou Hercules.
