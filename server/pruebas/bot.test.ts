/**
 * Cuándo responde (y cuándo NO) el asistente.
 * Si alguna de estas pruebas falla, el bot podría gastar IA que no es de la tienda,
 * responder encima de una persona o quedarse en un bucle con otro bot.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, uid, crearTienda, conectarWhatsapp, crearChat, mensaje, fila } from './ayudas.js';
import { enviados, bloqueadas, reiniciarMeta } from './entorno.js';
import { maybeAutoReply, resolverIA, resolverTexto } from '../src/ai.js';

beforeEach(reiniciarMeta);

const asignado = (leadId: string) => fila<{ asignado: string }>('SELECT asignado FROM leads WHERE id = ?', leadId)!.asignado;
const ponerClave = (tienda: string) => db.prepare("INSERT INTO store_integrations (store_id, tipo, config, updated_at) VALUES (?, 'deepseek', ?, datetime('now'))")
  .run(tienda, JSON.stringify({ apiKey: 'clave-de-prueba' }));

test('sin la clave de IA de la tienda no hay IA, aunque el servidor tenga claves propias', () => {
  const tienda = crearTienda();
  process.env.DEEPSEEK_API_KEY = 'clave-de-dealflow';
  process.env.OPENAI_API_KEY = 'clave-de-dealflow';
  process.env.ANTHROPIC_API_KEY = 'clave-de-dealflow';
  try {
    assert.equal(resolverIA(tienda), null);
    assert.equal(resolverTexto(tienda), null);
  } finally {
    delete process.env.DEEPSEEK_API_KEY; delete process.env.OPENAI_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  }
});

test('sin clave, el bot no responde y el chat pasa al equipo', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  const chat = crearChat(tienda);
  mensaje(chat.id, 'cliente', 'Hola, ¿tienen la camiseta?');

  await maybeAutoReply(tienda, chat.id);

  assert.doesNotMatch(asignado(chat.id), /asistente|bot/i, 'el chat ya no es del asistente');
  assert.equal(enviados().length, 0, 'no le escribió al cliente');
  assert.equal(bloqueadas.filter((u) => /deepseek|openai|anthropic|x\.ai/i.test(u)).length, 0, 'no llamó a ninguna IA');
});

test('si el chat lo atiende una persona, el bot no responde ni gasta IA', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  ponerClave(tienda);
  const chat = crearChat(tienda);
  db.prepare("UPDATE leads SET asignado = 'Carolina' WHERE id = ?").run(chat.id);
  mensaje(chat.id, 'cliente', 'Hola');

  await maybeAutoReply(tienda, chat.id);

  assert.equal(asignado(chat.id), 'Carolina');
  assert.equal(enviados().length, 0);
  assert.equal(bloqueadas.length, 0, 'no llamó a la IA');
});

test('60 mensajes del bot en una hora en el mismo chat: se pausa y pasa al equipo sin llamar a la IA', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  ponerClave(tienda);
  const chat = crearChat(tienda);
  const ins = db.prepare("INSERT INTO messages (id, lead_id, de, texto, created_at) VALUES (?,?,'bot',?, datetime('now','-10 minutes'))");
  for (let i = 0; i < 60; i++) ins.run(uid(), chat.id, `respuesta ${i}`);
  mensaje(chat.id, 'cliente', 'respuesta automática');

  await maybeAutoReply(tienda, chat.id);

  assert.doesNotMatch(asignado(chat.id), /asistente|bot/i, 'el chat pasó al equipo');
  assert.equal(enviados().length, 0);
  assert.equal(bloqueadas.filter((u) => /deepseek/i.test(u)).length, 0, 'no gastó IA');
  assert.ok(fila("SELECT 1 FROM event_log WHERE store_id = ? AND detalle LIKE '%Posible bot%'", tienda), 'la tienda queda avisada');
});

test('con 59 mensajes todavía no se pausa', async () => {
  const tienda = crearTienda();
  conectarWhatsapp(tienda);
  ponerClave(tienda);
  const chat = crearChat(tienda);
  const ins = db.prepare("INSERT INTO messages (id, lead_id, de, texto, created_at) VALUES (?,?,'bot',?, datetime('now','-10 minutes'))");
  for (let i = 0; i < 59; i++) ins.run(uid(), chat.id, `respuesta ${i}`);
  mensaje(chat.id, 'cliente', 'Hola');

  await maybeAutoReply(tienda, chat.id);

  assert.equal(fila("SELECT 1 FROM event_log WHERE store_id = ? AND detalle LIKE '%Posible bot%'", tienda), undefined);
});
