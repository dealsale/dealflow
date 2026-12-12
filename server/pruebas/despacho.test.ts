/**
 * Despacho con Dropi y Effi: cómo se lee el estado del envío y cuándo se le avisa al cliente.
 * Si alguna de estas pruebas falla, un pedido podría quedar «Entregado» sin serlo, perder su
 * guía, o el cliente quedarse sin el número de guía.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { db, crearTienda, conectarWhatsapp, crearChat, mensaje, crearOrden, fila, type Chat } from './ayudas.js';
import { enviados, aDropi, reiniciarMeta, dropiResponde, textoDe } from './entorno.js';
import { estadoLogistico, siguienteEstado } from '../src/estadosPedido.js';
import { sincronizarPedidoDropi, proximaConsultaDropi } from '../src/despachos.js';
import { ajustarPreciosAlTotal } from '../src/dropiApi.js';
import { procesarWebhookEffi, firmaEffiValida, numeroGuiaEffi, guiaAnuladaEffi, nitLimpio, mismoNit } from '../src/effiApi.js';

beforeEach(reiniciarMeta);

const orden = (id: string) => fila('SELECT * FROM orders WHERE id = ?', id)!;
const paraEste = (c: Chat) => enviados().filter((l) => l.cuerpo.to === c.tel);
const H = 3600_000;

// ── Cómo se traduce lo que dice la transportadora ──

test('lo que dice la transportadora se traduce al estado correcto del pedido', () => {
  const casos: [string, string | null][] = [
    ['Entregado', 'Entregado'],
    ['ENTREGADO A TRANSPORTADORA', 'En tránsito'],
    ['Entregado al mensajero', 'En reparto'],
    ['En reparto', 'En reparto'],
    ['Reclame en oficina', 'En oficina'],
    ['Disponible para retiro en oficina', 'En oficina'],
    ['Pendiente por recoger', 'Guía generada'],
    ['GUIA_GENERADA', 'Guía generada'],
    ['En tránsito', 'En tránsito'],
    ['Novedad: dirección errada', 'Novedad'],
    ['Devolución', 'Devuelto'],
    ['Cancelado', 'Cancelado'],
  ];
  for (const [texto, esperado] of casos) assert.equal(estadoLogistico(texto, true), esperado, `«${texto}»`);
});

test('sin estado: con guía queda «Guía generada»; sin guía no se toca', () => {
  assert.equal(estadoLogistico('', true), 'Guía generada');
  assert.equal(estadoLogistico('', false), null);
  assert.equal(estadoLogistico('algo que nadie conoce', false), null);
});

test('un pedido entregado, devuelto o cancelado no cambia; y uno en camino no retrocede a «Guía generada»', () => {
  for (const fin of ['Entregado', 'Devuelto', 'Cancelado']) assert.equal(siguienteEstado(fin, 'En tránsito'), null, fin);
  for (const enCamino of ['En tránsito', 'En reparto', 'En oficina', 'Novedad']) assert.equal(siguienteEstado(enCamino, 'Guía generada'), null, enCamino);
  assert.equal(siguienteEstado('Confirmado', 'Guía generada'), 'Guía generada');
  assert.equal(siguienteEstado('En tránsito', 'Entregado'), 'Entregado');
  assert.equal(siguienteEstado('En tránsito', 'En tránsito'), null, 'el mismo estado no es un cambio');
});

// ── Dropi ──

test('Dropi sin guía se consulta seguido al principio y cada vez menos después', () => {
  const ahora = 1_800_000_000_000;
  const espera = (edadHoras: number) => (proximaConsultaDropi(ahora - edadHoras * H, false, false, 0, ahora) - ahora) / 60_000;
  assert.equal(espera(1), 10, 'las primeras 2 h: cada 10 minutos');
  assert.equal(espera(5), 60, 'hasta las 24 h: cada hora');
  assert.equal(espera(48), 180, 'después: cada 3 horas');
  assert.equal(espera(24 * 10), 720, 'pasados 5 días: cada 12 horas');
});

test('al mandar el pedido a Dropi, los precios suman exactamente el total cobrado', () => {
  const prods = [{ id: 1, quantity: 2, price: 60000 }, { id: 2, quantity: 1, price: 30000 }] as Parameters<typeof ajustarPreciosAlTotal>[0];
  ajustarPreciosAlTotal(prods, 99900);
  assert.equal(prods.reduce((a, p) => a + p.price * p.quantity, 0), 99900);
  assert.ok(prods.every((p) => p.price >= 0 && Number.isInteger(p.price) && p.quantity >= 1));
});

/** Tienda con Dropi conectado, un chat activo y un pedido ya enviado a Dropi (orden 555) sin guía. */
function conDropi(estado = 'Confirmado') {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  db.prepare("INSERT INTO store_integrations (store_id, tipo, config, updated_at) VALUES (?, 'dropi_api', ?, datetime('now'))")
    .run(tienda, JSON.stringify({ token: 'token-de-prueba', integrationUrl: 'https://tienda.prueba' }));
  const chat = crearChat(tienda);
  mensaje(chat.id, 'cliente', 'Hola', 1);
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: chat.tel.slice(-10), estado, transportadora: '' });
  db.prepare("UPDATE orders SET dropi_order_id = '555', despacho_proveedor = 'dropi' WHERE id = ?").run(pedido);
  return { tienda, chat, pedido };
}
const dropiDice = (o: Record<string, unknown>) => dropiResponde((l) => (l.ruta.startsWith('/orders/myorders/555') ? { status: 200, json: { isSuccess: true, objects: { id: 555, ...o } } } : undefined));

test('cuando Dropi genera la guía, el pedido la guarda y al cliente le llega el número', async () => {
  const { tienda, chat, pedido } = conDropi();
  dropiDice({ status: 'GUIA_GENERADA', shipping_guide: 'D123456789', distributionCompany: { name: 'COORDINADORA' } });

  const r = await sincronizarPedidoDropi(tienda, pedido);

  assert.ok(!('error' in r));
  assert.equal(orden(pedido).guia, 'D123456789');
  assert.equal(orden(pedido).estado, 'Guía generada');
  assert.equal(paraEste(chat).length, 1, 'un mensaje al cliente');
  assert.match(textoDe(paraEste(chat)[0]), /D123456789/);
  assert.equal(orden(pedido).guia_avisada, 1);
});

test('el número de guía sale aunque Dropi todavía no tenga el PDF', async () => {
  const { tienda, chat, pedido } = conDropi();
  dropiDice({ status: 'GUIA_GENERADA', shipping_guide: 'D123456789' });

  await sincronizarPedidoDropi(tienda, pedido);

  assert.equal(orden(pedido).guia_url || '', '');
  assert.equal(paraEste(chat).length, 1);
  assert.equal(paraEste(chat)[0].cuerpo.type, 'text');
});

test('una segunda consulta a Dropi no le repite la guía al cliente', async () => {
  const { tienda, chat, pedido } = conDropi();
  dropiDice({ status: 'GUIA_GENERADA', shipping_guide: 'D123456789' });

  await sincronizarPedidoDropi(tienda, pedido);
  await sincronizarPedidoDropi(tienda, pedido);

  assert.equal(paraEste(chat).length, 1);
});

test('«Entregado a transportadora» en Dropi NO marca el pedido como entregado', async () => {
  const { tienda, pedido } = conDropi('Guía generada');
  db.prepare("UPDATE orders SET guia = 'D123456789', guia_avisada = 1 WHERE id = ?").run(pedido);
  dropiDice({ status: 'ENTREGADO A TRANSPORTADORA', shipping_guide: 'D123456789' });

  await sincronizarPedidoDropi(tienda, pedido);

  assert.equal(orden(pedido).estado, 'En tránsito');
});

test('cuando Dropi dice «Entregado», el pedido queda entregado y se programa el aviso al cliente', async () => {
  const { tienda, pedido } = conDropi('En reparto');
  db.prepare("UPDATE orders SET guia = 'D123456789', guia_avisada = 1 WHERE id = ?").run(pedido);
  dropiDice({ status: 'ENTREGADO', shipping_guide: 'D123456789' });

  await sincronizarPedidoDropi(tienda, pedido);

  assert.equal(orden(pedido).estado, 'Entregado');
  assert.ok(fila("SELECT 1 FROM avisos_estado WHERE order_id = ? AND estado = 'Entregado'", pedido));
});

test('si Dropi falla, el pedido no se toca y no se le escribe al cliente', async () => {
  const { tienda, chat, pedido } = conDropi();
  dropiResponde(() => ({ status: 500, json: { isSuccess: false, message: 'error interno' } }));

  const r = await sincronizarPedidoDropi(tienda, pedido);

  assert.ok('error' in r);
  assert.equal(orden(pedido).estado, 'Confirmado');
  assert.equal(orden(pedido).guia || '', '');
  assert.equal(paraEste(chat).length, 0);
});

test('sin Dropi conectado o sin despachar, no se consulta nada', async () => {
  const { tienda, pedido } = conDropi();
  db.prepare("DELETE FROM store_integrations WHERE store_id = ? AND tipo = 'dropi_api'").run(tienda);
  assert.ok('error' in await sincronizarPedidoDropi(tienda, pedido));

  const otra = crearTienda();
  const sinDespachar = crearOrden(otra, { estado: 'Confirmado' });
  assert.ok('error' in await sincronizarPedidoDropi(otra, sinDespachar));
  assert.equal(aDropi.length, 0);
});

test('una tienda no puede sincronizar el pedido de otra', async () => {
  const { pedido } = conDropi();
  const otra = crearTienda('Otra tienda');
  assert.ok('error' in await sincronizarPedidoDropi(otra, pedido));
  assert.equal(aDropi.length, 0);
});

// ── Effi ──

test('el aviso de Effi solo vale si viene firmado con el secreto de la tienda', () => {
  const cuerpo = Buffer.from('{"evento":"guia"}');
  const firma = (secreto: string) => 'sha256=' + createHmac('sha256', secreto).update(cuerpo).digest('hex');
  assert.equal(firmaEffiValida('secreto-1', cuerpo, firma('secreto-1')), true);
  assert.equal(firmaEffiValida('secreto-viejo\nsecreto-1', cuerpo, firma('secreto-1')), true, 'vale cualquiera de los secretos guardados');
  assert.equal(firmaEffiValida('secreto-1', cuerpo, firma('otro')), false);
  assert.equal(firmaEffiValida('secreto-1', Buffer.from('{"evento":"otra cosa"}'), firma('secreto-1')), false, 'si cambian el contenido, la firma no sirve');
  assert.equal(firmaEffiValida('secreto-1', cuerpo, ''), false);
  assert.equal(firmaEffiValida('', cuerpo, firma('')), false);
});

test('lee el número de guía y detecta una guía anulada en los datos de Effi', () => {
  assert.equal(numeroGuiaEffi({ guia: '240012345678' }), '240012345678');
  assert.equal(numeroGuiaEffi({ data: { numero_guia_transportadora: 'ABC1234567' } }), 'ABC1234567');
  assert.equal(numeroGuiaEffi({ id: '9', estado: 'Generada' }), '');
  assert.equal(guiaAnuladaEffi({ vigente: '0' }), true);
  assert.equal(guiaAnuladaEffi({ estado_guia: 'Anulada' }), true);
  assert.equal(guiaAnuladaEffi({ estado_guia: 'Generada', estado_devolucion: 'Anulada' }), false, 'la guía de devolución es otra');
  assert.equal(guiaAnuladaEffi({ estado: 'En tránsito', vigente: '1' }), false);
});

test('el NIT se compara bien con o sin dígito de verificación', () => {
  assert.equal(nitLimpio('900.123.456-7'), '900123456');
  assert.equal(nitLimpio('abc'), '');
  assert.equal(mismoNit('900123456', '900123456'), true);
  assert.equal(mismoNit('900123456', '9001234567'), true, 'uno trae pegado el dígito de verificación');
  assert.equal(mismoNit('900123456', '900123457'), false);
  assert.equal(mismoNit('', '900123456'), false);
});

/** Tienda con un pedido ya remisionado en Effi (documento 77 de la sucursal 1), sin guía todavía. */
function conEffi(estado = 'Confirmado') {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  const chat = crearChat(tienda);
  mensaje(chat.id, 'cliente', 'Hola', 1);
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: chat.tel.slice(-10), estado, transportadora: '' });
  db.prepare("UPDATE orders SET despacho_proveedor = 'effi', effi_remision = 'R-100', effi_doc = ? WHERE id = ?").run(JSON.stringify({ id: '77', sucursal: '1' }), pedido);
  return { tienda, chat, pedido };
}
const guiaEffi = (extra: Record<string, unknown> = {}) => ({ data: { id: '900', id_transaccion: 'T1', sucursal: '1', id_ref: '77', sucursal_ref: '1', guia: '240012345678', nombre_transportadora: 'Coordinadora', estado: 'Guía generada', ...extra } });

test('cuando Effi avisa la guía, el pedido la guarda y al cliente le llega el número', async () => {
  const { tienda, chat, pedido } = conEffi();

  await procesarWebhookEffi(tienda, 'Creación de guía', 'entrega-1', guiaEffi());

  assert.equal(orden(pedido).guia, '240012345678');
  assert.equal(orden(pedido).estado, 'Guía generada');
  assert.equal(orden(pedido).transportadora, 'Coordinadora');
  assert.equal(paraEste(chat).length, 1);
  assert.match(textoDe(paraEste(chat)[0]), /240012345678/);
  assert.equal(orden(pedido).guia_avisada, 1);
});

test('si Effi manda dos veces el mismo aviso, el segundo se ignora', async () => {
  const { tienda, chat } = conEffi();

  await procesarWebhookEffi(tienda, 'Creación de guía', 'entrega-repetida', guiaEffi());
  const segundo = await procesarWebhookEffi(tienda, 'Creación de guía', 'entrega-repetida', guiaEffi());

  assert.equal(segundo, 'duplicado');
  assert.equal(paraEste(chat).length, 1);
});

test('los cambios de estado de Effi mueven el pedido y programan el aviso al cliente', async () => {
  const { tienda, pedido } = conEffi('Guía generada');
  db.prepare("UPDATE orders SET guia = '240012345678', guia_avisada = 1 WHERE id = ?").run(pedido);

  await procesarWebhookEffi(tienda, 'Cambio de estado de guía', 'e-2', guiaEffi({ estado: 'En reparto' }));

  assert.equal(orden(pedido).estado, 'En reparto');
  assert.ok(fila("SELECT 1 FROM avisos_estado WHERE order_id = ? AND estado = 'En reparto'", pedido));
});

test('si Effi anula la guía, el pedido la suelta y vuelve a «Confirmado» para generar otra', async () => {
  const { tienda, chat, pedido } = conEffi('Guía generada');
  db.prepare("UPDATE orders SET guia = '240012345678', guia_avisada = 1, effi_guia = ? WHERE id = ?").run(JSON.stringify({ id: '900', sucursal: '1' }), pedido);

  await procesarWebhookEffi(tienda, 'Anulación de guía', 'e-3', guiaEffi({ estado: 'Anulada' }));

  assert.equal(orden(pedido).guia, '');
  assert.equal(orden(pedido).estado, 'Confirmado');
  assert.equal(paraEste(chat).length, 0, 'al cliente no se le escribe por una guía anulada');
});

test('el aviso de Effi de una tienda no toca el pedido de otra', async () => {
  const { pedido, chat } = conEffi();
  const otra = crearTienda('Otra tienda');

  await procesarWebhookEffi(otra, 'Creación de guía', 'e-4', guiaEffi());

  assert.equal(orden(pedido).guia || '', '');
  assert.equal(orden(pedido).estado, 'Confirmado');
  assert.equal(paraEste(chat).length, 0);
});

test('un pedido ya entregado no cambia aunque Effi mande un estado viejo', async () => {
  const { tienda, pedido } = conEffi('Entregado');
  db.prepare("UPDATE orders SET guia = '240012345678', guia_avisada = 1 WHERE id = ?").run(pedido);

  await procesarWebhookEffi(tienda, 'Cambio de estado de guía', 'e-5', guiaEffi({ estado: 'En tránsito' }));

  assert.equal(orden(pedido).estado, 'Entregado');
});
