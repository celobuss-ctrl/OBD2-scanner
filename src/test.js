const assert = require('assert');
const { OBD, ELM327, ELMSimulado } = require('./obd-core.js');

// DTC decoding
assert.strictEqual(OBD.decodificarDTC('0301'), 'P0301');
assert.strictEqual(OBD.decodificarDTC('4123'), 'C0123');
assert.strictEqual(OBD.decodificarDTC('8001'), 'B0001');
assert.strictEqual(OBD.decodificarDTC('C100'), 'U0100');
assert.strictEqual(OBD.decodificarDTC('1234'), 'P1234');

// Non-CAN mode 03 (2 lines, padded with zeros)
assert.deepStrictEqual(OBD.lerDTCs('43 01 33 00 00 00 00\r43 02 04 01 71 00 00\r\r>', '43', false), ['P0133', 'P0204', 'P0171']);
// CAN single frame with count
assert.deepStrictEqual(OBD.lerDTCs('43020301 0171\r\r>', '43', true), ['P0301', 'P0171']);
// CAN no codes
assert.deepStrictEqual(OBD.lerDTCs('4300\r\r>', '43', true), []);
// CAN multi-frame
assert.deepStrictEqual(OBD.lerDTCs('00A\r0: 43 04 01 33 02 04\r1: 03 01 01 71 00 00 00\r\r>', '43', true), ['P0133', 'P0204', 'P0301', 'P0171']);
// Two ECUs answering
assert.deepStrictEqual(OBD.lerDTCs('43010301\r4300\r\r>', '43', true), ['P0301']);
// NO DATA
assert.deepStrictEqual(OBD.lerDTCs('SEARCHING...\rNO DATA\r\r>', '43', true), []);
assert.strictEqual(OBD.erroNaResposta('SEARCHING...\rUNABLE TO CONNECT\r>'), 'UNABLE TO CONNECT');
assert.strictEqual(OBD.erroNaResposta('41 00 BE 3F A8 13\r>'), null);

// PIDs
assert.strictEqual(OBD.lerPID('41 0C 1A F8\r>', '0C'), 1726);
assert.strictEqual(OBD.lerPID('41 05 7B\r>', '05'), 83);
assert.strictEqual(OBD.lerPID('410D32\r>', '0D'), 50);
assert.strictEqual(OBD.lerPID('NO DATA\r>', '0D'), null);
assert.deepStrictEqual(OBD.pidsSuportados('41 00 BE 3F A8 13\r>', '00').slice(0, 6), ['01', '03', '04', '05', '06', '07']);
assert.deepStrictEqual(OBD.statusMIL('41 01 83 07 65 04\r>'), { luzAcesa: true, qtdCodigos: 3 });

// VIN non-CAN and CAN
const vinK = '49 02 01 00 00 00 31\r49 02 02 44 34 47 50\r49 02 03 30 30 52 35\r49 02 04 35 42 31 32\r49 02 05 33 34 35 36\r>';
assert.strictEqual(OBD.lerVIN(vinK), '1D4GP00R55B123456');
assert.strictEqual(OBD.lerVIN('014\r0:490201394257\r1:5A5A5A35355A31\r2:4D303132333435\r>'), '9BWZZZ55Z1M012345');

// Descriptions
assert.ok(OBD.descricao('P0301').includes('cilindro 1'));
assert.ok(OBD.descricao('P1234').includes('fabricante'));
assert.ok(OBD.descricao('C0399').includes('Chassi'));

// UDS (módulos)
const abs = OBD.lerDTCsUDS('00B\r0:5902FF403113\r1:09403A2908\r\r>');
assert.deepStrictEqual(abs.map(d => d.codigo + '-' + d.ftb + ' ' + d.situacao), ['C0031-13 ativo', 'C003A-29 memorizado']);
assert.ok(OBD.descricao('C0031').includes('dianteira esquerda'));
assert.ok(OBD.tipoFalha('13').includes('aberto'));
assert.deepStrictEqual(OBD.lerDTCsUDS('5902FF\r>'), []);
assert.deepStrictEqual(OBD.lerDTCsUDS('7F1978\r5902FF03010009\r>').map(d => d.codigo), ['P0301']);
assert.strictEqual(OBD.respostaNegativa('7F1978\r7F1931\r>', '19').nrc, '31');
assert.strictEqual(OBD.respostaNegativa('7F1978\r>', '19'), null);
assert.deepStrictEqual(OBD.lerDTCsKWP('58025035E0C12100\r>').map(d => d.codigo + ' ' + d.situacao), ['C1035 ativo', 'U0121 memorizado']);
assert.strictEqual(OBD.marcaPorVIN('9BWZZZ55Z1M012345'), 'vw');
assert.strictEqual(OBD.marcaPorVIN('9362ABCD'), 'psa');
assert.strictEqual(OBD.marcaPorVIN('XXX'), null);
for (const [k, m] of Object.entries(OBD.MARCAS)) for (const mod of m.modulos) assert.ok(/^([0-9A-F]{3}|[0-9A-F]{8})$/.test(mod.tx) && mod.tx.length === mod.rx.length, k);

// Full flow against the simulator
(async () => {
  const log = [];
  const elm = new ELM327(new ELMSimulado(), l => log.push(l));
  const info = await elm.iniciar();
  assert.strictEqual(info.ehCAN, true);
  assert.ok(info.protocolo.includes('15765'));
  const sup = [...OBD.pidsSuportados(info.suportados0100, '00'), ...OBD.pidsSuportados(await elm.comando('0120'), '20'), ...OBD.pidsSuportados(await elm.comando('0140'), '40')];
  assert.ok(sup.includes('0C') && sup.includes('2F') && sup.includes('42'), sup.join());
  assert.deepStrictEqual(OBD.lerDTCs(await elm.comando('03'), '43', true), ['P0301', 'P0171']);
  assert.deepStrictEqual(OBD.lerDTCs(await elm.comando('07'), '47', true), ['P0420']);
  assert.deepStrictEqual(OBD.statusMIL(await elm.comando('0101')), { luzAcesa: true, qtdCodigos: 2 });
  await elm.comando('04');
  assert.deepStrictEqual(OBD.lerDTCs(await elm.comando('03'), '43', true), []);
  const rpm = OBD.lerPID(await elm.comando('010C'), '0C');
  assert.ok(rpm > 500 && rpm < 4000, rpm);
  assert.strictEqual(OBD.lerVIN(await elm.comando('0902')), '9BWZZZ55Z1M012345');
  // Parallel calls are queued, not mixed up
  const [a, b] = await Promise.all([elm.comando('010D'), elm.comando('0105')]);
  assert.ok(a.startsWith('410D') && b.startsWith('4105'));
  // Varredura de módulos (perfil VW do simulador)
  const mods = Object.fromEntries(OBD.MARCAS.vw.modulos.map(m => [m.nome, m]));
  const rAbs = await elm.lerModulo(mods['ABS / ESP']);
  assert.strictEqual(rAbs.responde, true);
  assert.deepStrictEqual(rAbs.codigos.map(d => d.codigo), ['C0031', 'C003A']);
  assert.deepStrictEqual((await elm.lerModulo(mods['Airbag'])).codigos, []);
  assert.strictEqual((await elm.lerModulo(mods['Gateway'])).responde, false);
  assert.deepStrictEqual((await elm.lerModulo(mods['Painel'])).codigos.map(d => d.codigo + '-' + d.ftb), ['U0121-87']);
  assert.strictEqual(await elm.apagarModulo(mods['ABS / ESP'], 'UDS'), true);
  assert.deepStrictEqual((await elm.lerModulo(mods['ABS / ESP'])).codigos, []);
  await elm.voltarOBD();
  const rpm2 = OBD.lerPID(await elm.comando('010C'), '0C');
  assert.ok(rpm2 > 500, 'OBD volta a funcionar depois da varredura');
  console.log('TODOS OS TESTES PASSARAM');
})().catch(e => { console.error(e); process.exit(1); });

// Novas leituras: prontidão, freeze frame, sensores extras
{
  const pr = OBD.prontidao('41 01 83 07 65 04\r>');
  assert.strictEqual(pr.diesel, false);
  const nomes = pr.monitores.map(m => m.nome + (m.pronto ? '' : '*'));
  assert.deepStrictEqual(nomes, ['Falha de ignição (misfire)', 'Sistema de combustível', 'Componentes', 'Catalisador',
    'Sistema de evaporação (canister)*', 'Sondas lambda', 'Aquecimento das sondas']);
  assert.strictEqual(pr.pendentes, 1);
  assert.strictEqual(OBD.prontidao('41 01 00 0F 00 00\r>').diesel, true);
  assert.strictEqual(OBD.lerFreeze('42 0C 00 24 B8\r>', '0C'), 2350);
  assert.strictEqual(OBD.dtcDoFreeze('42 02 00 03 01\r>'), 'P0301');
  assert.strictEqual(OBD.dtcDoFreeze('42 02 00 00 00\r>'), null);
  assert.strictEqual(OBD.lerPID('41 A6 00 0D 53 EC\r>', 'A6'), 87345.2);
  assert.strictEqual(OBD.lerPID('41 52 45\r>', '52'), 0x45 * 100 / 255);
  assert.strictEqual(OBD.tipoCombustivel('41 51 0B\r>'), 'Bicombustível etanol');
}

// Testes de atuadores
{
  const t = { nome: 'Ventoinha', modulo: { tx: '7E0', rx: '7E8' }, tipo: 'io', id: 'f0 10', ligar: '03 01', duracao: 5, condicao: 'motor_ligado' };
  assert.deepStrictEqual(OBD.validarTeste(t), []);
  assert.deepStrictEqual(OBD.comandosTeste(t), { ligar: '2FF0100301', ok: '6FF010', desligar: '2FF01000', okDesl: '6FF010' });
  assert.ok(OBD.validarTeste({ ...t, ligar: '0401' }).length, 'controle 04 não é aceito');
  assert.ok(OBD.validarTeste({ ...t, duracao: 60 }).length);
  assert.ok(OBD.validarTeste({ ...t, modulo: { tx: '7E0', rx: '18DAF110' } }).length);
  const r = { ...t, tipo: 'rotina', id: '0203', ligar: '05' };
  assert.deepStrictEqual(OBD.validarTeste(r), []);
  assert.deepStrictEqual(OBD.comandosTeste(r), { ligar: '3101020305', ok: '71010203', desligar: '31020203', okDesl: '71020203' });
  assert.ok(OBD.explicarRecusa('7F2F33\r>', '2F').includes('segurança'));
  assert.ok(OBD.explicarRecusa('NO DATA\r>', '2F').includes('não respondeu'));
  const q = OBD.decodificarQuadro('7E0 05 2F F0 10 03 01 55 55');
  assert.deepStrictEqual([q.id, q.servico, q.teste.id, q.teste.ligar, q.teste.desligar], ['7E0', '2F', 'F010', '0301', false]);
  assert.strictEqual(OBD.decodificarQuadro('7E0 04 2F F0 10 00 55 55 55').teste.desligar, true);
  const resp = OBD.decodificarQuadro('7E8 05 6F F0 10 03 01 AA AA');
  assert.strictEqual(resp.resposta, true); assert.strictEqual(resp.servico, '2F');
  const rot = OBD.decodificarQuadro('713 05 31 01 02 03 05 55 55');
  assert.deepStrictEqual([rot.teste.tipo, rot.teste.id, rot.teste.ligar], ['rotina', '0203', '05']);
  assert.strictEqual(OBD.decodificarQuadro('7E8 03 7F 2F 33 AA AA AA').nrc, '33');
  assert.strictEqual(OBD.decodificarQuadro('lixo'), null);
}
// Atuadores e monitor contra o simulador
(async () => {
  const sim = new ELMSimulado(), e = new ELM327(sim);
  await e.iniciar();
  const t = { modulo: { tx: '7E0', rx: '7E8' }, tipo: 'io', id: 'F010', ligar: '0301' };
  const c = OBD.comandosTeste(t);
  assert.deepStrictEqual(await e.acionar(t.modulo, c), { ok: true });
  await e.manter();
  assert.strictEqual(await e.desacionar(t.modulo, c), true);
  const ruim = await e.acionar(t.modulo, OBD.comandosTeste({ ...t, id: '1234' }));
  assert.strictEqual(ruim.ok, false); assert.ok(ruim.motivo.includes('não existe'));
  await e.voltarOBD();
  assert.deepStrictEqual(await e.testesModo08(), ['01']);
  assert.strictEqual(await e.executarModo08('01'), true);
  const quadros = [];
  let terminou = null;
  await e.monitorar(l => quadros.push(l), cheio => { terminou = cheio; });
  await new Promise(r => setTimeout(r, 1000));
  await e.pararMonitor();
  assert.ok(quadros.length >= 5, 'monitor recebeu quadros');
  assert.strictEqual(terminou, false);
  assert.ok(quadros.map(OBD.decodificarQuadro).some(q => q && q.teste), 'achou comando de teste');
  const rpm = OBD.lerPID(await e.comando('010C'), '0C');
  assert.ok(rpm > 500, 'OBD funciona depois do monitor');
  console.log('TESTES DE ATUADORES PASSARAM');
})().catch(err => { console.error(err); process.exit(1); });
