# Instinct Console v1.9.0

Abra pelo arquivo `Abrir DJ.cmd` na raiz. A pasta `Windows-1.8` continua disponível para voltar à versão anterior. As duas versões usam o mesmo perfil, então alterações na fila também aparecem ao voltar.

## Durante o set

- Em **Configurações → Reprodução**, a opção **Proteger decks em reprodução** vem ligada. Se tentar carregar uma faixa sobre um deck tocando, escolha o outro deck ou feche o seletor e pause o primeiro. A proteção considera o transporte mesmo com o fader fechado. Ela se aplica às cargas pela busca, fila e biblioteca. Os comandos de avançar, voltar e a reprodução automática continuam disponíveis.
- Em **Busca & Fila**, use as setas para mudar a ordem de preparo. A numeração acompanha a posição e a fila fica salva. Reordenar não inicia reprodução nem altera as recomendações do YouTube Music.
- Os medidores mantêm as faixas de cor em posições fixas. A escala visual continua baseada nos picos amostrados e não é um medidor calibrado de loudness ou true peak.

## Verificação local

Na raiz do projeto, execute `node --test "Instinct Console/tests/*.test.mjs"`. Para recriar a distribuição usando o host MuMusic local já compilado, execute `python "Instinct Console/build/windows.py" --built-host mumusic-dj` com a v1.9 fechada. Distribua a pasta Windows-1.9 completa.
