/**
 * Toma del pedido por el asistente.
 * Si alguna de estas pruebas falla, se podría crear un pedido con datos inventados,
 * duplicado, con el precio mal, o hacia el municipio equivocado.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { crearTienda, conectarWhatsapp, crearChat, mensaje, crearProducto, pedidosDe, itemsDe, db } from './ayudas.js';
import { enviados, reiniciarMeta } from './entorno.js';
import { crearPedido, campoPedido, agruparItems, repartirTotal, desenvolver, celularVerificado, parsearPedidoInner } from '../src/ai.js';
import { chequearCiudad } from '../src/colombiaGeo.js';
import { nombreValido } from '../src/nombres.js';

beforeEach(reiniciarMeta);

// ── Piezas sueltas ──

test('lee los datos del pedido que escribe la IA, con # en la dirección', () => {
  const inner = ' cliente="Laura Gómez"; telefono="3001112233"; ciudad="Medellín"; direccion="Calle 10 # 20-30, apto 301"; items="2x Camiseta (M · Negro, Blanco)"; total="100.000"';
  assert.equal(campoPedido(inner, 'cliente'), 'Laura Gómez');
  assert.equal(campoPedido(inner, 'direccion'), 'Calle 10 # 20-30, apto 301');
  assert.equal(campoPedido(inner, 'items'), '2x Camiseta (M · Negro, Blanco)');
  assert.equal(campoPedido(inner, 'barrio'), '', 'un dato que no viene queda vacío');
});

test('junta los productos idénticos y deja separadas las variantes distintas', () => {
  const r = agruparItems([
    { qty: 1, nombre: 'Body (M · Negro)', precio: 40000 },
    { qty: 1, nombre: 'body  (M · Negro)', precio: 40000 },
    { qty: 1, nombre: 'Body (L · Negro)', precio: 40000 },
  ]);
  assert.deepEqual(r.map((i) => [i.qty, i.nombre]), [[2, 'Body (M · Negro)'], [1, 'Body (L · Negro)']]);
});

test('una promo «2 por $99.900» se reparte entre los productos y la suma da exacto', () => {
  const r = repartirTotal([{ qty: 2, precio: 60000 }, { qty: 1, precio: 30000 }], 99900);
  assert.equal(r.reduce((a, i) => a + i.qty * i.precio, 0), 99900);
  const igual = [{ qty: 2, precio: 50000 }];
  assert.equal(repartirTotal(igual, 100000), igual, 'si ya cuadra, no se toca');
});

test('al cliente nunca le llega JSON ni código crudo de la IA', () => {
  assert.equal(desenvolver('{"text":"Hola, con gusto"}'), 'Hola, con gusto');
  assert.equal(desenvolver('```json\n{"mensaje":"Listo"}\n```'), 'Listo');
  assert.equal(desenvolver('{"text":"Tu pedido va en cam'), '', 'JSON cortado: mejor nada que basura');
  assert.equal(desenvolver('Hola, ¿en qué te ayudo?'), 'Hola, ¿en qué te ayudo?');
});

test('un nombre de verdad pasa; un número, un correo o una frase no', () => {
  assert.equal(nombreValido('Laura Gómez'), true);
  for (const n of ['3001112233', 'laura@correo.com', '', 'Sí claro']) assert.equal(nombreValido(n), false, `«${n}»`);
});

test('el celular del pedido solo vale si el cliente lo escribió', () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda, { tel: '3001112233' });
  mensaje(chat.id, 'cliente', 'Mi cel es 310 555 6677');

  assert.equal(celularVerificado(chat.id, '3105556677', chat.tel), '3105556677', 'lo escribió con espacios');
  assert.equal(celularVerificado(chat.id, '+57 310 555 6677', chat.tel), '3105556677', 'con +57');
  assert.equal(celularVerificado(chat.id, '3209990000', chat.tel), '', 'la IA lo inventó');
  assert.equal(celularVerificado(chat.id, '12345', chat.tel), '', 'no es un celular');
  assert.equal(celularVerificado(chat.id, chat.tel, chat.tel), '', 'el de WhatsApp no vale si no dijo «el mismo»');

  mensaje(chat.id, 'cliente', 'es este mismo número');
  assert.equal(celularVerificado(chat.id, 'el mismo de WhatsApp', chat.tel), '3001112233');
});

test('municipio y departamento: detecta cuando no corresponden', () => {
  assert.equal(chequearCiudad('Antioquia', 'Medellín').ok, true);
  assert.equal(chequearCiudad('Cundinamarca', 'Bogotá').ok, true);
  const mal = chequearCiudad('Córdoba', 'Ciénaga');
  assert.equal(mal.ok, false, 'Ciénaga es de Magdalena');
  if (!mal.ok) {
    assert.deepEqual(mal.enOtros, ['Magdalena']);
    assert.deepEqual(mal.parecidos, ['Ciénaga de Oro']);
  }
});

test('arma el pedido para revisar: cantidades, precio del catálogo y total', () => {
  const tienda = crearTienda();
  crearProducto(tienda, 'Camiseta Básica', 50000);
  const p = parsearPedidoInner(tienda, ' cliente="Laura Gómez"; ciudad="Medellín"; direccion="Calle 10 # 20-30"; items="2x Camiseta Básica"');
  assert.equal(p.cliente, 'Laura Gómez');
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].qty, 2);
  assert.equal(p.items[0].precio, 50000);
  assert.equal(p.total, 100000);
});

// ── El pedido completo ──

const marcador = (c: Partial<Record<'cliente' | 'telefono' | 'departamento' | 'ciudad' | 'direccion' | 'items' | 'total', string>> = {}) => {
  const d = { cliente: 'Laura Gómez', telefono: '3001112233', departamento: 'Antioquia', ciudad: 'Medellín', direccion: 'Calle 10 # 20-30', items: '2x Camiseta Básica', total: '100000', ...c };
  return Object.entries(d).map(([k, v]) => ` ${k}="${v}"`).join(';');
};

/** Tienda con un producto y un cliente que ya escribió su celular en el chat. */
function venta() {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  crearProducto(tienda, 'Camiseta Básica', 50000);
  const chat = crearChat(tienda, { nombre: 'Laura Gómez', tel: '3001112233' });
  mensaje(chat.id, 'cliente', 'Hola, quiero 2 camisetas básicas', 0.2);
  mensaje(chat.id, 'cliente', 'Laura Gómez, Calle 10 # 20-30 Medellín Antioquia, cel 3001112233', 0.1);
  const productos = db.prepare('SELECT * FROM products WHERE store_id = ?').all(tienda) as Record<string, unknown>[];
  const tomar = (c?: Parameters<typeof marcador>[0]) => crearPedido(tienda, chat, marcador(c), productos, chat.tel, chat.tel);
  return { tienda, chat, tomar };
}

test('con todos los datos, el pedido se crea bien y al cliente le llega el resumen', async () => {
  const { tienda, chat, tomar } = venta();

  assert.equal(await tomar(), 'creado');

  const pedidos = pedidosDe(tienda);
  assert.equal(pedidos.length, 1);
  const p = pedidos[0];
  assert.equal(p.cliente, 'Laura Gómez');
  assert.equal(p.tel, '3001112233');
  assert.equal(p.ciudad, 'Medellín');
  assert.equal(p.departamento, 'Antioquia');
  assert.equal(p.direccion, 'Calle 10 # 20-30');
  assert.equal(p.total, 100000);
  assert.equal(p.estado, 'Nuevo');
  assert.equal(p.lead_id, chat.id);
  assert.deepEqual(itemsDe(p.id).map((i) => [i.qty, i.precio]), [[2, 50000]]);

  assert.ok(enviados().length >= 1, 'al cliente le llegó un mensaje');
  assert.ok(enviados().every((l) => l.cuerpo.to === chat.tel), 'solo se le escribió a ese cliente');
});

test('si la IA pone un celular que el cliente nunca escribió, no se crea: se le pide', async () => {
  const { tienda, tomar } = venta();

  assert.equal(await tomar({ telefono: '3209990000' }), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  assert.match(enviados().at(-1)!.cuerpo.text.body, /celular/i);
});

test('sin nombre y apellido de verdad, no se crea: se le pide', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  crearProducto(tienda, 'Camiseta Básica', 50000);
  const chat = crearChat(tienda, { nombre: '🔥🔥', tel: '3001112244' });
  mensaje(chat.id, 'cliente', 'quiero 2 camisetas, cel 3001112244');
  const productos = db.prepare('SELECT * FROM products WHERE store_id = ?').all(tienda) as Record<string, unknown>[];

  const r = await crearPedido(tienda, chat, marcador({ cliente: '3001112244', telefono: '3001112244' }), productos, chat.tel, chat.tel);

  assert.equal(r, 'invalido');
  assert.equal(pedidosDe(tienda).length, 0);
  assert.match(enviados().at(-1)!.cuerpo.text.body, /nombre/i);
});

test('municipio que no es de ese departamento: no se crea y se le pregunta al cliente', async () => {
  const { tienda, tomar } = venta();

  assert.equal(await tomar({ ciudad: 'Ciénaga', departamento: 'Córdoba' }), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  const texto = enviados().at(-1)!.cuerpo.text.body;
  assert.match(texto, /municipio/i);
  assert.match(texto, /Magdalena/, 'le muestra las opciones');
});

test('sin productos o sin dirección ni ciudad, todavía no hay pedido', async () => {
  const { tienda, tomar } = venta();

  assert.equal(await tomar({ items: '' }), false);
  assert.equal(await tomar({ direccion: '', ciudad: '' }), false);

  assert.equal(pedidosDe(tienda).length, 0);
  assert.equal(enviados().length, 0);
});

test('si la IA repite el mismo pedido, no se crea otro', async () => {
  const { tienda, tomar } = venta();
  assert.equal(await tomar(), 'creado');

  assert.equal(await tomar(), 'igual');

  assert.equal(pedidosDe(tienda).length, 1);
});

test('si el cliente cambia la cantidad antes del despacho, se actualiza el mismo pedido', async () => {
  const { tienda, tomar } = venta();
  assert.equal(await tomar(), 'creado');

  assert.equal(await tomar({ items: '3x Camiseta Básica', total: '150000' }), 'actualizado');

  const pedidos = pedidosDe(tienda);
  assert.equal(pedidos.length, 1, 'sigue siendo un solo pedido');
  assert.equal(pedidos[0].total, 150000);
  assert.deepEqual(itemsDe(pedidos[0].id).map((i) => i.qty), [3]);
});

test('si la IA cobra de más, el total queda con el precio del catálogo', async () => {
  const { tienda, tomar } = venta();

  assert.equal(await tomar({ total: '180000' }), 'creado');

  assert.equal(pedidosDe(tienda)[0].total, 100000);
});

test('los números de pedido de una tienda van seguidos y no se mezclan con los de otra', async () => {
  const a = venta();
  const b = venta();
  await a.tomar();
  await b.tomar();
  assert.equal(pedidosDe(a.tienda)[0].numero, pedidosDe(b.tienda)[0].numero, 'cada tienda lleva su propia numeración');
});
