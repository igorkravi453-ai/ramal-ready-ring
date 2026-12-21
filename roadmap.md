# Ajustes do Softphone

- [x] Remover somente o registro de teste 14501 da presença; preservar 2001 e SAC, que são ramais reais.
- [x] Exibir o tempo do DND Intervalo em faixa compacta própria, sem corte no monitoramento; verificado no navegador a 1280 e 250 px, incluindo tempo excedido. 94 testes passaram.
- [x] v0.8.8: cronômetro dos cartões segue a fonte do status (Issabel quando o softphone está fechado), janela de monitoramento republica na expiração do heartbeat, lista de presença ignora registros sem sinal e os registros antigos de 2001, 2100 e 2000 foram apagados. 124 testes passaram.
- [ ] Validar a v0.8.8 no Windows com o Issabel: estação atendendo pelo MicroSIP com softphone fechado deve mostrar o tempo real da ligação.

- [x] PIN do app (1234 de fábrica) para configurações e atend. auto; troca com PIN atual + confirmação. Sem troca de senha do ramal.
- [x] Monitoramento em janela separada (desktop).
- [x] Telefone sem rolagem: teclado se ajusta à altura da janela.
- [x] Opção "Sempre no topo".
- [x] Motivo ao entrar em DND.
- [x] Botão vermelho de liberação de emergência (*2) com confirmação.
- [x] Semáforo de atendimento configurável.
- [x] Volume do alerta de chamada nas configurações.
- [x] Corrigir retomada de chamada sem reiniciar o áudio e preservar a linha se o reINVITE falhar.
- [x] Impedir travamento e cliques repetidos ao sair do DND (*79).
- [x] Histórico das 50 últimas chamadas efetuadas, recebidas e perdidas, com rediscagem.
- [x] Auditoria ao vivo via Lovable Cloud (HTTPS/Realtime) com motivo do DND, tempo sincronizado, status de AA e descoberta automática de estações (removidos `central/` e UDP 50610).
- [x] Pacote v0.5.0: layout compacto sem teclado esmagado, Modo chamada única + janela flutuante independente, posições fixas com Organizar, offline definitivo na nuvem, identificação do operador ao iniciar plantão + renomear no painel, PIN centralizado com bloqueio 3 erros/5 min e alerta de AA desativado, aviso de último atendimento (Opção A) e lupa no histórico.
- [x] Corrigir rolagem e proporções durante chamadas no modo chamada única (preview 260×440 com DND, duas linhas e último atendimento).
- [x] Corrigir oscilação de presença no instante de chegada do heartbeat (sem aumentar o prazo de desconexão).
- [x] Salvar e restaurar posição da janela de chamadas no desktop e no preview (posição e limites verificados no preview; 49 testes aprovados).
- [x] Pacote v0.6.0:
  - [x] Modo chamada única livre no cabeçalho (sem PIN).
  - [x] DND liberado durante ligações (motor SIP nativo + UI).
  - [x] Contador pessoal de atendimentos + aba lateral de ranking do plantão (reseta ao encerrar plantão).
  - [x] Painel do Operador (último atendimento, mural de recados e mensagens livres entre colegas).
  - [x] Trava mestra da gerência para mensagens entre operadores.
  - [x] Mural de recados da gerência e alerta automático por ID de condomínio no toque.
  - [x] Regra de ausência da sala (1 operador fora: Banheiro/Água/Alimentação em laranja; Atendimento/Descanso em azul; indicador no topo + aviso preventivo).
  - [x] Transferência de chamadas (direta e com consulta via SIP REFER / JsSIP).
  - [x] Smart Paste (Ctrl+V) e piscar na barra de tarefas do Windows ao tocar.
  - [x] Destaque de ligações longas (5 min amarelo / 8 min vermelho) no monitoramento.
- [x] Pacote v0.7.0 (recursos Issabel):
  - [x] Motivos de falha SIP do Issabel no visor e histórico (texto duplo PT + MicroSIP) com aviso sonoro de ocupado.
  - [x] Puxada direcionada removida dos painéis para preservar a fila do Issabel.
  - [x] Escuta geral (`555`, alternância via DTMF `*`) e sussurro existente (`556` + ramal) no Painel do Supervisor.
  - [x] Estacionamento de chamadas (`70` com confirmação educativa) + aviso em tempo real das vagas (`71`..`79`) com resgate em 1 clique.
  - [x] Toque diferenciado para ramal interno (até 4 dígitos) vs. condomínio/externo (5+ dígitos) com teste nas Configurações.
- [x] Ajustar Ouvir para discar apenas 555 e permitir alternar com * sem alterar Issabel.
- [x] Remover puxada direcionada dos colegas, preservando resgate de estacionamento.
- [x] Compactar confirmação de estacionamento para janela pequena.
- [x] Escuta geral movida para um botão único "Ouvir fila (555)" no topo do monitoramento (ativo só com chamada em andamento); cartões dos operadores voltam a ter altura uniforme e o botão "Sussurrar" saiu do painel.
- [x] Ranking do plantão sem o filtro "Livres" e sem o botão "Zerar" (contador continua zerando sozinho ao encerrar o plantão).
- [x] Modo Organizar reordena somente segurando e arrastando os cartões (alvo destacado, cartão arrastado esmaecido); setas removidas.
- [x] Pacote v0.8.0: limpeza completa do estacionamento de chamadas (sem uso no Issabel) e resquícios duplicados de Ouvir/Sussurrar no modal de interação; DTMF duplo (SIP INFO + RFC 4733) com tecla `*` e botão "Próxima (*)" no softphone, janela flutuante e monitoramento; botão "Pedir apoio" (SOS da ligação) com alerta sonoro, banner vermelho com atalho "Ouvir (555)" e destaque piscante no cartão do operador.
- [x] Pacote v0.8.1: ranking do plantão abrindo para o lado de fora (esquerda) sem cobrir o teclado; mural de avisos e alertas de condomínio movidos para aba retrátil na lateral direita (no telefone e na janela flutuante de chamada), abrindo automaticamente com destaque e botão "Ciente" ao atender condomínio com aviso, expandindo a janela nativa para o lado e recolhendo ao fechar.
- [ ] Validar no .exe Windows com o Issabel real: painéis fixos à esquerda sem alterar o telefone/chamada (v0.8.2), digitação durante chamada flutuante e resultado/rediscagem com falhas SIP reais, escuta 555 e alternância `*` (SIP INFO + RFC 4733), botão Pedir apoio em chamada real, transferência SIP REFER, DND durante chamada real, alerta na barra de tarefas e movimentação da janela nativa (bloqueado: Windows e rede interna do Igor indisponíveis neste ambiente).

- [x] v0.8.2: abas presas à esquerda sem redimensionar o telefone ou a chamada; corrigir digitação durante chamada flutuante; manter resultado da chamada com rediscagem e fechamento; revisar e testar regressões.

  - Verificação local: 76 testes aprovados; fluxo no navegador com central simulada confirmou teclado durante chamada, nenhum DTMF indevido, resultado persistente, rediscagem do mesmo número, fechamento e telefone sem mudança de tamanho; Windows/Issabel real continua pendente acima.
- [x] Adicionar DND Intervalo: destaque próprio, contagem regressiva de 1 hora e tempo excedido no telefone e no monitoramento, sem contar como ausência física.
- [x] Redesenhar a janela flutuante conforme modelo aprovado: 300 px, altura estável, linhas compactas, número em destaque, apoio integrado com segurar por 1 segundo, quatro ações em uma linha e sem rolagem vertical.
- [x] Pacote v0.8.7: medidores translúcidos de microfone e alto-falante somente no painel principal, com cores por intensidade e dados do áudio real no desktop e no navegador.
- [x] Impedir que o retorno da chamada anterior encubra uma chamada nova; mostrar rediscagem somente sem nenhuma chamada em andamento.
- [x] Fazer Abrir restaurar e trazer a janela flutuante à frente quando estiver minimizada ou sob outros aplicativos.
  - Verificação local: 94 testes aprovados, tipos e build OK; painel normal e compacto sem rolagem no Playwright. Motor nativo não compilou neste Linux por ausência de `glib-2.0`; validação de áudio e janela real permanece no Windows/Issabel.

## Ajustes aprovados — visual compacto
- [x] Barra da porta à metade, sem texto permanente, com confirmação antes de *2. Cancelar, Escape, clique fora e perda de registro não enviam; confirmação envia uma vez. 108 testes passaram; navegador verificado em 1280×1800 e 260×440 com transporte simulado. Porta real aguarda Windows/Issabel.
- [x] Reorganizar cabeçalho, remover IP da tela principal e exemplos dos campos SIP, mostrar identidade no rodapé.
- [x] Liberação *2 com deslizar até o fim, sem disparo por clique ou arrasto incompleto.
- [x] Histórico com linhas compactas e rediscagem discreta; busca e tamanho mínimo 260×440 verificados no navegador sem overflow.
- [x] Agenda compartilhada protegida: busca paginada, cadastro/edição/exclusão por PIN e acesso dentro do Histórico, sem novo ícone no cabeçalho.
- [x] Identificação por ramal no telefone e janela flutuante para sessões autorizadas; não altera o destino da chamada.
- [x] Identificação automática para todas as estações sem PIN/login: consulta somente pelo número exato da chamada; lista completa e alterações continuam protegidas pelo PIN da supervisão.
- [x] Toque tradicional repetido e janela de atendimento com AA desligado; abertura, atender/recusar e fim verificados com eventos nativos simulados. Validação de som/janela reais aguarda Windows e Issabel.

## Pacote de correções e feedback
- [x] Encerrar plantão recusa novas chamadas imediatamente, confirma *78 quando necessário, aguarda desregistro SIP autenticado e mantém offline; próximo plantão remove com *79 somente o DND automático.
- [x] Identificação de morador por número exato em todas as estações, sem PIN; agenda completa e edições continuam protegidas.
- [x] Botão “!” translúcido no rodapé para melhoria/problema com operador, ramal e versão automáticos.
- [x] Aba Feedbacks no monitoramento com bolinha ao vivo, consulta por PIN e marcar como lido.
- [x] Painel do Operador sem Mural duplicado, mantendo último atendimento e recados.
- [x] Registros automáticos com mais de 24 horas deixam de virar cartões fantasmas; contatos reais/manuais são preservados e voltam ao BLF quando o registro antigo expira. Ramais descobertos pela nuvem também entram na inscrição BLF.
- Verificação: 116 testes do aplicativo e 17 testes do motor SIP/áudio passaram; tipos e build OK; telefone 260×440, formulário, aba/PIN e RPCs reais verificados no navegador. O comportamento com Issabel real e a janela .exe continuam na validação Windows acima.

## Pacote atual
- [x] Voz original da central em pausa/retorno com áudio separado e sem microfone; aguarda encerramento da gravação com limite de segurança. DND silencioso; comandos ocultos nos avisos, configurações e histórico; discagem manual e transferência para pausa/retorno bloqueadas. 174 testes do aplicativo e 19 do motor passaram; navegador verificou bloqueio e fluxo por motivo.
- [ ] Validar a gravação original no fone Windows conectado ao Issabel; não há dispositivo de áudio nem acesso à central neste ambiente.
- [x] Nome atual vinculado à nuvem em todos os cartões, preservando o apelido do posto.
- [x] Confirmar fechamento (inclusive Alt+F4) sem derrubar ligação por acidente.
- [x] Recuperar contador do mesmo operador/ramal em até 1 hora, exceto plantão encerrado explicitamente.
- [x] Dupla abordagem por motivo implementada com confirmação protegida: Água/Alimentação/Banheiro/Descanso/Intervalo e fechamento/encerramento; Atendimento somente DND e discagem permitida; pendência de pausa preservada em falhas e reabertura. 152 testes passaram e navegador com central simulada verificou configuração, pausa, retorno e discagem.
- [x] Igor confirmou teste real: *461 entra em pausa e *462 sai. Exigência de confirmação removida, ativo por padrão em todas as estações inclusive com preferência antiga desligada; Atendimento preservado sem pausa de fila. 153 testes passaram; navegador com central simulada confirmou *461/*78, *79/*462 e discagem em Atendimento; tipos OK.
- [ ] Validar entrada/saída do DND e entrega da fila Least Recent no Windows/Issabel real. DND não confirma despausa de agente pausado automaticamente; depende da equipe e da central real.

- Verificação v0.8.9: 136 testes aprovados, tipos OK, navegador com transporte simulado confirmou recuperação, X/Alt+F4, cancelar e nomes. RPCs reais verificados em transação desfeita (mesma identidade, expiração, contador monotônico e encerramento). Windows/Issabel real pendente.
