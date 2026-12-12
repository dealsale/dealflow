/**
 * Avisos de estado del pedido al cliente («va en camino», «en reparto», «entregado»…).
 * Si alguna de estas pruebas falla, al cliente le podría llegar un mensaje de madrugada,
 * repetido, o dejar de llegarle el aviso de su pedido.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda, conectarWhatsapp, crearChat, mensaje, crearOrden, aprobarPlantilla, fila } from './ayudas.js';
import { enviados, reiniciarMeta, ponerHora, textoDe } from './entorno.js';
import { procesarAvisos, PLANTILLA_ESTADO } from '../src/avisosEstado.js';
import { revisarBaja, contarProactivo, activarFrenoSpam } from '../src/calidad.js';

beforeEach(reiniciarMeta);

const aviso = (pedido: string, estado: string) => fila<{ resultado: string; detalle: string; proximo: string }>('SELECT resultado, detalle, proximo FROM avisos_estado WHERE order_id = ? AND estado = ? ORDER BY id DESC', pedido, estado);
const pasarA = (pedido: string, estado: string) => db.prepare('UPDATE orders SET estado = ? WHERE id = ?').run(estado, pedido);
const paraEste = (tel: string) => enviados().filter((l) => l.cuerpo.to === tel);

/** Tienda con WhatsApp, un chat activo y un pedido con guía que ya va en camino. */
function escenario(o: { haceHoras?: number } = {}) {
  const tienda = crearTienda('Moda Prueba');
  conectarWhatsapp(tienda);
  const chat = crearChat(tienda, { nombre: 'Laura Gómez' });
  mensaje(chat.id, 'cliente', 'Hola', o.haceHoras ?? 1);
  const pedido = crearOrden(tienda, { leadId: chat.id, tel: chat.tel.slice(-10), guia: 'GUIA12345', estado: 'En tránsito' });
  return { tienda, chat, pedido };
}

test('de día, cuando el pedido pasa a «En reparto» el cliente recibe el aviso por el chat', async () => {
  const { chat, pedido } = escenario();
  ponerHora(10);
  pasarA(pedido, 'En reparto');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 1);
  assert.equal(paraEste(chat.tel)[0].cuerpo.type, 'text');
  assert.equal(aviso(pedido, 'En reparto')?.resultado, 'enviado');
  assert.ok(fila("SELECT 1 FROM messages WHERE lead_id = ? AND de = 'bot'", chat.id), 'queda en el historial del chat');
});

for (const hora of [21, 23, 2, 6]) {
  test(`de noche (${hora}:00) no se le escribe: el aviso queda programado para la mañana`, async () => {
    const { chat, pedido } = escenario();
    ponerHora(hora);
    pasarA(pedido, 'En reparto');

    await procesarAvisos();

    assert.equal(paraEste(chat.tel).length, 0, 'no salió ningún mensaje');
    const a = aviso(pedido, 'En reparto')!;
    assert.equal(a.resultado, '', 'sigue pendiente, no se perdió');
    assert.match(a.detalle, /7 a\. m\./);
    const horaProgramada = new Date(new Date(a.proximo.replace(' ', 'T') + 'Z').getTime() - 5 * 3600_000).getUTCHours();
    assert.equal(horaProgramada, 7, 'sale a las 7 de la mañana, hora de Colombia');
  });
}

for (const hora of [7, 20]) {
  test(`a las ${hora}:00 todavía (o ya) se puede avisar`, async () => {
    const { chat, pedido } = escenario();
    ponerHora(hora);
    pasarA(pedido, 'En reparto');

    await procesarAvisos();

    assert.equal(paraEste(chat.tel).length, 1);
  });
}

test('si el cliente pidió que no le escriban, el aviso no sale', async () => {
  const { tienda, chat, pedido } = escenario();
  revisarBaja(tienda, chat.id, 'no me escriban más');
  ponerHora(10);
  pasarA(pedido, 'En reparto');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 0);
  assert.equal(aviso(pedido, 'En reparto')?.resultado, 'omitido');
});

test('con el tope de 2 mensajes del día ya gastado, el aviso no sale', async () => {
  const { tienda, chat, pedido } = escenario();
  ponerHora(10);
  contarProactivo(tienda, chat.tel, 'guia');
  contarProactivo(tienda, chat.tel, 'estado');
  pasarA(pedido, 'Entregado');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 0);
  assert.equal(aviso(pedido, 'Entregado')?.resultado, 'omitido');
  assert.match(aviso(pedido, 'Entregado')!.detalle, /tope/);
});

test('si Meta frenó el número por spam, el aviso espera (no se pierde ni se envía)', async () => {
  const { tienda, chat, pedido } = escenario();
  activarFrenoSpam(tienda);
  ponerHora(10);
  pasarA(pedido, 'En reparto');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 0);
  assert.equal(aviso(pedido, 'En reparto')?.resultado, '', 'sigue pendiente');
});

test('si el pedido avanzó dos veces antes de avisar, solo se avisa el último estado', async () => {
  const { chat, pedido } = escenario();
  ponerHora(10);
  pasarA(pedido, 'En reparto');
  pasarA(pedido, 'Entregado');

  await procesarAvisos();

  assert.equal(aviso(pedido, 'En reparto')?.resultado, 'omitido');
  assert.equal(aviso(pedido, 'Entregado')?.resultado, 'enviado');
  assert.equal(paraEste(chat.tel).length, 1, 'un solo mensaje');
});

test('pasadas 24 h sin que el cliente escriba, el aviso va con la plantilla aprobada', async () => {
  const { tienda, chat, pedido } = escenario({ haceHoras: 40 });
  aprobarPlantilla(tienda, PLANTILLA_ESTADO);
  ponerHora(10);
  pasarA(pedido, 'En reparto');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 1);
  assert.equal(paraEste(chat.tel)[0].cuerpo.type, 'template');
  assert.match(textoDe(paraEste(chat.tel)[0]), /GUIA12345/);
  assert.equal(aviso(pedido, 'En reparto')?.resultado, 'plantilla');
});

test('pasadas 24 h y sin plantilla aprobada, no se envía texto libre: queda para reintentar', async () => {
  const { chat, pedido } = escenario({ haceHoras: 40 });
  ponerHora(10);
  pasarA(pedido, 'En reparto');

  await procesarAvisos();

  assert.equal(paraEste(chat.tel).length, 0);
  assert.equal(aviso(pedido, 'En reparto')?.resultado, '');
  assert.match(aviso(pedido, 'En reparto')!.detalle, /Reintento/);
});

test('los estados internos (Nuevo, Confirmado) no generan aviso automático', async () => {
  const tienda = crearTienda();
  const pedido = crearOrden(tienda, { tel: '3001110000', estado: 'Nuevo' });
  pasarA(pedido, 'Confirmado');
  assert.equal(fila('SELECT 1 FROM avisos_estado WHERE order_id = ?', pedido), undefined);
});
