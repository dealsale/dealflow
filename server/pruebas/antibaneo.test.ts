/**
 * Reglas para cuidar el número de WhatsApp (anti-baneo).
 * Si alguna de estas pruebas falla, DealFlow podría escribirle a quien no debe.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda, conectarWhatsapp, crearChat, mensaje, fila } from './ayudas.js';
import { enviados, reiniciarMeta } from './entorno.js';
import {
  esBaja, revisarBaja, puedeEscribirle, contarProactivo, TOPE_DIARIO,
  guardarCalidadMeta, frenoActivo, guardarCalidadCfg, activarFrenoSpam, frenoSpam,
} from '../src/calidad.js';
import { esRepetido, sendWhatsappText } from '../src/wa.js';

beforeEach(reiniciarMeta);

test('reconoce cuando el cliente pide que no le escriban más', () => {
  for (const t of ['BAJA', 'stop', 'No me escriban más', 'dejen de escribirme', 'no quiero recibir más mensajes', 'Sáquenme de la lista', 'esto es spam', 'los voy a reportar']) {
    assert.equal(esBaja(t), true, `debería ser una baja: «${t}»`);
  }
});

test('un «no» normal de la conversación no es una baja', () => {
  for (const t of ['no', 'No gracias', 'no, mejor en talla M', '¿no tienen en negro?', 'todavía no me llega', 'hola']) {
    assert.equal(esBaja(t), false, `no debería ser una baja: «${t}»`);
  }
});

test('al pedir la baja se despide UNA sola vez y queda marcado para no escribirle', () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda, { nombre: 'Laura Gómez' });

  const despedida = revisarBaja(tienda, chat.id, 'no me escriban más');
  assert.match(despedida || '', /Entendido, Laura/);
  assert.equal(fila<{ no_contactar: number }>('SELECT no_contactar FROM leads WHERE id = ?', chat.id)?.no_contactar, 1);

  // Insiste: no se le repite la despedida.
  assert.equal(revisarBaja(tienda, chat.id, 'BAJA'), '');
  // Y ya no se le puede escribir por iniciativa propia.
  const p = puedeEscribirle(tienda, chat.tel, chat.id);
  assert.equal(p.ok, false);
  assert.match(p.motivo, /pidió que no le escribamos/);
});

test('si el cliente vuelve a escribir por su cuenta, se le quita la baja', () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda);
  revisarBaja(tienda, chat.id, 'stop');

  assert.equal(revisarBaja(tienda, chat.id, 'Hola, ¿todavía tienen la camiseta?'), null);
  assert.equal(puedeEscribirle(tienda, chat.tel, chat.id).ok, true);
});

test(`máximo ${TOPE_DIARIO} mensajes por iniciativa propia a un cliente en el día`, () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda);

  assert.equal(puedeEscribirle(tienda, chat.tel, chat.id).ok, true);
  contarProactivo(tienda, chat.tel, 'guia');
  assert.equal(puedeEscribirle(tienda, chat.tel, chat.id).ok, true, 'con 1 todavía se puede');
  contarProactivo(tienda, chat.tel, 'estado');

  const p = puedeEscribirle(tienda, chat.tel, chat.id);
  assert.equal(p.ok, false, 'con 2 ya no se le escribe más hoy');
  assert.match(p.motivo, /tope/);
});

test('el tope es por cliente y por tienda: no frena a los demás', () => {
  const tienda = crearTienda();
  const otraTienda = crearTienda('Otra tienda');
  const a = crearChat(tienda);
  const b = crearChat(tienda);
  contarProactivo(tienda, a.tel, 'guia');
  contarProactivo(tienda, a.tel, 'guia');

  assert.equal(puedeEscribirle(tienda, b.tel, b.id).ok, true, 'otro cliente de la misma tienda');
  assert.equal(puedeEscribirle(otraTienda, a.tel).ok, true, 'el mismo celular en otra tienda');
});

test('el tope cuenta igual aunque el celular venga escrito distinto', () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda, { tel: '3001234567' });
  contarProactivo(tienda, '+57 300 123 4567', 'guia');
  contarProactivo(tienda, '3001234567', 'estado');
  assert.equal(puedeEscribirle(tienda, chat.tel, chat.id).ok, false);
});

test('el tope de ayer no cuenta hoy', () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda, { tel: '3007654321' });
  db.prepare("INSERT INTO proactivos (store_id, tel, fecha, n) VALUES (?,?, date('now','-2 days'), 5)").run(tienda, '3007654321');
  assert.equal(puedeEscribirle(tienda, chat.tel, chat.id).ok, true);
});

test('si Meta baja la calidad a media o baja, se pausan recordatorios y remarketing; al volver a alta se reanudan', () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  assert.equal(frenoActivo(tienda), false, 'sin dato de Meta no hay freno');

  guardarCalidadMeta(tienda, 'YELLOW');
  assert.equal(frenoActivo(tienda), true, 'calidad media');
  guardarCalidadMeta(tienda, 'RED');
  assert.equal(frenoActivo(tienda), true, 'calidad baja');
  guardarCalidadMeta(tienda, 'GREEN');
  assert.equal(frenoActivo(tienda), false, 'calidad alta');
});

test('la tienda puede apagar el freno automático por calidad', () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  guardarCalidadMeta(tienda, 'RED');
  guardarCalidadCfg(tienda, { frenoAuto: false });
  assert.equal(frenoActivo(tienda), false);
});

test('freno por spam de Meta: pausa todo, aunque el freno por calidad esté apagado, y avisa una sola vez', () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  guardarCalidadCfg(tienda, { frenoAuto: false });

  assert.equal(activarFrenoSpam(tienda), true, 'la primera vez avisa');
  assert.equal(activarFrenoSpam(tienda), false, 'la segunda ya no avisa');
  assert.equal(frenoSpam(tienda), true);
  assert.equal(frenoActivo(tienda), true);

  // Pasadas las horas del castigo, se retoma solo.
  db.prepare("UPDATE whatsapp SET limite_spam_hasta = datetime('now','-1 minute') WHERE store_id = ?").run(tienda);
  assert.equal(frenoSpam(tienda), false);
});

test('el mismo mensaje dos veces seguidas al mismo cliente no se repite', () => {
  const tienda = crearTienda();
  assert.equal(esRepetido(tienda, '573001112233', undefined, 'Hola, tu pedido va en camino'), false);
  assert.equal(esRepetido(tienda, '573001112233', undefined, '  hola,  tu pedido va en camino '), true, 'mismo texto con otros espacios');
  assert.equal(esRepetido(tienda, '573001112233', undefined, 'Otro mensaje'), false);
  assert.equal(esRepetido(tienda, '573009998877', undefined, 'Hola, tu pedido va en camino'), false, 'a otro cliente sí sale');
});

test('ventana de 24 h: con el cliente activo sale el texto; si no escribe hace más de un día, no sale', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  const activo = crearChat(tienda);
  mensaje(activo.id, 'cliente', 'Hola', 1);
  const dormido = crearChat(tienda);
  mensaje(dormido.id, 'cliente', 'Hola', 30);

  const ok = await sendWhatsappText(tienda, activo.tel, 'Con gusto te ayudo', activo.tel);
  assert.equal(ok.ok, true);
  assert.equal(enviados().length, 1);
  assert.equal(enviados()[0].cuerpo.to, activo.tel);

  const no = await sendWhatsappText(tienda, dormido.tel, '¿Sigues ahí?', dormido.tel);
  assert.equal(no.ok, false);
  assert.equal(no.bloqueadoVentana, true);
  assert.equal(enviados().length, 1, 'a Meta no le llegó el segundo mensaje');
});

test('sin WhatsApp conectado no se envía nada', async () => {
  const tienda = crearTienda();
  const chat = crearChat(tienda);
  mensaje(chat.id, 'cliente', 'Hola');
  const r = await sendWhatsappText(tienda, chat.tel, 'Hola', chat.tel);
  assert.equal(r.ok, false);
  assert.equal(enviados().length, 0);
});
