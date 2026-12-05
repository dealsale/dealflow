import './envLocal.js'; // claves locales de prueba (solo en el PC)
import { noCaerPorPromesas } from './protegerRutas.js';
import './landings.js'; // tablas del Creador de landings (los pagos aprobados las usan)
import express from 'express';
import compression from 'compression';
import { medirPeticiones } from './rendimiento.js';
import { drive } from './drive.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { api, webhooks } from './routes.js';
import './cambiosPedido.js'; // columnas y disparador de la hora de la guía (antes de cualquier ruta)
import { proveedorApi } from './proveedores.js';
import { mcpRouter } from './mcp.js';
import { db } from './db.js';
import { ipCliente, ipsCandidatas } from './ipCliente.js';
import { paginaTienda } from './tiendaPublica.js';
import { paginaApp, cspIncrustada } from './shopifyApp.js';
import { seed } from './seed.js';
import { seedPlantillas } from './seedPlantillas.js';
import { seedAcademy, seedAcademyCursoVisual, limpiarAcademyRemarketing } from './seedAcademy.js';
import { restoreQrSessions } from './waqr.js';
import { congelarSiFalta } from './plantillas.js';
import { iniciarSincronizacionDespachos } from './despachos.js';
import './avisosEstado.js'; // cola de avisos de estado al cliente (crea su trigger al arrancar)
import { iniciarSeguimiento } from './seguimiento.js';

seed();
seedPlantillas();
seedAcademy();
seedAcademyCursoVisual();
limpiarAcademyRemarketing();
congelarSiFalta();
restoreQrSessions();
iniciarSincronizacionDespachos();
import('./metaTemplates.js').then((m) => m.iniciarRevisionPlantillas()).catch(() => {});
// Recepción de WhatsApp: tiendas a las que Meta no les manda los mensajes a DealFlow (conectadas a
// mano sin suscripción) se arreglan solas al arrancar y cada 6 horas.
if (process.env.NODE_ENV === 'production') {
  const revisarRecepcion = () => void import('./bloqueos.js').then((m) => m.revisarRecepcionTodas()).catch((e) => console.warn('[whatsapp] revisando recepción', e));
  setTimeout(revisarRecepcion, 3 * 60_000).unref?.();
  setInterval(revisarRecepcion, 6 * 3600_000).unref?.();
}
import('./effiApi.js').then((m) => m.iniciarAutoVinculoEffi()).catch(() => {});
import('./bold.js').then((m) => m.iniciarBold()).catch((e) => console.error('[bold]', e));
import('./estudio.js').then((m) => m.iniciarEstudio()).catch((e) => console.error('[estudio]', e));
import('./ugc.js').then((m) => m.iniciarUgc()).catch((e) => console.error('[ugc]', e));
import('./estudioMeta.js').then((m) => m.iniciarEstudioMeta()).catch((e) => console.error('[estudio-meta]', e));
import('./papelera.js').then((m) => m.iniciarRespaldos()).catch((e) => console.error('[respaldos]', e));
import('./dropiSync.js').then((m) => m.iniciarSyncDropi()).catch((e) => console.error('[dropi-sync]', e));
import('./shopifyPedidos.js').then((m) => m.iniciarEnviosShopify()).catch((e) => console.error('[shopify]', e));
import('./logistica.js').then((m) => m.iniciarGuiasEffi()).catch((e) => console.error('[logistica]', e));
import('./landings.js').then((m) => m.iniciarRevisionDominios()).catch((e) => console.error('[dominios]', e));
// Fotos livianas (WebP al tamaño justo) de las landings publicadas que ya existían.
if (process.env.FOTOS_LANDING_PREPARAR !== 'off') {
  setTimeout(() => {
    void (async () => {
      const filas = db.prepare("SELECT store_id, datos FROM landings WHERE estado = 'publicada' ORDER BY updated_at DESC").all() as { store_id: string; datos: string }[];
      const n = await (await import('./imagenesLanding.js')).prepararFotosExistentes(filas);
      console.log(`[landings] fotos livianas listas: ${n} nuevas en ${filas.length} landings publicadas`);
    })().catch((e) => console.warn('[landings] no se pudieron preparar las fotos livianas', e));
  }, 45_000).unref();
}
import('./correo.js').then((m) => m.iniciarCorreos()).catch((e) => console.error('[correo]', e));
import('./reporteDiario.js').then((m) => m.iniciarReporteDiario()).catch((e) => console.error('[reporte-diario]', e));
// Bodega DealFlow: despacha los pedidos confirmados de sus productos, reintenta y avisa a los proveedores.
import('./bodegaDF.js').then((m) => m.iniciarBodegaDF()).catch((e) => console.error('[bodega-df]', e));
// Envíos del bot que fallaron por un problema pasajero: se reintentan solos (el bot no suelta el chat).
import('./wa.js').then((w) => { setInterval(() => { void w.reintentarEnviosBot().catch((e) => console.error('[wa] reintentos', e)); }, 90_000).unref?.(); if (process.env.NODE_ENV === 'production') setTimeout(() => { void w.retomarChatsAlArrancar(); }, 45_000).unref?.(); }).catch((e) => console.error('[wa] reintentos', e));
import('./avisosEstado.js').then((m) => m.iniciarAvisosEstado()).catch((e) => console.error('[avisos]', e));
import('./remarketing.js').then((m) => m.iniciarRemarketing()).catch((e) => console.error('[remarketing]', e));
import('./calidad.js').then((m) => m.iniciarVigilanciaCalidad()).catch((e) => console.error('[calidad]', e));
import('./shopifyApp.js').then((m) => m.iniciarCobroShopify()).catch((e) => console.error('[shopify-cobro]', e));
import('./metaInsights.js').then((m) => m.iniciarInsights()).catch((e) => console.error('[ads]', e));
import('./adsManager.js').then((m) => m.iniciarAdsManager()).catch((e) => console.error('[anuncios]', e));
import('./adsAlertas.js').then((m) => m.iniciarAlertasAds()).catch((e) => console.error('[anuncios] alertas', e));
import('./metaCapi.js').then((m) => m.iniciarCapi()).catch((e) => console.error('[capi]', e));
import('./metaPixelWeb.js').then((m) => m.iniciarPixelWeb()).catch((e) => console.error('[pixel-web]', e));
setTimeout(() => { void import('./media.js').then((m) => m.reconvertirGuias()).catch(() => {}); }, 30_000);
iniciarSeguimiento();
import('./versiones.js').then((m) => m.iniciarResumenLeads()).catch((e) => console.error('[leads] resumen', e));

const app = express();
app.disable('x-powered-by');
// Compresión de las respuestas (JSON del panel, HTML, JS): el panel de una tienda grande
// bajaba 3 MB sin comprimir en cada carga; comprimido es 5 a 8 veces menos.
app.use(medirPeticiones);
app.use(compression({ threshold: 1024 }) as unknown as express.RequestHandler);
// Guardamos el cuerpo crudo de los webhooks para poder validar su firma HMAC
// (Meta y Wompi firman el JSON tal cual llegó; reserializarlo cambiaría la firma).
app.use(
  express.json({
    limit: '25mb', // fotos/videos viajan como data URLs
    verify: (req, _res, buf) => {
      if ((req.url || '').startsWith('/webhooks/')) (req as { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);
// Los callbacks de Meta (eliminación de datos, desautorización) llegan como
// application/x-www-form-urlencoded con el campo `signed_request`. El parser de
// JSON no los toca, así que agregamos también el de formularios (coexisten: cada
// uno solo actúa sobre su propio Content-Type).
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieParser());

if (process.env.NODE_ENV !== 'production') {
  app.use(cors({ origin: ['http://localhost:5173', 'http://localhost:5183'], credentials: true }));
}

// Dominio propio de una tienda (tutienda.com/producto): solo se sirven sus landings,
// sus imágenes y su formulario; nada del panel de DealFlow responde en ese dominio.
// ip: la que se le manda a Meta con los eventos de la landing (para revisar que sea la del visitante y no la de Cloudflare).
app.get('/l/ping', (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ df: 'landings', host: String(req.headers['x-df-host'] || req.headers['x-forwarded-host'] || req.headers.host || ''), ip: ipCliente(req), candidatas: ipsCandidatas(req) }); });
app.use(async (req, res, next) => {
  const host = String(req.headers['x-df-host'] || req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!host || /(^|\.)dealflow\.(sbs|co)(:\d+)?$|^localhost|^127\.|railway\.app(:\d+)?$/.test(host)) return next();
  const L = await import('./landings.js');
  const storeId = L.tiendaDeHost(host);
  if (!storeId) {
    // El dominio de las landings sin tienda (dflw.store, www., landings.): a la página de DealFlow.
    const h = host.replace(/:\d+$/, '');
    if (L.RAIZ_LANDINGS && (h === L.RAIZ_LANDINGS || h.endsWith('.' + L.RAIZ_LANDINGS)) && req.path !== '/l/ping') return res.redirect(302, 'https://dealflow.sbs');
    return next();
  }
  if (/^\/l\/(media|api)\//.test(req.path) || req.path === '/l/sdk.js') return next();
  const origen = `https://${host.replace(/:\d+$/, '')}`;
  if (req.path === '/robots.txt') return res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /l/api/\nSitemap: ${origen}/sitemap.xml\n`);
  if (req.path === '/llms.txt') {
    // Ficha corta de la tienda para los asistentes de IA (lo revisa PageSpeed en «Navegación con agentes»).
    if (!L.tiendaEnLinea(storeId)) return res.status(404).end();
    const t = L.configTienda(storeId);
    const lineas = [`# ${t.nombre || 'Tienda'}`, '', `> ${(t.descripcion || t.titulo || 'Tienda online en Colombia').replace(/\s+/g, ' ').trim()}`, '', 'Pago contra entrega y envíos a toda Colombia.', '', '## Productos', '',
      ...L.catalogoTienda(storeId).map((p) => `- [${p.nombre}](${origen}/${p.slug})${p.precio ? `: $${Math.round(p.precio).toLocaleString('es-CO')}` : ''}`)];
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.type('text/markdown; charset=utf-8').send(lineas.join('\n') + '\n');
  }
  if (req.path === '/sitemap.xml') { if (!L.tiendaEnLinea(storeId)) return res.status(404).end(); return res.type('application/xml').send(L.sitemapTienda(storeId, origen)); }
  const m = req.method === 'GET' ? req.path.match(/^\/([a-z0-9-]{0,60})\/?$/i) : null;
  // Página de gracias de una landing en modo código: /<landing>/gracias
  const mg = req.method === 'GET' ? req.path.match(/^\/([a-z0-9-]{1,60})\/gracias\/?$/i) : null;
  if (mg) {
    const lg = L.landingDeTienda(storeId, mg[1]);
    const fila = lg ? db.prepare('SELECT * FROM landings WHERE id = ?').get(lg.id) as Record<string, unknown> | undefined : undefined;
    if (!fila) return res.status(404).type('html').send(L.paginaNoDisponible(L.configTienda(storeId), 'Página no disponible', 'Esta página no existe.', { href: '/', texto: 'Ver la tienda' }));
    const LC = await import('./landingCodigo.js');
    res.set(LC.cabecerasCodigo(false));
    return res.type('html').send(LC.htmlPublico(fila, 'gracias', '/')!);
  }
  res.setHeader('Cache-Control', 'no-cache');
  const humano = !/bot|crawl|spider|facebookexternalhit/i.test(String(req.headers['user-agent'] || ''));
  // Raíz: la página de inicio de la tienda (todos sus productos, o la landing que eligió).
  if (m && !m[1]) {
    // Restaurante: su carta en línea (con ?mesa=<código> si viene del QR de una mesa).
    if ((await import('./restaurante.js')).esRestaurante(storeId)) {
      if (!L.tiendaEnLinea(storeId)) return res.status(404).type('html').send(L.paginaNoDisponible(L.configTienda(storeId), 'Restaurante en pausa', 'Este restaurante no está recibiendo pedidos en línea en este momento. Vuelve pronto.'));
      return res.type('html').send(await (await import('./carta.js')).paginaCarta(storeId, { origen, mesa: String(req.query.mesa || '') }));
    }
    const ini = L.inicioTienda(storeId, '/', origen);
    if (!ini) return res.status(404).type('html').send(L.paginaNoDisponible(L.configTienda(storeId), 'Tienda en pausa', 'Esta tienda no está disponible en este momento. Vuelve pronto.'));
    if (ini.landingId && humano) L.contarVista(ini.landingId);
    return res.type('html').send(ini.html);
  }
  const l = m ? L.landingDeTienda(storeId, m[1]) : null;
  if (!l) return res.status(404).type('html').send(L.tiendaEnLinea(storeId)
    ? L.paginaNoDisponible(L.configTienda(storeId), 'Producto no disponible', 'Este producto ya no está disponible o cambió de dirección.', { href: '/', texto: 'Ver la tienda' })
    : L.paginaNoDisponible(L.configTienda(storeId), 'Tienda en pausa', 'Esta tienda no está disponible en este momento. Vuelve pronto.'));
  if (humano) L.contarVista(l.id);
  {
    const fila = db.prepare('SELECT * FROM landings WHERE id = ?').get(l.id) as Record<string, unknown>;
    const LC = await import('./landingCodigo.js');
    const propio = LC.htmlPublico(fila, 'landing', '/'); // código propio o plantilla de la tienda
    if (propio) { res.set(LC.cabecerasCodigo(false)); return res.type('html').send(propio); } // en el dominio de la tienda no hay sesión de DealFlow
  }
  res.type('html').send(L.renderLanding(l.datos, { id: l.id, inicio: '/', tienda: L.configTienda(storeId), url: `${origen}/${m![1]}` }));
});
// Conector de Claude (MCP + OAuth): /mcp, /oauth/*, /.well-known/* y /api/conector.
app.use(mcpRouter);
// Portal de proveedores: su propia sesión (no pasa por la API del panel).
app.use('/api/proveedor', proveedorApi);
// Drive del equipo (drive.dealflow.sbs): archivos en el Google Drive de DealFlow.
app.use('/api/drive', drive);
app.use('/api', api);
app.use('/webhooks', webhooks);
const BASE_PUBLICA = (process.env.PUBLIC_APP_URL || 'https://app.dealflow.sbs').replace(/\/+$/, '');
// Landings públicas del Creador de landings: /l/<tienda>/<landing>, sus imágenes y el formulario.
// Script de DealFlow para las landings en modo código.
app.get('/l/sdk.js', async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.type('application/javascript').send((await import('./landingCodigo.js')).SDK);
});
app.get('/l/media/:storeId/:file', async (req, res) => {
  const p = (await import('./landings.js')).archivoPublico(req.params.storeId, req.params.file);
  if (!p) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  // ?w=828 → la misma foto en WebP y a ese ancho (mucho más liviana); si falla, la original.
  const w = Number(req.query.w);
  if (w > 0) {
    const opt = await (await import('./imagenesLanding.js')).fotoOptimizada(req.params.storeId, p, w).catch(() => null);
    if (opt) { res.type('image/webp'); return res.sendFile(opt); }
  }
  res.sendFile(p);
});
app.get('/l/:tienda', async (req, res) => {
  const L = await import('./landings.js');
  const t = String(req.params.tienda).toLowerCase();
  const s = db.prepare('SELECT id FROM stores WHERE slug = ?').get(t) as { id: string } | undefined;
  res.setHeader('Cache-Control', 'no-cache');
  if (s && (await import('./restaurante.js')).esRestaurante(s.id)) {
    if (!L.tiendaEnLinea(s.id)) return res.status(404).type('html').send(L.paginaNoDisponible(L.configTienda(s.id), 'Restaurante en pausa', 'Este restaurante no está recibiendo pedidos en línea en este momento. Vuelve pronto.'));
    return res.type('html').send(await (await import('./carta.js')).paginaCarta(s.id, { origen: BASE_PUBLICA, mesa: String(req.query.mesa || '') }));
  }
  const ini = s ? L.inicioTienda(s.id, `/l/${t}/`, BASE_PUBLICA) : null;
  if (!ini) return res.status(404).type('html').send(L.paginaNoDisponible(s ? L.configTienda(s.id) : null, s ? 'Tienda en pausa' : 'Página no disponible', s ? 'Esta tienda no está disponible en este momento. Vuelve pronto.' : 'Esta página no existe.'));
  res.type('html').send(ini.html);
});
// Gracias de una landing en modo código, dentro de app.dealflow.sbs (aislada).
app.get('/l/:tienda/:slug/gracias', async (req, res) => {
  const L = await import('./landings.js');
  const l = L.landingPublica(req.params.tienda, req.params.slug);
  const fila = l ? db.prepare('SELECT * FROM landings WHERE id = ?').get(l.id) as Record<string, unknown> | undefined : undefined;
  if (!fila) return res.status(404).type('html').send(L.paginaNoDisponible(null, 'Página no disponible', 'Esta página no existe.'));
  const LC = await import('./landingCodigo.js');
  res.set(LC.cabecerasCodigo(true));
  res.type('html').send(LC.htmlPublico(fila, 'gracias', `/l/${String(req.params.tienda).toLowerCase()}/`)!);
});
app.get('/l/:tienda/:slug', async (req, res) => {
  const L = await import('./landings.js');
  const l = L.landingPublica(req.params.tienda, req.params.slug);
  res.setHeader('Cache-Control', 'no-cache');
  if (!l) return res.status(404).type('html').send(L.paginaNoDisponible(null, 'Página no disponible', 'Este producto ya no está disponible o cambió de dirección.', { href: `/l/${String(req.params.tienda).toLowerCase()}/`, texto: 'Ver la tienda' }));
  if (!/bot|crawl|spider|facebookexternalhit/i.test(String(req.headers['user-agent'] || ''))) L.contarVista(l.id);
  const t = String(req.params.tienda).toLowerCase();
  {
    const fila = db.prepare('SELECT * FROM landings WHERE id = ?').get(l.id) as Record<string, unknown>;
    const LC = await import('./landingCodigo.js');
    const propio = LC.htmlPublico(fila, 'landing', `/l/${t}/`);
    if (propio) { res.set(LC.cabecerasCodigo(true)); return res.type('html').send(propio); } // en app.dealflow.sbs corre aislado de la sesión
  }
  res.type('html').send(L.renderLanding(l.datos, { id: l.id, inicio: `/l/${t}/`, tienda: L.configTienda(l.storeId), url: `${BASE_PUBLICA}/l/${t}/${String(req.params.slug).toLowerCase()}` }));
});
// Pedido desde la carta en línea de un restaurante (o desde el QR de una mesa).
app.post('/l/api/carta/:storeId/pedido', async (req, res) => {
  const ip = ipCliente(req) || String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const r = await (await import('./carta.js')).pedidoWeb(String(req.params.storeId), req.body || {}, ip);
  if ('error' in r) return res.status(400).json(r);
  res.json(r);
});
// Las landings en modo código servidas aisladas (origen "null") llaman este endpoint
// desde otro origen: se permite sin cookies (no usa sesión).
app.options('/l/api/:id/pedido', (_req, res) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' }); res.status(204).end(); });
app.post('/l/api/:id/pedido', async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  const ip = ipCliente(req) || String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); // la del visitante, no la de Cloudflare
  const r = await (await import('./landings.js')).pedidoLanding(req.params.id, req.body || {}, ip, String(req.headers['user-agent'] || ''), ipCliente(req));
  if ('error' in r) return res.status(400).json(r);
  res.json(r);
});
// Eventos del píxel que también van por la API de Conversiones (sendBeacon: texto plano, sin preflight).
app.post('/l/api/:id/evento', express.text({ type: '*/*', limit: '4kb' }), (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.status(204).end();
  let b: Record<string, unknown> = {};
  try { b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch { return; }
  const ip = ipCliente(req) || String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  void import('./landings.js').then((L) => L.eventoLanding(req.params.id, b, ip, String(req.headers['user-agent'] || ''), ipCliente(req))).catch(() => {});
});
app.get('/salud', (_req, res) =>
  res.json({
    ok: true,
    // Marca de build para saber qué versión está en vivo (sube al desplegar).
    build: 'restaurantes-f3-carta-12051241',
    // Con el volumen de Railway montado en /srv/data, esto lo confirma.
    datosPersistentes: process.env.RAILWAY_VOLUME_MOUNT_PATH === '/srv/data' || undefined,
    // Diagnóstico de almacenamiento: si dataDir NO apunta al volumen, la base es
    // EFÍMERA y se reinicia en cada deploy (aparecen tiendas demo, no deja entrar).
    almacenamiento: {
      dataDir: process.env.DATA_DIR || './data (EFÍMERO — sin persistencia)',
      volumenMontado: process.env.RAILWAY_VOLUME_MOUNT_PATH || '(sin volumen)',
      persistente: !!process.env.DATA_DIR && !!process.env.RAILWAY_VOLUME_MOUNT_PATH
        && process.env.DATA_DIR.startsWith(process.env.RAILWAY_VOLUME_MOUNT_PATH),
    },
    // Conteo real de la base (sin datos sensibles). Sirve para saber si la base
    // tiene TUS tiendas o arrancó vacía (solo la demo). Si tiendas <= 1, la base
    // que está leyendo la app es nueva/vacía aunque el volumen sea persistente.
    contenido: (() => {
      try {
        return {
          tiendas: (db.prepare('SELECT COUNT(*) n FROM stores').get() as { n: number }).n,
          usuarios: (db.prepare('SELECT COUNT(*) n FROM users').get() as { n: number }).n,
          pedidos: (db.prepare('SELECT COUNT(*) n FROM orders').get() as { n: number }).n,
        };
      } catch { return { tiendas: -1, usuarios: -1, pedidos: -1 }; }
    })(),
    // Diagnóstico de la conexión en un clic: SOLO dice si las variables están
    // puestas (true/false), nunca su valor. Las tres deben estar en true para
    // que aparezca el botón "Conexión automática".
    metaSignup: {
      appId: !!process.env.META_APP_ID,
      appSecret: !!process.env.META_APP_SECRET,
      configId: !!process.env.META_CONFIG_ID,
      listo: !!(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_CONFIG_ID),
      // El App ID y el Config ID NO son secretos (se envían al navegador en cada
      // sesión). Los mostramos para poder identificar cuál configuración usa esta
      // instancia. El App Secret nunca se muestra.
      appIdValor: process.env.META_APP_ID || '',
      configIdValor: process.env.META_CONFIG_ID || '',
      // Config usada para Messenger/Instagram + Ads. Si no hay una específica,
      // cae en la de WhatsApp. Debe traer los permisos de páginas y anuncios.
      messagingConfigId: !!(process.env.META_MESSAGING_CONFIG_ID || process.env.META_CONFIG_ID),
      messagingConfigIdValor: process.env.META_MESSAGING_CONFIG_ID || process.env.META_CONFIG_ID || '',
    },
    verifyToken: !!process.env.WHATSAPP_VERIFY_TOKEN,
    // Web Push listo cuando ambas llaves VAPID están puestas (nunca muestra su valor).
    webPush: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
  }),
);

// En producción el mismo servidor sirve el panel (app/dist) y, en el dominio
// raíz configurado, la landing. La app vive en app.<dominio> (o en cualquier
// otro host, como la URL de Railway, para no romper nada).
const APP_DIST = process.env.APP_DIST || path.resolve(import.meta.dirname, '../../app/dist');
const LANDING = process.env.LANDING_PATH || [path.resolve(APP_DIST, '..', 'landing.html'), path.resolve(import.meta.dirname, '../../landing.html')].find((p) => existsSync(p)) || path.resolve(APP_DIST, '..', 'landing.html');
const LANDING_HOSTS = (process.env.LANDING_HOSTS || 'dealflow.sbs,www.dealflow.sbs,zennku.sbs,www.zennku.sbs')
  .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
// Dominios: la landing vive en el dominio raíz (dealflow.sbs) y la app en
// app.<dominio>. Se navega entre ambos en la MISMA pestaña. El comodín
// *.dealflow.sbs ya no se usa para tiendas: cualquier otro subdominio vuelve a
// la landing (salvo academy.<dominio>, el portal educativo).
const raizDe = (host: string) => host.replace(/^(www|app|academy)\./, '');
const esHostLanding = (host: string) => LANDING_HOSTS.includes(host);
const esHostApp = (host: string) => LANDING_HOSTS.some((h) => host === 'app.' + raizDe(h));
const raizDeSub = (host: string) => LANDING_HOSTS.map(raizDe).find((r) => host.endsWith('.' + r)) || '';
// Caché: el HTML NUNCA se guarda (así nadie tiene que hundir Ctrl+Shift+R tras un
// despliegue); los archivos con huella de versión (/assets/*) sí, por un año.
const SIN_CACHE = 'no-cache, no-store, must-revalidate';
const enviarHtml = (res: express.Response, archivo: string) => { res.setHeader('Cache-Control', SIN_CACHE); res.sendFile(archivo); };
if (existsSync(APP_DIST)) {
  // Guía de Tienda en línea (antes del estático: es una carpeta con sus capturas y no debe redirigir a «/»).
  app.get(/^\/tutorial-tienda-en-linea\/?$/i, (_req, res) => enviarHtml(res, path.join(APP_DIST, 'tutorial-tienda-en-linea', 'index.html')));
  // Manual de marca para diseñadores (dealflow.sbs/marca y en cualquier host).
  app.get(/^\/marca\/?$/i, (_req, res) => enviarHtml(res, path.join(APP_DIST, 'marca', 'index.html')));
  app.use(express.static(APP_DIST, {
    index: false, // sirve /logo.png y /assets/* en cualquier host
    setHeaders: (res, ruta) => {
      if (/[\\/]assets[\\/]/.test(ruta)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  // Landing de campañas (dropshipping con IA) para pautar: /dropshipping y /ads.
  // El número de WhatsApp del CTA sale de LANDING_WA (solo dígitos, ej. 573001234567).
  const ADS_CANDIDATOS = [
    process.env.LANDING_ADS_PATH,
    path.resolve(APP_DIST, '..', 'dropshipping.html'),
    path.resolve(import.meta.dirname, '../../dropshipping.html'),
  ].filter(Boolean) as string[];
  const ADS_FILE = ADS_CANDIDATOS.find((p) => existsSync(p));
  let adsHtml = '';
  if (ADS_FILE) {
    const waNum = (process.env.LANDING_WA || '').replace(/\D/g, '');
    const waLink = 'https://wa.me/' + waNum + '?text=' + encodeURIComponent('Hola, quiero más información sobre el dropshipping con IA de DealFlow');
    adsHtml = readFileSync(ADS_FILE, 'utf8').replace(/__WA_LINK__/g, waLink);
  }
  const ENTRADAS_APP = /^\/(entrar|registro|login|panel|app|academy|proveedores|drive|escritorio|llamada)(\/|$)/i;
  const urlEn = (req: express.Request, host: string) => `${req.protocol === 'http' && !/^localhost/.test(host) ? 'https' : req.protocol}://${host}${req.originalUrl}`;

  app.get(/^\/(?!api|webhooks).*/, (req, res) => {
    const host = (req.hostname || '').toLowerCase();
    const esLanding = existsSync(LANDING);
    const esAds = /^\/(dropshipping|ads|dropshipping-ia)\/?$/i.test(req.path);
    const esInicio = /^\/(inicio|home)\/?$/i.test(req.path);
    // Enlace público de un archivo del Drive del equipo: drive.dealflow.sbs/d/<código>.
    const mD = req.path.match(/^\/d\/([A-Za-z0-9_-]{8,40})\/?$/);
    if (mD) return res.redirect(302, `/api/drive/publico/${mD[1]}${req.query.descargar === '1' ? '?descargar=1' : ''}`);
    // Tutoriales en vivo (página propia, en cualquier host).
    if (/^\/tutoriales\/?$/i.test(req.path)) return enviarHtml(res, path.join(APP_DIST, 'tutoriales.html'));
    // App de Shopify incrustada en el panel de Shopify (solo se deja enmarcar por Shopify).
    if (/^\/shopify\/app\/?$/i.test(req.path)) {
      res.setHeader('Content-Security-Policy', cspIncrustada(String(req.query.shop || '').toLowerCase()));
      res.setHeader('Cache-Control', SIN_CACHE);
      return res.type('html').send(paginaApp());
    }
    // Página pública de cada tienda (la "URL de la tienda" que pide Dropi), en cualquier host.
    const mTienda = req.path.match(/^\/tienda\/([a-z0-9-]{1,60})\/?$/i);
    if (mTienda) {
      const html = paginaTienda(mTienda[1]);
      return html ? res.type('html').send(html) : res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><title>Tienda no encontrada</title><p style="font-family:system-ui;padding:24px">Tienda no encontrada.</p>');
    }

    // 1) Dominio raíz (dealflow.sbs / www): solo la landing. Las puertas de la app
    //    llevan a app.<dominio> en la misma pestaña.
    if (esHostLanding(host)) {
      if (ENTRADAS_APP.test(req.path)) return res.redirect(302, urlEn(req, 'app.' + raizDe(host)));
      if (esAds) return adsHtml ? (res.setHeader('Cache-Control', SIN_CACHE), res.type('html').send(adsHtml)) : res.status(404).send('Landing no disponible.');
      return esLanding ? enviarHtml(res, LANDING) : res.status(404).send('Landing no disponible.');
    }
    // 2) app.<dominio>: siempre la app (sin sesión, el inicio de sesión). El logo
    //    (/inicio) y la landing de campañas viven en el dominio raíz.
    if (esHostApp(host)) {
      if (esInicio) return res.redirect(302, `https://${raizDe(host)}/`);
      if (esAds) return res.redirect(302, `https://${raizDe(host)}${req.path}`);
      return enviarHtml(res, path.join(APP_DIST, 'index.html'));
    }
    // 3) academy.<dominio>: el portal educativo (lo resuelve la app). Cualquier
    //    otro subdominio del comodín vuelve a la landing.
    const raiz = raizDeSub(host);
    if (raiz) {
      if (/^academy\./.test(host) && !esInicio) return enviarHtml(res, path.join(APP_DIST, 'index.html'));
      // proveedores.<dominio>: el portal de proveedores (lo resuelve la app).
      if (/^proveedores\./.test(host)) return enviarHtml(res, path.join(APP_DIST, 'index.html'));
      // drive.<dominio>: el Drive del equipo DealFlow (lo resuelve la app).
      if (/^drive\./.test(host)) return enviarHtml(res, path.join(APP_DIST, 'index.html'));
      return res.redirect(302, `https://${raiz}/`);
    }
    // 4) Otros hosts (URL de Railway, localhost): como siempre, la landing para el
    //    visitante sin sesión y la app para quien ya entró.
    if (esAds) return adsHtml ? (res.setHeader('Cache-Control', SIN_CACHE), res.type('html').send(adsHtml)) : res.status(404).send('Landing no disponible.');
    if (esInicio) return esLanding ? enviarHtml(res, LANDING) : res.redirect('/');
    if (/^\/academy(\/|$)/i.test(req.path)) return enviarHtml(res, path.join(APP_DIST, 'index.html'));
    const tieneSesion = !!(req.cookies && req.cookies['df_token']);
    if (esLanding && !ENTRADAS_APP.test(req.path) && !tieneSesion) return enviarHtml(res, LANDING);
    enviarHtml(res, path.join(APP_DIST, 'index.html'));
  });
  console.log('[web] landing en', LANDING_HOSTS.join(', '), '· app en app.<dominio>');
}

// Red de seguridad: cualquier error no capturado en una ruta se registra con su
// mensaje y stack REAL (no solo el fragmento de Express) y devuelve JSON limpio,
// para no dejar caer un 500 opaco.
app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(`[error] ${req.method} ${req.originalUrl}:`, err instanceof Error ? err.stack || err.message : err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Ocurrió un error en el servidor. Intenta de nuevo.' });
});

const PORT = Number(process.env.PORT) || 3001;
noCaerPorPromesas();
app.listen(PORT, () => console.log(`DealFlow API escuchando en :${PORT}`));
