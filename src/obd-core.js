// ===== Núcleo OBD2 / ELM327 =====
// Funciona no navegador e no Node (para testes).

const OBD = (() => {
  const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

  const ERROS_ELM = ['NO DATA', 'UNABLE TO CONNECT', 'CAN ERROR', 'BUS ERROR', 'BUS BUSY',
    'FB ERROR', 'DATA ERROR', 'STOPPED', 'ERROR', '?', 'BUFFER FULL', 'LV RESET'];

  // Divide a resposta bruta do ELM em linhas úteis
  function linhas(raw) {
    return String(raw)
      .replace(/>/g, '')
      .split(/[\r\n]+/)
      .map(l => l.trim())
      .filter(l => l && !/^SEARCHING/i.test(l) && !/^BUS INIT/i.test(l));
  }

  function erroNaResposta(raw) {
    const ls = linhas(raw).map(l => l.toUpperCase());
    if (!ls.length) return 'SEM RESPOSTA';
    for (const l of ls) {
      for (const e of ERROS_ELM) {
        if (l === e || l.startsWith(e + ' ') || (e.length > 2 && l.includes(e))) return e;
      }
    }
    return null;
  }

  // Junta quadros CAN de várias partes ("014", "0: ...", "1: ...") e
  // devolve uma lista de respostas em hexadecimal, uma por resposta/ECU.
  function respostasHex(raw) {
    const out = [];
    let multi = null; // { tamanho, dados }
    const fechar = () => {
      if (multi) {
        out.push(multi.tamanho ? multi.dados.slice(0, multi.tamanho * 2) : multi.dados);
        multi = null;
      }
    };
    for (let l of linhas(raw)) {
      l = l.toUpperCase();
      if (/^[0-9A-F]{3}$/.test(l)) { fechar(); multi = { tamanho: parseInt(l, 16), dados: '' }; continue; }
      const m = l.match(/^([0-9A-F]):\s*(.*)$/);
      if (m) {
        if (!multi) multi = { tamanho: 0, dados: '' };
        multi.dados += m[2].replace(/[^0-9A-F]/g, '');
        continue;
      }
      fechar();
      const hex = l.replace(/[^0-9A-F]/g, '');
      if (hex && /^[0-9A-F\s]+$/.test(l)) out.push(hex);
    }
    fechar();
    return out;
  }

  // 2 bytes -> código tipo P0301
  function decodificarDTC(hex4) {
    const n = parseInt(hex4[0], 16);
    const letra = 'PCBU'[n >> 2];
    return letra + (n & 3) + hex4.slice(1, 4).toUpperCase();
  }

  // modoResp: '43' (armazenados), '47' (pendentes), '4A' (permanentes)
  function lerDTCs(raw, modoResp, ehCAN) {
    const codigos = new Set();
    for (const r of respostasHex(raw)) {
      const i = r.indexOf(modoResp);
      if (i !== 0) continue;
      let dados = r.slice(2);
      if (ehCAN && dados.length >= 2) {
        const qtd = parseInt(dados.slice(0, 2), 16);
        const resto = dados.slice(2);
        if (qtd * 4 <= resto.length) dados = resto.slice(0, qtd * 4);
      }
      for (let k = 0; k + 4 <= dados.length; k += 4) {
        const par = dados.slice(k, k + 4);
        if (par !== '0000') codigos.add(decodificarDTC(par));
      }
    }
    return [...codigos];
  }

  // ---- PIDs em tempo real (modo 01) ----
  const PIDS = {
    '04': { nome: 'Carga do motor', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '05': { nome: 'Temp. do motor', unid: '°C', f: b => b[0] - 40, max: 130 },
    '06': { nome: 'Ajuste combustível curto (B1)', unid: '%', f: b => (b[0] - 128) * 100 / 128, min: -30, max: 30 },
    '07': { nome: 'Ajuste combustível longo (B1)', unid: '%', f: b => (b[0] - 128) * 100 / 128, min: -30, max: 30 },
    '0B': { nome: 'Pressão do coletor', unid: 'kPa', f: b => b[0], max: 255 },
    '0C': { nome: 'Rotação', unid: 'rpm', f: b => (b[0] * 256 + b[1]) / 4, max: 7000 },
    '0D': { nome: 'Velocidade', unid: 'km/h', f: b => b[0], max: 220 },
    '0E': { nome: 'Avanço de ignição', unid: '°', f: b => b[0] / 2 - 64, min: -10, max: 60 },
    '0F': { nome: 'Temp. do ar admitido', unid: '°C', f: b => b[0] - 40, max: 80 },
    '10': { nome: 'Fluxo de ar (MAF)', unid: 'g/s', f: b => (b[0] * 256 + b[1]) / 100, max: 200 },
    '11': { nome: 'Borboleta (TPS)', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '1F': { nome: 'Tempo de motor ligado', unid: 's', f: b => b[0] * 256 + b[1], max: 3600 },
    '2F': { nome: 'Nível de combustível', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '33': { nome: 'Pressão atmosférica', unid: 'kPa', f: b => b[0], max: 110 },
    '42': { nome: 'Tensão do módulo', unid: 'V', f: b => (b[0] * 256 + b[1]) / 1000, min: 10, max: 16 },
    '46': { nome: 'Temp. ambiente', unid: '°C', f: b => b[0] - 40, max: 60 },
    '5C': { nome: 'Temp. do óleo', unid: '°C', f: b => b[0] - 40, max: 150 },
    '08': { nome: 'Ajuste combustível curto (B2)', unid: '%', f: b => (b[0] - 128) * 100 / 128, min: -30, max: 30 },
    '09': { nome: 'Ajuste combustível longo (B2)', unid: '%', f: b => (b[0] - 128) * 100 / 128, min: -30, max: 30 },
    '0A': { nome: 'Pressão de combustível', unid: 'kPa', f: b => b[0] * 3, max: 765 },
    '14': { nome: 'Sonda lambda B1S1', unid: 'V', f: b => b[0] / 200, max: 1.1 },
    '15': { nome: 'Sonda lambda B1S2', unid: 'V', f: b => b[0] / 200, max: 1.1 },
    '16': { nome: 'Sonda lambda B1S3', unid: 'V', f: b => b[0] / 200, max: 1.1 },
    '18': { nome: 'Sonda lambda B2S1', unid: 'V', f: b => b[0] / 200, max: 1.1 },
    '19': { nome: 'Sonda lambda B2S2', unid: 'V', f: b => b[0] / 200, max: 1.1 },
    '22': { nome: 'Pressão da flauta (relativa)', unid: 'kPa', f: b => (b[0] * 256 + b[1]) * 0.079, max: 5000 },
    '23': { nome: 'Pressão da flauta', unid: 'bar', f: b => (b[0] * 256 + b[1]) * 10 / 100, max: 2000 },
    '2C': { nome: 'EGR comandada', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '2E': { nome: 'Purga do canister', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '3C': { nome: 'Temp. do catalisador', unid: '°C', f: b => (b[0] * 256 + b[1]) / 10 - 40, max: 1000 },
    '43': { nome: 'Carga absoluta', unid: '%', f: b => (b[0] * 256 + b[1]) * 100 / 255, max: 100 },
    '44': { nome: 'Lambda comandado', unid: 'λ', f: b => (b[0] * 256 + b[1]) * 2 / 65536, min: 0.7, max: 1.3 },
    '45': { nome: 'Borboleta relativa', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '49': { nome: 'Pedal do acelerador', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '4C': { nome: 'Borboleta comandada', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '52': { nome: 'Etanol no tanque', unid: '%', f: b => b[0] * 100 / 255, max: 100 },
    '59': { nome: 'Pressão da flauta (absoluta)', unid: 'bar', f: b => (b[0] * 256 + b[1]) * 10 / 100, max: 2000 },
    '5E': { nome: 'Consumo instantâneo', unid: 'L/h', f: b => (b[0] * 256 + b[1]) / 20, max: 30 },
    // Informações (aparecem na aba Veículo, não nos mostradores)
    '21': { nome: 'Distância com a luz de injeção acesa', unid: 'km', f: WORD, info: true },
    '30': { nome: 'Aquecimentos desde o apagamento', unid: '', f: b => b[0], info: true },
    '31': { nome: 'Distância desde o apagamento dos códigos', unid: 'km', f: WORD, info: true },
    '4D': { nome: 'Tempo com a luz de injeção acesa', unid: 'min', f: WORD, info: true },
    '4E': { nome: 'Tempo desde o apagamento dos códigos', unid: 'min', f: WORD, info: true },
    'A6': { nome: 'Hodômetro', unid: 'km', f: b => ((b[0] * 16777216) + (b[1] << 16) + (b[2] << 8) + b[3]) / 10, info: true },
  };
  function WORD(b) { return b[0] * 256 + b[1]; }

  const COMBUSTIVEL = { 1: 'Gasolina', 2: 'Metanol', 3: 'Etanol', 4: 'Diesel', 5: 'GLP', 6: 'GNV', 7: 'Propano', 8: 'Elétrico',
    9: 'Bicombustível gasolina', 10: 'Bicombustível metanol', 11: 'Bicombustível etanol', 12: 'Bicombustível GLP', 13: 'Bicombustível GNV',
    16: 'Bicombustível elétrico', 17: 'Híbrido gasolina', 18: 'Híbrido etanol', 19: 'Híbrido diesel', 20: 'Híbrido elétrico' };
  function tipoCombustivel(raw) {
    const b = bytesDoPID(raw, '51');
    return b && b.length ? (COMBUSTIVEL[b[0]] || 'Código ' + b[0]) : null;
  }

  // ---- Freeze frame (modo 02): como estava o motor quando o erro foi gravado ----
  function bytesFreeze(raw, pid) {
    const alvo = '42' + pid.toUpperCase();
    for (const r of respostasHex(raw)) {
      if (r.startsWith(alvo) && r.length > alvo.length + 2) {
        const d = r.slice(alvo.length + 2);   // pula o nº do quadro
        const b = [];
        for (let i = 0; i + 2 <= d.length; i += 2) b.push(parseInt(d.slice(i, i + 2), 16));
        return b;
      }
    }
    return null;
  }
  function lerFreeze(raw, pid) {
    const def = PIDS[pid];
    const b = bytesFreeze(raw, pid);
    if (!def || !b || !b.length) return null;
    const v = def.f(b);
    return Number.isFinite(v) ? v : null;
  }
  function dtcDoFreeze(raw) {
    const b = bytesFreeze(raw, '02');
    if (!b || b.length < 2 || (b[0] === 0 && b[1] === 0)) return null;
    return decodificarDTC(b.map(x => x.toString(16).toUpperCase().padStart(2, '0')).join('').slice(0, 4));
  }
  const PIDS_FREEZE = ['0C', '0D', '05', '04', '11', '0B', '10', '0F', '06', '07', '0E', '42'];

  // ---- Prontidão (monitores usados na inspeção) – PID 01 ----
  const MON_GASOLINA = ['Catalisador', 'Catalisador aquecido', 'Sistema de evaporação (canister)', 'Ar secundário',
    'Gás do ar-condicionado', 'Sondas lambda', 'Aquecimento das sondas', 'EGR / comando variável'];
  const MON_DIESEL = ['Catalisador NMHC', 'Redução de NOx', null, 'Pressão do turbo', null, 'Sensor de gás de escape',
    'Filtro de partículas (DPF)', 'EGR / comando variável'];
  function prontidao(raw) {
    const b = bytesDoPID(raw, '01');
    if (!b || b.length < 4) return null;
    const [A, B, C, D] = b;
    const diesel = !!(B & 0x08);
    const lista = [];
    const cont = ['Falha de ignição (misfire)', 'Sistema de combustível', 'Componentes'];
    cont.forEach((nome, i) => { if (B & (1 << i)) lista.push({ nome, pronto: !(B & (1 << (i + 4))) }); });
    (diesel ? MON_DIESEL : MON_GASOLINA).forEach((nome, i) => {
      if (nome && (C & (1 << i))) lista.push({ nome, pronto: !(D & (1 << i)) });
    });
    return { luzAcesa: !!(A & 0x80), qtdCodigos: A & 0x7f, diesel, monitores: lista,
      pendentes: lista.filter(m => !m.pronto).length };
  }

  function bytesDoPID(raw, pid) {
    const alvo = '41' + pid.toUpperCase();
    for (const r of respostasHex(raw)) {
      if (r.startsWith(alvo)) {
        const d = r.slice(alvo.length);
        const b = [];
        for (let i = 0; i + 2 <= d.length; i += 2) b.push(parseInt(d.slice(i, i + 2), 16));
        return b;
      }
    }
    return null;
  }

  function lerPID(raw, pid) {
    const def = PIDS[pid];
    const b = bytesDoPID(raw, pid);
    if (!def || !b || !b.length) return null;
    const v = def.f(b);
    return Number.isFinite(v) ? v : null;
  }

  // 0100 / 0120 / 0140 -> PIDs suportados
  function pidsSuportados(raw, base) {
    const b = bytesDoPID(raw, base);
    const lista = [];
    if (!b || b.length < 4) return lista;
    const inicio = parseInt(base, 16);
    for (let i = 0; i < 32; i++) {
      if (b[i >> 3] & (0x80 >> (i & 7))) lista.push((inicio + i + 1).toString(16).toUpperCase().padStart(2, '0'));
    }
    return lista;
  }

  // 0101 -> luz de injeção e quantidade de códigos
  function statusMIL(raw) {
    const b = bytesDoPID(raw, '01');
    if (!b || !b.length) return null;
    return { luzAcesa: !!(b[0] & 0x80), qtdCodigos: b[0] & 0x7f };
  }

  // 0902 -> chassi (VIN)
  function lerVIN(raw) {
    let hex = '';
    for (const r of respostasHex(raw)) {
      if (!r.startsWith('4902')) continue;
      hex += r.slice(6); // tira 49 02 + nº do quadro/qtd
    }
    let txt = '';
    for (let i = 0; i + 2 <= hex.length; i += 2) {
      const c = parseInt(hex.slice(i, i + 2), 16);
      if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90)) txt += String.fromCharCode(c);
    }
    return txt.length >= 17 ? txt.slice(-17) : (txt || null);
  }

  // ---- Descrições dos códigos (genéricos SAE) ----
  const DESCRICOES = {
    P0010: 'Atuador do comando de válvulas (admissão) – circuito', P0011: 'Comando de válvulas (admissão) adiantado demais',
    P0016: 'Correlação virabrequim x comando de válvulas', P0030: 'Aquecedor da sonda lambda 1 – circuito',
    P0100: 'Sensor de fluxo de ar (MAF) – circuito', P0101: 'Sensor MAF – faixa/desempenho',
    P0102: 'Sensor MAF – sinal baixo', P0103: 'Sensor MAF – sinal alto',
    P0105: 'Sensor de pressão do coletor (MAP) – circuito', P0106: 'Sensor MAP – faixa/desempenho',
    P0107: 'Sensor MAP – sinal baixo', P0108: 'Sensor MAP – sinal alto',
    P0110: 'Sensor de temperatura do ar – circuito', P0112: 'Sensor de temperatura do ar – sinal baixo',
    P0113: 'Sensor de temperatura do ar – sinal alto', P0115: 'Sensor de temperatura do motor – circuito',
    P0116: 'Sensor de temperatura do motor – faixa/desempenho', P0117: 'Sensor de temperatura do motor – sinal baixo',
    P0118: 'Sensor de temperatura do motor – sinal alto', P0120: 'Sensor de posição da borboleta (TPS) – circuito',
    P0121: 'Sensor TPS – faixa/desempenho', P0122: 'Sensor TPS – sinal baixo', P0123: 'Sensor TPS – sinal alto',
    P0125: 'Motor demora a atingir temperatura para controle de combustível', P0128: 'Termostato – motor abaixo da temperatura ideal',
    P0130: 'Sonda lambda 1 (antes do catalisador) – circuito', P0131: 'Sonda lambda 1 – tensão baixa',
    P0132: 'Sonda lambda 1 – tensão alta', P0133: 'Sonda lambda 1 – resposta lenta', P0134: 'Sonda lambda 1 – sem atividade',
    P0135: 'Aquecedor da sonda lambda 1 – circuito', P0136: 'Sonda lambda 2 (depois do catalisador) – circuito',
    P0137: 'Sonda lambda 2 – tensão baixa', P0138: 'Sonda lambda 2 – tensão alta', P0141: 'Aquecedor da sonda lambda 2 – circuito',
    P0170: 'Ajuste de combustível – banco 1', P0171: 'Mistura pobre (banco 1)', P0172: 'Mistura rica (banco 1)',
    P0174: 'Mistura pobre (banco 2)', P0175: 'Mistura rica (banco 2)',
    P0181: 'Sensor de temperatura do combustível – faixa', P0190: 'Sensor de pressão da linha de combustível – circuito',
    P0201: 'Injetor do cilindro 1 – circuito', P0202: 'Injetor do cilindro 2 – circuito', P0203: 'Injetor do cilindro 3 – circuito',
    P0204: 'Injetor do cilindro 4 – circuito', P0230: 'Bomba de combustível – circuito primário',
    P0234: 'Turbo – sobrepressão', P0299: 'Turbo – pressão baixa',
    P0300: 'Falha de ignição aleatória/múltiplos cilindros', P0301: 'Falha de ignição – cilindro 1',
    P0302: 'Falha de ignição – cilindro 2', P0303: 'Falha de ignição – cilindro 3', P0304: 'Falha de ignição – cilindro 4',
    P0305: 'Falha de ignição – cilindro 5', P0306: 'Falha de ignição – cilindro 6',
    P0325: 'Sensor de detonação 1 – circuito', P0327: 'Sensor de detonação 1 – sinal baixo', P0328: 'Sensor de detonação 1 – sinal alto',
    P0335: 'Sensor de rotação (virabrequim) – circuito', P0336: 'Sensor de rotação – faixa/desempenho',
    P0340: 'Sensor de fase (comando) – circuito', P0341: 'Sensor de fase – faixa/desempenho',
    P0351: 'Bobina de ignição A – circuito', P0352: 'Bobina de ignição B – circuito',
    P0353: 'Bobina de ignição C – circuito', P0354: 'Bobina de ignição D – circuito',
    P0400: 'Recirculação de gases (EGR) – fluxo', P0401: 'EGR – fluxo insuficiente', P0402: 'EGR – fluxo excessivo',
    P0420: 'Eficiência do catalisador abaixo do limite (banco 1)', P0430: 'Eficiência do catalisador abaixo do limite (banco 2)',
    P0440: 'Sistema de evaporação (canister) – falha', P0441: 'Canister – fluxo de purga incorreto',
    P0442: 'Canister – vazamento pequeno', P0443: 'Válvula de purga do canister – circuito',
    P0455: 'Canister – vazamento grande', P0456: 'Canister – vazamento muito pequeno',
    P0480: 'Ventoinha de arrefecimento 1 – circuito', P0500: 'Sensor de velocidade do veículo – falha',
    P0505: 'Controle de marcha lenta – falha', P0506: 'Marcha lenta abaixo do esperado', P0507: 'Marcha lenta acima do esperado',
    P0520: 'Sensor de pressão do óleo – circuito', P0530: 'Sensor de pressão do ar-condicionado – circuito',
    P0560: 'Tensão do sistema (bateria)', P0562: 'Tensão do sistema baixa', P0563: 'Tensão do sistema alta',
    P0600: 'Comunicação serial da central', P0601: 'Central do motor – erro de memória (checksum)',
    P0603: 'Central do motor – memória KAM', P0604: 'Central do motor – erro de memória RAM', P0605: 'Central do motor – erro de memória ROM',
    P0606: 'Central do motor – falha do processador', P0627: 'Bomba de combustível – circuito de controle',
    P0641: 'Tensão de referência do sensor A', P0650: 'Luz de injeção (MIL) – circuito',
    P0700: 'Câmbio – falha no sistema (veja a central do câmbio)', P0705: 'Sensor de posição da alavanca do câmbio – circuito',
    P0715: 'Sensor de rotação de entrada do câmbio', P0720: 'Sensor de rotação de saída do câmbio',
    P0730: 'Relação de marcha incorreta', P0740: 'Embreagem do conversor de torque – circuito',
    P2096: 'Mistura pobre depois do catalisador (banco 1)', P2097: 'Mistura rica depois do catalisador (banco 1)',
    P2101: 'Motor da borboleta – faixa/desempenho', P2135: 'Correlação dos sensores do pedal/borboleta',
    P2138: 'Correlação dos sensores do pedal do acelerador', P2187: 'Mistura pobre em marcha lenta (banco 1)',
    P2188: 'Mistura rica em marcha lenta (banco 1)',
    U0001: 'Rede CAN de alta velocidade – falha de comunicação', U0073: 'Rede de comunicação – barramento desligado',
    U0100: 'Sem comunicação com a central do motor', U0101: 'Sem comunicação com a central do câmbio',
    U0121: 'Sem comunicação com o módulo do ABS', U0140: 'Sem comunicação com a central da carroceria (BCM)',
    U0155: 'Sem comunicação com o painel de instrumentos',
    // ---- Mais códigos genéricos ----
    P0012: 'Comando de válvulas (admissão) atrasado demais', P0013: 'Atuador do comando de válvulas (escape) – circuito',
    P0014: 'Comando de válvulas (escape) adiantado demais', P0017: 'Correlação virabrequim x comando (sensor B)',
    P0018: 'Correlação virabrequim x comando (banco 2, sensor A)', P0019: 'Correlação virabrequim x comando (banco 2, sensor B)',
    P0020: 'Atuador do comando de admissão (banco 2) – circuito', P0021: 'Comando de admissão adiantado demais (banco 2)',
    P0022: 'Comando de admissão atrasado demais (banco 2)', P0068: 'Correlação entre MAP/MAF e posição da borboleta',
    P0087: 'Pressão de combustível baixa demais (linha/flauta)', P0088: 'Pressão de combustível alta demais (linha/flauta)',
    P0089: 'Regulador de pressão de combustível – desempenho', P0093: 'Vazamento grande no sistema de combustível',
    P0097: 'Sensor de temperatura do ar 2 – sinal baixo', P0098: 'Sensor de temperatura do ar 2 – sinal alto',
    P0111: 'Sensor de temperatura do ar – faixa/desempenho', P0127: 'Temperatura do ar admitido alta demais',
    P0129: 'Pressão atmosférica baixa demais', P0139: 'Sonda lambda 2 – resposta lenta', P0140: 'Sonda lambda 2 – sem atividade',
    P0148: 'Erro na entrega de combustível', P0150: 'Sonda lambda banco 2 sensor 1 – circuito',
    P0151: 'Sonda lambda banco 2 sensor 1 – tensão baixa', P0152: 'Sonda lambda banco 2 sensor 1 – tensão alta',
    P0153: 'Sonda lambda banco 2 sensor 1 – resposta lenta', P0154: 'Sonda lambda banco 2 sensor 1 – sem atividade',
    P0155: 'Aquecedor da sonda banco 2 sensor 1 – circuito', P0161: 'Aquecedor da sonda banco 2 sensor 2 – circuito',
    P0182: 'Sensor de temperatura do combustível – sinal baixo', P0183: 'Sensor de temperatura do combustível – sinal alto',
    P0191: 'Sensor de pressão da flauta – faixa/desempenho', P0192: 'Sensor de pressão da flauta – sinal baixo',
    P0193: 'Sensor de pressão da flauta – sinal alto', P0217: 'Superaquecimento do motor',
    P0219: 'Rotação do motor acima do limite', P0220: 'Sensor de posição da borboleta B – circuito',
    P0222: 'Sensor de posição da borboleta B – sinal baixo', P0223: 'Sensor de posição da borboleta B – sinal alto',
    P0236: 'Sensor de pressão do turbo – faixa/desempenho', P0237: 'Sensor de pressão do turbo – sinal baixo',
    P0238: 'Sensor de pressão do turbo – sinal alto', P0243: 'Válvula wastegate do turbo – circuito',
    P0261: 'Injetor do cilindro 1 – circuito baixo', P0262: 'Injetor do cilindro 1 – circuito alto',
    P0264: 'Injetor do cilindro 2 – circuito baixo', P0265: 'Injetor do cilindro 2 – circuito alto',
    P0267: 'Injetor do cilindro 3 – circuito baixo', P0268: 'Injetor do cilindro 3 – circuito alto',
    P0270: 'Injetor do cilindro 4 – circuito baixo', P0271: 'Injetor do cilindro 4 – circuito alto',
    P0307: 'Falha de ignição – cilindro 7', P0308: 'Falha de ignição – cilindro 8',
    P0315: 'Variação do sensor de rotação não aprendida', P0322: 'Sinal de rotação para a ignição – sem sinal',
    P0330: 'Sensor de detonação 2 – circuito', P0365: 'Sensor de fase B – circuito', P0366: 'Sensor de fase B – faixa/desempenho',
    P0380: 'Vela aquecedora (diesel) – circuito', P0403: 'Válvula EGR – circuito de controle',
    P0404: 'Válvula EGR – faixa/desempenho', P0405: 'Sensor da EGR – sinal baixo', P0406: 'Sensor da EGR – sinal alto',
    P0410: 'Sistema de ar secundário – falha', P0421: 'Eficiência do catalisador de aquecimento abaixo do limite',
    P0446: 'Válvula de respiro do canister – circuito', P0449: 'Válvula de respiro do canister – circuito elétrico',
    P0451: 'Sensor de pressão do canister – faixa', P0452: 'Sensor de pressão do canister – sinal baixo',
    P0453: 'Sensor de pressão do canister – sinal alto', P0457: 'Vazamento no canister (tampa do tanque solta ou aberta)',
    P0461: 'Sensor de nível de combustível – faixa', P0462: 'Sensor de nível de combustível – sinal baixo',
    P0463: 'Sensor de nível de combustível – sinal alto', P0471: 'Sensor de pressão do escapamento – faixa',
    P0481: 'Ventoinha de arrefecimento 2 – circuito', P0501: 'Sensor de velocidade do veículo – faixa/desempenho',
    P0502: 'Sensor de velocidade do veículo – sinal baixo', P0503: 'Sensor de velocidade do veículo – sinal irregular/alto',
    P0504: 'Interruptor do pedal de freio – correlação A/B', P0508: 'Válvula de marcha lenta – sinal baixo',
    P0509: 'Válvula de marcha lenta – sinal alto', P0511: 'Válvula de marcha lenta – circuito',
    P0513: 'Chave do imobilizador inválida', P0532: 'Sensor de pressão do ar-condicionado – sinal baixo',
    P0533: 'Sensor de pressão do ar-condicionado – sinal alto', P0551: 'Sensor de pressão da direção hidráulica – faixa',
    P0571: 'Interruptor do pedal de freio A – circuito', P0602: 'Central do motor – erro de programação',
    P0607: 'Central do motor – desempenho', P0615: 'Relé do motor de partida – circuito',
    P0620: 'Alternador – circuito de controle', P0622: 'Alternador – circuito de campo (terminal F)',
    P0638: 'Corpo de borboleta – faixa/desempenho do atuador', P0642: 'Tensão de referência dos sensores A – baixa',
    P0643: 'Tensão de referência dos sensores A – alta', P0645: 'Relé da embreagem do ar-condicionado – circuito',
    P0651: 'Tensão de referência dos sensores B – circuito aberto', P0685: 'Relé de alimentação da central – circuito aberto',
    P0691: 'Ventoinha 1 – circuito baixo', P0692: 'Ventoinha 1 – circuito alto', P0703: 'Interruptor do pedal de freio B – circuito',
    P0706: 'Sensor de posição da alavanca do câmbio – faixa/desempenho', P0710: 'Sensor de temperatura do óleo do câmbio – circuito',
    P0711: 'Sensor de temperatura do óleo do câmbio – faixa', P0712: 'Sensor de temperatura do óleo do câmbio – sinal baixo',
    P0713: 'Sensor de temperatura do óleo do câmbio – sinal alto', P0717: 'Sensor de rotação de entrada do câmbio – sem sinal',
    P0722: 'Sensor de rotação de saída do câmbio – sem sinal', P0731: 'Relação da 1ª marcha incorreta',
    P0732: 'Relação da 2ª marcha incorreta', P0733: 'Relação da 3ª marcha incorreta', P0734: 'Relação da 4ª marcha incorreta',
    P0741: 'Embreagem do conversor de torque – desempenho ou travada desligada', P0750: 'Solenoide de troca de marcha A – circuito',
    P0755: 'Solenoide de troca de marcha B – circuito', P0760: 'Solenoide de troca de marcha C – circuito',
    P0765: 'Solenoide de troca de marcha D – circuito', P0841: 'Sensor de pressão do óleo do câmbio – faixa/desempenho',
    P0868: 'Pressão do óleo do câmbio baixa', P0A80: 'Substituir a bateria do sistema híbrido',
    P2002: 'Eficiência do filtro de partículas (DPF) abaixo do limite', P2004: 'Coletor de admissão variável travado aberto',
    P2100: 'Motor da borboleta – circuito aberto', P2102: 'Motor da borboleta – circuito baixo', P2103: 'Motor da borboleta – circuito alto',
    P2111: 'Borboleta travada aberta', P2112: 'Borboleta travada fechada', P2119: 'Corpo de borboleta – faixa/desempenho',
    P2122: 'Sensor do pedal do acelerador D – sinal baixo', P2123: 'Sensor do pedal do acelerador D – sinal alto',
    P2127: 'Sensor do pedal do acelerador E – sinal baixo', P2128: 'Sensor do pedal do acelerador E – sinal alto',
    P2177: 'Mistura pobre fora da marcha lenta (banco 1)', P2178: 'Mistura rica fora da marcha lenta (banco 1)',
    P2195: 'Sonda lambda 1 travada em pobre', P2196: 'Sonda lambda 1 travada em rico',
    P2228: 'Sensor de pressão atmosférica – sinal baixo', P2229: 'Sensor de pressão atmosférica – sinal alto',
    P2263: 'Turbo – desempenho do sistema de pressão', P2270: 'Sonda lambda 2 travada em pobre', P2271: 'Sonda lambda 2 travada em rico',
    P2279: 'Entrada falsa de ar na admissão', P242F: 'Filtro de partículas (DPF) obstruído por cinzas',
    P2453: 'Sensor de pressão diferencial do DPF – faixa/desempenho', P2463: 'Filtro de partículas (DPF) obstruído por fuligem',
    U0102: 'Sem comunicação com o módulo da tração 4x4', U0122: 'Sem comunicação com o controle de estabilidade',
    U0151: 'Sem comunicação com o módulo do airbag', U0164: 'Sem comunicação com o ar-condicionado',
    U0401: 'Dados inválidos recebidos da central do motor', U0415: 'Dados inválidos recebidos do módulo do ABS',
  };

  const FAMILIAS = {
    P00: 'Medição de ar e combustível / emissões auxiliares', P01: 'Medição de ar e combustível',
    P02: 'Medição de combustível (injetores)', P03: 'Ignição ou falha de combustão',
    P04: 'Controle de emissões', P05: 'Velocidade, marcha lenta e entradas auxiliares',
    P06: 'Central do motor e saídas auxiliares', P07: 'Câmbio', P08: 'Câmbio', P09: 'Câmbio',
    P0A: 'Sistema híbrido', P2: 'Motor / emissões (genérico)', P3: 'Motor (genérico/fabricante)',
  };

  function descricao(cod) {
    if (DESCRICOES[cod]) return DESCRICOES[cod];
    const tipo = { P: 'Motor/câmbio', C: 'Chassi (freios, suspensão, direção)', B: 'Carroceria (airbag, conforto)', U: 'Rede de comunicação' }[cod[0]];
    const doFabricante = cod[0] === 'P' ? cod[1] === '1' : (cod[1] === '1' || cod[1] === '2');
    if (doFabricante) return `${tipo} – código específico do fabricante`;
    const fam = FAMILIAS[cod.slice(0, 3)] || FAMILIAS[cod.slice(0, 2)];
    return fam ? `${fam} – sem descrição detalhada` : `${tipo} – sem descrição detalhada`;
  }

  // ===== Módulos (ABS, airbag, câmbio, carroceria…) =====

  // Códigos de chassi (C) e carroceria (B) mais comuns
  Object.assign(DESCRICOES, {
    C0031: 'Sensor de velocidade da roda dianteira esquerda', C0034: 'Sensor de velocidade da roda dianteira direita',
    C0037: 'Sensor de velocidade da roda traseira esquerda', C003A: 'Sensor de velocidade da roda traseira direita',
    C0035: 'Sensor de velocidade da roda dianteira esquerda (padrão GM e outros)',
    C0040: 'Sensor de velocidade da roda dianteira direita (padrão GM e outros)',
    C0045: 'Sensor de velocidade da roda traseira esquerda (padrão GM e outros)',
    C0050: 'Sensor de velocidade da roda traseira direita (padrão GM e outros)',
    C0110: 'Motor da bomba do ABS – circuito', C0121: 'Relé das válvulas do ABS – circuito',
    C0131: 'Sensor de pressão do freio – circuito', C0196: 'Sensor de giro (yaw rate) – circuito',
    C0200: 'Sensor de velocidade da roda dianteira direita (padrão Chrysler e outros)',
    C0455: 'Sensor de torque da direção – circuito', C0460: 'Sensor de ângulo da direção – circuito',
    C0710: 'Sensor de ângulo da direção – sinal',
    B0001: 'Airbag do motorista – acionamento estágio 1', B0002: 'Airbag do motorista – acionamento estágio 2',
    B0010: 'Airbag do passageiro – acionamento estágio 1', B0011: 'Airbag do passageiro – acionamento estágio 2',
    B0020: 'Airbag lateral esquerdo – acionamento', B0028: 'Airbag lateral direito – acionamento',
    B0050: 'Sensor do cinto do motorista', B0052: 'Sensor do cinto do passageiro',
    B0081: 'Sensor de ocupação do banco do passageiro', B1000: 'Central eletrônica – falha interna (fabricante)',
  });
  Object.assign(FAMILIAS, {
    C00: 'Freios / ABS (sensores de roda e válvulas)', C01: 'Freios / ABS / controle de estabilidade',
    C02: 'Freios / ABS', C04: 'Direção', C05: 'Direção / suspensão', C07: 'Direção / estabilidade',
    B00: 'Airbag e cintos de segurança', B01: 'Carroceria – conforto e iluminação', B02: 'Carroceria',
    U00: 'Rede de comunicação', U01: 'Comunicação com outros módulos', U02: 'Comunicação com outros módulos',
    U03: 'Software / configuração dos módulos', U04: 'Dados inválidos recebidos de outro módulo',
  });

  // Terceiro byte do código UDS: o tipo de falha (SAE J2012 / ISO 14229)
  const TIPO_FALHA = {
    '00': 'sem detalhe', '01': 'falha elétrica', '02': 'falha no sinal', '04': 'falha interna do sistema',
    '05': 'falha de programação', '07': 'falha mecânica', '08': 'falha de mensagem/sinal na rede',
    '11': 'curto com o terra (negativo)', '12': 'curto com o positivo (bateria)', '13': 'circuito aberto (fio rompido ou conector solto)',
    '14': 'curto com o terra ou circuito aberto', '15': 'curto com o positivo ou circuito aberto',
    '16': 'tensão abaixo do limite', '17': 'tensão acima do limite', '19': 'corrente acima do limite',
    '1C': 'tensão fora da faixa', '1D': 'corrente fora da faixa', '1E': 'resistência fora da faixa',
    '21': 'sinal abaixo do mínimo', '22': 'sinal acima do máximo', '23': 'sinal travado em baixo', '24': 'sinal travado em alto',
    '26': 'sinal varia devagar demais', '27': 'sinal varia rápido demais', '28': 'sinal com desvio (calibração do zero)',
    '29': 'sinal inválido', '2F': 'sinal irregular (falhando)', '31': 'sem sinal', '36': 'frequência baixa demais',
    '37': 'frequência alta demais', '38': 'frequência incorreta', '41': 'erro de checksum', '42': 'erro de memória',
    '44': 'erro de memória de dados', '45': 'erro de memória de programa', '46': 'erro de memória de calibração',
    '47': 'falha no watchdog', '48': 'erro de supervisão do software', '49': 'falha eletrônica interna',
    '4B': 'temperatura alta demais', '51': 'não programado', '54': 'calibração ausente', '55': 'não configurado',
    '56': 'configuração inválida', '62': 'sinais não batem entre si', '64': 'sinal não plausível',
    '71': 'atuador travado', '72': 'atuador travado aberto', '73': 'atuador travado fechado', '74': 'atuador patinando',
    '75': 'parada de emergência', '77': 'posição comandada não alcançada', '7B': 'nível de fluido baixo',
    '81': 'mensagem inválida recebida', '82': 'contador de mensagem incorreto', '83': 'checksum da mensagem incorreto',
    '86': 'sinal inválido recebido', '87': 'mensagem ausente (módulo não responde na rede)', '88': 'rede desligada (bus off)',
    '92': 'desempenho ou resposta incorreta', '93': 'sem operação', '94': 'operação inesperada', '96': 'falha interna do componente',
    '97': 'operação do componente obstruída ou bloqueada', '98': 'temperatura acima do limite',
  };
  function tipoFalha(ftb) { return ftb ? (TIPO_FALHA[ftb.toUpperCase()] || null) : null; }

  const NRC = {
    '10': 'recusado', '11': 'função não suportada', '12': 'sub-função não suportada', '13': 'tamanho de mensagem incorreto',
    '22': 'condições não atendidas', '31': 'parâmetro fora da faixa', '33': 'acesso de segurança negado',
    '7E': 'não suportado nesta sessão', '7F': 'não suportado nesta sessão',
  };

  // Procura resposta negativa "7F <serviço> <código>" (ignora o 78 = "aguarde")
  function respostaNegativa(raw, servico) {
    for (const r of respostasHex(raw)) {
      if (r.startsWith('7F' + servico) && r.length >= 6) {
        const nrc = r.slice(4, 6);
        if (nrc !== '78') return { nrc, texto: NRC[nrc] || 'erro ' + nrc };
      }
    }
    return null;
  }

  function classificarStatus(st) {
    if (st & 0x01) return 'ativo';
    if (st & 0x08) return 'memorizado';
    if (st & 0x04) return 'pendente';
    return 'histórico';
  }

  // UDS 0x19 02 -> 59 02 <máscara> [DTC alto, DTC meio, tipo de falha, status]...
  function lerDTCsUDS(raw) {
    const out = [];
    for (const r of respostasHex(raw)) {
      if (!r.startsWith('5902')) continue;
      const d = r.slice(6);
      for (let k = 0; k + 8 <= d.length; k += 8) {
        const bloco = d.slice(k, k + 8);
        const st = parseInt(bloco.slice(6, 8), 16);
        if (bloco.slice(0, 6) === '000000' || !(st & 0x8F)) continue;
        const codigo = decodificarDTC(bloco.slice(0, 4));
        const ftb = bloco.slice(4, 6);
        if (out.some(o => o.codigo === codigo && o.ftb === ftb)) continue;
        out.push({ codigo, ftb, status: st, situacao: classificarStatus(st), luz: !!(st & 0x80) });
      }
    }
    return out;
  }

  // KWP2000 0x18 (carros mais antigos) -> 58 <qtd> [DTC alto, DTC baixo, status]...
  function lerDTCsKWP(raw) {
    const out = [];
    for (const r of respostasHex(raw)) {
      if (!r.startsWith('58')) continue;
      const d = r.slice(4);
      for (let k = 0; k + 6 <= d.length; k += 6) {
        const bloco = d.slice(k, k + 6);
        if (bloco.slice(0, 4) === '0000') continue;
        const st = parseInt(bloco.slice(4, 6), 16);
        const codigo = decodificarDTC(bloco.slice(0, 4));
        if (out.some(o => o.codigo === codigo)) continue;
        // no KWP, o bit 6 indica falha presente agora
        out.push({ codigo, ftb: null, status: st, situacao: (st & 0x40) ? 'ativo' : 'memorizado', luz: !!(st & 0x80) });
      }
    }
    return out;
  }

  // Endereços das centrais (CAN 11 bits): pedido -> resposta.
  // "confirmar": endereços conhecidos, mas ainda não testados por nós em carro real.
  const M = (nome, tx, rx) => ({ nome, tx, rx });
  const MARCAS = {
    generico: { nome: 'Genérico (qualquer marca)', modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E1', '7E9'), M('Módulo 7E2', '7E2', '7EA'), M('Módulo 7E3', '7E3', '7EB'),
      M('Módulo 7E4', '7E4', '7EC'), M('Módulo 7E5', '7E5', '7ED'), M('Módulo 7E6', '7E6', '7EE'), M('Módulo 7E7', '7E7', '7EF')] },
    generico29: { nome: 'Genérico 29 bits (Fiat, Jeep e outros)', so29: true, modulos: [
      M('Motor', '18DA10F1', '18DAF110'), M('Câmbio', '18DA18F1', '18DAF118'), M('Módulo 11', '18DA11F1', '18DAF111'),
      M('Módulo 19', '18DA19F1', '18DAF119')] },
    vw: { nome: 'Volkswagen / Audi / Seat / Skoda', modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E1', '7E9'), M('ABS / ESP', '713', '77D'), M('Airbag', '715', '77F'),
      M('Direção elétrica', '712', '77C'), M('Painel', '714', '77E'), M('Carroceria (BCM)', '70E', '778'), M('Gateway', '710', '77A')] },
    gm: { nome: 'Chevrolet / GM', confirmar: true, modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E2', '7EA'), M('ABS (EBCM)', '243', '643'), M('Airbag (SDM)', '247', '647'),
      M('Carroceria (BCM)', '241', '641'), M('Painel', '24C', '64C')] },
    ford: { nome: 'Ford', confirmar: true, modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E1', '7E9'), M('ABS', '760', '768'), M('Airbag', '737', '73F'),
      M('Direção elétrica', '730', '738'), M('Painel', '720', '728'), M('Carroceria (BCM)', '726', '72E')] },
    hyundai: { nome: 'Hyundai / Kia', confirmar: true, modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E1', '7E9'), M('ABS / ESC', '7D1', '7D9'), M('Airbag', '7D2', '7DA'),
      M('Direção elétrica', '7D4', '7DC'), M('Painel', '7C6', '7CE'), M('Carroceria (BCM)', '7A0', '7A8')] },
    toyota: { nome: 'Toyota', confirmar: true, modulos: [
      M('Motor', '7E0', '7E8'), M('Câmbio', '7E1', '7E9'), M('ABS / VSC', '7B0', '7B8'), M('Airbag', '780', '788'),
      M('Direção elétrica', '7A1', '7A9'), M('Painel', '7C0', '7C8')] },
    renault: { nome: 'Renault / Nissan (Renault)', confirmar: true, modulos: [
      M('Motor', '7E0', '7E8'), M('ABS', '740', '760'), M('Airbag', '752', '772'), M('Direção elétrica', '742', '762'),
      M('Painel', '743', '763'), M('Carroceria (UCH)', '745', '765')] },
    psa: { nome: 'Peugeot / Citroën / DS', confirmar: true, modulos: [
      M('Motor', '6A8', '688'), M('Câmbio automático', '6A9', '689'), M('ABS / ESP', '6AD', '68D'), M('Airbag', '772', '672'),
      M('Direção elétrica', '6B5', '695'), M('Painel', '75F', '65F'), M('BSI (carroceria)', '752', '652')] },
  };

  // Sugere a marca pelas 3 primeiras letras do chassi
  const WMI = {
    '9BW': 'vw', WVW: 'vw', WV1: 'vw', WV2: 'vw', '8AW': 'vw', '3VW': 'vw', WAU: 'vw', VSS: 'vw', TMB: 'vw',
    '9BG': 'gm', '8AG': 'gm', '1G1': 'gm', KL1: 'gm', '9BF': 'ford', '8AF': 'ford', '1FA': 'ford', WF0: 'ford',
    '9BH': 'hyundai', KMH: 'hyundai', KNA: 'hyundai', '95P': 'hyundai', '9BR': 'toyota', JTD: 'toyota', JTM: 'toyota', JTN: 'toyota',
    '93Y': 'renault', VF1: 'renault', '8A1': 'renault', '935': 'psa', '936': 'psa', VF3: 'psa', VF7: 'psa', VR3: 'psa', VR7: 'psa', '8AD': 'psa',
  };
  function marcaPorVIN(vin) {
    if (!vin || vin.length < 3) return null;
    const w = vin.slice(0, 3).toUpperCase();
    return WMI[w] || WMI[w.slice(0, 2)] || null;
  }

  // ===== Testes de atuadores =====
  const HEX = /^[0-9A-F]*$/;
  function limparHex(t) { return String(t || '').toUpperCase().replace(/[^0-9A-F]/g, ''); }

  // Confere um teste cadastrado. Só monta comandos 2F (controle de saída) e 31 (rotina).
  function validarTeste(t) {
    const erros = [];
    if (!t.nome || !t.nome.trim()) erros.push('Dê um nome ao teste.');
    const tx = limparHex(t.modulo && t.modulo.tx), rx = limparHex(t.modulo && t.modulo.rx);
    if (!((tx.length === 3 && rx.length === 3) || (tx.length === 8 && rx.length === 8))) erros.push('Endereço do módulo inválido (3 ou 8 dígitos hexadecimais, pedido e resposta).');
    if (!['io', 'rotina'].includes(t.tipo)) erros.push('Tipo de teste inválido.');
    if (limparHex(t.id).length !== 4) erros.push('O identificador (DID/RID) deve ter 4 dígitos hexadecimais, ex.: F1A0.');
    const lig = limparHex(t.ligar);
    if (lig.length % 2) erros.push('Os bytes de acionamento devem ter número par de dígitos.');
    if (lig.length > 16) erros.push('Bytes de acionamento longos demais (máximo 8 bytes).');
    if (t.tipo === 'io' && (lig.length < 2 || !['01', '02', '03'].includes(lig.slice(0, 2))))
      erros.push('Para controle de saída, os bytes começam com 03 (ajuste temporário), 02 (congelar) ou 01 (padrão). Ex.: 03 01.');
    const d = Number(t.duracao);
    if (!(d >= 1 && d <= 30)) erros.push('Duração entre 1 e 30 segundos.');
    if (!['parado', 'motor_desligado', 'motor_ligado'].includes(t.condicao)) erros.push('Condição inválida.');
    return erros;
  }

  // Comandos de ligar e desligar de um teste
  function comandosTeste(t) {
    const id = limparHex(t.id), lig = limparHex(t.ligar);
    if (t.tipo === 'io') return { ligar: '2F' + id + lig, ok: '6F' + id, desligar: '2F' + id + '00', okDesl: '6F' + id };
    return { ligar: '3101' + id + lig, ok: '7101' + id, desligar: '3102' + id, okDesl: '7102' + id };
  }

  // Explica a recusa de um módulo num teste de atuador
  const NRC_TESTE = {
    '11': 'este módulo não aceita testes por este método',
    '12': 'tipo de acionamento não aceito por este módulo',
    '13': 'bytes de acionamento com tamanho errado para este teste',
    '22': 'condições não atendidas (motor ligado/desligado, velocidade, temperatura…)',
    '24': 'sequência errada: o módulo esperava outro passo antes',
    '31': 'este código de teste não existe neste módulo (ou os valores estão fora da faixa)',
    '33': 'o módulo exige acesso de segurança, que o app não faz por segurança',
    '7E': 'teste não permitido nesta sessão', '7F': 'teste não permitido nesta sessão',
  };
  function explicarRecusa(raw, servico) {
    const neg = respostaNegativa(raw, servico);
    if (neg) return NRC_TESTE[neg.nrc] || neg.texto;
    const e = erroNaResposta(raw);
    return e === 'NO DATA' ? 'o módulo não respondeu (endereço errado ou módulo ausente)' : (e || 'resposta inesperada');
  }

  // ---- Monitor da rede: decodifica os quadros que outro scanner envia ----
  const SERVICOS = {
    '10': 'Abrir sessão', '11': 'Reiniciar módulo', '14': 'Apagar erros', '19': 'Ler erros', '22': 'Ler dado', '27': 'Acesso de segurança',
    '28': 'Controle de comunicação', '2E': 'Gravar dado', '2F': 'Teste de atuador (controle de saída)', '31': 'Rotina',
    '3E': 'Manter conexão', '85': 'Controle de gravação de erros',
  };
  function decodificarQuadro(linha) {
    const p = String(linha).trim().toUpperCase().split(/\s+/);
    if (p.length < 3 || !/^([0-9A-F]{3}|[0-9A-F]{8})$/.test(p[0]) || !p.slice(1).every(b => /^[0-9A-F]{2}$/.test(b))) return null;
    const id = p[0], b = p.slice(1);
    const pci = parseInt(b[0], 16) >> 4;
    let dados;
    if (pci === 0) dados = b.slice(1, 1 + (parseInt(b[0], 16) & 0x0F));
    else if (pci === 1) dados = b.slice(2);   // primeiro quadro de uma mensagem longa
    else return { id, tipo: 'continuacao', bytes: b };
    if (!dados.length) return null;
    const sid = dados[0], q = { id, bytes: b, dados: dados.join(''), sid };
    const pos = parseInt(sid, 16);
    if (pos >= 0x50 && pos <= 0xBF && pos !== 0x7F) { q.resposta = true; q.servico = (pos - 0x40).toString(16).toUpperCase().padStart(2, '0'); }
    else if (sid === '7F') { q.resposta = true; q.negativa = true; q.servico = dados[1]; q.nrc = dados[2]; }
    else q.servico = sid;
    q.nome = SERVICOS[q.servico] || 'Serviço ' + q.servico;
    if (!q.resposta && q.servico === '2F' && dados.length >= 4) {
      q.teste = { tipo: 'io', id: dados[1] + dados[2], ligar: dados.slice(3).join(''), desligar: dados[3] === '00' };
    }
    if (!q.resposta && q.servico === '31' && dados.length >= 4) {
      q.teste = { tipo: 'rotina', sub: dados[1], id: dados[2] + dados[3], ligar: dados.slice(4).join(''), desligar: dados[1] !== '01' };
    }
    return q;
  }

  return { SPP_UUID, linhas, erroNaResposta, respostasHex, decodificarDTC, lerDTCs, PIDS, lerPID,
    pidsSuportados, statusMIL, lerVIN, descricao, tipoCombustivel, lerFreeze, dtcDoFreeze, PIDS_FREEZE, prontidao, tipoFalha, respostaNegativa, lerDTCsUDS, lerDTCsKWP,
    MARCAS, marcaPorVIN, limparHex, validarTeste, comandosTeste, explicarRecusa, decodificarQuadro };
})();

// ===== Driver do ELM327 =====
class ELM327 {
  constructor(transporte, log) {
    this.t = transporte;
    this.log = log || (() => {});
    this.buffer = '';
    this.espera = null;
    this.fila = Promise.resolve();
    this.ehCAN = true;
    this.monitor = null;
    this.t.aoReceber(txt => {
      if (this.monitor) { this.receberMonitor(txt); return; }
      this.buffer += txt;
      if (this.buffer.includes('>') && this.espera) {
        const resp = this.buffer;
        this.buffer = '';
        const e = this.espera; this.espera = null;
        clearTimeout(e.timer);
        e.resolve(resp);
      }
    });
  }

  // Envia um comando e espera o prompt ">"
  comando(cmd, timeoutMs = 4000) {
    const exec = () => new Promise((resolve, reject) => {
      this.buffer = '';
      const timer = setTimeout(() => {
        this.espera = null;
        const parcial = this.buffer; this.buffer = '';
        this.log('⏱ ' + cmd + ' sem resposta');
        parcial ? resolve(parcial) : reject(new Error('Tempo esgotado: ' + cmd));
      }, timeoutMs);
      this.espera = { resolve: r => { this.log('→ ' + cmd + '\n← ' + OBD.linhas(r).join(' | ')); resolve(r); }, timer };
      this.t.enviar(cmd + '\r').catch(err => { clearTimeout(timer); this.espera = null; reject(err); });
    });
    const p = this.fila.then(exec, exec);
    this.fila = p.catch(() => {});
    return p;
  }

  async iniciar() {
    await this.comando('ATZ', 6000).catch(() => {});
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await this.comando(c);
    const versao = OBD.linhas(await this.comando('ATI')).join(' ');
    // Primeira consulta: o ELM procura o protocolo do carro (pode demorar)
    const r = await this.comando('0100', 15000);
    const erro = OBD.erroNaResposta(r);
    if (erro) throw new Error('O carro não respondeu (' + erro + '). Confira se a ignição está ligada.');
    const dpn = OBD.linhas(await this.comando('ATDPN')).join('');
    const num = parseInt(dpn.replace(/^A/i, '').slice(-1), 16);
    this.ehCAN = num >= 6 && num <= 9;
    this.eh29 = num === 7 || num === 9;
    const protocolo = OBD.linhas(await this.comando('ATDP')).join(' ').replace(/^AUTO,\s*/i, '');
    return { versao, protocolo, ehCAN: this.ehCAN, suportados0100: r };
  }

  // ---- Conversa com uma central específica (só em carros com rede CAN) ----
  async ajustar(cmd) {
    const r = await this.comando(cmd);
    if (OBD.erroNaResposta(r) === '?') {
      const e = new Error('Este adaptador não aceita o comando ' + cmd + '. Para ler outros módulos, use um ELM327 de melhor qualidade (vLinker, OBDLink).');
      e.adaptador = true;
      throw e;
    }
  }

  async mirar(mod) {
    if (this.alvo === mod.tx) return;
    const cab = mod.tx.length === 8 ? ['ATCP' + mod.tx.slice(0, 2), 'ATSH' + mod.tx.slice(2)] : ['ATSH' + mod.tx];
    for (const c of ['ATH0', 'ATCAF1', ...cab, 'ATCRA' + mod.rx, 'ATFCSH' + mod.tx, 'ATFCSD300000', 'ATFCSM1', 'ATSTFF']) {
      await this.ajustar(c);
    }
    this.alvo = mod.tx;
  }

  // Volta ao modo OBD2 normal (motor, pelo endereço geral 7DF)
  async voltarOBD() {
    if (!this.alvo) return;
    const cab = this.eh29 ? ['ATCP18', 'ATSHDB33F1'] : ['ATSH7DF'];
    for (const c of ['ATCRA', 'ATFCSM0', ...cab, 'ATST32']) await this.comando(c).catch(() => {});
    this.alvo = null;
  }

  // Lê os códigos de uma central. Devolve { responde, codigos, protocolo, erro }
  async lerModulo(mod) {
    await this.mirar(mod);
    let r = await this.comando('1902FF', 8000);
    if (OBD.lerDTCsUDS(r).length || OBD.respostasHex(r).some(h => h.startsWith('5902'))) {
      return { responde: true, protocolo: 'UDS', codigos: OBD.lerDTCsUDS(r) };
    }
    const neg = OBD.respostaNegativa(r, '19');
    if (neg && neg.nrc === '31') {   // alguns módulos não aceitam a máscara FF
      r = await this.comando('19020D', 8000);
      if (OBD.respostasHex(r).some(h => h.startsWith('5902'))) return { responde: true, protocolo: 'UDS', codigos: OBD.lerDTCsUDS(r) };
    }
    if (!neg || neg.nrc === '11' || neg.nrc === '7F') {
      // tenta o protocolo antigo (KWP2000)
      const k = await this.comando('1802FF00', 8000);
      if (OBD.respostasHex(k).some(h => h.startsWith('58'))) return { responde: true, protocolo: 'KWP2000', codigos: OBD.lerDTCsKWP(k) };
      if (!neg && OBD.respostaNegativa(k, '18')) return { responde: true, protocolo: 'KWP2000', codigos: [], erro: OBD.respostaNegativa(k, '18').texto };
    }
    if (neg) return { responde: true, protocolo: 'UDS', codigos: [], erro: neg.texto };
    return { responde: false, codigos: [] };
  }

  // ---- Testes de atuadores ----
  async sessaoEstendida() {
    const r = await this.comando('1003', 4000);
    return OBD.respostasHex(r).some(h => h.startsWith('5003'));
  }
  async acionar(mod, cmds) {
    await this.mirar(mod);
    await this.sessaoEstendida();
    const r = await this.comando(cmds.ligar, 6000);
    if (OBD.respostasHex(r).some(h => h.startsWith(cmds.ok))) return { ok: true };
    return { ok: false, motivo: OBD.explicarRecusa(r, cmds.ligar.slice(0, 2)) };
  }
  async manter() { await this.comando('3E00', 3000).catch(() => {}); }
  // Desliga: devolve o controle à central e volta para a sessão normal (que também encerra os testes)
  async desacionar(mod, cmds) {
    await this.mirar(mod).catch(() => {});
    let ok = false;
    for (let i = 0; i < 2 && !ok; i++) {
      const r = await this.comando(cmds.desligar, 4000).catch(() => '');
      ok = OBD.respostasHex(r).some(h => h.startsWith(cmds.okDesl));
    }
    await this.comando('1001', 4000).catch(() => {});
    return ok;
  }

  // Modo 08 (padrão OBD2): testes que a própria central executa
  async testesModo08() {
    const r = await this.comando('0800', 4000).catch(() => '');
    const h = OBD.respostasHex(r).find(x => x.startsWith('4800'));
    if (!h || h.length < 12) return [];
    const bits = parseInt(h.slice(4, 12), 16), out = [];
    for (let i = 1; i <= 32; i++) if (bits & (1 << (32 - i))) out.push(i.toString(16).toUpperCase().padStart(2, '0'));
    return out.filter(t => t !== '20');
  }
  async executarModo08(tid) {
    const r = await this.comando('08' + tid + '0000000000', 6000);
    return OBD.respostasHex(r).some(h => h.startsWith('48' + tid));
  }

  // ---- Monitor da rede: escuta o que outro scanner conversa com os módulos ----
  receberMonitor(txt) {
    const m = this.monitor;
    m.resto += txt;
    const fim = m.resto.includes('>');
    const partes = m.resto.split(/[\r\n]+/);
    m.resto = fim ? '' : partes.pop();
    for (const l of partes) {
      const linha = l.replace('>', '').trim();
      if (!linha) continue;
      if (/BUFFER FULL/i.test(linha)) m.cheio = true;
      else if (!/STOPPED|^OK$|^\?$/i.test(linha)) m.aoQuadro(linha);
    }
    if (fim) { this.monitor = null; m.fim(m.cheio); }
  }
  async monitorar(aoQuadro, aoTerminar) {
    await this.voltarOBD();
    const filtro = this.eh29 ? ['ATCF18DA0000', 'ATCM1FFF0000'] : ['ATCF600', 'ATCM600'];
    for (const c of ['ATH1', 'ATS1', 'ATCAF0', ...filtro]) await this.ajustar(c);
    this.alvo = 'monitor';
    await this.fila;
    this.monitor = { resto: '', cheio: false, aoQuadro, fim: cheio => { this.restaurarMonitor(); aoTerminar && aoTerminar(cheio); } };
    await this.t.enviar('ATMA\r');
  }
  async pararMonitor() {
    if (!this.monitor) return;
    const m = this.monitor, antes = m.fim;
    await new Promise(res => {
      const timer = setTimeout(() => { if (this.monitor === m) { this.monitor = null; antes(m.cheio); } res(); }, 2500);
      m.fim = cheio => { clearTimeout(timer); antes(cheio); res(); };
      this.t.enviar('\r').catch(() => {});
    });
    await this.restaurando;
  }
  restaurarMonitor() {
    const filtro = this.eh29 ? ['ATCF00000000', 'ATCM00000000'] : ['ATCF000', 'ATCM000'];
    this.restaurando = (async () => {
      for (const c of [...filtro, 'ATCAF1', 'ATS0', 'ATH0']) await this.comando(c).catch(() => {});
      this.alvo = 'monitor';
      await this.voltarOBD();
    })();
  }

  // Apaga os códigos de uma central. Devolve true se ela confirmou.
  async apagarModulo(mod, protocolo) {
    await this.mirar(mod);
    const ok = r => OBD.respostasHex(r).some(h => h.startsWith('54'));
    if (protocolo === 'KWP2000') return ok(await this.comando('14FF00', 8000));
    let r = await this.comando('14FFFFFF', 8000);
    if (ok(r)) return true;
    const neg = OBD.respostaNegativa(r, '14');
    if (neg && ['22', '7E', '7F'].includes(neg.nrc)) {   // precisa de sessão estendida
      await this.comando('1003', 4000);
      r = await this.comando('14FFFFFF', 8000);
      await this.comando('1001', 4000).catch(() => {});
      return ok(r);
    }
    return false;
  }
}

// ===== Simulador (modo demonstração) =====
class ELMSimulado {
  constructor() {
    this.cb = null;
    this.codigos = ['0301', '0171'];   // P0301, P0171
    this.pendentes = ['0420'];         // P0420
    this.ignicao = Date.now();
    this.tx = '7DF';
    // Outras centrais (perfil Volkswagen): bytes do DTC + tipo de falha + status
    this.modulos = {
      '713': ['40311309', '403A2908'],   // ABS: roda diant. esq. circuito aberto (ativo); traseira dir. sinal inválido (memorizado)
      '715': [],                         // Airbag sem erros
      '714': ['C1218708'],               // Painel: sem comunicação com o ABS (memorizado)
      '7E1': [],                         // Câmbio sem erros
    };
  }
  aoReceber(cb) { this.cb = cb; }
  async enviar(txt) {
    if (this.monitorando) {   // qualquer caractere interrompe o monitor
      clearInterval(this.monitorando); this.monitorando = null;
      setTimeout(() => this.cb && this.cb('STOPPED\r\r>'), 30);
      return;
    }
    const cmd = txt.trim().toUpperCase().replace(/\s/g, '');
    if (cmd === 'ATMA') { this.iniciarMonitor(); return; }
    const r = this.responder(cmd);
    setTimeout(() => this.cb && this.cb(r + '\r\r>'), 40 + Math.random() * 60);
  }
  // Monta a máscara de PIDs suportados a partir da lista que o simulador sabe responder
  mascara(base) {
    const sup = ['01', '02', '04', '05', '06', '07', '0B', '0C', '0D', '0E', '0F', '10', '11', '14', '15', '1F', '20',
      '21', '2F', '30', '31', '33', '40', '42', '44', '46', '49', '4E', '51', '52', '60', '80', 'A0', 'A6'].map(p => parseInt(p, 16));
    let bits = 0;
    for (let i = 1; i <= 32; i++) if (sup.includes(base + i)) bits |= (1 << (32 - i));
    return (bits >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }
  hx(n, bytes = 1) { return Math.max(0, Math.round(n)).toString(16).toUpperCase().padStart(bytes * 2, '0').slice(-bytes * 2); }
  responder(c) {
    const t = (Date.now() - this.ignicao) / 1000;
    const rpm = 850 + 1800 * Math.max(0, Math.sin(t / 4)) + Math.random() * 40;
    const vel = Math.max(0, 60 * Math.sin(t / 4));
    if (c === 'ATZ') return '\r\rELM327 v1.5';
    if (c === 'ATI') return 'ELM327 v1.5';
    if (c === 'ATRV') return (12.3 + (rpm > 900 ? 1.9 : 0) + Math.random() * 0.1).toFixed(1) + 'V';
    if (c === 'ATDPN') return 'A6';
    if (c === 'ATDP') return 'AUTO, ISO 15765-4 (CAN 11/500)';
    if (c.startsWith('ATSH')) { this.tx = c.slice(4); return 'OK'; }
    if (!c.startsWith('AT') && this.tx !== '7DF') return this.responderModulo(c);
    if (c.startsWith('AT')) return 'OK';
    if (['0100', '0120', '0140', '0160', '0180', '01A0'].includes(c)) return '41' + c.slice(2) + this.mascara(parseInt(c.slice(2), 16));
    // Freeze frame: foto do motor quando o P0301 foi gravado
    if (c.startsWith('02') && c.length === 6) {
      if (!this.codigos.length) return 'NO DATA';
      const fz = { '02': '0301', '0C': this.hx(2350 * 4, 2), '0D': this.hx(48), '05': this.hx(88 + 40), '04': this.hx(62 * 2.55),
        '11': this.hx(22 * 2.55), '0B': this.hx(64), '0F': this.hx(31 + 40), '06': this.hx(128 + 9), '07': this.hx(128 + 5),
        '42': this.hx(13900, 2) }[c.slice(2, 4)];
      return fz ? '42' + c.slice(2, 4) + '00' + fz : 'NO DATA';
    }
    if (c === '0101') return '4101' + this.hx((this.codigos.length ? 0x80 : 0) | this.codigos.length) + '076504';
    if (c === '03') return '43' + this.hx(this.codigos.length) + this.codigos.join('');
    if (c === '07') return '47' + this.hx(this.pendentes.length) + this.pendentes.join('');
    if (c === '0A') return '4A00';
    if (c === '04') { this.codigos = []; this.pendentes = []; return '44'; }
    if (c === '0800') return '480080000000';   // suporta o teste 01 (vedação do canister)
    if (c.startsWith('0801')) return '4801';
    if (c === '0902') return '014\r0:490201394257\r1:5A5A5A35355A31\r2:4D303132333435';
    const pid = c.slice(2);
    const v = {
      '04': this.hx(rpm / 30), '05': this.hx(Math.min(90, 40 + t) + 40), '06': this.hx(128 + Math.random() * 6),
      '07': this.hx(131), '0B': this.hx(30 + rpm / 60), '0C': this.hx(rpm * 4, 2), '0D': this.hx(vel),
      '0E': this.hx((12 + Math.random() * 4 + 64) * 2), '0F': this.hx(32 + 40), '10': this.hx(250 + rpm / 2, 2),
      '11': this.hx(15 + rpm / 40), '1F': this.hx(t, 2), '2F': this.hx(0.62 * 255), '33': this.hx(93),
      '42': this.hx(14100 + Math.random() * 150, 2), '46': this.hx(27 + 40),
      '14': this.hx((0.1 + 0.8 * (Math.sin(t * 3) + 1) / 2) * 200) + '80', '15': this.hx(0.68 * 200) + 'FF',
      '44': this.hx(32768 * (1 + (Math.random() - 0.5) * 0.04), 2), '49': this.hx(8 + rpm / 60),
      '52': this.hx(27 * 2.55), '51': this.hx(11), '21': this.hx(this.codigos.length ? 132 : 0, 2), '30': this.hx(14),
      '31': this.hx(1840, 2), '4E': this.hx(5320, 2), 'A6': this.hx(873452, 4),
    }[pid];
    if (c.startsWith('01') && v) return '41' + pid + v;
    return 'NO DATA';
  }
  // Simula outro scanner fazendo um teste de atuador (endereços e códigos FICTÍCIOS)
  iniciarMonitor() {
    const seq = [
      '7E0 02 10 03 55 55 55 55 55', '7E8 06 50 03 00 32 01 F4 AA',
      '7E0 05 2F F0 10 03 01 55 55', '7E8 05 6F F0 10 03 01 AA AA',
      '7E0 02 3E 00 55 55 55 55 55', '7E8 02 7E 00 AA AA AA AA AA',
      '7E0 04 2F F0 10 00 55 55 55', '7E8 04 6F F0 10 00 AA AA AA',
      '713 05 31 01 02 03 05 55 55', '77D 04 71 01 02 03 AA AA AA',
      '713 04 31 02 02 03 55 55 55', '77D 04 71 02 02 03 AA AA AA',
      '7E0 02 10 01 55 55 55 55 55', '7E8 06 50 01 00 32 01 F4 AA',
    ];
    let i = 0;
    this.monitorando = setInterval(() => { this.cb && this.cb(seq[i++ % seq.length] + '\r'); }, 120);
  }
  // Resposta de uma central específica (UDS), com quadros múltiplos como o ELM mostra
  responderModulo(c) {
    const motor = this.tx === '7E0';
    if (!motor && !(this.tx in this.modulos)) return 'NO DATA';
    if (c === '1003' || c === '1001') return '50' + c.slice(2) + '003201F4';
    if (c === '3E00') return '7E00';
    if (c.startsWith('2F')) {
      if (!motor || c.slice(2, 6) !== 'F010') return '7F2F31';
      return '6F' + c.slice(2);
    }
    if (c.startsWith('3101') || c.startsWith('3102')) {
      if (this.tx !== '713' || c.slice(4, 8) !== '0203') return '7F3131';
      return '71' + c.slice(2, 8);
    }
    if (c.startsWith('14')) {
      if (motor) { this.codigos = []; this.pendentes = []; } else this.modulos[this.tx] = [];
      return '54';
    }
    if (c.startsWith('1902')) {
      const dtcs = motor ? this.codigos.map(x => x + '0009').concat(this.pendentes.map(x => x + '0004')) : this.modulos[this.tx];
      const hex = '5902FF' + dtcs.join('');
      if (hex.length <= 14) return hex;
      const n = hex.length / 2;
      let out = n.toString(16).toUpperCase().padStart(3, '0') + '\r0:' + hex.slice(0, 12);
      for (let i = 12, f = 1; i < hex.length; i += 14, f++) out += '\r' + (f % 16).toString(16).toUpperCase() + ':' + hex.slice(i, i + 14);
      return out;
    }
    return '7F' + c.slice(0, 2) + '11';
  }
}

// ===== Transporte Bluetooth (Web Serial) =====
class TransporteSerial {
  constructor(porta) { this.porta = porta; this.cb = null; this.ativo = true; }
  aoReceber(cb) { this.cb = cb; }
  async abrir() {
    await this.porta.open({ baudRate: 38400 });
    this.escritor = this.porta.writable.getWriter();
    this.ler();
  }
  async ler() {
    const dec = new TextDecoder();
    while (this.ativo && this.porta.readable) {
      this.leitor = this.porta.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.leitor.read();
          if (done) break;
          if (value && this.cb) this.cb(dec.decode(value, { stream: true }));
        }
      } catch (e) { /* erro de leitura: tenta de novo enquanto ativo */ }
      finally { this.leitor.releaseLock(); }
    }
  }
  async enviar(txt) { await this.escritor.write(new TextEncoder().encode(txt)); }
  async fechar() {
    this.ativo = false;
    try { await this.leitor?.cancel(); } catch (e) {}
    try { this.escritor?.releaseLock(); } catch (e) {}
    try { await this.porta.close(); } catch (e) {}
  }
}

if (typeof module !== 'undefined') module.exports = { OBD, ELM327, ELMSimulado };
