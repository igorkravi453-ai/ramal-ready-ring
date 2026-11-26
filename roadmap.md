# Ajustes do Softphone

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
- [ ] Validar no .exe com o Issabel real e movimentação da janela nativa do Windows (bloqueado: Windows e rede interna do Igor indisponíveis neste ambiente).
