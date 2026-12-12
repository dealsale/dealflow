/**
 * Restaurantes: domicilios, horario y pedidos por el chat.
 * Si alguna de estas pruebas falla, se podría cobrar mal un domicilio, tomar un pedido con
 * el local cerrado, o cambiar un pedido que la cocina ya está preparando.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda, conectarWhatsapp, crearChat, mensaje, crearProducto, crearOrden, pedidosDe, itemsDe, fila, type Chat } from './ayudas.js';
import { enviados, reiniciarMeta, ponerHora, textoDe } from './entorno.js';
import { crearPedido } from '../src/ai.js';
import { procesarAvisos } from '../src/avisosEstado.js';
import { guardarCfgRestaurante, cfgRestaurante, valorDomicilio, estadoHorario, esRestaurante, type CfgRestaurante, type DiaSemana } from '../src/restaurante.js';

beforeEach(reiniciarMeta);

const paraEste = (c: Chat) => enviados().filter((l) => l.cuerpo.to === c.tel);
const ultimo = (c: Chat) => textoDe(paraEste(c).at(-1)!);
const asignado = (c: Chat) => fila<{ asignado: string }>('SELECT asignado FROM leads WHERE id = ?', c.id)!.asignado;
const todosLosDias = (abre: string, cierra: string) => Object.fromEntries((['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'] as DiaSemana[]).map((d) => [d, { abierto: true, abre, cierra }])) as CfgRestaurante['horario'];

/** Restaurante con carta, zonas de domicilio y un cliente escribiendo. */
function restaurante(cfg: Parameters<typeof guardarCfgRestaurante>[1] = {}) {
  const tienda = crearTienda('Burger Prueba');
  db.prepare("UPDATE stores SET tipo_negocio = 'restaurante' WHERE id = ?").run(tienda);
  conectarWhatsapp(tienda);
  guardarCfgRestaurante(tienda, { ciudad: 'Bucaramanga', departamento: 'Santander', zonas: [{ barrio: 'Cabecera', valor: 4000 }, { barrio: 'Provenza', valor: 6000 }], otrosBarrios: null, ...cfg });
  crearProducto(tienda, 'Hamburguesa Clásica', 20000);
  crearProducto(tienda, 'Coca-Cola', 5000);
  const chat = crearChat(tienda, { nombre: 'Laura Gómez' });
  mensaje(chat.id, 'cliente', 'Hola, quiero pedir un domicilio', 0.1);
  const carta = db.prepare('SELECT * FROM products WHERE store_id = ?').all(tienda) as Record<string, unknown>[];
  const pedir = (c: Record<string, string> = {}) => {
    const d = { cliente: 'Laura Gómez', telefono: '', entrega: 'domicilio', direccion: 'Calle 45 # 30-12', barrio: 'Cabecera', items: '2x Hamburguesa Clásica (sin cebolla), 1x Coca-Cola', pago: 'Efectivo', paga_con: '50000', total: '1', ...c };
    return crearPedido(tienda, chat, Object.entries(d).map(([k, v]) => ` ${k}="${v}"`).join(';'), carta, chat.tel, chat.tel);
  };
  return { tienda, chat, pedir };
}

// ── Domicilio y horario ──

test('el valor del domicilio sale de la tabla de barrios', () => {
  const { tienda } = restaurante();
  const cfg = cfgRestaurante(tienda);
  assert.deepEqual(valorDomicilio(cfg, 'Cabecera'), { valor: 4000, zona: 'Cabecera' });
  assert.deepEqual(valorDomicilio(cfg, 'barrio provenza'), { valor: 6000, zona: 'Provenza' }, 'aunque lo escriba distinto');
  assert.equal(valorDomicilio(cfg, 'Girón').valor, null, 'un barrio que no está en la tabla: no se llega');
});

test('con «otros barrios» configurado, un barrio fuera de la tabla paga ese valor', () => {
  const { tienda } = restaurante({ otrosBarrios: 9000 });
  assert.equal(valorDomicilio(cfgRestaurante(tienda), 'Girón').valor, 9000);
});

test('horario: abierto dentro del turno, cerrado antes y después, y dice cuándo abre', () => {
  const { tienda } = restaurante({ usarHorario: true, horario: todosLosDias('11:00', '22:00') });
  ponerHora(12);
  assert.equal(estadoHorario(tienda).abierto, true);
  ponerHora(9);
  assert.equal(estadoHorario(tienda).abierto, false);
  assert.match(estadoHorario(tienda).abre, /hoy a las 11/);
  ponerHora(23);
  assert.equal(estadoHorario(tienda).abierto, false);
  assert.match(estadoHorario(tienda).abre, /mañana a las 11/);
});

test('horario que pasa de medianoche: a la 1 a. m. sigue abierto', () => {
  const { tienda } = restaurante({ usarHorario: true, horario: todosLosDias('18:00', '02:00') });
  ponerHora(1);
  assert.equal(estadoHorario(tienda).abierto, true);
  ponerHora(3);
  assert.equal(estadoHorario(tienda).abierto, false);
  ponerHora(20);
  assert.equal(estadoHorario(tienda).abierto, true);
});

test('sin horario configurado, siempre toma pedidos', () => {
  const { tienda } = restaurante();
  ponerHora(4);
  assert.equal(estadoHorario(tienda).abierto, true);
});

// ── El pedido ──

test('el pedido se crea con los precios de la carta más el domicilio del barrio, no con el total que puso la IA', async () => {
  const { tienda, chat, pedir } = restaurante();
  assert.equal(esRestaurante(tienda), true);

  assert.equal(await pedir(), 'creado');

  const p = pedidosDe(tienda)[0];
  assert.equal(p.total, 49000, '2 hamburguesas + 1 gaseosa + domicilio de Cabecera');
  assert.equal(p.domicilio, 4000);
  assert.equal(p.barrio, 'Cabecera');
  assert.equal(p.ciudad, 'Bucaramanga');
  assert.equal(p.entrega, 'domicilio');
  assert.equal(p.estado, 'Nuevo');
  assert.equal(p.confirmacion, 'si', 'entra confirmado: el cliente ya dijo que sí en el chat');
  assert.equal(p.tel, chat.tel.slice(-10), 'usa el celular de WhatsApp');
  assert.deepEqual(itemsDe(p.id).map((i) => [i.qty, i.precio]), [[2, 20000], [1, 5000]]);
  assert.match(ultimo(chat), /49\.000/);
  assert.match(ultimo(chat), /1\.000 de cambio/, 'le dice cuánto cambio le llevan');
});

test('un plato que no está en la carta no se inventa: el chat pasa a una persona', async () => {
  const { tienda, chat, pedir } = restaurante();

  assert.equal(await pedir({ items: '1x Pizza Hawaiana' }), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  assert.doesNotMatch(asignado(chat), /asistente|bot/i);
});

test('barrio fuera de la tabla de domicilios: no se crea y una persona confirma', async () => {
  const { tienda, chat, pedir } = restaurante();

  assert.equal(await pedir({ barrio: 'Girón' }), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  assert.doesNotMatch(asignado(chat), /asistente|bot/i);
  assert.match(ultimo(chat), /Girón/);
});

test('con el local cerrado no se toma el pedido y se le dice cuándo abre', async () => {
  const { tienda, chat, pedir } = restaurante({ usarHorario: true, horario: todosLosDias('11:00', '22:00') });
  ponerHora(23);

  assert.equal(await pedir(), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  assert.match(ultimo(chat), /cerrados/);
  assert.match(ultimo(chat), /mañana a las 11/);
});

test('por debajo del pedido mínimo no se crea y se le dice cuánto falta', async () => {
  const { tienda, chat, pedir } = restaurante({ pedidoMinimo: 30000 });

  assert.equal(await pedir({ items: '1x Hamburguesa Clásica' }), 'invalido');

  assert.equal(pedidosDe(tienda).length, 0);
  assert.match(ultimo(chat), /10\.000/);
});

test('sin dirección todavía no hay pedido', async () => {
  const { tienda, chat, pedir } = restaurante();
  assert.equal(await pedir({ direccion: '' }), false);
  assert.equal(pedidosDe(tienda).length, 0);
  assert.equal(paraEste(chat).length, 0);
});

test('para recoger en el local no se cobra domicilio ni se pide dirección', async () => {
  const { tienda, pedir } = restaurante({ recoger: true });

  assert.equal(await pedir({ entrega: 'recoger', direccion: '', barrio: '' }), 'creado');

  const p = pedidosDe(tienda)[0];
  assert.equal(p.entrega, 'recoger');
  assert.equal(p.domicilio, 0);
  assert.equal(p.total, 45000);
});

test('si la IA repite el pedido no se duplica; si el cliente cambia algo antes de cocina, se corrige el mismo', async () => {
  const { tienda, pedir } = restaurante();
  assert.equal(await pedir(), 'creado');

  assert.equal(await pedir(), 'igual');
  assert.equal(await pedir({ items: '3x Hamburguesa Clásica' }), 'actualizado');

  const pedidos = pedidosDe(tienda);
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].total, 64000);
});

test('un pedido que ya está en preparación no se cambia solo: pasa al equipo', async () => {
  const { tienda, chat, pedir } = restaurante();
  await pedir();
  db.prepare("UPDATE orders SET estado = 'Confirmado' WHERE store_id = ?").run(tienda);

  assert.equal(await pedir({ items: '3x Hamburguesa Clásica' }), 'pregunta');

  const p = pedidosDe(tienda)[0];
  assert.equal(p.total, 49000, 'el pedido quedó como estaba');
  assert.deepEqual(itemsDe(p.id).map((i) => i.qty).sort(), [1, 2]);
  assert.doesNotMatch(asignado(chat), /asistente|bot/i);
});

// ── Avisos ──

test('el restaurante sí avisa de noche que el pedido va en camino', async () => {
  const { tienda, chat } = restaurante();
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: chat.tel.slice(-10), estado: 'Confirmado' });
  ponerHora(23);
  db.prepare("UPDATE orders SET estado = 'En reparto' WHERE id = ?").run(pedido);

  await procesarAvisos();

  assert.equal(paraEste(chat).length, 1);
  assert.match(ultimo(chat), /va en camino/);
});

test('a un pedido de mesa no se le escribe al cliente', async () => {
  const { tienda, chat } = restaurante();
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: chat.tel.slice(-10), estado: 'Confirmado' });
  db.prepare("UPDATE orders SET entrega = 'mesa' WHERE id = ?").run(pedido);
  ponerHora(13);
  db.prepare("UPDATE orders SET estado = 'Entregado' WHERE id = ?").run(pedido);

  await procesarAvisos();

  assert.equal(paraEste(chat).length, 0);
});
