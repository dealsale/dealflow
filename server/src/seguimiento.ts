import { db, uid, pj } from './db.js';
import { idiomaDe, seguimientoRespaldo } from './idioma.js';
import { sendWhatsappText, sendWhatsappMedia, marcarEnviado } from './wa.js';

// Seguimiento PERSONALIZADO: qué pasos ya salieron en este silencio del cliente.
// Se guarda junto con la hora del último mensaje del cliente: si el cliente vuelve a
// escribir esa hora cambia y los pasos arrancan de cero solos.
try { db.exec("ALTER TABLE leads ADD COLUMN seguimiento_pasos TEXT NOT NULL DEFAULT ''"); } catch { /* ya existe */ }

/** Un mensaje del seguimiento personalizado (lo arma la tienda en Asistente → Cómo vende). */
export interface PasoSeguimiento {
  id: string;
  /** silencio: X tiempo desde el último mensaje del cliente · inicio: no contestó al primer mensaje del bot · accion: X tiempo después de que el bot hizo algo. */
  cuando: 'silencio' | 'inicio' | 'accion';
  accion?: 'fotos' | 'precio' | 'datos';
  espera: number;
  unidad: 'min' | 'h';
  /** ia: lo redacta la IA según el chat (con una indicación opcional) · texto: el mensaje exacto de la tienda. */
  contenido: 'ia' | 'texto';
  texto?: string;
  guia?: string;
  media?: { url: string; mime: string; nombre: string } | null;
}
export interface ConfigSeguimiento { personalizado?: boolean; pasos?: PasoSeguimiento[] }

const MAX_ESPERA_MIN = 23 * 60; // dentro de la ventana de 24 h de Meta
const esperaMin = (p: PasoSeguimiento) => Math.min(MAX_ESPERA_MIN, Math.max(1, Math.round((Number(p.espera) || 0) * (p.unidad === 'h' ? 60 : 1))));

/** Qué hizo el bot, leído de sus mensajes (no cuentan los recordatorios). */
const ACCIONES: Record<NonNullable<PasoSeguimiento['accion']>, (m: { tipo: string; texto: string }) => boolean> = {
  fotos: (m) => m.tipo === 'image' || m.tipo === 'video',
  precio: (m) => /\$\s?\d/.test(m.texto || ''),
  datos: (m) => /direcci[oó]n|nombre completo|barrio|datos (para|de|del) (el |tu )?(env[ií]o|pedido|despacho)/i.test(m.texto || ''),
};

const minutosDesde = (fecha: string) => (Date.now() - new Date(String(fecha).replace(' ', 'T') + 'Z').getTime()) / 60_000;

/** Configuración personalizada válida de la tienda, o null si usa la automática (5 / 30 / 60). */
export function configPersonalizada(crudo: unknown): PasoSeguimiento[] | null {
  const c = (typeof crudo === 'string' ? pj<ConfigSeguimiento>(crudo, {}) : (crudo || {})) as ConfigSeguimiento;
  if (!c.personalizado || !Array.isArray(c.pasos)) return null;
  const pasos = c.pasos.filter((p) => p && p.id && ['silencio', 'inicio', 'accion'].includes(p.cuando) && (p.cuando !== 'accion' || (p.accion && p.accion in ACCIONES)));
  return pasos.length ? pasos.slice(0, 10) : null;
}

/**
 * Seguimiento automático ("¿sigues ahí?"): si el cliente no responde, el bot le
 * vuelve a escribir para reactivar la conversación y aprovechar la ventana de
 * 24 h de Meta. Es comportamiento propio del asistente (un buen agente de ventas
 * siempre hace seguimiento): NO hay que activarlo, corre solo. Tres recordatorios
 * escalonados: 5 minutos, 30 minutos y 1 hora sin respuesta.
 *
 * Reglas de seguridad:
 *  - Solo chats que atiende el asistente (no pisa a un agente humano).
 *  - Solo si el ÚLTIMO mensaje es nuestro (esperamos al cliente) y el cliente
 *    escribió hace menos de 24 h (fuera de esa ventana Meta no deja texto libre).
 *  - En WhatsApp, esa ventana de 24 h aplica; en el chat WEB no hay tal límite.
 */

// Umbrales de cada recordatorio (en minutos) y el nivel que representan.
const TIERS: { nivel: number; min: number }[] = [
  { nivel: 1, min: 5 },
  { nivel: 2, min: 30 },
  { nivel: 3, min: 60 },
];

function mensajeSeguimiento(nivel: number, nombre: string): string {
  const n = nombre ? ' ' + String(nombre).split(' ')[0] : '';
  if (nivel === 1) return `¡Hola${n}! 👋 ¿Sigues por ahí? Cualquier duda con gusto te ayudo. 😊`;
  if (nivel === 2) return `Sigo por aquí para ayudarte cuando quieras${n}. ¿Te quedó alguna duda o te ayudo a completar tu pedido? 🛍️`;
  return `Cuando gustes retomamos${n}, seguimos justo donde lo dejamos. Escríbeme y con gusto te ayudo. 🙌`;
}

interface LeadSeg {
  id: string; store_id: string; nombre: string; wa_id: string | null; tel: string; canal: string;
  asignado: string; etiqueta: string; seguimiento_nivel: number; ultimo_de: string | null;
  idle_min: number | null; ventana_min: number | null; ult_cliente_at: string | null; seguimiento_pasos: string;
}

const detener = (leadId: string) => db.prepare('UPDATE leads SET seguimiento_nivel = 3 WHERE id = ?').run(leadId);

/**
 * Seguimiento personalizado de un chat: busca el paso que ya toca y lo envía. Los que se vencieron a la vez se dan
 * por hechos para no mandar varios seguidos. Con todos hechos, el chat sale de la lista.
 */
async function pasoPersonalizado(l: LeadSeg, pasos: PasoSeguimiento[]): Promise<void> {
  const ref = String(l.ult_cliente_at || '');
  const est = pj<{ ref?: string; hechos?: string[] }>(l.seguimiento_pasos || '', {});
  const hechos = new Set(est.ref === ref ? (est.hechos || []) : []);
  const pendientes = pasos.filter((p) => !hechos.has(p.id));
  if (!pendientes.length) { detener(l.id); return; }

  // Lo que hizo el bot desde el último mensaje del cliente (solo si algún paso lo necesita).
  let salientes: { tipo: string; texto: string; created_at: string }[] | null = null;
  const desdeCliente = () => (salientes ??= db.prepare(
    "SELECT tipo, texto, created_at FROM messages WHERE lead_id = ? AND de IN ('bot','vendedor') AND created_at >= ? AND COALESCE(autor,'') != 'seguimiento' ORDER BY created_at",
  ).all(l.id, ref) as { tipo: string; texto: string; created_at: string }[]);
  let noContestoInicio: boolean | null = null;
  const sinRespuestaAlInicio = () => {
    if (noContestoInicio === null) {
      const primero = db.prepare("SELECT MIN(created_at) AS f FROM messages WHERE lead_id = ? AND de IN ('bot','vendedor') AND COALESCE(autor,'') != 'seguimiento'").get(l.id) as { f: string | null };
      noContestoInicio = !!primero.f && ref <= primero.f;
    }
    return noContestoInicio;
  };
  const transcurrido = (p: PasoSeguimiento): number | null => {
    if (p.cuando === 'silencio') return l.ventana_min;
    if (p.cuando === 'inicio') return sinRespuestaAlInicio() ? l.ventana_min : null;
    const hecho = desdeCliente().find((m) => ACCIONES[p.accion!](m));
    return hecho ? minutosDesde(hecho.created_at) : null;
  };

  // Cuánto hace que le tocó a cada paso (negativo = todavía no le toca).
  const atraso = new Map<string, number>();
  for (const p of pendientes) { const t = transcurrido(p); if (t != null && t >= esperaMin(p)) atraso.set(p.id, t - esperaMin(p)); }
  const vencidos = pendientes.filter((p) => atraso.has(p.id));
  if (!vencidos.length) return;

  const { puedeEscribirle, contarProactivo, frenoActivo } = await import('./calidad.js');
  if (frenoActivo(l.store_id)) return;
  if (!puedeEscribirle(l.store_id, l.tel, l.id).ok) { detener(l.id); return; }

  // Si tocan varios a la vez (p. ej. el servidor estuvo apagado), sale solo el que tocó más recién.
  const paso = vencidos.reduce((a, b) => (atraso.get(b.id)! < atraso.get(a.id)! ? b : a));
  for (const p of vencidos) hechos.add(p.id);
  db.prepare('UPDATE leads SET seguimiento_pasos = ? WHERE id = ?').run(JSON.stringify({ ref, hechos: [...hechos] }), l.id);
  const terminado = pasos.every((p) => hechos.has(p.id));

  const nombre = l.nombre ? String(l.nombre).split(' ')[0] : '';
  let texto = '';
  if (paso.contenido === 'texto') {
    texto = String(paso.texto || '').replace(/\{nombre\}/gi, nombre).replace(/[ \t]+([,.!?])/g, '$1').trim();
  } else {
    let generado = '';
    try {
      const { generarSeguimientoIA } = await import('./ai.js');
      generado = await generarSeguimientoIA(l.store_id, l.id, 2, { minutos: esperaMin(paso), guia: String(paso.guia || '').trim() });
    } catch { /* usamos el respaldo */ }
    if (generado === 'NADA') { detener(l.id); return; }
    texto = generado || (paso.media?.url ? '' : seguimientoRespaldo(idiomaDe(l.store_id, l.id), 2, l.nombre) || mensajeSeguimiento(2, l.nombre));
  }

  // El archivo adjunto (foto, video, audio o PDF que subió la tienda).
  let media: { buffer: Buffer; mime: string; tipo: string; url: string; nombre: string } | null = null;
  const mm = String(paso.media?.url || '').match(/\/api\/media\/([^/?#]+)\/([^/?#]+)/);
  if (mm && mm[1] === l.store_id) {
    const { mediaPath, tipoDeMime } = await import('./media.js');
    const { existsSync, readFileSync } = await import('node:fs');
    const archivo = mediaPath(mm[1], mm[2]);
    if (existsSync(archivo)) {
      const mime = paso.media!.mime || 'application/octet-stream';
      media = { buffer: readFileSync(archivo), mime, tipo: tipoDeMime(mime), url: paso.media!.url, nombre: paso.media!.nombre || '' };
    }
  }
  if (!texto && !media) { if (terminado) detener(l.id); return; }

  const destino = l.wa_id || l.tel;
  const registrar = (t: string, m: typeof media) => {
    const mid = uid();
    db.prepare("INSERT INTO messages (id, lead_id, de, texto, tipo, media_url, media_mime, media_nombre, autor) VALUES (?,?, 'bot', ?,?,?,?,?, 'seguimiento')")
      .run(mid, l.id, t, m ? m.tipo : 'texto', m?.url ?? null, m?.mime ?? null, m?.nombre || null);
    return mid;
  };
  let ok = false;
  try {
    if (media) {
      // Las notas de voz no llevan texto al pie en WhatsApp: el texto va aparte, después.
      const pie = media.tipo === 'audio' ? '' : texto;
      const mid = registrar(pie, media);
      const r = await sendWhatsappMedia(l.store_id, destino, media, pie, media.tipo === 'document' ? media.nombre : '', l.tel);
      marcarEnviado(mid, r);
      ok = r.ok;
      if (r.ok && media.tipo === 'audio' && texto) {
        const mid2 = registrar(texto, null);
        marcarEnviado(mid2, await sendWhatsappText(l.store_id, destino, texto, l.tel));
      }
    } else {
      const mid = registrar(texto, null);
      const r = await sendWhatsappText(l.store_id, destino, texto, l.tel);
      marcarEnviado(mid, r);
      ok = r.ok;
    }
  } catch { /* si falla el envío, el paso igual queda hecho para no reintentar en bucle */ }
  if (ok) contarProactivo(l.store_id, l.tel, 'recordatorio');
  if (terminado) detener(l.id);
}

let corriendo = false;

/** Un ciclo de seguimiento para todas las tiendas con la función encendida. */
export async function correrSeguimiento(): Promise<void> {
  if (corriendo) return;
  corriendo = true;
  try {
    // Corre para TODAS las tiendas (es comportamiento propio del asistente, no una
    // opción). El filtro real es por chat: que lo atienda el asistente, etc.
    // Solo chats con actividad en el último día (índice por ult_at) de tiendas con el seguimiento
    // encendido; el último mensaje y la ventana vienen guardados en el lead (versiones.ts) y el
    // "¿ya compró?" usa el índice del celular de los pedidos. Antes comparaba cada chat contra
    // cada pedido con LIKE: con 4.000 chats tardaba ~5 s cada minuto y congelaba el servidor.
    const TEL10 = (c: string) => `substr(replace(replace(replace(replace(replace(replace(${c},' ',''),'+',''),'-',''),'(',''),')',''),'.',''), -10)`;
    const leads = db.prepare(
      `SELECT l.id, l.store_id, l.nombre, l.wa_id, l.tel, l.canal, l.asignado, l.etiqueta, l.seguimiento_nivel,
              l.ult_de AS ultimo_de, l.ult_cliente_at, COALESCE(l.seguimiento_pasos,'') AS seguimiento_pasos,
              (julianday('now') - julianday(l.ult_at)) * 1440 AS idle_min,
              (julianday('now') - julianday(l.ult_cliente_at)) * 1440 AS ventana_min
         FROM leads l
        WHERE l.ult_at > datetime('now','-1 day')
          AND COALESCE(l.seguimiento_nivel,0) < 3
          -- Anti-baneo: el seguimiento automático viene APAGADO. Solo corre si la
          -- tienda lo encendió a propósito (seguimiento_on = 1).
          AND EXISTS (SELECT 1 FROM assistants a WHERE a.store_id = l.store_id AND a.seguimiento_on = 1)
          -- La venta ya cerrada NO se persigue (el bot marca 'Venta' y crea el pedido al cerrar).
          AND COALESCE(l.etiqueta,'') != 'Venta'
          -- Calidad del número: nunca al que pidió que no le escribamos.
          AND COALESCE(l.no_contactar,0) = 0
          AND NOT EXISTS (SELECT 1 FROM orders o WHERE ${TEL10('o.tel')} = ${TEL10('l.tel')} AND o.store_id = l.store_id AND length(${TEL10('l.tel')}) = 10)`,
    ).all() as LeadSeg[];

    // Tiendas que personalizaron el seguimiento (las demás siguen con 5 / 30 / 60 min).
    const personal = new Map<string, PasoSeguimiento[]>();
    if (leads.length) {
      for (const a of db.prepare("SELECT store_id, json_extract(estilo, '$.seguimiento') AS seg FROM assistants WHERE seguimiento_on = 1 AND json_valid(estilo)").all() as { store_id: string; seg: string | null }[]) {
        const pasos = a.seg ? configPersonalizada(a.seg) : null;
        if (pasos) personal.set(a.store_id, pasos);
      }
    }

    for (const l of leads) {
      // El chat lo debe atender el asistente (no un humano).
      if (l.asignado && !/asistente|bot/i.test(l.asignado)) continue;
      // El último mensaje debe ser nuestro (esperamos respuesta del cliente).
      if (l.ultimo_de !== 'bot' && l.ultimo_de !== 'vendedor') continue;
      if (l.ventana_min == null) continue; // el cliente nunca escribió
      // Ventana de 24 h de Meta (no aplica al chat web).
      if (l.canal !== 'web' && l.ventana_min >= 24 * 60) continue;

      const pasos = personal.get(l.store_id);
      if (pasos) { try { await pasoPersonalizado(l, pasos); } catch (e) { console.warn('[seguimiento] personalizado:', (e as Error).message); } continue; }

      // El silencio se mide desde el ÚLTIMO mensaje del cliente (los recordatorios
      // que enviamos, al ser mensajes del bot, no reinician ese reloj). Así 5/30/60
      // cuentan desde que el cliente dejó de responder. Enviamos solo el recordatorio
      // más avanzado que corresponda (si el proceso estuvo caído, no van los tres seguidos).
      let objetivo = 0;
      for (const tier of TIERS) if (l.ventana_min >= tier.min) objetivo = tier.nivel;
      if (objetivo <= (l.seguimiento_nivel || 0)) continue;

      // ANTES de pedirle nada a la IA: ¿se puede enviar? Antes se redactaba primero y, si la
      // calidad del número estaba en media o baja, no se enviaba ni se marcaba el nivel: al
      // minuto siguiente se volvía a redactar el mismo recordatorio (cientos de llamadas a la
      // IA por chat al día, a costa de la clave de la tienda).
      const { puedeEscribirle, contarProactivo, frenoActivo } = await import('./calidad.js');
      // Con la calidad en media o baja no se mandan recordatorios (se retoma solo cuando vuelva a alta).
      if (frenoActivo(l.store_id)) continue;
      if (!puedeEscribirle(l.store_id, l.tel, l.id).ok) { db.prepare('UPDATE leads SET seguimiento_nivel = 3 WHERE id = ?').run(l.id); continue; }

      // La IA redacta el recordatorio con el contexto del chat (retoma lo último
      // que hablaron) y decide si vale la pena escribir. Si no hay IA o falla,
      // usamos un texto de respaldo.
      let generado = '';
      try {
        const { generarSeguimientoIA } = await import('./ai.js');
        generado = await generarSeguimientoIA(l.store_id, l.id, objetivo);
      } catch { /* usamos el respaldo */ }
      // 'NADA' = la IA considera que la conversación ya está cerrada (venta hecha,
      // el cliente se despidió, etc.): no molestamos más y detenemos el seguimiento.
      if (generado === 'NADA') { db.prepare('UPDATE leads SET seguimiento_nivel = 3 WHERE id = ?').run(l.id); continue; }
      const texto = generado || seguimientoRespaldo(idiomaDe(l.store_id, l.id), objetivo, l.nombre) || mensajeSeguimiento(objetivo, l.nombre);
      const destino = l.wa_id || l.tel;
      const pn = l.tel;
      try {
        const mid = uid();
        db.prepare("INSERT INTO messages (id, lead_id, de, texto, autor) VALUES (?,?, 'bot', ?, 'seguimiento')").run(mid, l.id, texto);
        const r = await sendWhatsappText(l.store_id, destino, texto, pn);
        marcarEnviado(mid, r);
        if (r.ok) contarProactivo(l.store_id, l.tel, 'recordatorio');
      } catch { /* si falla el envío, igual marcamos el nivel para no reintentar en bucle */ }
      db.prepare('UPDATE leads SET seguimiento_nivel = ? WHERE id = ?').run(objetivo, l.id);
    }
  } finally {
    corriendo = false;
  }
}

/** Reinicia el contador de recordatorios de un lead (cuando el cliente vuelve a escribir). */
export function reiniciarSeguimiento(leadId: string): void {
  try { db.prepare('UPDATE leads SET seguimiento_nivel = 0 WHERE id = ?').run(leadId); } catch { /* noop */ }
}

/** Arranca el ciclo en segundo plano (cada minuto). */
export function iniciarSeguimiento(): void {
  setInterval(() => { void import('./rendimiento.js').then((m) => m.trabajo('seguimiento.chats', correrSeguimiento)); }, 60_000);
  console.log('[seguimiento] recordatorios automáticos activos (5 min / 30 min / 1 h, o los personalizados de cada tienda)');
}
