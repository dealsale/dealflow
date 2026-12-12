/**
 * Remarketing: mensajes de venta que la tienda le manda a quien ya le escribió.
 * Son los que más bloqueos y reportes de spam generan. Si alguna de estas pruebas falla,
 * podría salir publicidad a quien pidió la baja, a quien ya compró, de noche o en ráfaga.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, uid, crearTienda, conectarWhatsapp, crearChat, mensaje, crearOrden, aprobarPlantilla, fila, type Chat } from './ayudas.js';
import { enviados, reiniciarMeta, ponerHora, metaResponde } from './entorno.js';
import { crearCampana, procesarCola, audiencia, guardarCfgRemarketing, SIN_PEDIDO } from '../src/remarketing.js';
import { revisarBaja, guardarCalidadMeta } from '../src/calidad.js';

beforeEach(reiniciarMeta);

const CUERPO = 'Hola {{1}}, te escribimos de {{2}}. Todavía tenemos {{3}}.';
const paraEste = (c: Chat) => enviados().filter((l) => l.cuerpo.to === c.tel);
const envio = (c: Chat) => fila<{ estado: string; motivo: string; via: string }>('SELECT estado, motivo, via FROM remarketing_envios WHERE lead_id = ? ORDER BY creado DESC, rowid DESC', c.id);

function tiendaLista(conPlantilla = true): string {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  if (conPlantilla) aprobarPlantilla(tienda, 'seguimos_disponible', CUERPO);
  return tienda;
}
/** Un cliente que preguntó con intención de compra hace `haceHoras` y no ha comprado. */
function interesado(tienda: string, haceHoras = 72, nombre = 'Laura Gómez'): Chat {
  const chat = crearChat(tienda, { nombre });
  mensaje(chat.id, 'cliente', '¿Cuánto vale la camiseta?', haceHoras);
  db.prepare("UPDATE leads SET f_intencion = 1, ult_cliente_at = datetime('now', ?) WHERE id = ?").run(`-${Math.round(haceHoras * 60)} minutes`, chat.id);
  return chat;
}
const lanzar = (tienda: string) => crearCampana(tienda, { segmento: 'interesados', mensaje: 'seguimos_disponible', campos: {}, dias: 60, limite: 200 });
/** Deja el envío como puesto en cola hace una hora (para probar lo que pasa «después de encolar»). */
const envejecer = (c: Chat) => db.prepare("UPDATE remarketing_envios SET creado = datetime('now','-1 hour') WHERE lead_id = ?").run(c.id);

test('al lanzar un envío solo entran en cola los clientes a quienes sí se les puede escribir', () => {
  const tienda = tiendaLista();
  const bueno = interesado(tienda, 72, 'Ana Ruiz');
  const deBaja = interesado(tienda, 72, 'Beto Díaz');
  revisarBaja(tienda, deBaja.id, 'no me escriban más');
  const yaRecibio = interesado(tienda, 72, 'Carla Mora');
  db.prepare("INSERT INTO remarketing_envios (id, store_id, lead_id, tipo, mensaje, estado, enviado_at) VALUES (?,?,?,'campana','promo','enviado', datetime('now','-2 days'))").run(uid(), tienda, yaRecibio.id);
  const conversando = interesado(tienda, 0.5, 'Dora Paz');

  const r = lanzar(tienda);

  assert.ok(!('error' in r), 'se pudo lanzar');
  if ('error' in r) return;
  assert.equal(r.encolados, 1);
  assert.equal(r.excluidos, 3, 'quedan fuera: el de baja, el que ya recibió uno esta semana y el que está conversando');
  assert.equal(envio(bueno)?.estado, 'pendiente');
  for (const c of [deBaja, conversando]) assert.equal(envio(c), undefined);
});

test('con WhatsApp por QR no se permiten envíos salientes', () => {
  const tienda = tiendaLista();
  interesado(tienda);
  db.prepare("UPDATE whatsapp SET modo = 'qr' WHERE store_id = ?").run(tienda);
  const r = lanzar(tienda);
  assert.ok('error' in r);
});

test('de día sale el mensaje, con plantilla porque el cliente no escribe hace más de 24 h', async () => {
  const tienda = tiendaLista();
  const c = interesado(tienda);
  lanzar(tienda);
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 1);
  assert.equal(paraEste(c)[0].cuerpo.type, 'template');
  assert.equal(envio(c)?.estado, 'enviado');
  assert.equal(fila<{ n: number }>("SELECT n FROM proactivos_tipo WHERE store_id = ? AND tipo = 'remarketing'", tienda)?.n, 1, 'cuenta para el tope del cliente');
});

for (const hora of [7, 20, 23, 3]) {
  test(`fuera del horario de 8 a. m. a 8 p. m. (${hora}:00) no sale ningún envío`, async () => {
    const tienda = tiendaLista();
    const c = interesado(tienda);
    lanzar(tienda);
    ponerHora(hora);

    await procesarCola();

    assert.equal(paraEste(c).length, 0);
    assert.equal(envio(c)?.estado, 'pendiente', 'sigue en cola para el día');
  });
}

for (const hora of [8, 19]) {
  test(`a las ${hora}:00 sí sale`, async () => {
    const tienda = tiendaLista();
    const c = interesado(tienda);
    lanzar(tienda);
    ponerHora(hora);
    await procesarCola();
    assert.equal(paraEste(c).length, 1);
  });
}

test('sin la plantilla aprobada por Meta no sale nada: espera la aprobación', async () => {
  const tienda = tiendaLista(false);
  const c = interesado(tienda);
  lanzar(tienda);
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'pendiente_plantilla');
});

test('si Meta baja la calidad del número, la cola se queda quieta', async () => {
  const tienda = tiendaLista();
  const c = interesado(tienda);
  lanzar(tienda);
  guardarCalidadMeta(tienda, 'YELLOW');
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'pendiente');
});

test('si el cliente compró después de quedar en cola, ya no se le manda', async () => {
  const tienda = tiendaLista();
  const c = interesado(tienda);
  lanzar(tienda);
  envejecer(c);
  crearOrden(tienda, { leadId: c.id, tel: c.tel.slice(-10), estado: 'Nuevo' });
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'omitido');
  assert.match(envio(c)!.motivo, /compró/i);
});

test('si el cliente volvió a escribir después de quedar en cola, no se le manda', async () => {
  const tienda = tiendaLista();
  const c = interesado(tienda);
  lanzar(tienda);
  envejecer(c);
  mensaje(c.id, 'cliente', 'Hola, sí me interesa');
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'omitido');
});

test('si el cliente pidió la baja después de quedar en cola, no se le manda', async () => {
  const tienda = tiendaLista();
  const c = interesado(tienda);
  lanzar(tienda);
  revisarBaja(tienda, c.id, 'no me escriban más');
  ponerHora(10);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'omitido');
});

test('si Meta avisa spam o límite, la campaña se pausa sola', async () => {
  const tienda = tiendaLista();
  const a = interesado(tienda, 72, 'Ana Ruiz');
  const b = interesado(tienda, 73, 'Beto Díaz');
  const r = lanzar(tienda);
  metaResponde(() => ({ status: 400, json: { error: { message: 'spam rate limit hit', code: 131048 } } }));
  ponerHora(10);

  await procesarCola();

  assert.ok(!('error' in r));
  if ('error' in r) return;
  assert.equal(fila<{ estado: string }>('SELECT estado FROM remarketing_campanas WHERE id = ?', r.id)?.estado, 'pausada');
  assert.equal([envio(a)?.estado, envio(b)?.estado].filter((e) => e === 'enviado').length, 0);
});

test('el tope diario de la tienda frena los envíos del día', async () => {
  const tienda = tiendaLista();
  guardarCfgRemarketing(tienda, { topeDiario: 10 });
  const c = interesado(tienda);
  lanzar(tienda);
  ponerHora(10);
  const hoy = new Date().toISOString().replace('T', ' ').slice(0, 19);
  for (let i = 0; i < 10; i++) db.prepare("INSERT INTO remarketing_envios (id, store_id, lead_id, tipo, mensaje, estado, enviado_at) VALUES (?,?,?,'campana','x','enviado',?)").run(uid(), tienda, uid(), hoy);

  await procesarCola();

  assert.equal(paraEste(c).length, 0);
  assert.equal(envio(c)?.estado, 'pendiente');
});

test('«excluir a quien ya compró» saca al que tiene una venta, no al que canceló ni al que nunca pidió', () => {
  const tienda = tiendaLista();
  const compro = interesado(tienda, 72, 'Ana Ruiz');
  crearOrden(tienda, { leadId: compro.id, tel: compro.tel.slice(-10), estado: 'Entregado' });
  const cancelo = interesado(tienda, 72, 'Beto Díaz');
  crearOrden(tienda, { leadId: cancelo.id, tel: cancelo.tel.slice(-10), estado: 'Cancelado' });
  const nunca = interesado(tienda, 72, 'Carla Mora');

  const lista = audiencia(tienda, { segmentos: [], etiquetas: [], dias: 60, estadosPedido: [SIN_PEDIDO, 'Entregado', 'Cancelado'], combinar: 'alguno', excluir: { compraron: true } });
  const de = (c: Chat) => lista.find((x) => x.leadId === c.id);

  assert.match(de(compro)?.excluido || '', /Ya te compró/);
  assert.equal(de(cancelo)?.excluido, '');
  assert.equal(de(nunca)?.excluido, '');
});
