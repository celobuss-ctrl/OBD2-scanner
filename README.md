# Scanner OBD2

App de diagnóstico automotivo para celular Android, usando um adaptador **ELM327 Bluetooth**.
Funciona com carros de qualquer marca que sigam o padrão OBD2 (no Brasil, carros fabricados a partir de 2010).

## O que faz
- Lê códigos de erro (armazenados, pendentes e permanentes), com descrição em português
- Apaga os códigos de erro (pede confirmação antes)
- Mostra dados em tempo real: rotação, velocidade, temperatura, bateria, borboleta e outros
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
