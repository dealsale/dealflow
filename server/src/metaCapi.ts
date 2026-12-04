/**
 * Fase C: le reportamos a Meta las ventas (y los chats calificados) que salieron de sus
 * anuncios, con la API de Conversiones para mensajería (action_source=business_messaging).
 * Así Meta optimiza las campañas hacia gente que COMPRA, no solo hacia gente que escribe.
 *
 * - WhatsApp: se identifica al cliente con el ctwa_clid del clic en el anuncio + la WABA.
 * - Messenger: con el page_id y el PSID del cliente.
 * Solo se reportan chats que entraron por un anuncio (los orgánicos no le sirven a Meta).
 *
 * Se revisa cada minuto y, además, ~2 minutos después de cada pedido nuevo.
 *
 * Eventos:
 *   - Purchase: al crearse el pedido (por defecto) o cuando se entrega (si la tienda lo
 *     prefiere: contra entrega, solo cuenta lo que se cobró). Con valor y moneda COP.
 *   - LeadSubmitted: el cliente del anuncio respondió (2+ mensajes). Ayuda a Meta mientras
 *     todavía hay pocas compras.
 * Cada evento lleva event_id fijo: si se envía dos veces, Meta lo cuenta una sola.
 */
import { db, pj, registrarLog } from './db.js';

const GRAPH = process.env.GRAPH_URL || 'https://graph.facebook.com/v20.0';

db.exec(`CREATE TABLE IF NOT EXISTS capi_eventos (
  store_id TEXT NOT NULL,
  clave TEXT NOT NULL,
  evento TEXT NOT NULL,
  ref_id TEXT NOT NULL DEFAULT '',
  valor INTEGER NOT NULL DEFAULT 0,
  canal TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'enviado',
  error TEXT NOT NULL DEFAULT '',
  intentos INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (store_id, clave)
)`);

/** pixelVentas: píxel al que van las ventas por chat (WhatsApp, Messenger, Instagram). */
/** activoManual: el dueño prendió o apagó a mano el envío a campañas de clic a WhatsApp (entonces no se toca solo). */
export interface CfgCapi { activo: boolean; datasetId: string; compra: 'pedido' | 'entregado'; leads: boolean; testCode: string; pixelVentas: string; activoManual: boolean }
const DEF: CfgCapi = { activo: false, datasetId: '', compra: 'pedido', leads: true, testCode: '', pixelVentas: '', activoManual: false };

export function cfgCapi(storeId: string): CfgCapi {
  const r = db.prepare("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'meta_capi'").get(storeId) as { config: string } | undefined;
  return { ...DEF, ...pj<Partial<CfgCapi>>(r?.config || '{}', {}) };
}
export function guardarCfgCapi(storeId: string, c: Partial<CfgCapi>): CfgCapi {
  const act = cfgCapi(storeId);
  const n: CfgCapi = {
    activo: c.activo !== undefined ? !!c.activo : act.activo,
    datasetId: c.datasetId !== undefined ? String(c.datasetId).replace(/\D/g, '') : act.datasetId,
    compra: c.compra === 'entregado' ? 'entregado' : c.compra === 'pedido' ? 'pedido' : act.compra,
    leads: c.leads !== undefined ? !!c.leads : act.leads,
    testCode: c.testCode !== undefined ? String(c.testCode).trim().slice(0, 40) : act.testCode,
    pixelVentas: c.pixelVentas !== undefined ? String(c.pixelVentas).replace(/\D/g, '').slice(0, 20) : act.pixelVentas,
    activoManual: c.activoManual !== undefined ? !!c.activoManual : act.activoManual,
  };
  db.prepare(`INSERT INTO store_integrations (store_id, tipo, config, updated_at) VALUES (?, 'meta_capi', ?, datetime('now'))
    ON CONFLICT(store_id, tipo) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`).run(storeId, JSON.stringify(n));
  return n;
}

function waDe(storeId: string): { waba: string; token: string } {
  const w = db.prepare('SELECT waba_id, access_token FROM whatsapp WHERE store_id = ? AND conectado = 1').get(storeId) as { waba_id: string; access_token: string } | undefined;
  return { waba: w?.waba_id || '', token: w?.access_token || '' };
}
function tokenAds(storeId: string): string {
  return (db.prepare('SELECT access_token FROM ads_cuentas WHERE store_id = ? AND conectada = 1').get(storeId) as { access_token: string } | undefined)?.access_token || '';
}
function tokenPagina(storeId: string, pageId: string): string {
  const r = db.prepare("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'meta_paginas'").get(storeId) as { config: string } | undefined;
  return (pj<{ paginas: { pageId: string; token: string }[] }>(r?.config || '{}', { paginas: [] }).paginas || []).find((p) => p.pageId === pageId)?.token || '';
}

/** Busca (o crea) el dataset de la cuenta de WhatsApp Business. */
export async function detectarDataset(storeId: string): Promise<{ datasetId: string } | { error: string }> {
  const { waba, token } = waDe(storeId);
  if (!waba || !token) return { error: 'Conecta primero tu WhatsApp (API oficial) para encontrar el dataset.' };
  try {
    const g = await fetch(`${GRAPH}/${waba}/dataset`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    const gb = (await g.json().catch(() => ({}))) as { data?: { dataset_id?: string; id?: string }[]; id?: string; error?: { message?: string } };
    let id = gb.data?.[0]?.dataset_id || gb.data?.[0]?.id || gb.id || '';
    if (!id) {
      const p = await fetch(`${GRAPH}/${waba}/dataset`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
      const pb = (await p.json().catch(() => ({}))) as { id?: string; dataset_id?: string; error?: { message?: string } };
      id = pb.id || pb.dataset_id || '';
      if (!id) return { error: pb.error?.message || gb.error?.message || 'Meta no devolvió el dataset. Créalo en el Administrador de eventos y pega su ID.' };
    }
    guardarCfgCapi(storeId, { datasetId: id });
    return { datasetId: id };
  } catch {
    return { error: 'No pudimos hablar con Meta.' };
  }
}

interface Evento { clave: string; evento: 'Purchase' | 'LeadSubmitted'; refId: string; valor: number; time: number; canal: 'whatsapp' | 'messenger'; user: Record<string, string>; pageId?: string }

/** Datos del cliente para Meta según de dónde vino el chat. Null si no vino de un anuncio. */
function usuarioDe(storeId: string, lead: { wa_id: string; canal: string; ad_ref: string }): { canal: 'whatsapp' | 'messenger'; user: Record<string, string>; pageId?: string } | null {
  const ad = pj<{ clid?: string }>(lead.ad_ref || '{}', {});
  if ((lead.canal || 'whatsapp') === 'whatsapp') {
    const { waba } = waDe(storeId);
    if (!ad.clid || !waba) return null;
    return { canal: 'whatsapp', user: { whatsapp_business_account_id: waba, ctwa_clid: ad.clid } };
  }
  const m = String(lead.wa_id || '').match(/^fb:([^:]+):(.+)$/);
  if (lead.canal === 'messenger' && m) return { canal: 'messenger', user: { page_id: m[1], page_scoped_user_id: m[2] }, pageId: m[1] };
  return null;
}

/**
 * Meta responde #270 («apps with development access level») cuando la APP de Meta con la que se
 * hizo el token todavía no tiene el acceso a la API de anuncios aprobado. No es culpa de la tienda
 * ni se arregla reintentando: el evento queda «en espera» (sin mostrarle el error en inglés) y la
 * tienda no se vuelve a intentar en unas horas. Cuando Meta lo habilite, sale solo.
 */
const esBloqueoApp = (code: unknown, msg: string) => Number(code) === 270 || /development access level/i.test(msg);
const PAUSA_BLOQUEO_MS = 6 * 3600_000;
const pausaBloqueo = new Map<string, number>();
try {
  db.exec("UPDATE capi_eventos SET estado = 'bloqueado', error = '' WHERE estado = 'error' AND (error LIKE '%(#270)%' OR error LIKE '%development access level%')");
} catch { /* tabla nueva */ }

/** Accesos con los que se puede enviar, en orden: si uno lo rechaza Meta por la app (#270), se prueba el siguiente. */
async function accesosPara(storeId: string, cfg: CfgCapi, e: Evento): Promise<string[]> {
  const lista = e.canal === 'whatsapp' ? [waDe(storeId).token] : [tokenPagina(storeId, e.pageId || '')];
  // El token que la tienda generó en el Administrador de eventos para ese conjunto de datos (si lo puso como píxel).
  try { const { tokenDePixel } = await import('./metaPixelWeb.js'); lista.push(tokenDePixel(storeId, cfg.datasetId)); } catch { /* sin píxel */ }
  lista.push(tokenAds(storeId));
  return [...new Set(lista.filter(Boolean))];
}

async function enviar(storeId: string, cfg: CfgCapi, evs: Evento[]): Promise<void> {
  if (!evs.length) return;
  // WhatsApp con el token de WhatsApp; Messenger con el de la página; si no, el de anuncios.
  const grupos = new Map<string, { toks: string[]; lista: Evento[] }>();
  for (const e of evs) {
    const toks = await accesosPara(storeId, cfg, e);
    if (!toks.length) { anotar(storeId, e, 'error', 'No hay un acceso de Meta para enviar el evento.'); continue; }
    const k = toks.join('|');
    const g = grupos.get(k) || { toks, lista: [] };
    g.lista.push(e);
    grupos.set(k, g);
  }
  for (const { toks, lista } of grupos.values()) {
    for (let i = 0; i < lista.length; i += 50) {
      const parte = lista.slice(i, i + 50);
      const body = {
        data: parte.map((e) => ({
          event_name: e.evento,
          event_time: e.time,
          event_id: e.clave,
          action_source: 'business_messaging',
          messaging_channel: e.canal,
          user_data: e.user,
          ...(e.evento === 'Purchase' ? { custom_data: { currency: 'COP', value: e.valor } } : {}),
        })),
        ...(cfg.testCode ? { test_event_code: cfg.testCode } : {}),
        partner_agent: 'dealflow',
      };
      try {
        let err = '';
        let bloqueo = false;
        for (const tok of toks) {
          const r = await fetch(`${GRAPH}/${cfg.datasetId}/events`, {
            method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
          });
          const b = (await r.json().catch(() => ({}))) as { events_received?: number; error?: { code?: number; message?: string; error_user_msg?: string } };
          err = r.ok ? '' : b.error?.error_user_msg || b.error?.message || `Meta respondió ${r.status}.`;
          bloqueo = !r.ok && esBloqueoApp(b.error?.code, err);
          if (!bloqueo) break; // salió, o falló por otra cosa: no tiene sentido probar otro acceso
        }
        if (bloqueo) {
          for (const e of parte) anotar(storeId, e, 'bloqueado', '');
          if (!pausaBloqueo.has(storeId)) registrarLog(storeId, 'info', 'meta', 'Meta todavía no habilita el reporte de ventas a las campañas de clic a WhatsApp desde DealFlow. Las ventas quedan en espera y se envían solas cuando Meta lo habilite; las del píxel siguen saliendo.');
          pausaBloqueo.set(storeId, Date.now() + PAUSA_BLOQUEO_MS);
          continue;
        }
        for (const e of parte) anotar(storeId, e, err ? 'error' : 'enviado', err);
        if (err) registrarLog(storeId, 'warn', 'meta', `Meta no recibió ${parte.length} evento(s) de conversión: ${err}`);
        else pausaBloqueo.delete(storeId);
      } catch {
        for (const e of parte) anotar(storeId, e, 'error', 'No pudimos hablar con Meta.');
      }
    }
  }
}

function anotar(storeId: string, e: Evento, estado: string, error: string): void {
  db.prepare(`INSERT INTO capi_eventos (store_id, clave, evento, ref_id, valor, canal, estado, error) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(store_id, clave) DO UPDATE SET estado = excluded.estado, error = excluded.error, intentos = capi_eventos.intentos + 1, created_at = datetime('now')`)
    .run(storeId, e.clave, e.evento, e.refId, e.valor, e.canal, estado, error.slice(0, 300));
}

const segundos = (dt: string) => Math.floor(new Date(String(dt).replace(' ', 'T') + 'Z').getTime() / 1000);

/** Píxel al que van las ventas por chat: el de la tienda (Tienda en línea) o el primero con token. */
export async function pixelDeVentas(storeId: string): Promise<string> {
  const { tokenDePixel, pixelesDe } = await import('./metaPixelWeb.js');
  const { configTienda } = await import('./landings.js');
  // 1) El que la tienda eligió en Integraciones; 2) el de «Mi tienda»; 3) el primero con token.
  const elegido = cfgCapi(storeId).pixelVentas;
  if (elegido && tokenDePixel(storeId, elegido)) return elegido;
  const p = String(configTienda(storeId).pixelMeta || '').replace(/\D/g, '');
  if (p && tokenDePixel(storeId, p)) return p;
  return pixelesDe(storeId).find((x) => tokenDePixel(storeId, x)) || '';
}

/**
 * Ventas por chat (WhatsApp, Messenger, Instagram) → API de Conversiones del PÍXEL. No depende
 * de que el chat venga de un anuncio con ctwa_clid ni de la conexión oficial de WhatsApp: Meta
 * reconoce a la persona por su celular, nombre y ciudad (cifrados). Las ventas de la landing ya
 * se envían desde la landing; las de Shopify, desde Shopify.
 */
async function procesarVentasChat(storeId: string, cfg: CfgCapi): Promise<number> {
  const pixel = await pixelDeVentas(storeId);
  if (!pixel) return 0;
  const filtro = cfg.compra === 'entregado'
    ? "o.estado = 'Entregado'"
    : "o.estado != 'Cancelado' AND (o.estado != 'Nuevo' OR o.created_at < datetime('now', '-2 minutes'))";
  const pedidos = db.prepare(`SELECT o.id, o.numero, o.total, o.created_at, o.cliente, o.tel, o.ciudad, o.departamento, o.origen,
      (SELECT GROUP_CONCAT(i.nombre, ' + ') FROM order_items i WHERE i.order_id = o.id) productos,
      (SELECT COALESCE(SUM(i.qty),0) FROM order_items i WHERE i.order_id = o.id) cantidad
    FROM orders o
    WHERE o.store_id = ? AND ${filtro} AND o.created_at > datetime('now', '-7 days') AND o.total > 0
      AND (COALESCE(o.origen,'') IN ('whatsapp','messenger','instagram') OR (COALESCE(o.lead_id,'') != '' AND COALESCE(o.origen,'') NOT IN ('landing','shopify','web')))
      AND NOT EXISTS (SELECT 1 FROM pixel_eventos e WHERE e.store_id = o.store_id AND e.event_id = 'df-' || o.id || '-purchase' AND e.evento = 'Purchase'
                      AND (e.estado = 'enviado' OR e.intentos >= 5))
    ORDER BY o.created_at LIMIT 100`).all(storeId) as Record<string, string | number>[];
  if (!pedidos.length) return 0;
  const { enviarCompraChat } = await import('./metaPixelWeb.js');
  const ahora = Math.floor(Date.now() / 1000);
  let n = 0;
  for (const o of pedidos) {
    const partes = String(o.cliente || '').trim().split(/\s+/);
    const r = await enviarCompraChat({
      storeId, pixelId: pixel, eventId: `df-${o.id}-purchase`, valor: Number(o.total) || 0,
      time: cfg.compra === 'entregado' ? ahora : Math.min(ahora, segundos(String(o.created_at))),
      cliente: { tel: String(o.tel || ''), nombre: partes[0] || '', apellido: partes.slice(1).join(' '), ciudad: String(o.ciudad || ''), departamento: String(o.departamento || '') },
      canal: String(o.origen || 'whatsapp') || 'whatsapp',
      contenido: o.productos ? { nombre: String(o.productos).slice(0, 200), cantidad: Number(o.cantidad) || 1 } : undefined,
    });
    if (r.enviado) n++;
  }
  if (n) registrarLog(storeId, 'info', 'meta', `API de Conversiones: ${n} venta(s) por chat enviadas al píxel ${pixel}.`);
  return n;
}

/** Busca lo pendiente de una tienda y lo envía. */
/**
 * Campañas de «clic a WhatsApp»: Meta solo les atribuye las ventas que llegan al dataset de la
 * cuenta de WhatsApp Business con el ctwa_clid del clic (no las del píxel web). Con la API oficial
 * conectada se busca el dataset y se activa solo, salvo que el dueño lo haya apagado a mano.
 */
const ultimaBusqueda = new Map<string, number>();
export async function autoMensajeria(storeId: string, forzar = false): Promise<CfgCapi> {
  let cfg = cfgCapi(storeId);
  if (cfg.activoManual && !forzar) return cfg;
  const { waba, token } = waDe(storeId);
  if (!waba || !token) return cfg;
  if (!cfg.datasetId) {
    if (!forzar && Date.now() - (ultimaBusqueda.get(storeId) || 0) < 6 * 3600_000) return cfg;
    ultimaBusqueda.set(storeId, Date.now());
    const r = await detectarDataset(storeId);
    if ('error' in r) { registrarLog(storeId, 'warn', 'meta', `No encontramos el dataset de WhatsApp para reportar ventas a las campañas de clic a WhatsApp: ${r.error}`); return cfgCapi(storeId); }
    cfg = cfgCapi(storeId);
  }
  if (!cfg.activo) {
    cfg = guardarCfgCapi(storeId, { activo: true });
    registrarLog(storeId, 'info', 'meta', `Activamos el reporte de ventas a tus campañas de clic a WhatsApp (dataset ${cfg.datasetId}). Se envían también las ventas de los últimos 7 días.`);
  }
  return cfg;
}

/** Diagnóstico de clic a WhatsApp (últimos 7 días) para el panel. */
export function diagnosticoCtwa(storeId: string) {
  const chats = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN json_valid(ad_ref) AND COALESCE(json_extract(ad_ref, '$.clid'), '') != '' THEN 1 ELSE 0 END) clid
    FROM leads WHERE store_id = ? AND COALESCE(canal, 'whatsapp') = 'whatsapp' AND COALESCE(ad_id, '') != ''
      AND created_at > datetime('now', '-7 days')`).get(storeId) as { n: number; clid: number | null };
  const ventas = (db.prepare(`SELECT COUNT(*) n FROM orders o JOIN leads l ON l.id = o.lead_id
    WHERE o.store_id = ? AND o.estado != 'Cancelado' AND o.created_at > datetime('now', '-7 days')
      AND (CASE WHEN json_valid(l.ad_ref) THEN COALESCE(json_extract(l.ad_ref, '$.clid'), '') ELSE '' END) != ''`).get(storeId) as { n: number }).n;
  const ev = db.prepare(`SELECT SUM(estado = 'enviado') ok, SUM(estado = 'error') err, SUM(estado = 'bloqueado') espera FROM capi_eventos
    WHERE store_id = ? AND canal = 'whatsapp' AND evento = 'Purchase' AND created_at > datetime('now', '-7 days')`).get(storeId) as { ok: number | null; err: number | null; espera: number | null };
  const ultimoError = (db.prepare("SELECT error FROM capi_eventos WHERE store_id = ? AND estado = 'error' AND error != '' AND created_at > datetime('now', '-7 days') ORDER BY created_at DESC LIMIT 1").get(storeId) as { error: string } | undefined)?.error || '';
  // enEspera: ventas que Meta todavía no deja reportar desde DealFlow (app sin el acceso aprobado).
  return { chats: chats.n || 0, chatsConClic: chats.clid || 0, ventasDeAnuncio: ventas, enviadas: ev.ok || 0, errores: ev.err || 0, enEspera: ev.espera || 0, ultimoError };
}

/** forzar: lo pidió la tienda con «Enviar pendientes ahora» (se intenta aunque Meta lo haya frenado hace poco). */
export async function procesarCapi(storeId: string, forzar = false): Promise<number> {
  const cfg = await autoMensajeria(storeId).catch(() => cfgCapi(storeId));
  // Ventas por chat → píxel (siempre que haya píxel con token), aunque la API de mensajería esté apagada.
  const porPixel = await procesarVentasChat(storeId, cfg).catch((e) => { console.warn('[capi] ventas por chat', e); return 0; });
  if (!cfg.activo || !cfg.datasetId) return porPixel;
  if (!forzar && (pausaBloqueo.get(storeId) || 0) > Date.now()) return porPixel; // Meta frenó la app: se reintenta en unas horas
  // Los «en espera» (Meta no habilita la app) no gastan intentos: salen cuando Meta lo habilite.
  const hecho = (clave: string) => {
    const r = db.prepare('SELECT estado, intentos FROM capi_eventos WHERE store_id = ? AND clave = ?').get(storeId, clave) as { estado: string; intentos: number } | undefined;
    return !!r && (r.estado === 'enviado' || (r.estado === 'error' && r.intentos >= 5));
  };
  const evs: Evento[] = [];
  const ahora = Math.floor(Date.now() / 1000);
  // Compras. Meta acepta eventos de hasta 7 días: más viejos no se envían.
  const filtro = cfg.compra === 'entregado'
    ? "o.estado = 'Entregado'"
    : "o.estado != 'Cancelado' AND (o.estado != 'Nuevo' OR o.created_at < datetime('now', '-2 minutes'))"; // 2 min: por si el cliente cambia algo enseguida (talla, cantidad)
  const pedidos = db.prepare(`SELECT o.id, o.total, o.created_at, o.estado, l.wa_id, l.canal, l.ad_ref
    FROM orders o JOIN leads l ON l.id = o.lead_id
    WHERE o.store_id = ? AND ${filtro} AND o.created_at > datetime('now', '-7 days') AND COALESCE(l.ad_ref, '') != ''`).all(storeId) as { id: string; total: number; created_at: string; estado: string; wa_id: string; canal: string; ad_ref: string }[];
  for (const o of pedidos) {
    const clave = `df-${o.id}-purchase`;
    if (hecho(clave)) continue;
    const u = usuarioDe(storeId, o);
    if (!u || !(Number(o.total) > 0)) continue;
    evs.push({ clave, evento: 'Purchase', refId: o.id, valor: Math.round(Number(o.total)), time: cfg.compra === 'entregado' ? ahora : Math.min(ahora, segundos(o.created_at)), ...u });
  }
  // Chats calificados (respondieron) que vinieron de un anuncio.
  if (cfg.leads) {
    const leads = db.prepare(`SELECT l.id, l.wa_id, l.canal, l.ad_ref, l.created_at FROM leads l
      WHERE l.store_id = ? AND COALESCE(l.ad_ref, '') != '' AND l.created_at > datetime('now', '-7 days')
        AND l.n_cliente >= 2`).all(storeId) as { id: string; wa_id: string; canal: string; ad_ref: string; created_at: string }[];
    for (const l of leads) {
      const clave = `df-${l.id}-lead`;
      if (hecho(clave)) continue;
      const u = usuarioDe(storeId, l);
      if (!u) continue;
      evs.push({ clave, evento: 'LeadSubmitted', refId: l.id, valor: 0, time: Math.min(ahora, segundos(l.created_at)), ...u });
    }
  }
  await enviar(storeId, cfg, evs);
  return evs.length;
}

export async function estadoCapiCompleto(storeId: string) {
  const base = estadoCapi(storeId);
  const pixel = await pixelDeVentas(storeId);
  const { configTienda } = await import('./landings.js');
  const chat = db.prepare(`SELECT SUM(estado = 'enviado') enviados, COALESCE(SUM(CASE WHEN estado = 'enviado' THEN valor END), 0) valor, SUM(estado = 'error') errores
    FROM pixel_eventos WHERE store_id = ? AND evento = 'Purchase' AND landing_id LIKE 'chat:%' AND created_at > datetime('now','-30 days')`).get(storeId) as { enviados: number | null; valor: number | null; errores: number | null };
  return {
    ...base,
    pixelVentas: base.pixelVentas || String(configTienda(storeId).pixelMeta || '').replace(/\D/g, ''),
    pixelActivo: pixel, // el que de verdad se usa (tiene token)
    ventasChat30: chat.enviados || 0, valorChat30: chat.valor || 0, erroresChat30: chat.errores || 0,
  };
}

export function estadoCapi(storeId: string) {
  const c = cfgCapi(storeId);
  const tot = db.prepare(`SELECT
      SUM(estado = 'enviado' AND evento = 'Purchase') compras, COALESCE(SUM(CASE WHEN estado = 'enviado' AND evento = 'Purchase' THEN valor END), 0) valor,
      SUM(estado = 'enviado' AND evento = 'LeadSubmitted') leads, SUM(estado = 'error') errores
    FROM capi_eventos WHERE store_id = ? AND created_at > datetime('now', '-30 days')`).get(storeId) as { compras: number | null; valor: number | null; leads: number | null; errores: number | null };
  const ultimos = db.prepare('SELECT evento, valor, canal, estado, error, created_at FROM capi_eventos WHERE store_id = ? ORDER BY created_at DESC LIMIT 12').all(storeId);
  const { waba } = waDe(storeId);
  return { ...c, whatsapp: !!waba, ctwa: diagnosticoCtwa(storeId), compras30: tot.compras || 0, valor30: tot.valor || 0, leads30: tot.leads || 0, errores30: tot.errores || 0, ultimos };
}

let iniciado = false;
export function iniciarCapi(): void {
  if (iniciado) return;
  iniciado = true;
  const ronda = async () => {
    // Tiendas con la API de mensajería activa o con un píxel con token (ventas por chat → píxel).
    const tiendas = db.prepare(`SELECT DISTINCT store_id FROM store_integrations WHERE (tipo = 'meta_capi' AND config LIKE '%"activo":true%')
      OR (tipo = 'meta_pixel_web' AND config LIKE '%"token"%')
      UNION SELECT store_id FROM whatsapp WHERE conectado = 1 AND COALESCE(waba_id, '') != '' AND COALESCE(access_token, '') != ''`).all() as { store_id: string }[];
    for (const t of tiendas) await procesarCapi(t.store_id).catch((e) => console.warn('[capi]', e));
  };
  const r = () => void import('./rendimiento.js').then((m) => m.trabajo('meta.capi', ronda));
  setTimeout(r, 60_000);
  setInterval(r, 60_000); // cada minuto
}

/**
 * Llamar cuando entra o se confirma un pedido: lo reporta en ~2 minutos (no espera la
 * ronda). Si llegan varios seguidos, se agrupan en un solo envío.
 */
const pendientes = new Map<string, ReturnType<typeof setTimeout>>();
export function avisarCapi(storeId: string, demoraMs = 125_000): void {
  if (pendientes.has(storeId)) return;
  pendientes.set(storeId, setTimeout(() => {
    pendientes.delete(storeId);
    void procesarCapi(storeId).catch((e) => console.warn('[capi]', e));
  }, demoraMs));
}
