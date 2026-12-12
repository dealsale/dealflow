/**
 * Aviso de la guía al cliente (Dropi y Effi usan este mismo camino).
 * Si alguna de estas pruebas falla, el cliente podría quedarse sin su número de guía,
 * o recibirlo alguien a quien no se le debe escribir.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda, conectarWhatsapp, crearChat, mensaje, crearOrden, aprobarPlantilla, fila } from './ayudas.js';
import { enviados, reiniciarMeta, metaResponde } from './entorno.js';
import { avisarGuia, PLANTILLA_GUIA } from '../src/avisoGuia.js';
import { revisarBaja, guardarCalidadCfg } from '../src/calidad.js';

beforeEach(reiniciarMeta);

const diez = (t: string) => t.slice(-10);
const orden = (id: string) => fila('SELECT * FROM orders WHERE id = ?', id)!;

/** Tienda con WhatsApp conectado, un chat y un pedido con guía de ese chat. */
function escenario(o: { haceHoras?: number; telPedido?: string; guia?: string } = {}) {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  const chat = crearChat(tienda, { nombre: 'Laura Gómez' });
  mensaje(chat.id, 'cliente', 'Hola, quiero la camiseta', o.haceHoras ?? 1);
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: o.telPedido ?? diez(chat.tel), guia: o.guia ?? 'GUIA12345' });
  return { tienda, chat, pedido };
}

test('con el chat activo, el número de guía le llega al cliente por el chat', async () => {
  const { tienda, chat, pedido } = escenario();

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'enviado');
  assert.equal(r.contacto, 'mismo');
  assert.equal(enviados().length, 1, 'un solo mensaje');
  const m = enviados()[0].cuerpo;
  assert.equal(m.to, chat.tel);
  assert.equal(m.type, 'text');
  assert.match(m.text.body, /GUIA12345/, 'el mensaje trae el número de guía');
  assert.match(m.text.body, /Servientrega/, 'y la transportadora');

  assert.equal(orden(pedido).guia_avisada, 1, 'el pedido queda como avisado');
  assert.equal(JSON.parse(orden(pedido).guia_aviso).ok, true);
  assert.ok(fila("SELECT 1 FROM messages WHERE lead_id = ? AND de = 'bot' AND texto LIKE '%GUIA12345%'", chat.id), 'queda en el historial del chat');
  assert.equal(fila<{ n: number }>('SELECT n FROM proactivos WHERE store_id = ?', tienda)?.n, 1, 'cuenta para el tope diario');
});

test('el número de guía sale aunque el chat lo esté atendiendo una persona', async () => {
  const { tienda, chat, pedido } = escenario();
  db.prepare("UPDATE leads SET asignado = 'Equipo (requiere atención)' WHERE id = ?").run(chat.id);

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'enviado');
  assert.equal(enviados().length, 1);
});

test('un pedido sin guía no avisa nada', async () => {
  const { tienda, pedido } = escenario({ guia: '' });

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'sin_chat');
  assert.equal(enviados().length, 0);
  assert.equal(orden(pedido).guia_avisada, 0);
});

test('si el cliente pidió que no le escriban, no se le manda la guía por WhatsApp', async () => {
  const { tienda, chat, pedido } = escenario();
  revisarBaja(tienda, chat.id, 'no me escriban más');

  const r = await avisarGuia(tienda, pedido);

  assert.equal(enviados().length, 0, 'no salió ningún mensaje');
  assert.notEqual(r.chat, 'enviado');
  assert.equal(orden(pedido).guia_avisada, 0);
  assert.match(r.detalle.join(' '), /pidió que no le escribamos/);
});

test('pasadas 24 h sin que el cliente escriba, la guía va con la plantilla aprobada', async () => {
  const { tienda, chat, pedido } = escenario({ haceHoras: 30 });
  aprobarPlantilla(tienda, PLANTILLA_GUIA);

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'plantilla');
  assert.equal(enviados().length, 1);
  const m = enviados()[0].cuerpo;
  assert.equal(m.type, 'template', 'fuera de la ventana solo puede ir una plantilla');
  assert.equal(m.to, chat.tel);
  assert.match(JSON.stringify(m), /GUIA12345/);
  assert.equal(orden(pedido).guia_avisada, 1);
});

test('pasadas 24 h y sin plantilla aprobada, no se envía texto libre y el pedido queda sin avisar', async () => {
  const { tienda, pedido } = escenario({ haceHoras: 30 });

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'bloqueado');
  assert.equal(enviados().length, 0, 'a Meta no se le mandó nada');
  assert.equal(orden(pedido).guia_avisada, 0, 'queda pendiente para que la tienda lo vea');
  assert.equal(JSON.parse(orden(pedido).guia_aviso).ok, false);
});

test('si Meta rechaza el mensaje, el pedido NO queda como avisado', async () => {
  const { tienda, pedido } = escenario();
  metaResponde(() => ({ status: 400, json: { error: { message: 'rechazado', code: 131000 } } }));

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'error');
  assert.equal(orden(pedido).guia_avisada, 0);
  assert.equal(JSON.parse(orden(pedido).guia_aviso).ok, false);
});

test('a un celular de contacto distinto al del chat no se le escribe (salvo que la tienda lo active)', async () => {
  const otro = '3109998877';
  const { tienda, chat, pedido } = escenario({ telPedido: otro });
  aprobarPlantilla(tienda, PLANTILLA_GUIA);

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'enviado', 'al chat sí le llega');
  assert.equal(r.contacto, 'no_aplica');
  assert.deepEqual(enviados().map((l) => l.cuerpo.to), [chat.tel], 'solo se le escribió al chat');
});

test('con la opción activada, al celular de contacto le llega la plantilla', async () => {
  const otro = '3109998877';
  const { tienda, chat, pedido } = escenario({ telPedido: otro });
  aprobarPlantilla(tienda, PLANTILLA_GUIA);
  guardarCalidadCfg(tienda, { avisarContacto: true });

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'enviado');
  assert.equal(r.contacto, 'plantilla');
  const alContacto = enviados().find((l) => l.cuerpo.to === `57${otro}`);
  assert.ok(alContacto, 'le llegó al celular de contacto');
  assert.equal(alContacto.cuerpo.type, 'template', 'a un número que nunca escribió solo va plantilla');
  assert.ok(enviados().some((l) => l.cuerpo.to === chat.tel), 'y también al chat');
});

test('pedido sin chat (landing o Shopify): la guía va con plantilla al celular del pedido', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  aprobarPlantilla(tienda, PLANTILLA_GUIA);
  const pedido = crearOrden(tienda, { tel: '3112223344', guia: 'GUIA777' });

  const r = await avisarGuia(tienda, pedido);

  assert.equal(r.chat, 'sin_chat');
  assert.equal(r.contacto, 'plantilla');
  assert.equal(enviados().length, 1);
  assert.equal(enviados()[0].cuerpo.to, '573112223344');
  assert.equal(enviados()[0].cuerpo.type, 'template');
  assert.equal(orden(pedido).guia_avisada, 1);
});
