import { db, uid, pj, registrarLog } from './db.js';
import { guardarAdEnLead, refDesdeMeta, type MetaReferral } from './campana.js';
import { canjearAcceso, type AccesoMeta } from './metaToken.js';

/**
 * Canales de Meta Messaging: Facebook Messenger e Instagram DM.
 *
 * Reutiliza TODA la tubería del asistente (mismo Inbox, misma IA, mismo
 * seguimiento): un lead de estos canales se guarda con canal 'messenger' o
 * 'instagram' y con wa_id en el formato de ruteo `fb:<pageId>:<psid>` o
 * `ig:<igId>:<psid>`. El envío se hace en sendWhatsappText, que detecta ese
 * prefijo y llama aquí (así no hay que tocar el motor de IA).
 *
 * La conexión de la tienda (token de página + IG vinculado) se guarda como una
 * integración tipo 'meta_paginas'. Para el alta en un clic se usa META_APP_ID/
 * META_APP_SECRET y un Config ID de "Facebook Login for Business" con permisos
 * pages_messaging, instagram_manage_messages, pages_manage_metadata,
 * pages_read_engagement (META_MESSAGING_CONFIG_ID).
 */

const GRAPH = process.env.GRAPH_URL || 'https://graph.facebook.com/v20.0';

export interface PaginaConectada { pageId: string; nombre: string; token: string; igId?: string }

/** Páginas/IG conectados de una tienda. */
export function paginasDeTienda(storeId: string): PaginaConectada[] {
  const row = db.prepare("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'meta_paginas'").get(storeId) as { config: string } | undefined;
  if (!row) return [];
  return pj<{ paginas: PaginaConectada[] }>(row.config, { paginas: [] }).paginas || [];
}

/** Guarda/actualiza las páginas conectadas de una tienda. */
export function guardarPaginas(storeId: string, paginas: PaginaConectada[]): void {
  db.prepare(
    `INSERT INTO store_integrations (store_id, tipo, config, updated_at) VALUES (?, 'meta_paginas', ?, datetime('now'))
     ON CONFLICT(store_id, tipo) DO UPDATE SET config = excluded.config, updated_at = datetime('now')`,
  ).run(storeId, JSON.stringify({ paginas }));
}

/** Encuentra la tienda (y la página) dueña de un pageId o igId entrante. */
export function resolverPagina(routeId: string): { storeId: string; pagina: PaginaConectada } | null {
  const rows = db.prepare("SELECT store_id, config FROM store_integrations WHERE tipo = 'meta_paginas'").all() as { store_id: string; config: string }[];
  for (const r of rows) {
    const paginas = pj<{ paginas: PaginaConectada[] }>(r.config, { paginas: [] }).paginas || [];
    const pagina = paginas.find((p) => p.pageId === routeId || p.igId === routeId);
    if (pagina) return { storeId: r.store_id, pagina };
  }
  return null;
}

/** Token de página de una tienda por pageId o igId. */
function tokenDe(storeId: string, routeId: string): string {
  const p = paginasDeTienda(storeId).find((x) => x.pageId === routeId || x.igId === routeId);
  return p?.token || '';
}

/** Crea o encuentra el lead de un canal Meta y devuelve su id. */
function asegurarLeadMeta(storeId: string, canal: 'messenger' | 'instagram', routeId: string, psid: string, nombre: string): string {
  const waId = `${canal === 'instagram' ? 'ig' : 'fb'}:${routeId}:${psid}`;
  const existente = db.prepare('SELECT id FROM leads WHERE store_id = ? AND wa_id = ?').get(storeId, waId) as { id: string } | undefined;
  if (existente) {
    if (nombre) db.prepare('UPDATE leads SET nombre = ? WHERE id = ? AND (nombre = ? OR nombre = ?)').run(nombre, existente.id, waId, psid);
    return existente.id;
  }
  const id = uid();
  db.prepare('INSERT INTO leads (id, store_id, nombre, tel, etapa, asignado, wa_id, canal) VALUES (?,?,?,?,?,?,?,?)').run(
    id, storeId, nombre || (canal === 'instagram' ? 'Instagram' : 'Messenger'), '', 'Explorando', 'Asistente (bot)', waId, canal,
  );
  return id;
}

/**
 * Procesa un webhook de Messenger (object='page') o Instagram (object='instagram').
 * Crea/actualiza el lead, guarda el mensaje entrante y dispara al asistente.
 */
// Diagnóstico: cuándo llegó el último aviso de Meta por cada página (y de páginas no conectadas).
const ultimoAviso = new Map<string, string>();
const noConectadas = new Map<string, string>();

export function handleMetaWebhook(object: 'page' | 'instagram', body: unknown): void {
  const canal = object === 'instagram' ? 'instagram' : 'messenger';
  const b = body as { entry?: { id?: string; messaging?: Record<string, unknown>[]; changes?: { field?: string; value?: Record<string, unknown> }[] }[] };
  for (const entry of b.entry || []) {
    const routeId = String(entry.id || '');
    ultimoAviso.set(routeId, new Date().toISOString());
    if (!resolverPagina(routeId)) noConectadas.set(routeId, new Date().toISOString());
    // Comentarios (Facebook: campo «feed»; Instagram: «comments»).
    if (entry.changes?.length) void import('./metaComentarios.js').then((m) => m.procesarCambios(object, routeId, entry.changes || [])).catch((e) => console.error('[meta] comentarios', e));
    for (const m of entry.messaging || []) {
      const msg = m as {
        sender?: { id?: string };
        message?: { text?: string; is_echo?: boolean; attachments?: { type?: string }[]; referral?: MetaReferral };
        referral?: MetaReferral;
        postback?: { referral?: MetaReferral };
        read?: unknown;
        delivery?: unknown;
      };
      const psid = String(msg.sender?.id || '');
      if (!psid || !routeId) continue;
      const destinatario = resolverPagina(routeId);
      if (!destinatario) { console.warn(`[meta] mensaje para una página no conectada (${routeId})`); continue; }
      // Anuncio del que vino (pauta Click-to-Messenger/Instagram): puede llegar como
      // evento propio de referral, dentro del mensaje o en un postback.
      const ad = refDesdeMeta(msg.referral || msg.message?.referral || msg.postback?.referral, canal);
      // Evento de referral SIN mensaje (el clic al anuncio llega antes que el texto):
      // solo registramos de qué anuncio vino y esperamos el mensaje real.
      if (ad && !msg.message) {
        try { guardarAdEnLead(asegurarLeadMeta(destinatario.storeId, canal, routeId, psid, ''), ad); }
        catch (e) { console.error('[meta] error guardando anuncio', e); }
        continue;
      }
      if (!msg.message || msg.message.is_echo) continue; // ecos de lo que enviamos nosotros: ignorar
      const texto = String(msg.message.text || '').trim() || (msg.message.attachments?.length ? '[el cliente envió un archivo]' : '');
      if (!texto) continue;
      try {
        const leadId = asegurarLeadMeta(destinatario.storeId, canal, routeId, psid, '');
        if (ad) guardarAdEnLead(leadId, ad);
        db.prepare('UPDATE leads SET seguimiento_nivel = 0 WHERE id = ?').run(leadId);
        db.prepare("INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?, 'cliente', ?)").run(uid(), leadId, texto);
        void import('./pideSeguimiento.js').then((s) => s.revisarPideSeguimiento(destinatario.storeId, leadId, texto)).catch(() => {});
        void (async () => {
          try { const a = await import('./ai.js'); await a.maybeAutoReply(destinatario.storeId, leadId); }
          catch (e) { console.error('[meta] error IA', e); }
        })();
      } catch (e) { console.error('[meta] error procesando mensaje', e); }
    }
  }
}

/**
 * Envía un texto por Messenger/Instagram. `to` viene como `fb:<pageId>:<psid>` o
 * `ig:<igId>:<psid>`. La llama sendWhatsappText al detectar el prefijo.
 */
export async function sendMetaText(storeId: string, to: string, texto: string): Promise<{ ok: boolean; error?: string }> {
  const m = to.match(/^(fb|ig):([^:]+):(.+)$/);
  if (!m) return { ok: false, error: 'Destino de Meta inválido.' };
  const routeId = m[2];
  const psid = m[3];
  const token = tokenDe(storeId, routeId);
  if (!token) { registrarLog(storeId, 'error', 'envio', `No se envió el mensaje: la página de ${m[1] === 'ig' ? 'Instagram' : 'Messenger'} no está conectada.`); return { ok: false, error: 'Página no conectada.' }; }
  try {
    const res = await fetch(`${GRAPH}/${routeId}/messages?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: texto } }),
    });
    const rb = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) {
      const err = rb.error?.message || 'Meta no aceptó el mensaje.';
      registrarLog(storeId, 'error', 'envio', `Meta rechazó el mensaje (${m[1]}): ${err}`);
      return { ok: false, error: err };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'No pudimos hablar con Meta.' };
  }
}

/**
 * Alta en un clic: intercambia el `code` del popup de Facebook por un token de
 * usuario, lista sus páginas (con token y el IG vinculado), suscribe nuestra app
 * a los webhooks de cada página y las guarda en la tienda.
 */
export async function conectarPaginasMeta(storeId: string, acceso: AccesoMeta): Promise<{ ok: true; elegir: boolean; candidatas: PaginaCandidata[]; paginas: { nombre: string; conIg: boolean }[] } | { ok: false; error: string }> {
  try {
    // 1) acceso de la ventana de Facebook → token de usuario de larga duración.
    const t = await canjearAcceso(acceso);
    if ('error' in t) return { ok: false, error: t.error };
    const tok = { access_token: t.token };
    // 2) páginas del usuario (con token de página e IG vinculado).
    const pagRes = await fetch(`${GRAPH}/me/accounts?fields=id,name,access_token,instagram_business_account&limit=100&access_token=${encodeURIComponent(tok.access_token)}`);
    const pag = (await pagRes.json()) as { data?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string } }[]; error?: { message?: string } };
    if (!pag.data?.length) return { ok: false, error: pag.error?.message || 'No encontramos páginas para conectar. Revisa los permisos.' };
    const todas: PaginaConectada[] = pag.data.map((p) => ({ pageId: p.id, nombre: p.name, token: p.access_token, igId: p.instagram_business_account?.id }));
    // Una sola página: se conecta de una. Varias: la tienda elige cuáles (quedan esperando 30 min).
    pendientes.set(storeId, { exp: Date.now() + 30 * 60_000, paginas: todas });
    if (todas.length === 1) {
      const r = await elegirPaginasMeta(storeId, [todas[0].pageId]);
      if (!r.ok) return r;
      return { ok: true, elegir: false, candidatas: [], paginas: r.paginas };
    }
    return { ok: true, elegir: true, candidatas: candidatasDe(storeId), paginas: [] };
  } catch {
    return { ok: false, error: 'No pudimos completar la conexión con Meta.' };
  }
}

/** Una página que la tienda puede elegir tras entrar con Facebook. */
export interface PaginaCandidata { pageId: string; nombre: string; conIg: boolean; conectada: boolean; enOtraTienda: boolean }
// Páginas que devolvió Facebook y aún no se han elegido (en memoria: si el servidor reinicia, se vuelve a entrar con Facebook).
const pendientes = new Map<string, { exp: number; paginas: PaginaConectada[] }>();

/** Tiendas (distintas a esta) que ya tienen conectada esa página. */
function otrasTiendasCon(pageId: string, storeId: string): string[] {
  const rows = db.prepare("SELECT store_id, config FROM store_integrations WHERE tipo = 'meta_paginas' AND store_id != ?").all(storeId) as { store_id: string; config: string }[];
  return rows.filter((r) => (pj<{ paginas: PaginaConectada[] }>(r.config, { paginas: [] }).paginas || []).some((p) => p.pageId === pageId)).map((r) => r.store_id);
}

/** Las páginas que se pueden elegir ahora (las de la última entrada con Facebook), o [] si ya venció. */
export function candidatasDe(storeId: string): PaginaCandidata[] {
  const p = pendientes.get(storeId);
  if (!p || p.exp < Date.now()) { pendientes.delete(storeId); return []; }
  const ya = new Set(paginasDeTienda(storeId).map((x) => x.pageId));
  return p.paginas.map((x) => ({ pageId: x.pageId, nombre: x.nombre, conIg: !!x.igId, conectada: ya.has(x.pageId), enOtraTienda: otrasTiendasCon(x.pageId, storeId).length > 0 }));
}

/** Suscribe DealFlow a los avisos (mensajes y comentarios) de una página. */
async function suscribirPagina(storeId: string, p: PaginaConectada): Promise<void> {
  // Con «feed» llegan también los comentarios; si la app aún no tiene ese permiso, solo mensajes.
  let errSub = '';
  for (const campos of [SUSCRIPCION, SUSCRIPCION_MENSAJES]) {
    try {
      const sr = await fetch(`${GRAPH}/${p.pageId}/subscribed_apps?access_token=${encodeURIComponent(p.token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscribed_fields: campos }),
      });
      const sb = (await sr.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
      if (sb.success) { errSub = ''; if (campos === SUSCRIPCION_MENSAJES) registrarLog(storeId, 'warn', 'meta', `La página ${p.nombre} recibe mensajes, pero no comentarios: a la app de Meta le falta el permiso para el campo «feed».`); break; }
      errSub = sb.error?.message || 'sin detalle';
    } catch { errSub = 'no pudimos hablar con Meta'; break; }
  }
  if (errSub) registrarLog(storeId, 'warn', 'meta', `La página ${p.nombre} se conectó, pero Meta no aceptó suscribirla a los mensajes: ${errSub}.`);
}

/** Deja de recibir los avisos de una página que ya no está en ninguna tienda (mejor esfuerzo). */
async function soltarPagina(p: PaginaConectada): Promise<void> {
  if (otrasTiendasCon(p.pageId, '').length) return; // otra tienda la sigue usando
  try { await fetch(`${GRAPH}/${p.pageId}/subscribed_apps?access_token=${encodeURIComponent(p.token)}`, { method: 'DELETE', signal: AbortSignal.timeout(15_000) }); } catch { /* si falla, solo llegan avisos que se ignoran */ }
}

/**
 * Conecta SOLO las páginas elegidas. Las que la tienda ya tenía y no se marcaron se quitan (si
 * venían en la lista de Facebook); las de otra cuenta de Facebook se respetan. Una página solo
 * puede estar en UNA tienda de DealFlow: si estaba en otra, sale de allá para que sus mensajes
 * no lleguen a la tienda equivocada.
 */
export async function elegirPaginasMeta(storeId: string, pageIds: string[]): Promise<{ ok: true; paginas: { nombre: string; conIg: boolean }[] } | { ok: false; error: string }> {
  const p = pendientes.get(storeId);
  if (!p || p.exp < Date.now()) { pendientes.delete(storeId); return { ok: false, error: 'Pasó mucho tiempo: vuelve a darle «Conectar con Facebook».' }; }
  const elegidas = p.paginas.filter((x) => pageIds.includes(x.pageId));
  if (!elegidas.length) return { ok: false, error: 'Elige al menos una página.' };
  const enLista = new Set(p.paginas.map((x) => x.pageId));
  const antes = paginasDeTienda(storeId);
  const deOtraCuenta = antes.filter((x) => !enLista.has(x.pageId));
  const quitadas = antes.filter((x) => enLista.has(x.pageId) && !pageIds.includes(x.pageId));
  for (const e of elegidas) {
    for (const otra of otrasTiendasCon(e.pageId, storeId)) {
      guardarPaginas(otra, paginasDeTienda(otra).filter((x) => x.pageId !== e.pageId));
      registrarLog(otra, 'warn', 'meta', `La página ${e.nombre} se conectó en otra tienda de DealFlow: sus mensajes ya no llegan aquí.`);
    }
    await suscribirPagina(storeId, e);
  }
  guardarPaginas(storeId, [...deOtraCuenta, ...elegidas]);
  for (const q of quitadas) await soltarPagina(q);
  pendientes.delete(storeId);
  registrarLog(storeId, 'info', 'meta', `Conectadas ${elegidas.length} página(s) de Meta (Messenger/Instagram): ${elegidas.map((x) => x.nombre).join(', ')}.`);
  return { ok: true, paginas: elegidas.map((x) => ({ nombre: x.nombre, conIg: !!x.igId })) };
}

/** Quita UNA página de la tienda (sus chats se quedan; solo dejan de entrar mensajes nuevos). */
export async function quitarPaginaMeta(storeId: string, pageId: string): Promise<boolean> {
  const antes = paginasDeTienda(storeId);
  const p = antes.find((x) => x.pageId === pageId);
  if (!p) return false;
  guardarPaginas(storeId, antes.filter((x) => x.pageId !== pageId));
  await soltarPagina(p);
  registrarLog(storeId, 'info', 'meta', `Se quitó la página ${p.nombre} de Messenger/Instagram.`);
  return true;
}

/** ¿Qué canales de Meta tiene conectados la tienda? (para la UI). */
export function metaConectado(storeId: string): { messenger: boolean; instagram: boolean; paginas: string[]; detalle: { pageId: string; nombre: string; conIg: boolean }[]; candidatas: PaginaCandidata[] } {
  const paginas = paginasDeTienda(storeId);
  return {
    messenger: paginas.length > 0, instagram: paginas.some((p) => !!p.igId), paginas: paginas.map((p) => p.nombre),
    detalle: paginas.map((p) => ({ pageId: p.pageId, nombre: p.nombre, conIg: !!p.igId })),
    candidatas: candidatasDe(storeId),
  };
}

const SUSCRIPCION = 'messages,messaging_postbacks,messaging_referrals,message_reactions,feed';
const SUSCRIPCION_MENSAJES = 'messages,messaging_postbacks,messaging_referrals,message_reactions';

/**
 * Revisa por qué no llegan los mensajes de Messenger: si cada página tiene a DealFlow
 * suscrito (y con qué campos), si su acceso sirve, y cuándo llegó el último aviso de Meta.
 */
export async function diagnosticoMeta(storeId: string) {
  const appId = process.env.META_APP_ID || '';
  const paginas = paginasDeTienda(storeId);
  const out = [] as { pageId: string; nombre: string; ig: boolean; accesoOk: boolean; suscrita: boolean; campos: string[]; faltan: string[]; ultimoAviso: string; error: string }[];
  for (const p of paginas) {
    const r = { pageId: p.pageId, nombre: p.nombre, ig: !!p.igId, accesoOk: false, suscrita: false, campos: [] as string[], faltan: [] as string[], ultimoAviso: ultimoAviso.get(p.pageId) || (p.igId ? ultimoAviso.get(p.igId) || '' : ''), error: '' };
    try {
      const res = await fetch(`${GRAPH}/${p.pageId}/subscribed_apps?access_token=${encodeURIComponent(p.token)}`, { signal: AbortSignal.timeout(15_000) });
      const b = (await res.json().catch(() => ({}))) as { data?: { id?: string; name?: string; subscribed_fields?: string[] }[]; error?: { message?: string; code?: number } };
      if (b.error) r.error = b.error.code === 190 ? 'El acceso de la página venció: dale "Reconectar".' : b.error.message || 'Meta no respondió.';
      else {
        r.accesoOk = true;
        const nuestra = (b.data || []).find((a) => !appId || a.id === appId);
        r.suscrita = !!nuestra;
        r.campos = nuestra?.subscribed_fields || [];
        r.faltan = ['messages', 'messaging_postbacks', 'messaging_referrals'].filter((c) => !r.campos.includes(c));
      }
    } catch { r.error = 'No pudimos hablar con Meta.'; }
    out.push(r);
  }
  // Mensajes de Messenger que sí llegaron a esta tienda (para saber si alguna vez funcionó).
  const ultimoMsg = (db.prepare("SELECT MAX(m.created_at) t FROM messages m JOIN leads l ON l.id = m.lead_id WHERE l.store_id = ? AND l.canal IN ('messenger','instagram') AND m.de = 'cliente'").get(storeId) as { t: string | null }).t || '';
  return { paginas: out, ultimoMensaje: ultimoMsg, avisosDePaginasNoConectadas: [...noConectadas.entries()].slice(-5).map(([id, at]) => ({ id, at })) };
}

/** Vuelve a suscribir a DealFlow a los avisos de cada página conectada. */
export async function resuscribirPaginas(storeId: string): Promise<{ ok: number; errores: string[] }> {
  let ok = 0; const errores: string[] = [];
  for (const p of paginasDeTienda(storeId)) {
    // Si Meta rechaza algún campo (p. ej. "feed" sin permiso), se reintenta con los esenciales.
    let ultimo = '';
    for (const campos of [SUSCRIPCION, SUSCRIPCION_MENSAJES, 'messages,messaging_postbacks,messaging_referrals', 'messages']) {
      try {
        const res = await fetch(`${GRAPH}/${p.pageId}/subscribed_apps?access_token=${encodeURIComponent(p.token)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscribed_fields: campos }),
        });
        const b = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number } };
        if (b.success) { ok++; ultimo = ''; break; }
        ultimo = b.error?.message || 'Meta no aceptó la suscripción.';
        if (b.error?.code === 190) { ultimo = 'el acceso de la página venció: dale «Reconectar».'; break; }
      } catch { ultimo = 'no pudimos hablar con Meta.'; break; }
    }
    if (ultimo) errores.push(`${p.nombre}: ${traducirErrorSuscripcion(ultimo)}`);
  }
  return { ok, errores };
}

/** Explica en simple los rechazos típicos de Meta al suscribir una página. */
function traducirErrorSuscripcion(m: string): string {
  if (/callback|webhook|subscri.*app|app.*subscri/i.test(m)) return `${m} → En developers.facebook.com → Casos de uso → Messenger from Meta → Configuración de la API de Messenger → Webhooks, agrega la URL de devolución de llamada y el token de verificación, y suscribe "messages", "messaging_postbacks" y "messaging_referrals".`;
  if (/permission|permiso|pages_messaging|pages_manage_metadata/i.test(m)) return `${m} → Falta un permiso en la configuración de inicio de sesión: revisa que tenga pages_messaging y pages_manage_metadata, y vuelve a conectar.`;
  return m;
}
