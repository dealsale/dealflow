/**
 * Varias tiendas de Shopify en UNA tienda de DealFlow: la primera es la principal (productos y
 * cobro del plan) y las demás son adicionales que solo traen sus pedidos.
 * Si alguna de estas pruebas falla, los pedidos de una tienda Shopify podrían no llegar, llegar a
 * la tienda equivocada, o marcarse como enviados en el Shopify que no es.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda, pedidosDe, fila } from './ayudas.js';
import { aShopify, reiniciarMeta, shopifyResponde } from './entorno.js';
import { cifrarTexto } from '../src/cifrado.js';
import { vincularConCodigo, shopsExtra, shopDeTienda, desconectarShop, procesarWebhook } from '../src/shopifyApp.js';
import { credShopify, credsShopify, credShopifyDe } from '../src/shopify.js';
import { traerPedidosRecientes, marcarEnviadoShopify } from '../src/shopifyPedidos.js';

beforeEach(reiniciarMeta);

let serie = 0;
/** Deja una tienda Shopify «instalada con la app» y lista para vincular con su código. */
function instalar(nombre: string): { shop: string; llave: string; codigo: string } {
  const n = ++serie;
  const shop = `${nombre}-${n}.myshopify.com`;
  const llave = `llave-${nombre}-${n}`;
  const codigo = (0xA00000 + n).toString(16).toUpperCase();
  db.prepare("INSERT INTO shopify_tiendas (shop, token, scope, codigo, codigo_exp, token_exp) VALUES (?,?,?,?,?,?)")
    .run(shop, cifrarTexto(llave), 'read_orders', codigo, Date.now() + 3600_000, Date.now() + 24 * 3600_000);
  return { shop, llave, codigo };
}
const vincular = (storeId: string, t: { codigo: string }) => { const r = vincularConCodigo(storeId, t.codigo); assert.ok(!('error' in r), JSON.stringify(r)); };

/** Un pedido como lo entrega Shopify por su API. */
const nodo = (id: number, nombre: string) => ({
  id: `gid://shopify/Order/${id}`, legacyResourceId: String(id), name: nombre, createdAt: new Date().toISOString(), note: '', displayFinancialStatus: 'PENDING',
  customAttributes: [], totalPriceSet: { shopMoney: { amount: '90000' } }, shippingLines: { nodes: [] }, phone: '',
  shippingAddress: { name: 'Laura Gómez', address1: 'Calle 10 # 20-30', address2: '', city: 'Medellín', province: 'Antioquia', phone: '' },
  billingAddress: null, lineItems: { nodes: [{ title: 'Camiseta', variantTitle: '', quantity: 1, sku: '', originalUnitPriceSet: { shopMoney: { amount: '90000' } } }] },
});
/** Shopify de mentira: cada llave (cada tienda) devuelve sus propios pedidos. */
function shopifyTiene(porLlave: Record<string, ReturnType<typeof nodo>[]>): void {
  shopifyResponde((l) => {
    const q = String(l.cuerpo.query || '');
    if (q.includes('orders(')) return { status: 200, json: { data: { orders: { nodes: porLlave[l.llave] || [] } } } };
    if (q.includes('fulfillmentOrders')) return { status: 200, json: { data: { order: { fulfillmentOrders: { nodes: [{ id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN' }] } } } } };
    if (q.includes('fulfillmentCreate')) return { status: 200, json: { data: { fulfillmentCreate: { userErrors: [] } } } };
    return { status: 200, json: { data: { shop: { name: 'Tienda' } } } };
  });
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('la primera tienda Shopify queda como principal y la segunda como adicional', () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  assert.equal(credShopify(df)?.shop, a.shop);
  assert.deepEqual(shopsExtra(df), []);

  vincular(df, b);
  assert.equal(credShopify(df)?.shop, a.shop, 'la principal no cambia al agregar otra');
  assert.deepEqual(shopsExtra(df).map((x) => x.shop), [b.shop]);
  assert.deepEqual(credsShopify(df).map((c) => c.shop), [a.shop, b.shop]);
});

test('el cobro del plan sigue saliendo de la tienda principal, no de la última agregada', () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  assert.equal(shopDeTienda(df), a.shop);
});

test('llegan a DealFlow los pedidos de todas las tiendas Shopify, cada uno con su tienda', async () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  shopifyTiene({ [a.llave]: [nodo(1001, '#1001')], [b.llave]: [nodo(2001, '#2001'), nodo(2002, '#2002')] });

  const r = await traerPedidosRecientes(df, true);
  assert.ok(!('error' in r), JSON.stringify(r));
  assert.equal('nuevos' in r && r.nuevos, 3);
  const pedidos = pedidosDe(df);
  assert.equal(pedidos.length, 3);
  assert.deepEqual(pedidos.map((p) => [p.shopify_id, p.shopify_shop]).sort(), [['1001', a.shop], ['2001', b.shop], ['2002', b.shop]]);

  // Una segunda revisión no duplica nada.
  const r2 = await traerPedidosRecientes(df, true);
  assert.equal('nuevos' in r2 && r2.nuevos, 0);
  assert.equal(pedidosDe(df).length, 3);
});

test('si una tienda Shopify falla, los pedidos de la otra igual llegan y se avisa cuál falló', async () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  shopifyResponde((l) => (l.llave === a.llave
    ? { status: 401, json: { errors: 'Invalid API key or access token' } }
    : { status: 200, json: { data: { orders: { nodes: [nodo(3001, '#3001')] } } } }));

  const r = await traerPedidosRecientes(df, true);
  assert.ok(!('error' in r), JSON.stringify(r));
  assert.equal(pedidosDe(df).length, 1);
  assert.match('aviso' in r ? r.aviso : '', new RegExp(a.shop.replace(/\./g, '\\.')));
});

test('el aviso de pedido nuevo de una tienda adicional crea el pedido en la misma tienda de DealFlow', async () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  procesarWebhook('orders/create', b.shop, 'aviso-1', { id: 4001, name: '#4001', total_price: '50000', line_items: [{ title: 'Tenis', quantity: 1, price: '50000' }], shipping_address: { name: 'Ana Ruiz', city: 'Cali' } });
  for (let i = 0; i < 40 && !pedidosDe(df).length; i++) await espera(50);
  const p = pedidosDe(df);
  assert.equal(p.length, 1);
  assert.equal(p[0].shopify_shop, b.shop);
});

test('un pedido se marca como enviado en SU tienda Shopify, no en la principal', async () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  shopifyTiene({ [b.llave]: [nodo(5001, '#5001')] });
  await traerPedidosRecientes(df, true);
  const p = pedidosDe(df)[0];
  db.prepare("UPDATE orders SET guia = '123456', transportadora = 'Servientrega' WHERE id = ?").run(p.id);
  aShopify.length = 0;

  assert.equal(await marcarEnviadoShopify(df, p.id), true);
  assert.ok(aShopify.length >= 2);
  assert.ok(aShopify.every((l) => l.llave === b.llave), 'todas las llamadas deben ir con la llave de la tienda del pedido');
  assert.equal(fila('SELECT shopify_fulfilled f FROM orders WHERE id = ?', p.id)!.f, 1);
});

test('al quitar una tienda adicional, deja de revisarse y la principal sigue igual', async () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  desconectarShop(df, b.shop);
  assert.deepEqual(shopsExtra(df), []);
  assert.equal(credShopify(df)?.shop, a.shop);
  assert.equal(credShopifyDe(df, b.shop), null);

  shopifyTiene({ [a.llave]: [], [b.llave]: [nodo(6001, '#6001')] });
  await traerPedidosRecientes(df, true);
  assert.equal(pedidosDe(df).length, 0);
  // Solo cuentan las consultas de pedidos (al vincular también se pregunta el nombre de cada tienda).
  const dePedidos = aShopify.filter((l) => String(l.cuerpo.query || "").includes("orders("));
  assert.ok(dePedidos.length >= 1 && dePedidos.every((l) => l.llave === a.llave));
});

test('si se desinstala la app de la principal, la adicional pasa a ser la principal y conserva las opciones', () => {
  const df = crearTienda();
  const a = instalar('ropa'), b = instalar('zapatos');
  vincular(df, a);
  vincular(df, b);
  db.prepare("UPDATE store_integrations SET config = json_set(config, '$.confirmar', json('false')) WHERE store_id = ? AND tipo = 'shopify'").run(df);

  procesarWebhook('app/uninstalled', a.shop, 'aviso-2', {});
  assert.equal(credShopify(df)?.shop, b.shop);
  assert.deepEqual(shopsExtra(df), []);
  assert.equal(shopDeTienda(df), b.shop);
  const cfg = JSON.parse(fila<{ config: string }>("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'shopify'", df)!.config);
  assert.equal(cfg.confirmar, false);
});

test('una tienda Shopify solo puede estar en una tienda de DealFlow: al vincularla en otra, sale de la primera', () => {
  const df1 = crearTienda('Uno'), df2 = crearTienda('Dos');
  const a = instalar('ropa'), b = instalar('zapatos'), c = instalar('bolsos');
  vincular(df1, a);
  vincular(df1, b);
  vincular(df2, c);
  // La adicional de la tienda Uno se vincula ahora en la tienda Dos.
  db.prepare('UPDATE shopify_tiendas SET codigo = ?, codigo_exp = ? WHERE shop = ?').run('ABCDEF', Date.now() + 3600_000, b.shop);
  vincular(df2, { codigo: 'ABCDEF' });
  assert.deepEqual(shopsExtra(df1), []);
  assert.deepEqual(shopsExtra(df2).map((x) => x.shop), [b.shop]);
});

test('una tienda de DealFlow con una sola Shopify funciona igual que antes', async () => {
  const df = crearTienda();
  const a = instalar('ropa');
  vincular(df, a);
  shopifyTiene({ [a.llave]: [nodo(7001, '#7001')] });
  const r = await traerPedidosRecientes(df, true);
  assert.deepEqual(r, { nuevos: 1, revisados: 1, aviso: '' });
  desconectarShop(df, '');
  assert.equal(credShopify(df), null);
});
