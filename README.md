# Scanner OBD2

App de diagnóstico automotivo para celular Android, usando um adaptador **ELM327 Bluetooth**.
Funciona com carros de qualquer marca que sigam o padrão OBD2 (no Brasil, carros fabricados a partir de 2010).

## O que faz
- Lê códigos de erro (armazenados, pendentes e permanentes), com descrição em português
- Apaga os códigos de erro (pede confirmação antes)
- Mostra dados em tempo real: rotação, velocidade, temperatura, bateria, borboleta e outros
- **Lê os módulos do carro** (ABS, airbag, câmbio, direção, painel, carroceria): mostra qual sensor está falhando e o tipo de falha (ex.: C0031-13 = sensor da roda dianteira esquerda, circuito aberto) e apaga os erros de cada módulo
- **Condições no momento do erro** (freeze frame): rotação, velocidade, temperatura, carga etc. quando o código foi gravado
- **Mais de 40 sensores ao vivo** (incluindo sondas lambda, etanol no tanque, pressão da flauta, lambda comandado), com **gráfico** ao tocar no mostrador e **gravação em planilha (CSV)**
- **Prontidão para inspeção**: mostra quais autotestes da central já terminaram
- **Teste de bateria e alternador**: repouso, partida e carga
- **Teste de atuadores** com travas de segurança: confere carro parado e motor ligado/desligado, tempo máximo, botão PARAR sempre visível e devolução do controle ao módulo. Inclui testes padrão OBD2 (modo 08), cadastro de testes (UDS 2F/31), exportar/importar, e **aprender com outro scanner** escutando a rede com um cabo divisor OBD
- **Relatório de diagnóstico** para salvar em PDF, imprimir ou compartilhar, com **histórico** salvo no aparelho
- Hodômetro, combustível, distância e tempo desde o apagamento dos códigos (quando o carro informa)
- Mostra informações do veículo: chassi (VIN), protocolo e tensão da bateria
- Modo demonstração, para testar sem carro

## Como usar
1. Pareie o ELM327 no Bluetooth do celular (senha 1234 ou 0000).
2. Abra o app no **Google Chrome para Android**.
3. Toque em **Conectar ao ELM327**.

Para instalar: abra o endereço do app no Chrome, toque em ⋮ e depois em **Adicionar à tela inicial** (ou **Instalar app**).

## Estrutura
- `index.html` – o app completo (gerado a partir de `src/`)
- `src/obd-core.js` – comunicação com o ELM327 e decodificação OBD2
- `src/ui.html` – interface
- `src/test.js` – testes (`node src/test.js`)
- `src/build.js` – gera o `index.html` (`node src/build.js`)

## Leitura de módulos
- Funciona em carros com rede CAN (em geral, de 2012 para cá), com os protocolos UDS e KWP2000.
- Perfis por marca: Volkswagen, Chevrolet, Ford, Hyundai/Kia, Toyota, Renault, Peugeot/Citroën e genérico. O app sugere a marca pelo chassi.
- Os endereços da Volkswagen são os mais documentados; os das outras marcas ainda precisam ser confirmados em carro real.
- Fiat e Jeep (endereços de 29 bits): por enquanto, motor e câmbio pelo perfil "Genérico 29 bits".
- Precisa de um adaptador de boa qualidade (vLinker, OBDLink). Muitos ELM327 clones não aceitam os comandos necessários.

## Teste de atuadores
- O app não traz códigos de atuadores de fábrica: cada montadora usa os seus, e um código errado pode acionar a peça errada. Os testes vêm do cadastro do usuário ou da captura de outro scanner.
- Só monta comandos de controle de saída (2F) e rotina (31). Não faz acesso de segurança, gravação de dados nem reprogramação.
- Peugeot/Citroën: use o Diagbox.
