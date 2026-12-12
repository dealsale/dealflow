/**
 * Messenger/Instagram: elegir cuáles páginas de la cuenta de Facebook atiende cada tienda, y más
 * de una cuenta publicitaria por tienda.
 * Si alguna de estas pruebas falla, los mensajes de una página podrían llegar a la tienda
 * equivocada, o el gasto de una cuenta publicitaria quedarse por fuera de las estadísticas.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, crearTienda } from './ayudas.js';
import { llamadas, reiniciarMeta, metaResponde } from './entorno.js';
import { conectarPaginasMeta, elegirPaginasMeta, quitarPaginaMeta, paginasDeTienda, resolverPagina, metaConectado } from '../src/meta.js';
import { guardarSeleccion, guardarExtras, cuentasExtra, usarComoPrincipal, estadoCuenta, desconectar } from '../src/metaAds.js';
import { sincronizarInsights } from '../src/metaInsights.js';

process.env.META_APP_ID = 'app-prueba';
process.env.META_APP_SECRET = 'secreto-prueba';

beforeEach(reiniciarMeta);

const PAGINAS = [
  { id: 'pag-ropa', name: 'Ropa Linda', access_token: 'tk-ropa', instagram_business_account: { id: 'ig-ropa' } },
  { id: 'pag-zapatos', name: 'Zapatos Ya', access_token: 'tk-zapatos' },
  { id: 'pag-bolsos', name: 'Bolsos Top', access_token: 'tk-bolsos' },
];
/** Facebook de mentira: entrega el acceso, las páginas de la cuenta y acepta suscripciones. */
function facebookCon(paginas = PAGINAS): void {
  metaResponde((l) => {
    if (l.url.includes('/oauth/access_token')) return { status: 200, json: { access_token: 'usuario-largo' } };
    if (l.url.includes('/me/accounts')) return { status: 200, json: { data: paginas } };
    if (l.url.includes('/subscribed_apps')) return { status: 200, json: { success: true } };
    return undefined;
  });
}
const nombres = (storeId: string) => paginasDeTienda(storeId).map((p) => p.nombre).sort();
const suscritas = () => llamadas.filter((l) => l.metodo === 'POST' && l.url.includes('/subscribed_apps')).map((l) => l.url.split('/subscribed_apps')[0].split('/').pop());

// ── Páginas de Facebook ──

test('con varias páginas en la cuenta de Facebook no se conecta ninguna hasta que la tienda elige', async () => {
  facebookCon();
  const t = crearTienda();
  const r = await conectarPaginasMeta(t, { accessToken: 'corto' });
  assert.ok(r.ok && r.elegir);
  assert.equal(r.ok && r.candidatas.length, 3);
  assert.deepEqual(nombres(t), []);
  assert.deepEqual(suscritas(), []);
});

test('solo quedan conectadas (y suscritas) las páginas que la tienda marcó', async () => {
  facebookCon();
  const t = crearTienda();
  await conectarPaginasMeta(t, { accessToken: 'corto' });
  const r = await elegirPaginasMeta(t, ['pag-ropa', 'pag-bolsos']);
  assert.ok(r.ok);
  assert.deepEqual(nombres(t), ['Bolsos Top', 'Ropa Linda']);
  assert.deepEqual(suscritas().sort(), ['pag-bolsos', 'pag-ropa']);
  assert.equal(resolverPagina('pag-zapatos'), null);
  assert.equal(resolverPagina('ig-ropa')?.storeId, t, 'el Instagram de la página elegida también llega a la tienda');
});

test('con una sola página en la cuenta se conecta de una, sin preguntar', async () => {
  facebookCon([PAGINAS[0]]);
  const t = crearTienda();
  const r = await conectarPaginasMeta(t, { accessToken: 'corto' });
  assert.ok(r.ok && !r.elegir);
  assert.deepEqual(nombres(t), ['Ropa Linda']);
});

test('dos tiendas con la misma cuenta de Facebook atienden páginas distintas', async () => {
  facebookCon();
  const a = crearTienda('Tienda A'), b = crearTienda('Tienda B');
  await conectarPaginasMeta(a, { accessToken: 'corto' });
  await elegirPaginasMeta(a, ['pag-ropa']);
  await conectarPaginasMeta(b, { accessToken: 'corto' });
  await elegirPaginasMeta(b, ['pag-zapatos']);
  assert.equal(resolverPagina('pag-ropa')?.storeId, a);
  assert.equal(resolverPagina('pag-zapatos')?.storeId, b);
});

test('una página no queda en dos tiendas: al elegirla en otra, se avisa y sale de la primera', async () => {
  facebookCon();
  const a = crearTienda('Tienda A'), b = crearTienda('Tienda B');
  await conectarPaginasMeta(a, { accessToken: 'corto' });
  await elegirPaginasMeta(a, ['pag-ropa', 'pag-zapatos']);

  const r = await conectarPaginasMeta(b, { accessToken: 'corto' });
  const ropa = r.ok ? r.candidatas.find((c) => c.pageId === 'pag-ropa') : undefined;
  assert.equal(ropa?.enOtraTienda, true, 'antes de elegirla se avisa que está en otra tienda');
  await elegirPaginasMeta(b, ['pag-ropa']);

  assert.deepEqual(nombres(a), ['Zapatos Ya']);
  assert.deepEqual(nombres(b), ['Ropa Linda']);
  assert.equal(resolverPagina('pag-ropa')?.storeId, b);
});

test('al volver a elegir, las páginas desmarcadas se quitan y se pueden quitar de a una', async () => {
  facebookCon();
  const t = crearTienda();
  await conectarPaginasMeta(t, { accessToken: 'corto' });
  await elegirPaginasMeta(t, ['pag-ropa', 'pag-zapatos']);
  await conectarPaginasMeta(t, { accessToken: 'corto' });
  assert.deepEqual(metaConectado(t).candidatas.filter((c) => c.conectada).map((c) => c.pageId).sort(), ['pag-ropa', 'pag-zapatos']);
  await elegirPaginasMeta(t, ['pag-zapatos', 'pag-bolsos']);
  assert.deepEqual(nombres(t), ['Bolsos Top', 'Zapatos Ya']);

  assert.equal(await quitarPaginaMeta(t, 'pag-bolsos'), true);
  assert.deepEqual(nombres(t), ['Zapatos Ya']);
  assert.equal(await quitarPaginaMeta(t, 'pag-bolsos'), false);
});

test('no se puede elegir sin haber entrado con Facebook, ni dejar la lista vacía', async () => {
  facebookCon();
  const t = crearTienda();
  const sin = await elegirPaginasMeta(t, ['pag-ropa']);
  assert.equal(sin.ok, false);
  await conectarPaginasMeta(t, { accessToken: 'corto' });
  const vacia = await elegirPaginasMeta(t, []);
  assert.equal(vacia.ok, false);
  const ajena = await elegirPaginasMeta(t, ['pagina-de-otro']);
  assert.equal(ajena.ok, false, 'no se conecta una página que Facebook no entregó para esta cuenta');
  assert.deepEqual(nombres(t), []);
});

// ── Cuentas publicitarias ──

function conAds(storeId: string): void {
  db.prepare("INSERT INTO ads_cuentas (store_id, access_token) VALUES (?, 'tk-ads')").run(storeId);
  const r = guardarSeleccion(storeId, { adAccountId: 'act_111', adAccountNombre: 'Cuenta Uno', moneda: 'COP', pageId: 'pag-ropa', pageNombre: 'Ropa Linda' });
  assert.ok(r.ok);
}

test('una tienda puede tener varias cuentas publicitarias: una principal y las adicionales', () => {
  const t = crearTienda();
  conAds(t);
  guardarExtras(t, [{ id: 'act_222', nombre: 'Cuenta Dos', moneda: 'COP' }, { id: 'act_111', nombre: 'Repetida', moneda: 'COP' }, { id: 'no-es-cuenta', nombre: 'x', moneda: '' }]);
  const e = estadoCuenta(t);
  assert.equal(e.adAccountId, 'act_111');
  assert.deepEqual(e.extras.map((x) => x.id), ['act_222'], 'la principal no se repite entre las adicionales y lo que no es una cuenta se descarta');
});

test('se trae el gasto de todas las cuentas publicitarias, no solo de la principal', async () => {
  const t = crearTienda();
  conAds(t);
  guardarExtras(t, [{ id: 'act_222', nombre: 'Cuenta Dos', moneda: 'COP' }]);
  const fila = (ad: string, gasto: string) => ({ ad_id: ad, ad_name: ad, date_start: new Date().toISOString().slice(0, 10), spend: gasto, impressions: '10', reach: '8', clicks: '1' });
  metaResponde((l) => {
    if (l.url.includes('/act_111/insights')) return { status: 200, json: { data: [fila('anuncio-uno', '1000')] } };
    if (l.url.includes('/act_222/insights')) return { status: 200, json: { data: [fila('anuncio-dos', '2500')] } };
    return { status: 200, json: {} };
  });
  const r = await sincronizarInsights(t, 3);
  assert.deepEqual(r, { ok: true, filas: 2 });
  const filas = db.prepare('SELECT ad_id, gasto FROM ads_insights WHERE store_id = ? ORDER BY ad_id').all(t);
  assert.deepEqual(filas, [{ ad_id: 'anuncio-dos', gasto: 2500 }, { ad_id: 'anuncio-uno', gasto: 1000 }]);
});

test('si una cuenta adicional falla, la principal igual se guarda y queda anotado cuál falló', async () => {
  const t = crearTienda();
  conAds(t);
  guardarExtras(t, [{ id: 'act_222', nombre: 'Cuenta Dos', moneda: 'COP' }]);
  metaResponde((l) => {
    if (l.url.includes('/act_111/insights')) return { status: 200, json: { data: [{ ad_id: 'anuncio-uno', date_start: new Date().toISOString().slice(0, 10), spend: '1000' }] } };
    if (l.url.includes('/act_222/insights')) return { status: 400, json: { error: { message: 'Sin permiso para esa cuenta', code: 200 } } };
    return { status: 200, json: {} };
  });
  const r = await sincronizarInsights(t, 3);
  assert.deepEqual(r, { ok: true, filas: 1 });
  const s = db.prepare('SELECT error FROM ads_sync WHERE store_id = ?').get(t) as { error: string };
  assert.match(s.error, /Cuenta Dos/);
});

test('se puede cambiar cuál cuenta es la principal sin perder la otra', () => {
  const t = crearTienda();
  conAds(t);
  guardarExtras(t, [{ id: 'act_222', nombre: 'Cuenta Dos', moneda: 'USD' }]);
  assert.ok(usarComoPrincipal(t, 'act_222').ok);
  const e = estadoCuenta(t);
  assert.equal(e.adAccountId, 'act_222');
  assert.equal(e.moneda, 'USD');
  assert.deepEqual(e.extras.map((x) => x.id), ['act_111']);
  assert.ok(usarComoPrincipal(t, 'act_999').error, 'una cuenta que no está en la lista no se puede poner de principal');
});

test('una tienda con una sola cuenta publicitaria funciona igual que antes, y al desconectar se limpian las adicionales', async () => {
  const t = crearTienda();
  conAds(t);
  assert.deepEqual(cuentasExtra(t), []);
  metaResponde((l) => (l.url.includes('/act_111/insights') ? { status: 200, json: { data: [] } } : { status: 200, json: {} }));
  assert.deepEqual(await sincronizarInsights(t, 3), { ok: true, filas: 0 });
  assert.equal(llamadas.filter((l) => l.url.includes('/insights')).length, 1);

  guardarExtras(t, [{ id: 'act_222', nombre: 'Cuenta Dos', moneda: 'COP' }]);
  desconectar(t);
  assert.deepEqual(cuentasExtra(t), []);
  assert.equal(estadoCuenta(t).conectada, false);
});
