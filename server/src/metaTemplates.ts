import { readFileSync } from 'node:fs';
import path from 'node:path';
import { db, pj } from './db.js';

/**
 * Plantillas de mensajes de Meta publicadas en TODAS las tiendas.
 *
 * El superadmin define una plantilla genérica UNA sola vez (sin nombre de
 * tienda, solo variables {{1}},{{2}}…). Al publicarla, DealFlow la crea y la
 * manda a verificación en la WABA de CADA tienda conectada por Cloud API,
 * usando el token de cada una. En WhatsApp las plantillas viven por WABA, así
 * que técnicamente es una copia por tienda, pero para el superadmin es un clic.
 */

const GRAPH = process.env.GRAPH_URL || 'https://graph.facebook.com/v20.0';

export interface Boton { tipo: 'QUICK_REPLY' | 'URL'; texto: string; url?: string }
export interface PlantillaMaestra {
  id: string; nombre: string; categoria: string; idioma: string;
  encabezado: string; cuerpo: string; pie: string; botones: Boton[]; ejemplos: string[];
}

export function leerPlantilla(row: Record<string, unknown>): PlantillaMaestra {
  return {
    id: String(row.id), nombre: String(row.nombre), categoria: String(row.categoria || 'UTILITY'),
    idioma: String(row.idioma || 'es'), encabezado: String(row.encabezado || ''),
    cuerpo: String(row.cuerpo || ''), pie: String(row.pie || ''),
    botones: pj<Boton[]>(String(row.botones || '[]'), []),
    ejemplos: pj<string[]>(String(row.ejemplos || '[]'), []),
  };
}

/** Cuántas variables {{n}} tiene un texto (la mayor n encontrada). */
function numVariables(texto: string): number {
  let max = 0;
  for (const m of texto.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/** Encabezado "{{IMAGEN}}": la plantilla lleva una FOTO arriba (p. ej. la guía), que se pone al enviarla. */
export const ENCABEZADO_IMAGEN = '{{IMAGEN}}';
const conImagen = (t: PlantillaMaestra) => t.encabezado.trim() === ENCABEZADO_IMAGEN;

/** Plantillas solo para restaurantes: no se mandan a Meta en las tiendas online (y al revés no aplica). */
export const soloRestaurante = (nombre: string) => /^(rest_|pedido_restaurante_)/.test(nombre);
const esTiendaRestaurante = (storeId: string) =>
  (db.prepare('SELECT tipo_negocio FROM stores WHERE id = ?').get(storeId) as { tipo_negocio?: string } | undefined)?.tipo_negocio === 'restaurante';
/** ¿Esta plantilla va en la cuenta de esta tienda? */
const vaEnTienda = (nombre: string, storeId: string) => !soloRestaurante(nombre) || esTiendaRestaurante(storeId);

/** Foto de ejemplo para Meta de las promociones de restaurante (una hamburguesa dibujada, sin texto). */
let fotoComida: Buffer | null = null;
async function imagenComida(): Promise<Buffer> {
  if (fotoComida) return fotoComida;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="628" viewBox="0 0 1200 628">
  <defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a3d"/><stop offset="1" stop-color="#e8452c"/></linearGradient></defs>
  <rect width="1200" height="628" fill="url(#f)"/>
  <circle cx="160" cy="120" r="70" fill="#fff" opacity=".12"/><circle cx="1080" cy="520" r="110" fill="#fff" opacity=".1"/><circle cx="1040" cy="110" r="40" fill="#fff" opacity=".14"/>
  <ellipse cx="600" cy="520" rx="330" ry="34" fill="#000" opacity=".18"/>
  <path d="M330 300 Q600 70 870 300 Z" fill="#f4a63a"/>
  <g fill="#fff3d6"><ellipse cx="500" cy="200" rx="14" ry="7"/><ellipse cx="600" cy="170" rx="14" ry="7"/><ellipse cx="700" cy="200" rx="14" ry="7"/><ellipse cx="560" cy="240" rx="14" ry="7"/><ellipse cx="650" cy="240" rx="14" ry="7"/></g>
  <path d="M320 300 h560 l-30 30 l-40 -18 l-40 22 l-45 -22 l-45 22 l-45 -22 l-45 22 l-45 -22 l-45 22 l-40 -22 l-40 18 z" fill="#5cb85c"/>
  <rect x="330" y="320" width="540" height="22" rx="8" fill="#e84c3d"/>
  <rect x="320" y="340" width="560" height="62" rx="28" fill="#6b3a1f"/>
  <path d="M330 400 h540 l-20 26 h-500 z" fill="#ffcf3f"/>
  <path d="M335 420 h530 q0 80 -80 80 h-370 q-80 0 -80 -80 z" fill="#f4a63a"/>
</svg>`;
  const sharp = (await import('sharp')).default;
  fotoComida = await sharp(Buffer.from(svg)).png().toBuffer();
  return fotoComida;
}

/**
 * Meta exige una imagen de ejemplo para crear una plantilla con foto: se sube con la API de
 * carga reanudable de la app (META_APP_ID) y se usa el "handle" que devuelve.
 */
async function subirImagenEjemplo(token: string, comida = false): Promise<{ handle: string } | { error: string }> {
  const appId = process.env.META_APP_ID || '';
  if (!appId) return { error: 'Falta META_APP_ID en el servidor para subir la imagen de ejemplo.' };
  try {
    const img = comida ? await imagenComida() : readFileSync(path.resolve(import.meta.dirname, '../assets/guia-ejemplo.png'));
    const ini = await fetch(`${GRAPH}/${appId}/uploads?file_name=${comida ? 'promo-ejemplo.png' : 'guia-ejemplo.png'}&file_length=${img.length}&file_type=image/png`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    const ij = (await ini.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!ini.ok || !ij.id) return { error: ij.error?.message || 'Meta no abrió la carga de la imagen de ejemplo.' };
    const up = await fetch(`${GRAPH}/${ij.id}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_offset: '0' }, body: new Uint8Array(img) });
    const uj = (await up.json().catch(() => ({}))) as { h?: string; error?: { message?: string } };
    return up.ok && uj.h ? { handle: uj.h } : { error: uj.error?.message || 'Meta no recibió la imagen de ejemplo.' };
  } catch { return { error: 'No pudimos subir la imagen de ejemplo a Meta.' }; }
}

/** Arma los componentes del formato que exige la Graph API de Meta. */
export function construirComponentes(t: PlantillaMaestra, handleImagen = ''): Record<string, unknown>[] {
  const comps: Record<string, unknown>[] = [];

  if (conImagen(t)) {
    comps.push({ type: 'HEADER', format: 'IMAGE', ...(handleImagen ? { example: { header_handle: [handleImagen] } } : {}) });
  } else if (t.encabezado.trim()) {
    const header: Record<string, unknown> = { type: 'HEADER', format: 'TEXT', text: t.encabezado };
    const nh = numVariables(t.encabezado);
    if (nh > 0) header.example = { header_text: [t.ejemplos[0] || 'Ejemplo'] };
    comps.push(header);
  }

  const body: Record<string, unknown> = { type: 'BODY', text: t.cuerpo };
  const nb = numVariables(t.cuerpo);
  if (nb > 0) {
    const vals: string[] = [];
    for (let i = 0; i < nb; i++) vals.push(t.ejemplos[i] || 'Ejemplo');
    body.example = { body_text: [vals] };
  }
  comps.push(body);

  if (t.pie.trim()) comps.push({ type: 'FOOTER', text: t.pie });

  if (t.botones.length) {
    const buttons = t.botones.slice(0, 10).map((b) => b.tipo === 'URL'
      ? { type: 'URL', text: b.texto, url: b.url || 'https://dealflow.sbs' }
      : { type: 'QUICK_REPLY', text: b.texto });
    comps.push({ type: 'BUTTONS', buttons });
  }
  return comps;
}

interface GraphResp { id?: string; status?: string; error?: { message?: string; error_user_msg?: string } }

/** Publica (o reintenta) una plantilla en la WABA de una tienda concreta. */
async function publicarEnTienda(wabaId: string, token: string, t: PlantillaMaestra): Promise<{ estado: string; metaId: string; motivo: string }> {
  let handle = '';
  if (conImagen(t)) {
    const h = await subirImagenEjemplo(token, soloRestaurante(t.nombre));
    if ('error' in h) return { estado: 'error', metaId: '', motivo: h.error };
    handle = h.handle;
  }
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(wabaId)}/message_templates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: t.nombre,
        language: t.idioma,
        category: t.categoria,
        allow_category_change: true,
        components: construirComponentes(t, handle),
      }),
    });
    const b = (await res.json().catch(() => ({}))) as GraphResp;
    if (!res.ok || !b.id) {
      const msg = b.error?.error_user_msg || b.error?.message || 'Meta rechazó la creación.';
      // Si ya existe con ese nombre, no es un fallo: la damos por enviada.
      if (/already exists|existe/i.test(msg)) {
        const real = await estadoEnMeta(wabaId, token, t.nombre, t.idioma);
        // Rechazada en Meta: se edita con el texto actual y vuelve a revisión.
        if (real?.estado === 'rechazada' && real.metaId) {
          const ed = await fetch(`${GRAPH}/${encodeURIComponent(real.metaId)}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ category: t.categoria, components: construirComponentes(t, handle) }),
          }).catch(() => null);
          const eb = ed ? ((await ed.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; error_user_msg?: string } }) : {};
          if (ed?.ok && eb.success !== false) return { estado: 'pendiente', metaId: real.metaId, motivo: 'Corregida y enviada de nuevo a revisión.' };
          return { estado: 'rechazada', metaId: real.metaId, motivo: eb.error?.error_user_msg || eb.error?.message || real.motivo };
        }
        return real || { estado: 'pendiente', metaId: '', motivo: 'Ya existía en esta cuenta.' };
      }
      return { estado: 'error', metaId: '', motivo: msg };
    }
    const estado = String(b.status || 'PENDING').toUpperCase();
    return {
      estado: estado === 'APPROVED' ? 'aprobada' : estado === 'REJECTED' ? 'rechazada' : 'pendiente',
      metaId: b.id, motivo: '',
    };
  } catch {
    return { estado: 'error', metaId: '', motivo: 'No pudimos conectar con Meta.' };
  }
}

/** Estado real de una plantilla (por nombre e idioma) en una WABA, o null si Meta no la encuentra. */
async function estadoEnMeta(wabaId: string, token: string, nombre: string, idioma?: string): Promise<{ estado: string; metaId: string; motivo: string } | null> {
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(wabaId)}/message_templates?name=${encodeURIComponent(nombre)}&fields=name,status,id,language,rejected_reason`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const b = (await res.json().catch(() => ({}))) as { data?: { name?: string; status?: string; id?: string; language?: string; rejected_reason?: string }[] };
    const lista = (b.data || []).filter((x) => x.name === nombre);
    const t0 = lista.find((x) => !idioma || x.language === idioma || x.language?.startsWith(idioma)) || lista[0];
    if (!t0?.status) return null;
    const st = t0.status.toUpperCase();
    const motivo = st === 'REJECTED' ? motivoRechazo(t0.rejected_reason || '') : st === 'PAUSED' ? 'Meta la pausó por baja calidad.' : st === 'DISABLED' ? 'Meta la desactivó.' : '';
    return { estado: st === 'APPROVED' ? 'aprobada' : st === 'REJECTED' || st === 'DISABLED' ? 'rechazada' : 'pendiente', metaId: t0.id || '', motivo };
  } catch { return null; }
}

/** Motivo de rechazo de Meta en palabras simples. */
function motivoRechazo(r: string): string {
  const m: Record<string, string> = {
    INVALID_FORMAT: 'Formato inválido (revisa variables y ejemplos).',
    TAG_CONTENT_MISMATCH: 'La categoría no coincide con el contenido (p. ej. marketing marcada como utilidad).',
    PROMOTIONAL: 'Meta la considera promocional: debe ir como Marketing.',
    INCORRECT_CATEGORY: 'Meta cree que no es de Utilidad (la ve como Marketing): quita frases de urgencia o de venta y deja solo la información del pedido.',
    ABUSIVE_CONTENT: 'Contenido no permitido por Meta.',
    SCAM: 'Meta la marcó como posible estafa.',
    NONE: '',
  };
  return m[r] ?? (r ? `Rechazada por Meta (${r}).` : 'Rechazada por Meta.');
}

/** Tiendas con WhatsApp por Cloud API (a las que se les puede publicar). */
function tiendasCloud(): { store_id: string; waba_id: string; access_token: string }[] {
  return db.prepare(
    "SELECT store_id, waba_id, access_token FROM whatsapp WHERE conectado = 1 AND modo = 'cloud' AND COALESCE(waba_id,'') != '' AND COALESCE(access_token,'') != ''",
  ).all() as { store_id: string; waba_id: string; access_token: string }[];
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Publica una plantilla en TODAS las tiendas Cloud API. Devuelve el resumen.
 *  NO reenvía a las tiendas que ya la tienen APROBADA (evita "revivirlas" a
 *  pendiente y volver a mandarlas a revisión sin necesidad). Publica solo donde
 *  falta o donde no quedó aprobada. */
export async function publicarEnTodas(templateId: string): Promise<{ total: number; exitosas: number; errores: number; saltadas: number }> {
  const row = db.prepare('SELECT * FROM meta_templates WHERE id = ?').get(templateId) as Record<string, unknown> | undefined;
  if (!row) return { total: 0, exitosas: 0, errores: 0, saltadas: 0 };
  const t = leerPlantilla(row);
  const tiendas = tiendasCloud();
  // Estado actual por tienda (para no tocar las que ya están aprobadas).
  const yaAprobadas = new Set(
    (db.prepare("SELECT store_id FROM meta_template_pub WHERE template_id = ? AND estado = 'aprobada'").all(templateId) as { store_id: string }[])
      .map((r) => r.store_id),
  );
  let exitosas = 0, errores = 0, saltadas = 0;
  const upsert = db.prepare(
    `INSERT INTO meta_template_pub (template_id, store_id, estado, meta_id, motivo, updated_at)
     VALUES (?,?,?,?,?,datetime('now'))
     ON CONFLICT(template_id, store_id) DO UPDATE SET estado = excluded.estado, meta_id = excluded.meta_id, motivo = excluded.motivo, updated_at = datetime('now')`,
  );
  for (const tienda of tiendas) {
    if (!vaEnTienda(t.nombre, tienda.store_id)) { saltadas++; continue; } // de restaurante: solo en restaurantes
    if (yaAprobadas.has(tienda.store_id)) { saltadas++; continue; } // ya la tiene aprobada: no la tocamos
    const r = await publicarEnTienda(tienda.waba_id, tienda.access_token, t);
    upsert.run(templateId, tienda.store_id, r.estado, r.metaId, r.motivo);
    if (r.estado === 'error' || r.estado === 'rechazada') errores++; else exitosas++;
    await dormir(250); // no atropellar la Graph API
  }
  return { total: tiendas.length, exitosas, errores, saltadas };
}

/** Publica TODAS las plantillas maestras en la WABA de UNA tienda recién conectada.
 *  Se llama al conectar WhatsApp para que las tiendas nuevas reciban las plantillas
 *  sin que el superadmin tenga que republicar a mano. Idempotente: si ya existen en
 *  esa WABA, Meta responde "already exists" y no se duplican. */
export async function publicarTodasEnTienda(storeId: string): Promise<{ total: number; exitosas: number; errores: number }> {
  const w = db.prepare(
    "SELECT waba_id, access_token FROM whatsapp WHERE store_id = ? AND conectado = 1 AND modo = 'cloud' AND COALESCE(waba_id,'') != '' AND COALESCE(access_token,'') != ''",
  ).get(storeId) as { waba_id: string; access_token: string } | undefined;
  if (!w) return { total: 0, exitosas: 0, errores: 0 };
  const plantillas = db.prepare('SELECT * FROM meta_templates').all() as Record<string, unknown>[];
  const upsert = db.prepare(
    `INSERT INTO meta_template_pub (template_id, store_id, estado, meta_id, motivo, updated_at)
     VALUES (?,?,?,?,?,datetime('now'))
     ON CONFLICT(template_id, store_id) DO UPDATE SET estado = excluded.estado, meta_id = excluded.meta_id, motivo = excluded.motivo, updated_at = datetime('now')`,
  );
  let exitosas = 0, errores = 0;
  for (const row of plantillas) {
    if (!vaEnTienda(String(row.nombre), storeId)) continue; // de restaurante: solo en restaurantes
    // Si ya está aprobada para esta tienda, no la tocamos.
    const pub = db.prepare("SELECT estado FROM meta_template_pub WHERE template_id = ? AND store_id = ?").get(row.id, storeId) as { estado: string } | undefined;
    if (pub?.estado === 'aprobada') { exitosas++; continue; }
    const r = await publicarEnTienda(w.waba_id, w.access_token, leerPlantilla(row));
    upsert.run(String(row.id), storeId, r.estado, r.metaId, r.motivo);
    if (r.estado === 'error' || r.estado === 'rechazada') errores++; else exitosas++;
    await dormir(250);
  }
  return { total: plantillas.length, exitosas, errores };
}

/** Consulta a Meta el estado real de una plantilla en cada tienda (refrescar). */
export async function sincronizarEstado(templateId: string, soloNoAprobadas = false): Promise<{ actualizadas: number }> {
  const row = db.prepare('SELECT nombre, idioma FROM meta_templates WHERE id = ?').get(templateId) as { nombre: string; idioma: string } | undefined;
  if (!row) return { actualizadas: 0 };
  const pubs = db.prepare(
    `SELECT p.store_id, p.estado, w.waba_id, w.access_token FROM meta_template_pub p
     JOIN whatsapp w ON w.store_id = p.store_id
     WHERE p.template_id = ? AND COALESCE(w.waba_id,'') != '' AND COALESCE(w.access_token,'') != ''`,
  ).all(templateId) as { store_id: string; estado: string; waba_id: string; access_token: string }[];
  const upd = db.prepare("UPDATE meta_template_pub SET estado = ?, meta_id = ?, motivo = ?, updated_at = datetime('now') WHERE template_id = ? AND store_id = ?");
  let n = 0;
  for (const p of pubs) {
    if (soloNoAprobadas && p.estado === 'aprobada') continue;
    const r = await estadoEnMeta(p.waba_id, p.access_token, row.nombre, row.idioma);
    if (r) { upd.run(r.estado, r.metaId, r.motivo, templateId, p.store_id); n++; }
    await dormir(150);
  }
  return { actualizadas: n };
}

/** Refresca TODAS las plantillas (todas las tiendas). */
export async function sincronizarTodas(soloNoAprobadas = false): Promise<{ plantillas: number; actualizadas: number }> {
  const ids = (db.prepare('SELECT id FROM meta_templates').all() as { id: string }[]).map((r) => r.id);
  let actualizadas = 0;
  for (const id of ids) actualizadas += (await sincronizarEstado(id, soloNoAprobadas)).actualizadas;
  return { plantillas: ids.length, actualizadas };
}

// ── Envío masivo en segundo plano (no depende de que la petición HTTP aguante) ──
export interface ProgresoEnvio { corriendo: boolean; plantillas: number; hechas: number; exitosas: number; errores: number; saltadas: number; inicio: string; fin: string }
export const progresoEnvio: ProgresoEnvio = { corriendo: false, plantillas: 0, hechas: 0, exitosas: 0, errores: 0, saltadas: 0, inicio: '', fin: '' };

/** Envía TODAS las plantillas a verificación en todas las tiendas donde no estén aprobadas, y luego consulta su estado real. */
export function enviarTodasEnSegundoPlano(): ProgresoEnvio {
  if (progresoEnvio.corriendo) return progresoEnvio;
  const ids = (db.prepare('SELECT id FROM meta_templates ORDER BY created_at').all() as { id: string }[]).map((r) => r.id);
  Object.assign(progresoEnvio, { corriendo: true, plantillas: ids.length, hechas: 0, exitosas: 0, errores: 0, saltadas: 0, inicio: new Date().toISOString(), fin: '' });
  void (async () => {
    try {
      for (const id of ids) {
        const r = await publicarEnTodas(id);
        progresoEnvio.exitosas += r.exitosas; progresoEnvio.errores += r.errores; progresoEnvio.saltadas += r.saltadas; progresoEnvio.hechas++;
      }
      // Meta suele aprobar las de utilidad en segundos o minutos: consultamos de una.
      await dormir(20_000);
      await sincronizarTodas(true);
    } catch (e) { console.warn('[plantillas] envío masivo falló', e); }
    finally { progresoEnvio.corriendo = false; progresoEnvio.fin = new Date().toISOString(); }
  })();
  return progresoEnvio;
}

/**
 * Manda a Meta las plantillas de restaurante (avisos del pedido y remarketing) que le falten a cada
 * restaurante con WhatsApp oficial. Las que dieron error se reintentan una vez al día.
 */
export async function publicarFaltantesRestaurantes(soloTienda = ''): Promise<number> {
  const plantillas = (db.prepare('SELECT * FROM meta_templates').all() as Record<string, unknown>[]).filter((r) => soloRestaurante(String(r.nombre)));
  if (!plantillas.length) return 0;
  const tiendas = tiendasCloud().filter((t) => esTiendaRestaurante(t.store_id) && (!soloTienda || t.store_id === soloTienda));
  const upsert = db.prepare(
    `INSERT INTO meta_template_pub (template_id, store_id, estado, meta_id, motivo, updated_at)
     VALUES (?,?,?,?,?,datetime('now'))
     ON CONFLICT(template_id, store_id) DO UPDATE SET estado = excluded.estado, meta_id = excluded.meta_id, motivo = excluded.motivo, updated_at = datetime('now')`,
  );
  let n = 0;
  for (const tienda of tiendas) {
    for (const row of plantillas) {
      const pub = db.prepare('SELECT estado, updated_at FROM meta_template_pub WHERE template_id = ? AND store_id = ?').get(row.id, tienda.store_id) as { estado: string; updated_at: string } | undefined;
      if (pub && !(pub.estado === 'error' && Date.parse(pub.updated_at.replace(' ', 'T') + 'Z') < Date.now() - 24 * 3600_000)) continue;
      const r = await publicarEnTienda(tienda.waba_id, tienda.access_token, leerPlantilla(row));
      upsert.run(String(row.id), tienda.store_id, r.estado, r.metaId, r.motivo);
      n++;
      await dormir(250);
    }
  }
  if (n) console.log(`[plantillas] restaurantes: ${n} plantilla(s) enviadas a Meta`);
  return n;
}

/** Revisa solo el estado de las que no están aprobadas cada 30 min (las aprobaciones de Meta llegan solas). */
export function iniciarRevisionPlantillas(): void {
  setInterval(() => { if (!progresoEnvio.corriendo) void sincronizarTodas(true).catch(() => {}); }, 30 * 60_000);
  setTimeout(() => { void sincronizarTodas(true).catch(() => {}); }, 90_000);
  // Plantillas de restaurante: a cada restaurante con WhatsApp oficial se le mandan las que le falten.
  if (process.env.NODE_ENV === 'production') {
    setTimeout(() => { void publicarFaltantesRestaurantes().catch((e) => console.warn('[plantillas] restaurantes', e)); }, 3 * 60_000);
    setInterval(() => { if (!progresoEnvio.corriendo) void publicarFaltantesRestaurantes().catch(() => {}); }, 6 * 3600_000);
  }
  // Plantillas retiradas: se borran de la cuenta de Meta de cada tienda y de DealFlow (una sola vez).
  if (process.env.NODE_ENV === 'production') setTimeout(() => { void retirarPlantillas(PLANTILLAS_RETIRADAS).catch((e) => console.warn('[plantillas] retirando', e)); }, 2 * 60_000);
}

/**
 * Plantillas que DealFlow ya no usa. pedido_en_oficina y pedido_en_oficina_v2: Meta las rechazó por
 * categoría (INCORRECT_CATEGORY) en todas las tiendas; quedó la v3 (pedido_en_oficina_v3).
 */
export const PLANTILLAS_RETIRADAS = ['pedido_en_oficina', 'pedido_en_oficina_v2'];

/** Borra una plantilla (por nombre, todos sus idiomas) de la WABA de una tienda. Ya borrada = ok. */
export async function borrarEnTienda(wabaId: string, token: string, nombre: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(wabaId)}/message_templates?name=${encodeURIComponent(nombre)}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000),
    });
    const j = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number; error_subcode?: number } };
    if (res.ok && j.success !== false) return { ok: true };
    // No existe en esa cuenta (nunca se publicó o ya se borró): no hay nada que borrar.
    if (/not\s*found|does not exist|no existe|couldn.t be found/i.test(j.error?.message || '') || j.error?.error_subcode === 2593002) return { ok: true };
    return { ok: false, error: j.error?.message || `HTTP ${res.status}` };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'red' }; }
}

/** Borra la plantilla en la cuenta de Meta de TODAS las tiendas con WhatsApp oficial. */
export async function borrarEnTodas(nombre: string): Promise<{ total: number; borradas: number; errores: { store_id: string; error: string }[] }> {
  const tiendas = tiendasCloud();
  const errores: { store_id: string; error: string }[] = [];
  let borradas = 0;
  for (const t of tiendas) {
    const r = await borrarEnTienda(t.waba_id, t.access_token, nombre);
    if (r.ok) borradas++; else errores.push({ store_id: t.store_id, error: r.error || 'error' });
    await dormir(300);
  }
  return { total: tiendas.length, borradas, errores };
}

/** Retira plantillas: las borra de Meta en todas las tiendas y de DealFlow. Cada una se hace una vez (si alguna tienda falla, se reintenta al reiniciar). */
export async function retirarPlantillas(nombres: string[]): Promise<void> {
  const clave = 'plantillas_retiradas';
  const hechas = new Set<string>(JSON.parse((db.prepare('SELECT valor FROM config_global WHERE clave = ?').get(clave) as { valor: string } | undefined)?.valor || '[]'));
  for (const nombre of nombres) {
    if (hechas.has(nombre)) continue;
    const r = await borrarEnTodas(nombre);
    const t = db.prepare('SELECT id FROM meta_templates WHERE nombre = ?').get(nombre) as { id: string } | undefined;
    if (t) { db.prepare('DELETE FROM meta_template_pub WHERE template_id = ?').run(t.id); db.prepare('DELETE FROM meta_templates WHERE id = ?').run(t.id); }
    console.log(`[plantillas] ${nombre} retirada: borrada en Meta en ${r.borradas}/${r.total} tiendas${r.errores.length ? ` (${r.errores.length} con error: ${r.errores.map((e) => e.error).slice(0, 3).join(' | ')})` : ''}`);
    if (!r.errores.length) hechas.add(nombre);
  }
  db.prepare("INSERT INTO config_global (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").run(clave, JSON.stringify([...hechas]));
}
