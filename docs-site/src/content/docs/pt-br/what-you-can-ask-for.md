---
title: O que você pode pedir
description: Os tipos de pedido que seu imediato e sua tripulação assumem, com um exemplo de cada e o que volta para você.
---

Você pede com as suas palavras, e seu imediato decide como assumir o pedido.
Esta página mostra os tipos de pedido que ele conhece, com um exemplo de cada.
Você nunca precisa dizer o tipo.

## Uma mudança em um projeto {#a-change-to-a-project}

“No site, deixe o botão de cadastro mais fácil de ver no celular.”

Um tripulante faz a mudança na própria cópia de trabalho do seu projeto.
Quando ela está verificada, o tripulante traz um cartão de mesclagem com a história da mudança.
Veja [Sua primeira tarefa](/pt-br/your-first-task/).

Para algo quebrado, diga o que você viu, como “O botão Salvar na página de ajustes não faz nada.”
Um tripulante primeiro tenta fazer o problema acontecer.
Se não conseguir, seu imediato pergunta a você antes que alguém tente uma correção.
A correção vem com uma verificação que falhava antes da mudança e passa depois dela.

## Uma pergunta respondida {#a-question-answered}

“Como a página de cadastro decide qual plano mostrar?”

Seu imediato responde sozinho a uma pergunta rápida.
Quando a resposta exige olhar o seu projeto, um tripulante o lê e traz a resposta em um cartão, dizendo de onde veio cada parte.
Responda embaixo do cartão para perguntar mais, e pressione **Concluído** quando tiver o que precisa.
Veja [Cartões e decisões](/pt-br/cards-and-decisions/).

## Um plano antes de construir {#a-plan-before-building}

“Planeje um modo escuro para o site e me mostre antes de construir.”

Um tripulante lê seu projeto e traz o plano em um cartão.
Ele só pergunta as decisões que cabem a você e diz o que ele mesmo decidiu.
Antes de o cartão aparecer, ele compara o plano com o que seu projeto já faz, com o trabalho concluído ou em andamento e com suas escolhas anteriores, e recolhe o que encontrou em uma parte chamada “Como isto se encaixa”.
Qualquer cartão que recomende começar, arquivar ou pular uma mudança faz o mesmo, e diz à vista quando a mudança não desfaz nenhuma das suas escolhas anteriores.
Um cartão que recomenda a favor ou contra uma mudança diz ao lado da recomendação quão grave é o problema, e o que você e outras pessoas notariam, perderiam ou arriscariam se você a seguir.
**Aprovar e construir** começa o trabalho, e **Salvar e adiar** guarda o plano para depois.

Peça um protótipo ou um esboço, e o cartão traz uma prévia que você pode experimentar e ajustar antes de qualquer coisa ser construída.
Para comparar, peça vários protótipos lado a lado e, se quiser, diga o modelo de cada um: “Me mostre duas versões da página de cadastro, uma do Claude e outra do Codex.”
Qualquer cartão pode ter a forma que você pedir: peça ao seu imediato ou a um tripulante um cartão que se mova, responda aos seus cliques ou siga a aparência que você descrever, e ele monta o cartão inteiro assim.
Seu imediato também planeja primeiro por conta própria quando um pedido não está claro ou quando é preciso escolher uma aparência, um texto ou um movimento.

## Uma funcionalidade grande {#a-big-feature}

Alguns pedidos passam por mais etapas antes do código: algo novo que precise de mais de um pull request, ou de mais de 5 arquivos de código ou 1.000 linhas, e qualquer mudança em uma regra de negócio ou escolha de arquitetura, por menor que seja.
Para um pedido assim, como "adicione login com consentimento de rastreamento", seu imediato abre uma tarefa para a funcionalidade, e um tripulante a planeja.

1. Ele lê seu projeto e traz um **cartão da funcionalidade**: o que você pediu, o objetivo final, o que existe e o que falta, os avisos e tudo com que seu pedido entra em conflito, com a fonte. Escolha **Approve and start the interview**, **Salvar e adiar** ou **Abandon**.
2. Ele entrevista você, um cartão por assunto, cada pergunta com a resposta recomendada. Os fatos ele mesmo procura. Pressione **Send answers** para enviar uma rodada, ou **Stop and write the spec** a qualquer momento. A entrevista segue a skill pública grill-with-docs de Matt Pocock, lida de novo a cada vez.
3. Ele traz a **especificação**: o problema, a solução, o que se poderá fazer, como fica, como é construído e testado, e o que fica em aberto. Responda para mudá-la. **Approve the spec** segue em frente.
4. Ele traz o **plano**: as partes, a ordem e quais recebem revisão cuidadosa. Só **Aprovar e construir** começa o código.

Depois a especificação é salva no seu repositório. As partes entram em um branch da funcionalidade sem perguntar, uma última tarefa confere a funcionalidade inteira, e seu branch principal só muda quando você faz o merge.
O painel **Funcionalidades** lista cada funcionalidade e em que ponto ela está: **Entrevista**, **Especificação pronta**, **Construindo** n de m, **Construída** ou **Guardada para depois**, e marca as que aguardam você. Pressione uma para ler a especificação ao lado das tarefas.
Diga "me entreviste" para começar assim em qualquer pedido, ou "só construa" para pular. Projetos por diversão, lições e seu espaço de trabalho pessoal nunca usam essas etapas.

## Pesquisa {#research}

“Compare três jeitos de adicionar busca ao site, com quanto cada um custaria.”

A pesquisa vai além do seu projeto: na web, ou rodando e medindo alguma coisa.
A resposta vem em um cartão com as fontes, e separa o que está comprovado do que é suposição.

## Um horário marcado {#a-schedule}

“Todo dia útil, às 9h, me diga quais solicitações de pull estão esperando por mim.”

Seu imediato cria uma automação: um pedido que ele recebe em um horário marcado, ou toda vez que algo acontece.
Veja [Automação](/pt-br/automation/).

## Um painel {#a-panel}

“Crie para mim um painel que mostre o tempo em Tóquio.”

Um tripulante constrói um painel para a lateral da janela, com as próprias peças do app.
Veja [Painéis](/pt-br/panels/#panels-your-first-mate-builds-for-you).

## Um assunto aprendido ao longo de dias {#a-subject-learned-across-days}

“Me ensine xadrez, um pouco por dia.”

Cada assunto é uma tarefa que fica aberta por vários dias.
O primeiro cartão dela pergunta o que você quer ser capaz de fazer.
Depois, cada rodada vem como um cartão de aula com 8 a 12 itens.
Pressione **Próxima rodada** para continuar, ou **Parar por hoje**.

O tripulante acompanha o que você acertou e o que você confundiu, e abre cada sessão com uma revisão curta.
Uma habilidade só conta como aprendida quando você acerta de novo em outro dia.
Depois da sua primeira rodada concluída, o assunto ganha um painel com sua meta e seus dias de prática.

## Um projeto pequeno por diversão {#a-small-project-for-fun}

“Faça um joguinho em que um gato pega peixes caindo.”

Seu imediato o monta como um projeto próprio, em um cartão que coloca o seu pedido em destaque e recolhe as configurações sugeridas em uma linha até você pressionar **Iniciar**.
Ele propõe manter o projeto no computador onde seu imediato mora e deixar o trabalho terminado ser mesclado sem perguntar.
O tripulante o constrói como uma página da web simples, que abre sem instalar nada.
Ele joga o jogo primeiro e depois traz uma nota com uma imagem e um botão **Abrir**.

## Uma análise de um computador sobrecarregado {#a-look-at-a-computer-under-strain}

“Meu computador está lento. Você pode ver o que as tarefas concluídas deixaram rodando?”

Quando um computador avisa que está sobrecarregado, seu imediato oferece essa análise em um cartão enquanto o manual **Computer cleanup** estiver ativado.
Ele começa desativado em uma instalação nova, e você pode ativá-lo em [Manuais](/pt-br/runbooks/).
A análise só lê.
Ela lista o que cada tarefa concluída deixou rodando, e outros programas com o custo de pará-los.
Ela só para os que você escolher, e usa a franquia do seu plano.

## Um serviço que continua rodando {#a-job-kept-running}

“Faça backup da minha pasta Documentos no meu disco externo toda noite.”

Um tripulante configura o serviço com o próprio agendador do seu computador, para que ele continue rodando depois que a tarefa fechar.
O cartão dele diz qual é o serviço, em que computador ele roda, quando roda, como conferi-lo e como removê-lo.
Depois, você o encontra em **Continua rodando**, em Ajustes → **Automação**.
Veja [Automação](/pt-br/automation/#kept-running).

## As orientações por trás disso {#the-guidance-behind-these}

Seu imediato segue orientações incluídas, chamadas manuais, em alguns desses tipos: **Common workflows**, **Funcionalidades**, **Lessons**, **Casual projects** e **Computer cleanup**.
Você pode ler cada um ou desativá-lo em Ajustes → **Manuais**.
Veja [Manuais](/pt-br/runbooks/).
