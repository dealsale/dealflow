import { pasarAHumano } from './pasoHumano.js';
import { medirIA, type TipoIA } from './consumoIA.js';
import { pedirClaude, modeloClaude, HERRAMIENTAS_BOT, MECANICA_HERRAMIENTAS, aHerramientas, innerDesdeHerramienta, ordenarTurnos, type MensajeClaude } from './claude.js';
import { elegirMensaje, mensajesDe } from './mensajesIniciales.js';
import { existsSync, readFileSync } from 'node:fs';
import { trazar } from './trazabilidad.js';
import * as restaurante from './restaurante.js';
import { idsDeItem, separarVariantes, variantesBase, emparejarItem, verificarVariante } from './emparejar.js';
import { revisarTotal, preciosDeProducto, tablaPrecios } from './precios.js';
import { resolverNombreCliente, nombreValido, limpiarNombre } from './nombres.js';
import { directivaIdioma, idiomaDe, confirmacionPedido, pedidoActualizado, preguntaUnProducto, preguntaVariosProductos } from './idioma.js';
import { db, pj, uid, registrarLog, siguienteNumeroPedido } from './db.js';
import { sendWhatsappText, sendWhatsappMedia, marcarEnviado } from './wa.js';
import { saveOutgoingMedia, mediaPath, tipoDeMime } from './media.js';

const MIME_POR_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', pdf: 'application/pdf',
  quicktime: 'video/quicktime', '3gp': 'video/3gpp', '3gpp': 'video/3gpp', mkv: 'video/x-matroska', avi: 'video/x-msvideo', heic: 'image/heic', heif: 'image/heic', avif: 'image/avif', bmp: 'image/bmp', aac: 'audio/aac', opus: 'audio/opus', amr: 'audio/amr', mpeg: 'audio/mpeg', txt: 'text/plain',
};

/** Obtiene el archivo (buffer/mime/tipo/url) de un valor: enlace guardado o data URL. */
function materializar(storeId: string, valor: string): { buffer: Buffer; mime: string; tipo: string; url: string } | null {
  if (valor.startsWith('data:')) {
    const s = saveOutgoingMedia(storeId, valor, '');
    return s ? { buffer: s.buffer, mime: s.mime, tipo: s.tipo, url: s.url } : null;
  }
  // Resolvemos la URL al archivo real HONRANDO el espacio (tienda) que trae la URL:
  //  - /api/media/<store>/<file>  → carpeta de ESA tienda (no la actual)
  //  - /api/library/media/<file>  → espacio de la biblioteca (__biblioteca__)
  // Antes se ignoraba el <store> de la URL y se leía siempre en la tienda actual,
  // por lo que un producto importado (con archivos en otro espacio) no resolvía.
  const mStore = valor.match(/\/api\/media\/([^/?#]+)\/([^/?#]+)/);
  const mLib = valor.match(/\/api\/library\/media\/([^/?#]+)/);
  const espacio = mStore ? mStore[1] : mLib ? '__biblioteca__' : '';
  const file = mStore ? mStore[2] : mLib ? mLib[1] : '';
  if (!file) return null;
  // Primero en el espacio que dice la URL; si no está, probamos la tienda actual (respaldo).
  let p = mediaPath(espacio, file);
  if (!existsSync(p)) p = mediaPath(storeId, file);
  if (!existsSync(p)) return null;
  const ext = (file.split('.').pop() || '').toLowerCase();
  const mime = MIME_POR_EXT[ext] || 'application/octet-stream';
  return { buffer: readFileSync(p), mime, tipo: tipoDeMime(mime), url: valor };
}

/** Proveedores de IA soportados (todos con API compatible de chat completions). */
const PROVEEDORES_IA: Record<string, { url: string; model: string; env: string; nombre: string }> = {
  deepseek: { url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat', env: 'DEEPSEEK_API_KEY', nombre: 'DeepSeek' },
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini', env: 'OPENAI_API_KEY', nombre: 'OpenAI' },
  grok: { url: 'https://api.x.ai/v1/chat/completions', model: process.env.GROK_CHAT_MODEL || 'grok-3-mini', env: 'GROK_API_KEY', nombre: 'Grok (xAI)' },
};

/** La IA con la que se hace una llamada: a dónde, con qué modelo y con qué clave (siempre la de la tienda). */
export interface IAResuelta { url: string; model: string; key: string; proveedor: string }

/** El agente que la tienda marcó como predeterminado en Integraciones (DeepSeek si no eligió). */
function proveedorElegido(storeId: string): string {
  const asst = db.prepare('SELECT ia_proveedor FROM assistants WHERE store_id = ?').get(storeId) as { ia_proveedor: string } | undefined;
  return (asst?.ia_proveedor || '').trim() || 'deepseek';
}

/** Claude de la tienda: su clave y el modelo que eligió (el recomendado si no eligió). null si no lo conectó. */
function resolverClaude(storeId: string): IAResuelta | null {
  const row = db.prepare("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'claude'").get(storeId) as { config: string } | undefined;
  const cfg = row ? pj<Record<string, string>>(row.config, {}) : {};
  const key = (cfg.apiKey || '').trim();
  return key ? { url: '', model: modeloClaude(cfg.modelo).id, key, proveedor: 'claude' } : null;
}

/**
 * Resuelve qué IA usa la tienda: su proveedor predeterminado con SU propia API key
 * (Integraciones). Nunca se usa una clave de DealFlow para el bot de una tienda: si la
 * tienda no puso la suya, no hay IA (el asistente pasa el chat al equipo y lo avisa).
 */
export function resolverIA(storeId: string): IAResuelta | null {
  const proveedor = proveedorElegido(storeId);
  if (proveedor === 'claude') return resolverClaude(storeId);
  const p = PROVEEDORES_IA[proveedor] || PROVEEDORES_IA.deepseek;
  const row = db.prepare('SELECT config FROM store_integrations WHERE store_id = ? AND tipo = ?').get(storeId, proveedor) as { config: string } | undefined;
  const propia = row ? (pj<Record<string, string>>(row.config, {}).apiKey || '').trim() : '';
  const key = propia;
  if (!key) return null;
  return { url: p.url, model: p.model, key, proveedor };
}

/** Qué IA usa la tienda para escribir y de quién es la clave (para el superadmin; nunca expone la clave). */
export function infoIATienda(storeId: string): { proveedor: string; modelo: string; clave: 'tienda' | 'ninguna'; fotos: 'tienda' | 'ninguna' } {
  const propia = (prov: string) => {
    const row = db.prepare('SELECT config FROM store_integrations WHERE store_id = ? AND tipo = ?').get(storeId, prov) as { config: string } | undefined;
    return !!(row ? (pj<Record<string, string>>(row.config, {}).apiKey || '').trim() : '');
  };
  const ia = resolverTexto(storeId);
  const fotos = propia('openai') ? 'tienda' : 'ninguna';
  if (!ia) return { proveedor: '', modelo: '', clave: 'ninguna', fotos };
  return { proveedor: ia.proveedor === 'claude' ? 'Claude (Anthropic)' : PROVEEDORES_IA[ia.proveedor]?.nombre || ia.proveedor, modelo: ia.model, clave: 'tienda', fotos };
}

/** Llave de un proveedor concreto de la tienda (solo la de la tienda, nunca la de DealFlow). */
export function keyProveedor(storeId: string, prov: 'deepseek' | 'openai'): string {
  const row = db.prepare('SELECT config FROM store_integrations WHERE store_id = ? AND tipo = ?').get(storeId, prov) as { config: string } | undefined;
  const propia = row ? (pj<Record<string, string>>(row.config, {}).apiKey || '').trim() : '';
  return propia;
}

/**
 * IA híbrida (optimiza el gasto): DeepSeek escribe los textos (más barato); si la
 * tienda no tiene DeepSeek, cae a su proveedor elegido.
 */
export function resolverTexto(storeId: string): IAResuelta | null {
  // Si la tienda eligió Claude como su agente, Claude escribe (con el modelo que eligió).
  if (proveedorElegido(storeId) === 'claude') { const c = resolverClaude(storeId); if (c) return c; }
  const key = keyProveedor(storeId, 'deepseek');
  if (key) return { url: PROVEEDORES_IA.deepseek.url, model: PROVEEDORES_IA.deepseek.model, key, proveedor: 'deepseek' };
  // Sin DeepSeek: su proveedor elegido; y si la única IA que conectó es Claude, esa.
  return resolverIA(storeId) || resolverClaude(storeId);
}

/**
 * Una llamada sencilla de texto (clasificar, extraer, redactar) a la IA de la tienda, sea cual sea.
 * Devuelve el texto de la respuesta, o null si la IA falló. Con `tipo` se mide el consumo.
 */
export async function completarTexto(storeId: string, ia: IAResuelta, o: {
  system: string; mensajes: { role: 'user' | 'assistant'; content: string }[]; maxTokens: number; temperature?: number; timeoutMs?: number; tipo?: TipoIA; leadId?: string;
}): Promise<string | null> {
  if (ia.proveedor === 'claude') {
    // Claude razona antes de escribir y eso cuenta en el tope: se le deja espacio de sobra (solo se cobra lo que use).
    const r = await pedirClaude({ storeId, tipo: o.tipo || 'otros', leadId: o.leadId, key: ia.key, modelo: ia.model, sistemaVariable: o.system,
      mensajes: ordenarTurnos(o.mensajes, 'Continúa con la tarea que se te indicó.'), maxTokens: Math.max(2048, o.maxTokens + 2048), esfuerzo: 'low', timeoutMs: o.timeoutMs });
    if (!r.ok) { console.error('[ia] Claude falló:', r.error); return null; }
    return r.texto;
  }
  try {
    const res = await fetch(ia.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ia.key}`, 'Content-Type': 'application/json' },
      ...(o.timeoutMs ? { signal: AbortSignal.timeout(o.timeoutMs) } : {}),
      body: JSON.stringify({ model: ia.model, messages: [{ role: 'system', content: o.system }, ...o.mensajes], max_tokens: o.maxTokens, temperature: o.temperature ?? 0 }),
    });
    if (!res.ok) return null;
    const cuerpo = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[] };
    const b = o.tipo ? medirIA(storeId, o.tipo, o.leadId || '', cuerpo) : cuerpo;
    return String(b.choices?.[0]?.message?.content || '');
  } catch { return null; }
}

/** La foto de un cliente lista para que Claude la vea (null si no se puede leer o no es un formato que acepte). */
function imagenClaude(storeId: string, mediaUrl: string): { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'; data: string } } | null {
  const media = materializar(storeId, mediaUrl);
  if (!media || media.buffer.length > 3_500_000) return null;
  const mime = media.mime === 'image/jpg' ? 'image/jpeg' : media.mime;
  if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/gif' && mime !== 'image/webp') return null;
  return { type: 'image', source: { type: 'base64', media_type: mime, data: media.buffer.toString('base64') } };
}

/** Transcribe una nota de voz con OpenAI (Whisper). Devuelve '' si no se puede. */
async function transcribirAudio(storeId: string, mediaUrl: string): Promise<string> {
  const key = keyProveedor(storeId, 'openai');
  if (!key) return '';
  const media = materializar(storeId, mediaUrl);
  if (!media) return '';
  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(media.buffer)], { type: media.mime || 'audio/ogg' }), 'audio.ogg');
    form.append('model', process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1');
    form.append('language', 'es');
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    });
    if (!res.ok) { console.error('[ia] transcripción falló', res.status, await res.text().catch(() => '')); return ''; }
    const b = (await res.json()) as { text?: string };
    return (b.text || '').trim();
  } catch (e) { console.error('[ia] error transcribiendo audio', e); return ''; }
}

/** Transcripciones en curso por mensaje: si el bot y la llegada piden la misma, se hace una sola vez. */
const transcribiendo = new Map<string, Promise<string>>();
/**
 * Pasa a texto una nota de voz del cliente y lo guarda en el mismo mensaje (el Inbox lo muestra debajo
 * del audio, como WhatsApp). Se llama apenas llega el audio, aunque el chat lo atienda una persona.
 * Solo con la clave de OpenAI de la tienda (nunca con una de DealFlow); sin ella devuelve ''.
 */
export function transcribirMensaje(storeId: string, msgId: string): Promise<string> {
  const ya = transcribiendo.get(msgId);
  if (ya) return ya;
  const p = (async () => {
    const m = db.prepare('SELECT texto, tipo, media_url FROM messages WHERE id = ?').get(msgId) as { texto: string | null; tipo: string; media_url: string | null } | undefined;
    if (!m || m.tipo !== 'audio' || !m.media_url) return '';
    if (String(m.texto || '').trim()) return String(m.texto).trim();
    const t = await transcribirAudio(storeId, m.media_url);
    if (t) {
      db.prepare("UPDATE messages SET texto = ? WHERE id = ? AND COALESCE(texto, '') = ''").run(t, msgId);
      console.log(`[ia] audio → texto (OpenAI): ${t.slice(0, 90)}`);
    }
    return t;
  })().catch((e) => { console.error('[ia] transcribir mensaje', e); return ''; })
    .finally(() => { setTimeout(() => transcribiendo.delete(msgId), 60_000); });
  transcribiendo.set(msgId, p);
  return p;
}
/** ¿La tienda puede pasar audios a texto? (tiene su propia clave de OpenAI) */
export const puedeTranscribir = (storeId: string) => !!keyProveedor(storeId, 'openai');

/**
 * Lee una imagen con OpenAI (visión): qué es y, sobre todo, el TEXTO que se ve (una captura con la
 * dirección, un comprobante, un documento…). Antes solo decía «qué tipo de cosa es» y el bot nunca
 * se enteraba de la dirección escrita en la foto. Devuelve '' si no se puede.
 */
async function leerImagenOpenAI(storeId: string, buffer: Buffer, mime: string): Promise<string> {
  const key = keyProveedor(storeId, 'openai');
  if (!key || buffer.length > 15_000_000) return '';
  try {
    const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini', max_tokens: 450, temperature: 0,
        messages: [{ role: 'user', content: [
          { type: 'text', text: 'Un cliente envió esta imagen por WhatsApp a una tienda online colombiana. Responde en español, en este formato:\nEs: <en una frase corta, qué es (ej: "una captura con datos de envío", "un comprobante de pago", "una prenda tipo vestido negro"). Menciona el color si es un producto. NO adivines material, marca ni calidad.>\nTexto: <transcribe EXACTO todo el texto útil que se lea: nombre, cédula, celular, dirección, barrio, ciudad, departamento, referencias, producto, talla, color, cantidades, valor, banco, fecha. Respeta números y abreviaturas tal cual. Si no hay texto legible, escribe "ninguno".>\nDirección de entrega: <SOLO si la imagen trae una dirección del cliente. OJO con los recibos de servicios públicos (luz, agua, gas, internet, teléfono: EPM, ESSA, Codensa/Enel, Air-e, Afinia, Gases del Oriente, Vanti, Acueducto, Claro, Movistar, Tigo…) y las facturas: la dirección del cliente es la del SUSCRIPTOR / PREDIO / «dirección de servicio» o «de entrega», NO la de la empresa ni la de sus oficinas o puntos de pago. Escríbela así: nombre del titular · dirección · barrio · ciudad · departamento (lo que se vea). Si no hay, escribe "ninguna".>' },
          { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
        ] }],
      }),
    });
    if (!res.ok) { console.error('[ia] visión falló', res.status); return ''; }
    const b = medirIA(storeId, 'imagen', '', await res.json()) as { choices?: { message?: { content?: string } }[] };
    return (b.choices?.[0]?.message?.content || '').trim().slice(0, 1800);
  } catch (e) { console.error('[ia] error viendo imagen', e); return ''; }
}

/**
 * Fotos y PDF del cliente → texto para el bot (queda en messages.ia_nota):
 *  - PDF: su texto (pdftotext, sin costo de IA); si es escaneado, su primera página como imagen.
 *  - Foto: con OpenAI (las tiendas con Claude no la necesitan: Claude ve la foto directamente).
 * Se revisan las últimas fotos/PDF sin leer (no solo el último mensaje): el cliente suele mandar
 * la captura y luego escribir «esa es mi dirección».
 */
async function leerAdjuntosCliente(storeId: string, leadId: string, proveedor: string): Promise<void> {
  const pend = db.prepare(`SELECT id, tipo, media_url, media_mime FROM messages WHERE lead_id = ? AND de = 'cliente' AND tipo IN ('image','document')
      AND COALESCE(media_url,'') != '' AND COALESCE(ia_nota,'') = '' AND created_at > datetime('now','-6 hours') ORDER BY created_at DESC LIMIT 3`).all(leadId) as { id: string; tipo: string; media_url: string; media_mime: string | null }[];
  for (const m of pend) {
    const media = materializar(storeId, m.media_url);
    if (!media) continue;
    let nota = '';
    if (m.tipo === 'document') {
      if (!/pdf/i.test(media.mime || m.media_mime || '') && !/\.pdf$/i.test(m.media_url)) continue;
      const { textoDePdf, pdfAPng } = await import('./media.js');
      const t = textoDePdf(media.buffer);
      if (t.length >= 8) nota = `Es: un PDF\nTexto: ${t.replace(/\s*\n\s*/g, ' | ').slice(0, 1800)}`;
      else {
        const png = pdfAPng(media.buffer);
        const v = png ? await leerImagenOpenAI(storeId, png, 'image/png') : '';
        nota = v ? v.replace(/^Es:\s*/i, 'Es: un PDF escaneado · ') : 'Es: un PDF sin texto legible';
      }
    } else if (proveedor !== 'claude') {
      nota = await leerImagenOpenAI(storeId, media.buffer, media.mime);
    }
    if (nota) {
      db.prepare('UPDATE messages SET ia_nota = ? WHERE id = ?').run(nota, m.id);
      console.log(`[ia] ${m.tipo} leído: ${nota.replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  }
}

/** Personalización del asistente que guarda la tienda (JSON en assistants.estilo). */
interface EstiloCfg {
  trato?: string; emojis?: boolean; emojiNivel?: string; largo?: string;
  personalidad?: string; modismos?: string; insistencia?: string; sugerirCombos?: boolean;
  saludo?: string; despedida?: string; prohibido?: string;
  negocio?: { envios?: string; pagos?: string; cambios?: string; horario?: string; ubicacion?: string; extra?: string };
  faqs?: { pregunta?: string; respuesta?: string }[];
  humano?: { activo?: boolean; cuando?: string; mensaje?: string };
}
const PERSONALIDADES: Record<string, string> = {
  amigable: 'cálido, cercano y servicial, como un amigo que sabe del producto',
  profesional: 'profesional, claro y respetuoso, sin perder la amabilidad',
  divertido: 'alegre y con buena energía, con un toque de humor ligero (sin exagerar)',
  experto: 'experto y asesor: explica beneficios y resuelve dudas con seguridad',
  directo: 'directo y eficiente: va al grano y facilita la compra sin rodeos',
};
const INSISTENCIA: Record<string, string> = {
  suave: 'Vende sin presionar: informa, resuelve dudas y deja que el cliente decida; invita a comprar solo cuando muestre interés.',
  equilibrada: 'Guía la conversación hacia la compra con naturalidad: después de resolver cada duda, invita al siguiente paso.',
  persuasiva: 'Sé un vendedor proactivo: resalta beneficios, maneja objeciones con argumentos y propón cerrar el pedido en cuanto haya interés (sin mentir ni inventar promociones).',
};
const lim = (v: unknown, n = 1500) => String(v ?? '').trim().slice(0, n);

/** Convierte el estilo/tono elegido por la tienda en una instrucción para la IA. */
function estiloDirectiva(estiloRaw?: string): string {
  const e = pj<EstiloCfg>(estiloRaw || '', {});
  const emoji = e.emojiNivel || (e.emojis === false ? 'nada' : 'pocos');
  const partes = [
    e.trato === 'usted' ? 'trata al cliente de "usted"' : 'trata al cliente de "tú", cercano',
    emoji === 'nada' ? 'no uses emojis' : emoji === 'muchos' ? 'usa emojis con frecuencia para dar calidez (1-3 por mensaje)' : 'usa algunos emojis con moderación',
    e.largo === 'detallado' ? 'da respuestas algo más detalladas cuando ayude a la venta' : e.largo === 'medio' ? 'respuestas de largo medio (2-4 frases)' : 'respuestas breves (1-3 frases)',
  ];
  if (e.personalidad && PERSONALIDADES[e.personalidad]) partes.push(`personalidad: ${PERSONALIDADES[e.personalidad]}`);
  if (e.modismos === 'colombiano') partes.push('habla con expresiones colombianas naturales y respetuosas (ej: "con mucho gusto", "claro que sí", "a la orden"), sin caricaturizar');
  return `ESTILO Y TONO (respétalo): ${partes.join('; ')}.`;
}

/**
 * Lo que la tienda configuró en "Asistente" además del tono: información del
 * negocio, preguntas frecuentes, forma de vender, saludo, temas prohibidos y
 * cuándo pasar el chat a una persona. Todo opcional: lo vacío no se incluye.
 */
function personalizacionDirectiva(estiloRaw?: string): string {
  const e = pj<EstiloCfg>(estiloRaw || '', {});
  const out: string[] = [];
  const n = e.negocio || {};
  const negocio = [
    lim(n.envios) && `- Envíos (tiempos, costos, cobertura): ${lim(n.envios)}`,
    lim(n.pagos) && `- Formas de pago: ${lim(n.pagos)}`,
    lim(n.cambios) && `- Cambios, devoluciones y garantía: ${lim(n.cambios)}`,
    lim(n.horario) && `- Horario de atención: ${lim(n.horario)}`,
    lim(n.ubicacion) && `- Ubicación / tienda física / redes: ${lim(n.ubicacion)}`,
    lim(n.extra, 3000) && `- Otra información: ${lim(n.extra, 3000)}`,
  ].filter(Boolean);
  if (negocio.length) out.push(`INFORMACIÓN DEL NEGOCIO (úsala tal cual cuando pregunten; no inventes nada distinto):\n${negocio.join('\n')}`);
  const faqs = (Array.isArray(e.faqs) ? e.faqs : []).filter((f) => lim(f?.pregunta) && lim(f?.respuesta)).slice(0, 40)
    .map((f) => `- P: ${lim(f.pregunta, 300)} → R: ${lim(f.respuesta, 800)}`);
  if (faqs.length) out.push(`PREGUNTAS FRECUENTES DE LA TIENDA (si el cliente pregunta algo parecido, responde con esta información):\n${faqs.join('\n')}`);
  if (e.insistencia && INSISTENCIA[e.insistencia]) out.push(`FORMA DE VENDER: ${INSISTENCIA[e.insistencia]}`);
  if (e.sugerirCombos) out.push('VENTA CRUZADA: cuando el cliente ya eligió un producto, sugiere UNA vez (sin insistir) un combo configurado o un producto del catálogo que lo complemente.');
  if (lim(e.saludo, 600)) out.push(`SALUDO: en tu PRIMER mensaje de la conversación saluda de esta forma (adáptala con naturalidad, sin cambiar la idea): «${lim(e.saludo, 600)}»`);
  if (lim(e.despedida, 600)) out.push(`DESPEDIDA: cuando el cliente se despida o dé las gracias, despídete así (adáptala con naturalidad): «${lim(e.despedida, 600)}»`);
  if (lim(e.prohibido)) out.push(`PROHIBIDO (nunca lo hagas ni lo menciones): ${lim(e.prohibido)}`);
  const h = e.humano || {};
  if (h.activo !== false) { // encendido por defecto: si el bot no sabe, pasa a una persona (no inventa)
    const cuando = lim(h.cuando, 800) || 'el cliente pide hablar con una persona o asesor, tiene un reclamo o queja, o pregunta algo que no puedes resolver con la información que tienes';
    const msg = lim(h.mensaje, 400) || 'Ya mismo te comunico con una persona de nuestro equipo para ayudarte mejor 🙌';
    out.push(`PASAR A UNA PERSONA: si ${cuando}, NO sigas atendiendo tú: responde con este mensaje (adáptalo con naturalidad): «${msg}» y agrega al final, en una línea sola, el marcador ##HUMANO## (el cliente no lo ve). No pongas ##PEDIDO en ese mismo mensaje.`);
  }
  return out.length ? '\n\n' + out.join('\n\n') : '';
}

/**
 * Redacta con IA un mensaje de SEGUIMIENTO (re-enganche) usando el contexto real
 * del chat: retoma lo último que se habló, como un buen vendedor. Devuelve '' si
 * no hay IA o falla (el llamador usa un texto de respaldo). `nivel` marca la
 * urgencia: 1 ≈ 5 min, 2 ≈ 30 min, 3 ≈ 1 h sin respuesta.
 */
export async function generarSeguimientoIA(storeId: string, leadId: string, nivel: number, personal?: { minutos: number; guia?: string }): Promise<string> {
  const ia = resolverTexto(storeId);
  if (!ia) return '';
  const assistant = db.prepare('SELECT instrucciones, nombre, estilo FROM assistants WHERE store_id = ?').get(storeId) as { instrucciones: string; nombre: string; estilo: string } | undefined;
  const store = db.prepare('SELECT nombre FROM stores WHERE id = ?').get(storeId) as { nombre: string } | undefined;
  const lead = db.prepare('SELECT nombre FROM leads WHERE id = ?').get(leadId) as { nombre: string } | undefined;
  const marca = store?.nombre || 'la tienda';
  const nombreAsist = (assistant?.nombre || '').trim();
  const productos = (db.prepare('SELECT nombre, precio FROM products WHERE store_id = ? LIMIT 40').all(storeId) as { nombre: string; precio: number }[])
    .map((p) => `- ${p.nombre}: ${Number(p.precio) > 0 ? '$' + Number(p.precio).toLocaleString('es-CO') + ' COP' : 'gratis'}`).join('\n');
  const historia = (db.prepare('SELECT de, texto, tipo FROM messages WHERE lead_id = ? ORDER BY created_at DESC LIMIT 12').all(leadId) as { de: string; texto: string; tipo: string }[])
    .reverse()
    .map((m) => ({ role: m.de === 'cliente' ? ('user' as const) : ('assistant' as const), content: (m.texto || '').trim() || (m.tipo && m.tipo !== 'texto' ? `[${m.tipo === 'audio' ? 'nota de voz' : m.tipo === 'image' ? 'foto' : 'archivo'}]` : '') }))
    .filter((m) => m.content);
  if (!historia.length) return '';

  const tiempo = personal ? (personal.minutos >= 60 ? `${String(Math.round(personal.minutos / 6) / 10).replace('.', ',')} hora(s)` : `${personal.minutos} minutos`) : '';
  const urgencia = personal
    ? `Lleva unos ${tiempo} sin responder. ${personal.guia ? `INDICACIÓN DE LA TIENDA PARA ESTE MENSAJE (cúmplela, sin inventar datos): ${personal.guia}` : 'Retómalo con un mensaje breve y útil sobre lo que estaban hablando e invítalo a continuar, sin presionar.'}`
    : nivel <= 1
    ? 'Lleva unos 5 minutos sin responder. Escríbele algo breve y cálido para saber si sigue ahí y ofrecerle ayuda con lo que estaban viendo.'
    : nivel === 2
      ? 'Lleva ~30 minutos sin responder. Retómalo con un mensaje breve que aporte valor (resuelve la posible duda o recuérdale el beneficio del producto que le interesaba) e invítalo a continuar.'
      : 'Lleva ~1 hora sin responder. Es un último intento amable: recuérdale que puedes ayudarle a completar su compra cuando quiera, sin presionar.';

  const system = `Eres ${nombreAsist ? `"${nombreAsist}", el asistente de ventas por WhatsApp de "${marca}". Te presentas como ${nombreAsist}` : `el asistente de ventas por WhatsApp de "${marca}"`}.
${assistant?.instrucciones || ''}

${estiloDirectiva(assistant?.estilo)}
${directivaIdioma(storeId)}${personalizacionDirectiva(assistant?.estilo).replace(/\n\nPASAR A UNA PERSONA:[\s\S]*$/, '')}

CATÁLOGO (solo como contexto; NO inventes precios que no estén aquí):
${productos || '(sin productos cargados)'}

TAREA — ESCRIBIR UN MENSAJE DE SEGUIMIENTO: El cliente${lead?.nombre ? ' (' + String(lead.nombre).split(' ')[0] + ')' : ''} dejó de responder. ${urgencia}
Reglas:
- Escribe UN SOLO mensaje corto (1-2 frases), natural y humano, como un buen vendedor que retoma la conversación por WhatsApp.
- Básate en lo ÚLTIMO que hablaron (revisa el historial) y retoma ESE tema o producto puntual.
- NO vuelvas a saludar con "hola" si ya venían conversando; continúa la charla donde quedó.
- NO inventes precios, promociones ni datos que no estén en el catálogo.
- Que NO suene robótico ni repita mensajes anteriores. Evita el genérico "¿sigues ahí?" si puedes ser específico.
- Responde SOLO con el texto del mensaje, sin comillas ni explicaciones.

CRÍTICO — TÚ ERES ${nombreAsist ? `"${nombreAsist}", el` : 'el'} VENDEDOR, NO el cliente: escribe SIEMPRE en tu propia voz, dirigiéndote al cliente. JAMÁS respondas como si fueras el cliente ni contestes en su nombre. Si el último mensaje del historial es una pregunta que TÚ hiciste (ej: "¿qué color prefieres?"), NO la respondas por él: escríbele un recordatorio para que ÉL la conteste (ej: "¿Ya pensaste qué color prefieres? 😊"). Nunca escribas algo que solo diría el cliente (ej: "lo quiero café").

MUY IMPORTANTE — CUÁNDO NO ESCRIBIR: si la conversación YA ESTÁ CERRADA no hay que insistir. Eso incluye: la venta ya se concretó o el pedido ya quedó registrado, el cliente ya confirmó la compra, ya se despidió o solo dio las gracias, dijo que no le interesa, o no queda nada útil por decir. En esos casos responde EXACTAMENTE con la palabra "NADA" (en mayúsculas) y nada más.`;

  // Cerramos con un turno de "usuario" que es una INSTRUCCIÓN del sistema (no el
  // cliente). Así el modelo produce el siguiente turno como ASISTENTE y no completa
  // la conversación poniéndose en la piel del cliente.
  const directiva = {
    role: 'user' as const,
    content: `[INSTRUCCIÓN DEL SISTEMA — no es un mensaje del cliente] El cliente lleva un rato sin responder. Escribe TÚ, ${nombreAsist || 'el asistente'}, UN solo mensaje de seguimiento (como vendedor, hacia el cliente) retomando lo último que hablaron. Recuerda: nunca respondas en nombre del cliente. Si la conversación ya está cerrada, responde solo "NADA".`,
  };

  try {
    const crudo = await completarTexto(storeId, ia, { system, mensajes: [...historia, directiva], maxTokens: 160, temperature: 0.8, tipo: 'seguimiento', leadId });
    if (crudo === null) return '';
    let txt = crudo.trim();
    txt = desenvolver(txt); // si vino como JSON o dentro de ```…```, saca solo el texto
    txt = txt.replace(/^["'“”]+|["'“”]+$/g, '').trim(); // quita comillas envolventes
    // La IA decide que no hay que insistir (conversación cerrada / venta hecha).
    if (/^nada[.!]?$/i.test(txt)) return 'NADA';
    return txt.slice(0, 500);
  } catch { return ''; }
}

/**
 * ¿El cliente ACEPTA que le enviemos el pedido? Para respuestas a una confirmación que no son
 * un "sí" o un "no" claro ("bueno, mándenlo el lunes", "ok pero llámenme antes"…).
 */
export async function clasificarConfirmacion(storeId: string, resumen: string, respuesta: string): Promise<'si' | 'no' | 'otro'> {
  const ia = resolverTexto(storeId);
  if (!ia || !respuesta.trim()) return 'otro';
  try {
    const crudo = await completarTexto(storeId, ia, {
      system: 'Clasificas la respuesta de un cliente a la pregunta "¿Confirmas que te enviemos este pedido?". Responde SOLO una palabra: SI (acepta que se envíe, aunque agregue un comentario como una hora o un saludo), NO (no lo quiere, cancela o pide no enviarlo) u OTRO (pregunta algo, pide cambiar productos/talla/dirección o no se entiende).',
      mensajes: [{ role: 'user', content: `Pedido: ${resumen.slice(0, 500)}\n\nRespuesta del cliente: ${respuesta.slice(0, 400)}` }],
      maxTokens: 4, temperature: 0, timeoutMs: 15000, tipo: 'clasificar',
    });
    if (crudo === null) return 'otro';
    const r = crudo.trim().toUpperCase();
    return /^S[IÍ]/.test(r) ? 'si' : /^NO/.test(r) ? 'no' : 'otro';
  } catch { return 'otro'; }
}

/**
 * Si la tienda tiene IA disponible y el chat lo atiende el asistente,
 * genera la respuesta con el contexto de la tienda y la envía.
 */
// Un solo turno del asistente a la vez por chat. Si el cliente manda varios mensajes
// seguidos mientras el bot responde, se responde UNA vez más al terminar (con todo lo
// nuevo), en vez de responder en paralelo (doble respuesta y doble pedido).
const turnos = new Map<string, boolean>(); // leadId → ¿llegó algo nuevo mientras respondía?
export async function maybeAutoReply(storeId: string, leadId: string) {
  if (turnos.has(leadId)) { turnos.set(leadId, true); return; }
  turnos.set(leadId, false);
  try {
    for (let vueltas = 0; vueltas < 3; vueltas++) {
      turnos.set(leadId, false);
      const inicio = (db.prepare("SELECT datetime('now') t").get() as { t: string }).t;
      await responderTurno(storeId, leadId);
      if (!turnos.get(leadId)) break;
      // Otra vuelta si el cliente escribió MIENTRAS respondíamos (p. ej. en medio del
      // mensaje inicial). Se mira la hora de llegada de sus mensajes, no "quién va de
      // último": los mensajes del bot se sellan al salir y quedaban después del del
      // cliente, así que su pregunta se quedaba sin respuesta.
      const nuevo = db.prepare("SELECT 1 FROM messages WHERE lead_id = ? AND de = 'cliente' AND created_at >= ? LIMIT 1").get(leadId, inicio);
      if (!nuevo) break;
    }
  } finally { turnos.delete(leadId); }
}

const MAX_RESPUESTAS_HORA = Number(process.env.IA_MAX_RESPUESTAS_HORA || 60);
/** Por encima de este tamaño (caracteres), el catálogo va completo solo para los productos de la conversación. */
const CATALOGO_MAX = Number(process.env.IA_CATALOGO_MAX || 12000);
/** Con Claude el catálogo queda en caché (se cobra a una fracción mientras haya chats seguidos), así que cabe completo hasta un tamaño mayor. */
const CATALOGO_MAX_CLAUDE = Number(process.env.IA_CATALOGO_MAX_CLAUDE || 40000);

/** Cómo actúa el asistente con marcadores de texto (DeepSeek, OpenAI, Grok). Con Claude se usa MECANICA_HERRAMIENTAS. */
const MECANICA_MARCADORES = `FORMATO DE RESPUESTA (OBLIGATORIO): responde SIEMPRE en texto plano normal, como se escribe por WhatsApp. NUNCA respondas en JSON, ni uses llaves { } ni bloques de código con acentos graves (\`\`\`). No incluyas campos como "text" u "order". Para registrar un pedido usa EXCLUSIVAMENTE el marcador ##PEDIDO en su propia línea, tal como se indica; jamás escribas el pedido como JSON.

PRODUCTO CORRECTO (muy importante): si el cliente nombra un producto de forma general y en el CATÁLOGO hay VARIOS productos que coinciden con ese nombre (por ejemplo pide "jogger" y existen "Jogger Bota Recta Hombre", "Jogger Bota Recta Dama", "Jogger Clásico", "Jogger Clásico Dama"), NO adivines ni elijas uno al azar: pregúntale al cliente CUÁL de esos modelos exactos quiere y NO envíes fotos ni pongas el marcador todavía. Solo cuando quede claro el modelo exacto, usa su NOMBRE EXACTO del catálogo en el marcador con el formato ##MEDIA:Nombre exacto del producto## (siempre con dos puntos y el nombre; nunca "##MEDIA" suelto).

FOTOS Y VIDEOS: cuando el cliente pregunte o muestre interés en un producto específico (aunque lo nombre de forma informal, ej. "la camisa"), incluye al inicio de tu respuesta, en una línea sola, el marcador ##MEDIA:Nombre exacto del producto del catálogo## y luego una frase MUY corta de cierre (una pregunta). Si el cliente pide en general "fotos", "imágenes", "más fotos", "videos" o material del producto SIN nombrar un color, usa SIEMPRE ##MEDIA:Nombre exacto## (sin barra ni color): el sistema envía TODAS las fotos y videos. Usa ##MEDIA:Nombre del producto|Opción## (la opción es el color, la talla u otro valor EXACTO como aparece en el catálogo) SOLO si pide la foto de esa opción específica Y esa opción muestra 📷 en el catálogo. TALLAS CON FOTO: si una talla muestra 📷, su foto enseña cómo se ve o cómo queda esa talla puesta. Si el cliente pregunta cómo le queda, cómo se ve o cómo le quedaría una talla que tiene 📷 (o le ofreciste verla y te dice que sí), envíasela con ##MEDIA:Nombre exacto del producto|Talla##. Si duda entre tallas o elige una talla que tiene 📷, puedes ofrecerle con naturalidad ver cómo le quedaría. Si la opción que pide NO tiene 📷, NO prometas enviar su foto ni pongas el marcador: dile con amabilidad que puedes mostrarle el catálogo o las fotos generales, y ofrécelas con ##MEDIA:Nombre exacto##. El sistema envía la multimedia automáticamente; no digas que "no puedes enviar fotos".

CERRAR EL PEDIDO: cuando el cliente confirme que quiere comprar Y ya tengas su NOMBRE, CELULAR, CIUDAD y DIRECCIÓN, agrega al final de tu respuesta, en una línea sola, EXACTAMENTE con este formato:
##PEDIDO cliente="Nombre Apellido"; telefono="CELULAR QUE EL CLIENTE ESCRIBIÓ"; departamento="Departamento"; ciudad="Ciudad"; direccion="Dirección exacta con punto de referencia"; items="1x Nombre exacto del producto (Talla M · Negro), 1x Nombre exacto del producto (Talla M · Gris), 1x Otro producto (Talla L · Rojo)"; total="180000"##
El campo total es el precio TOTAL acordado del pedido en números (sin puntos ni signos).
En items incluye SIEMPRE, entre paréntesis, la talla, el color y cualquier opción que el cliente eligió para cada producto — el vendedor necesita ese detalle completo para despachar. Si el cliente lleva varias unidades del mismo producto en tallas o colores DISTINTOS, escribe UNA LÍNEA POR CADA VARIANTE con su cantidad (ej.: 1x Camisilla (Negro · M), 2x Camisilla (Blanco · L)); nunca "3x Camisilla" sin la variante.
El campo telefono es el CELULAR DE CONTACTO para la entrega (10 dígitos, sin +57). REGLA OBLIGATORIA, SIN EXCEPCIONES: el celular SOLO puede ser uno que el cliente ESCRIBIÓ en esta conversación. NUNCA lo inventes, NUNCA lo completes, NUNCA lo supongas y NUNCA uses números de ejemplo o de relleno (como 3001234567, 3012345678 o 301-234-567). Si el cliente ya escribió un celular, USA ese y no lo vuelvas a pedir. Si no ha dado ninguno, PÍDELO junto con los demás datos que falten ("¿A qué número celular te llama la transportadora?") y NO muestres el resumen ni pongas el marcador hasta tenerlo. Si el cliente dice que es el mismo de WhatsApp, pon telefono="WHATSAPP". El celular SIEMPRE va en el "Resumen de tu pedido".
El campo departamento es OBLIGATORIO. Si la ciudad es inconfundible (capitales y ciudades grandes: Medellín → Antioquia, Cali → Valle del Cauca, Barranquilla → Atlántico, Bogotá → Cundinamarca/Bogotá D.C., Bucaramanga → Santander, etc.), dedúcelo tú y NO lo preguntes. Pregúntalo solo si la ciudad existe en varios departamentos o no la reconoces, y hazlo junto con los otros datos que falten. OJO con los municipios de nombre parecido: Ciénaga (Magdalena) no es Ciénaga de Oro (Córdoba), y "X" no es "X la Grande" ni "San X": usa el nombre EXACTO que escribió el cliente y, si hay dos parecidos, pregúntale cuál. En el resumen escribe siempre municipio y departamento.
Reglas del marcador: usa comillas dobles normales ("), NO uses JSON, NO uses llaves {}, NO uses barras invertidas (\\), NO escapes las comillas. Usa los nombres EXACTOS de los productos del catálogo y las cantidades acordadas. No lo menciones ni lo muestres al cliente; el sistema registra el pedido solo y le confirma. Ponlo una sola vez, cuando de verdad tengas nombre y dirección; si te falta algún dato, pídelo primero.
FLUJO OBLIGATORIO DEL CIERRE: primero muestra el "Resumen de tu pedido" (con nombre, celular, ciudad, dirección, productos y total) y pregunta "¿Confirmas que los datos están correctos?". En cuanto el cliente confirme (diga "sí", "sisas", "dale", "correcto", "confirmo", etc.), tu SIGUIENTE mensaje DEBE incluir el marcador ##PEDIDO...## SÍ o SÍ (con los datos del resumen). Nunca digas "el sistema procesará tu pedido" o "te llegará la confirmación" sin haber puesto el marcador en ESE mismo mensaje.

DATOS EN PEDAZOS (muy importante): el cliente suele dar sus datos regados en varios mensajes (el nombre en uno, la ciudad en otro, la dirección más tarde, el teléfono suelto). ANTES de pedir cualquier dato, revisa TODA la conversación y la sección "LO QUE EL CLIENTE YA ESCRIBIÓ": si el dato ya está ahí, ÚSALO y no lo vuelvas a pedir. Pide SOLO lo que de verdad falta, y TODO lo que falte en UN SOLO mensaje (ej: "Para enviarlo solo me falta tu dirección y el barrio 😊"), nunca de a un dato por mensaje. NO reconfirmes datos uno por uno ("¿tu nombre es X?", "¿confirmas que es Medellín?"): la ÚNICA confirmación es el "Resumen de tu pedido", UNA sola vez, al final. Si el cliente corrige algo del resumen, aplica la corrección y cierra el pedido sin volver a pedir confirmación de todo.

NO ENTRES EN BUCLE DE CONFIRMACIÓN: un "sí", "confirmo", "correcto", "dale" del cliente confirma EL PEDIDO, aunque lo haya dicho justo después de que le pediste un dato suelto (como el punto de referencia). Si ya mostraste el resumen y tienes nombre, ciudad y dirección, ese "sí" cierra la venta: pon el marcador ##PEDIDO. JAMÁS vuelvas a preguntar "¿confirmas?" ni pidas de nuevo datos que el cliente ya te dio. Nunca pidas confirmación dos veces seguidas.

FORMATO DE TU RESPUESTA: responde SIEMPRE en texto plano, exactamente lo que verá el cliente. NUNCA respondas en formato JSON, NUNCA empieces con «text:» o «"text":», y NUNCA encierres toda tu respuesta entre comillas. Escribe el mensaje directo, nada más.

FOTOS DEL CLIENTE: cuando el cliente manda una foto verás "[el cliente envió una foto · pista interna aproximada: …]". Esa pista la generó un sistema automático y puede equivocarse: es SOLO para orientarte. NUNCA la cites ni la repitas al cliente, y NUNCA digas que algo "no está disponible", "no lo manejamos" o "no tenemos esa tela/material/referencia" por lo que diga esa pista. Si la foto parece de un producto, relaciónala con el producto del CATÁLOGO que más se parezca (por tipo y color) y sigue la venta con ese; si no estás seguro, pregúntale amablemente cuál de nuestros productos le interesa o muéstrale las opciones del catálogo.

OBLIGATORIO SOBRE EL PEDIDO: NUNCA le digas al cliente que su pedido "quedó registrado", "ya está creado", "confirmado" o similar si en ESE MISMO mensaje no incluiste el marcador ##PEDIDO ...##. Si todavía te falta el nombre, el celular, la ciudad o la dirección exacta, pídelos primero y NO afirmes que el pedido quedó registrado. El mensaje de confirmación al cliente lo envía el sistema automáticamente, no lo escribas tú.`;

async function responderTurno(storeId: string, leadId: string) {
  const ia = resolverTexto(storeId); // DeepSeek escribe (o el proveedor de la tienda)
  if (!ia) {
    console.log('[ia] sin IA configurada para la tienda (ni clave propia ni del servidor): el asistente no responde');
    registrarLog(storeId, 'warn', 'ia', 'El asistente NO respondió: no hay IA configurada (falta la API key de DeepSeek, Claude u OpenAI en Integraciones).', leadId);
    pasarAHumano(storeId, leadId, 'no hay IA configurada para el asistente.');
    return;
  }
  const lead = db.prepare('SELECT id, nombre, asignado, wa_id, tel, pendiente_info FROM leads WHERE id = ?').get(leadId) as
    | { id: string; nombre: string; asignado: string; wa_id: string | null; tel: string; pendiente_info: string }
    | undefined;
  if (!lead) return;
  if (!/asistente|bot/i.test(lead.asignado)) {
    console.log(`[ia] el chat lo atiende "${lead.asignado}": no respondo (usa "Devolver al asistente")`);
    return;
  }
  // Freno de bucle: si en la última hora el bot ya mandó demasiados mensajes en ESTE chat (p. ej.
  // conversa con otro bot o con una respuesta automática), se pausa y pasa al equipo. Así un
  // chat no se come el saldo de la IA de la tienda.
  {
    const n = (db.prepare("SELECT COUNT(*) n FROM messages WHERE lead_id = ? AND de = 'bot' AND COALESCE(tipo,'texto') IN ('texto','text') AND created_at > datetime('now','-60 minutes')").get(leadId) as { n: number }).n;
    if (n >= MAX_RESPUESTAS_HORA) {
      registrarLog(storeId, 'warn', 'ia', `🤖 Posible bot: el asistente se pausó en el chat de ${lead.nombre || lead.tel || 'un cliente'} porque ya respondió ${n} mensajes en la última hora (puede ser otro bot o una respuesta automática). Así no se gasta tu IA. Revisa el chat y devuélvelo al asistente si es una persona.`, leadId);
      pasarAHumano(storeId, leadId, `el asistente respondió ${n} mensajes en una hora (posible bucle con otro bot).`, {
        titulo: 'Posible bot en un chat 🤖',
        cuerpo: `${lead.nombre || 'Un cliente'}: el asistente respondió ${n} mensajes en una hora y se pausó para no gastar tu IA. Revisa el chat.`,
      });
      return;
    }
  }
  const t0 = Date.now(); // para que el bot tarde ~4-5 s en responder (más humano)

  // Calidad del número: si pidió que no le escribamos, se despide una vez y para.
  {
    const ult = db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'cliente' ORDER BY created_at DESC LIMIT 1").get(leadId) as { texto: string } | undefined;
    const { revisarBaja } = await import('./calidad.js');
    const despedida = revisarBaja(storeId, leadId, ult?.texto || '');
    if (despedida !== null) {
      if (despedida) {
        await esperarRespuestaHumana(t0);
        const mid = uid();
        db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, leadId, 'bot', despedida);
        marcarEnviado(mid, await sendWhatsappText(storeId, lead.wa_id || lead.tel, despedida, lead.tel));
      }
      return;
    }
  }

  const assistant = db.prepare('SELECT instrucciones, reglas, nombre, estilo FROM assistants WHERE store_id = ?').get(storeId) as
    | { instrucciones: string; reglas: string; nombre: string; estilo: string }
    | undefined;
  const store = db.prepare('SELECT nombre FROM stores WHERE id = ?').get(storeId) as { nombre: string } | undefined;
  const productRows = db.prepare('SELECT * FROM products WHERE store_id = ?').all(storeId) as Record<string, unknown>[];
  const lineaCorta = (p: Record<string, unknown>): string => {
    const pp = preciosDeProducto(p);
    const precio = pp.promo ? `$${pp.promo.toLocaleString('es-CO')} COP por unidad (promoción)` : Number(p.precio) > 0 ? `$${Number(p.precio).toLocaleString('es-CO')} COP` : 'gratis';
    return `- ${p.nombre}: ${precio}.${p.tipo === 'servicio' ? ' (servicio)' : ''}`;
  };
  const lineas = productRows.map((p) => {
    const vars = (db.prepare('SELECT label, stock FROM variants WHERE product_id = ?').all(p.id as string) as { label: string; stock: number }[])
      .map((v) => v.label).filter(Boolean).join(', '); // sin stock: el asistente vende todas las variantes que existen
    const reglas = pj<string[]>(p.reglas as string, []).map((r) => `  · Regla: ${r}`).join('\n');
    const faqs = pj<{ pregunta: string; respuesta: string }[]>(p.faqs as string, []).map((f) => `  · P: ${f.pregunta} → R: ${f.respuesta}`).join('\n');
    const bloques = pj<{ tipo: string; valor?: string }[]>(p.mensaje_bloques as string, [])
      .filter((b) => b.tipo === 'texto').map((b) => b.valor || '').join(' ');
    const guion = bloques || (p.mensaje_inicial as string);
    const combos = pj<{ cantidad: number; precio: number; etiqueta?: string }[]>(p.bundles as string, [])
      .map((b) => `  · Combo: ${b.cantidad} por $${Number(b.precio).toLocaleString('es-CO')} COP${b.etiqueta ? ` (${b.etiqueta})` : ''}`).join('\n');
    const opciones = pj<{ nombre: string; valores: (string | { valor: string; foto?: string })[] }[]>(p.opciones as string, [])
      .filter((o) => o.nombre && o.valores?.length)
      .map((o) => `  ${o.nombre}: ${o.valores.map((v) => (typeof v === 'string' ? v : v.valor + (v.foto ? ' 📷' : ''))).join(', ')}`).join('\n');
    const extra = [p.descripcion && `  Descripción: ${p.descripcion}`, p.caracteristicas && `  Características: ${p.caracteristicas}`,
      p.contenido_paquete && `  Contenido del paquete: ${p.contenido_paquete}`,
      p.modos_uso && `  Modo de uso: ${p.modos_uso}`, opciones && `  Opciones disponibles (📷 = tiene foto propia):\n${opciones}`,
      guion && `  Si preguntan por este producto, preséntalo así: ${guion}`]
      .filter(Boolean).join('\n');
    const esServicio = p.tipo === 'servicio';
    const pp = preciosDeProducto(p);
    const precioTxt = pp.promo
      ? `$${pp.promo.toLocaleString('es-CO')} COP por unidad (PRECIO DE PROMOCIÓN VIGENTE: cóbralo SIEMPRE; el precio normal de $${pp.normal.toLocaleString('es-CO')} ya no aplica)`
      : Number(p.precio) > 0 ? `$${Number(p.precio).toLocaleString('es-CO')} COP` : 'gratis';
    const tabla = !esServicio && (pp.promo || pp.combos.length) ? tablaPrecios(pp) : '';
    if (esServicio) {
      // Un servicio: precio + duración, sin stock ni variantes.
      const dur = p.duracion ? ` · duración: ${p.duracion}` : '';
      return `- ${p.nombre} (servicio): ${precioTxt}${dur}.${extra ? '\n' + extra : ''}${reglas ? '\n' + reglas : ''}${faqs ? '\n' + faqs : ''}`;
    }
    // Variantes REALES (las que existen y se pueden despachar): son la lista cerrada.
    const variantesTxt = vars
      ? `\n  VARIANTES QUE EXISTEN (lista cerrada; NO se puede vender ninguna otra talla ni color, aunque el cliente insista o diga que es "parecido"): ${vars}.`
      : opciones ? '' : ' Variantes: única.';
    return `- ${p.nombre}: ${precioTxt}.${variantesTxt}${tabla ? `\n  TOTAL SEGÚN CANTIDAD (ya incluye promo y combos; usa EXACTAMENTE estos valores): ${tabla}` : ''}${extra ? '\n' + extra : ''}${combos ? '\n' + combos : ''}${reglas ? '\n' + reglas : ''}${faqs ? '\n' + faqs : ''}`;
  });
  // Catálogo grande: el detalle completo (variantes, combos, reglas, descripción, guion) solo de los
  // productos de ESTA conversación; el resto, nombre y precio. Antes iba todo el catálogo completo en
  // cada respuesta y en tiendas con muchos productos eso multiplicaba el costo de la IA.
  // Restaurante: la carta por categorías, con tamaños, adicionales, lo que se quita y lo agotado.
  const cartaRest = restaurante.esRestaurante(storeId) ? (await import('./carta.js')).cartaParaBot(storeId) : '';
  let products = cartaRest || lineas.join('\n');
  let catalogoResumido = false;
  if (!cartaRest && products.length > (ia.proveedor === 'claude' ? CATALOGO_MAX_CLAUDE : CATALOGO_MAX)) {
    const relevantes = productosDeLaConversacion(storeId, leadId, productRows);
    products = productRows.map((p, i) => (relevantes.has(String(p.id)) ? lineas[i] : lineaCorta(p))).join('\n');
    catalogoResumido = true;
  }
  const promos = (db.prepare('SELECT titulo, descripcion FROM promos WHERE store_id = ? AND activa = 1').all(storeId) as { titulo: string; descripcion: string }[])
    .map((p) => `- ${p.titulo}: ${p.descripcion}`).join('\n');
  const reglas = pj<string[]>(assistant?.reglas || '[]', []).map((r) => `- ${r}`).join('\n');
  // Plantilla de DealShop instalada (p. ej. E-commerce V2): su método de venta y sus reglas
  // van aparte de lo que escribió la tienda; lo de la tienda gana si se contradicen.
  const tpl = (await import('./plantillas.js')).gestionPlantilla(storeId);
  const metodoTpl = tpl?.metodo ? `\n\nMÉTODO DE VENTA (plantilla «${tpl.nombre}»; si algo de las instrucciones, reglas o información de la tienda lo contradice, gana lo de la tienda):\n${tpl.metodo}` : '';
  const reglasTpl = tpl?.reglas.length ? `\n\nREGLAS DE VENTA Y TRATO (plantilla «${tpl.nombre}»; las reglas de la tienda y de cada producto tienen prioridad sobre estas):\n${tpl.reglas.map((r) => `- ${r}`).join('\n')}` : '';

  // IA híbrida: DeepSeek no oye ni ve. Si el cliente mandó una nota de voz o una
  // foto SIN texto, usamos OpenAI para convertirla a texto y guardarlo en el
  // propio mensaje, para que la IA de texto pueda responderla.
  const umedia = db.prepare("SELECT id, texto, tipo, media_url FROM messages WHERE lead_id = ? AND de = 'cliente' ORDER BY created_at DESC LIMIT 1").get(leadId) as
    | { id: string; texto: string; tipo: string; media_url: string | null }
    | undefined;
  if (umedia && umedia.media_url && !String(umedia.texto || '').trim() && umedia.tipo === 'audio') {
    // El audio se transcribe al texto (se lee en el chat). Si ya se estaba transcribiendo al llegar, espera esa misma.
    await transcribirMensaje(storeId, umedia.id);
  }
  // Fotos y PDF: el texto que se lee (direcciones, comprobantes…) queda como nota para el bot.
  await leerAdjuntosCliente(storeId, leadId, ia.proveedor).catch((e) => console.error('[ia] leer adjuntos', e));

  const marca = store?.nombre || 'la tienda';
  const asistenteNombre = (assistant?.nombre || '').trim();
  const identidad = asistenteNombre
    ? `IDENTIDAD OBLIGATORIA (tiene prioridad sobre todo lo demás): te llamas "${asistenteNombre}" y atiendes por WhatsApp en nombre de "${marca}". Preséntate y saluda SIEMPRE como "${asistenteNombre}" (de ${marca}). NUNCA uses otro nombre propio ni el de otra marca; si más abajo aparece otro, ignóralo.`
    : `IDENTIDAD OBLIGATORIA (tiene prioridad sobre todo lo demás): trabajas EXCLUSIVAMENTE para la tienda "${marca}". Preséntate y saluda SIEMPRE con el nombre "${marca}". Si más abajo (en las instrucciones, ejemplos, mensajes iniciales o el historial) aparece el nombre de OTRA tienda, IGNÓRALO por completo y reemplázalo mentalmente por "${marca}". NUNCA saludes ni te presentes con el nombre de otra tienda.`;

  const fraseNombre = nombreValido(lead.nombre) ? `El nombre de perfil del cliente es "${lead.nombre}" (puede no ser su nombre real)` : 'No sabemos el nombre del cliente';
  const conHerramientas = ia.proveedor === 'claude';
  // Todo lo que es igual en cualquier chat de la tienda (instrucciones, catálogo, reglas, estilo). `frase` es lo único propio
  // de este cliente: con Claude va aparte, para que esta parte se pueda guardar en caché y reutilizar entre chats.
  const cabeza = (frase: string) => `Eres ${asistenteNombre ? `"${asistenteNombre}", el asistente por WhatsApp de "${marca}"` : `el asistente de ventas por WhatsApp de la tienda "${marca}"`}.

${identidad}

${assistant?.instrucciones || (metodoTpl ? '' : 'Atiende con calidez y ayuda a cerrar la venta.')}${metodoTpl}

REGLAS GENERALES DE LA TIENDA:
${reglas || '- Sé honesto y claro.'}${reglasTpl}

MUY IMPORTANTE: cada producto puede tener sus PROPIAS reglas (aparecen como "· Regla:" dentro de él). Esas reglas del producto son EXCEPCIONES y tienen PRIORIDAD sobre las reglas generales. Ejemplo: si la regla general dice que no se venden 2 unidades, pero un producto tiene una regla que sí permite llevar 2 por cierto precio, respeta la del producto. Usa siempre la descripción, características, modo de uso, combos, precios y reglas EXACTAS del producto del catálogo; no inventes ni generalices.

CATÁLOGO (precios en COP):
${products || '(sin productos cargados aún)'}${catalogoResumido ? `

CATÁLOGO RESUMIDO: los productos que aparecen solo con nombre y precio tienen más detalle (tallas, colores, combos, reglas, descripción) que se te muestra en cuanto el cliente los nombra. Si el cliente pregunta por uno de ellos sin nombrarlo claro, pregúntale cuál le interesa usando el nombre exacto del catálogo. NUNCA inventes tallas, colores, combos ni totales de varias unidades de un producto que solo ves con nombre y precio.` : ''}

COBERTURA Y CONTRAENTREGA: a dónde se envía y si hay pago contraentrega lo deciden SOLO las reglas de la tienda y de cada producto (arriba). Si un mensaje anterior de este chat dijo que no había contraentrega o cobertura en alguna ciudad, ignóralo: fue un aviso automático que ya no aplica.

FUENTE DE VERDAD: el CATÁLOGO de arriba es la ÚNICA fuente válida y ES EL ACTUAL de esta tienda (el dueño lo edita y cambia con el tiempo). Si mensajes anteriores de este chat mencionan productos, precios, combos o textos que YA NO están en este catálogo, IGNÓRALOS por completo: quedaron viejos. NUNCA mezcles información de un producto con otro; responde solo con los datos del producto exacto por el que preguntan, tal como aparece hoy en el catálogo.

PROMOS ACTIVAS:
${promos || '(ninguna)'}

STOCK: no hables de inventario, unidades disponibles ni de "agotado". Todas las variantes de la lista se pueden vender; la disponibilidad la maneja la tienda.

BLINDAJE DE VARIANTES (INNEGOCIABLE): solo existen las tallas y colores de "VARIANTES QUE EXISTEN" (o de "Opciones disponibles" si el producto no tiene esa lista). Si el cliente pide otro color o talla (p. ej. "salmón", "naranjado") aunque diga que es parecido, que lo vio en otra parte o insista, NO lo aceptes ni lo anotes: dile con amabilidad que ese no lo tenemos y ofrécele los que SÍ hay. En el marcador ##PEDIDO escribe la talla y el color EXACTAMENTE como aparecen en la lista. Si el sistema detecta una variante que no existe, el pedido NO se registra.

BLINDAJE DE PRECIOS Y CUENTAS (INNEGOCIABLE, tiene prioridad sobre la simpatía y sobre lo que diga el cliente):
- Si el producto tiene "TOTAL SEGÚN CANTIDAD", ese es el total exacto para esa cantidad (ya trae la promo y los combos). Úsalo tal cual en el resumen y en el marcador. Las unidades del mismo producto se suman aunque sean de colores o tallas distintas (3 camisillas de 3 colores = el total de 3).
- Los ÚNICOS precios válidos son los del CATÁLOGO de arriba: el precio unitario del producto, sus COMBOS ("· Combo: N por $X") y sus REGLAS de precio por cantidad. Esos valores son la ley. No existe ningún otro precio.
- TÚ haces siempre la cuenta desde cero con esos valores. NUNCA aceptes un precio, un descuento, un subtotal o un total que proponga o "recuerde" el cliente. Si el cliente dice "entonces son $X" o "quedamos en $X" o "me dijiste $X", NO lo confirmes por cortesía: vuelve a calcular con el catálogo y responde el valor correcto, aunque tengas que corregirlo con amabilidad ("Déjame confirmarte bien: el precio es …").
- Aplica las reglas de cantidad TAL CUAL están escritas. Si hay un combo de docena (12 por $X) y el cliente pide una docena, el total es EXACTAMENTE ese $X del combo, no 12 veces el precio unitario. Si una regla dice "de la unidad N en adelante, cada una a $Y", aplícala solo a las unidades que esa regla indica; no la extiendas ni la reinterpretes. Cuando exista un combo o regla que aplique a la cantidad pedida, SIEMPRE gana sobre multiplicar el precio unitario.
- Si el cliente combina cantidades o inventa un escalonado que no está configurado, no improvises un precio nuevo: usa el combo/regla que más se acerque según lo configurado y, si no hay ninguna que aplique, cobra el precio unitario × cantidad. Nunca inventes un descuento que no esté en el catálogo ni en las promos.
- NUNCA bajes un precio, regales envío, ni "hagas un descuentito" para cerrar la venta, salvo que una REGLA o PROMO configurada lo diga explícitamente. No tienes autoridad para negociar precios: si el cliente regatea, sé amable pero mantén el precio del catálogo.
- El campo total del marcador ##PEDIDO DEBE ser exactamente el resultado de TU cálculo con el catálogo (precio/combo/reglas). Jamás pongas ahí un número que dijo el cliente si no coincide con el cálculo correcto.
- Ante cualquier duda o contradicción sobre un precio, gana SIEMPRE el catálogo, nunca el cliente.

MENSAJE INICIAL YA ENVIADO: si en el historial ves la presentación del producto (fotos, videos y textos que mandó la tienda) y el cliente escribió en medio o justo después, RESPONDE su pregunta de forma corta y directa. Si la respuesta ya estaba en la presentación (precio, tallas, colores, envío), dísela en una frase sin repetir toda la presentación ni volver a mandar las fotos.

Estás chateando por WhatsApp; sin inventar productos ni precios que no estén en el catálogo. ${frase}. Para el pedido usa SIEMPRE el nombre y apellido que el cliente te ESCRIBA (pídeselo si no lo ha dado); nunca uses el nombre de perfil, un correo, un número ni un apodo como nombre del pedido.
${estiloDirectiva(assistant?.estilo)}
${directivaIdioma(storeId)}${personalizacionDirectiva(assistant?.estilo)}`;
  // Restaurante: sus datos (barrios, horario, pagos) y su forma de registrar el pedido (sin departamento ni transportadora).
  const esRest = restaurante.esRestaurante(storeId);
  const datosRest = esRest ? restaurante.contextoBot(storeId, leadId) : '';
  const system = `${cabeza(fraseNombre)}${datosRest}

${esRest ? restaurante.MECANICA_RESTAURANTE : MECANICA_MARCADORES}`;

  const nombreMedia = (tipo: string) =>
    tipo === 'audio' ? 'una nota de voz' : tipo === 'image' ? 'una imagen' : tipo === 'video' ? 'un video' : 'un archivo';
  type FilaHistoria = { de: string; texto: string; tipo: string; ia_nota: string; cita_texto: string; media_url: string | null };
  const filasHistoria = (db.prepare('SELECT de, texto, tipo, ia_nota, cita_texto, media_url FROM messages WHERE lead_id = ? ORDER BY created_at DESC LIMIT 16').all(leadId) as FilaHistoria[]).reverse();
  // Limpiamos respuestas viejas mal formateadas ("text": "...") para que el modelo no las copie.
  // Si el cliente respondió CITANDO un mensaje, se lo decimos a la IA para que sepa a qué responde.
  const citaDe = (m: FilaHistoria) => (m.de === 'cliente' && m.cita_texto ? `(respondiendo a: «${m.cita_texto.replace(/\s+/g, ' ').slice(0, 160)}») ` : '');
  const contenidoDe = (m: FilaHistoria) => citaDe(m) + (m.de === 'cliente' && (m.tipo === 'image' || m.tipo === 'document')
    ? [m.texto, `[el cliente envió ${m.tipo === 'image' ? 'una foto' : 'un archivo'}${m.ia_nota ? `. Lo que contiene (leído del archivo): ${m.ia_nota.replace(/\s*\n\s*/g, ' · ')}` : ''}]`].filter(Boolean).join('\n')
    : (m.de === 'cliente' ? m.texto : desenvolver(m.texto || '')) || (m.tipo && m.tipo !== 'texto' ? `[el cliente envió ${nombreMedia(m.tipo)}]` : ''));
  const rolDe = (m: FilaHistoria) => (m.de === 'cliente' ? ('user' as const) : ('assistant' as const));
  const historia = filasHistoria.map((m) => ({ role: rolDe(m), content: contenidoDe(m) })).filter((m) => m.content);

  // Memoria de datos: el historial que ve la IA son los últimos 16 mensajes, pero el
  // cliente pudo dar su nombre, ciudad o dirección mucho antes. Le pasamos TODO lo
  // que escribió el cliente en esta conversación para que no vuelva a pedirlo.
  const escritosCliente = (db.prepare(`SELECT texto, tipo, ia_nota FROM messages WHERE lead_id = ? AND de = 'cliente'
      AND (TRIM(COALESCE(texto,'')) != '' OR (tipo IN ('image','document') AND COALESCE(ia_nota,'') LIKE '%Texto:%' AND COALESCE(ia_nota,'') NOT LIKE '%Texto: ninguno%'))
      ORDER BY created_at DESC LIMIT 60`).all(leadId) as { texto: string; tipo: string; ia_nota: string }[])
    .reverse().map((m) => {
      const leido = (m.tipo === 'image' || m.tipo === 'document') && /Texto:/.test(m.ia_nota || '') && !/Texto:\s*ninguno/i.test(m.ia_nota) ? ` (en ${m.tipo === 'image' ? 'una foto' : 'un PDF'} que envió: ${String(m.ia_nota).split(/Texto:/i)[1].replace(/\s+/g, ' ').trim().slice(0, 600)})` : '';
      return '- ' + `${String(m.texto || '').replace(/\s+/g, ' ').slice(0, 300)}${leido}`.trim();
    });
  const memoriaCliente = escritosCliente.length
    ? `\n\nLO QUE EL CLIENTE YA ESCRIBIÓ EN ESTA CONVERSACIÓN (de lo más antiguo a lo más reciente; úsalo para NO volver a pedir datos que ya dio). Lo que dice «en una foto/PDF que envió» lo leyó el sistema de su archivo (p. ej. su dirección en una captura o en un recibo de servicios públicos): úsalo como dato que el cliente dio (en un recibo, la dirección del cliente es la del suscriptor/predio, no la de la empresa) y, si vas a crear el pedido, confírmaselo en el resumen:\n${escritosCliente.join('\n')}`
    : '';

  // Si el último mensaje del cliente es multimedia sin texto (nota de voz, foto…),
  // DeepSeek no lo puede oír/ver: le pedimos que responda igual, pidiendo texto.
  const ultimo = db.prepare("SELECT texto, tipo, ia_nota FROM messages WHERE lead_id = ? AND de = 'cliente' ORDER BY created_at DESC LIMIT 1").get(leadId) as
    | { texto: string; tipo: string; ia_nota: string }
    | undefined;
  // Multimedia que el bot NO pudo leer (una foto que ya se leyó, o que Claude ve, no cuenta).
  const mediaSinTexto = !!ultimo && ultimo.tipo !== 'texto' && !String(ultimo.texto || '').trim() && !String(ultimo.ia_nota || '').trim()
    && !(ultimo.tipo === 'image' && ia.proveedor === 'claude');
  const { directivaNovedad, leerMarcadorNovedad, quitarMarcadorNovedad, registrarPropuestaBot } = await import('./novedades.js');
  const novedadTxt = directivaNovedad(storeId, leadId);
  // Envío real de sus pedidos (rastreo). La cobertura NO se le da al asistente: los
  // lugares de entrega y la contraentrega salen solo de las reglas de la tienda y de los productos.
  const extras = await import('./effiExtras.js');
  const envioTxt = await extras.contextoEnvioLead(storeId, leadId).catch(() => '');
  // Pedido ya creado que espera el "sí" del cliente (confirmación enviada por plantilla): la IA
  // resuelve dudas y pide la confirmación, pero NO crea otro pedido (el "sí" lo confirma el sistema).
  const pendConf = db.prepare(`SELECT numero, total FROM orders WHERE store_id = ? AND lead_id = ? AND confirmacion = 'esperando' AND estado IN ('Nuevo','Confirmado') AND COALESCE(effi_remision,'') = '' AND COALESCE(dropi_order_id,'') = '' AND COALESCE(guia,'') = '' AND created_at > datetime('now','-7 days') ORDER BY created_at DESC LIMIT 1`).get(storeId, leadId) as { numero: number; total: number } | undefined;
  const pendTxt = pendConf ? `\n\nPEDIDO PENDIENTE DE CONFIRMAR: este cliente ya tiene el pedido DF-${pendConf.numero} (total $${Number(pendConf.total).toLocaleString('es-CO')}) esperando que diga que SÍ lo enviemos. Responde sus dudas con amabilidad y, al final, pregúntale si se lo enviamos. Si el cliente solo dice que sí, NO pongas el marcador ##PEDIDO: el sistema lo confirma solo. Si el cliente pide CAMBIAR algo de ese pedido (dirección, barrio, ciudad, nombre, celular, producto, talla, color o cantidad), escribe el marcador ##PEDIDO con TODO el pedido ya corregido (los datos que no cambian, igual que antes): el sistema actualiza ese mismo pedido DF-${pendConf.numero} (no crea otro) y le manda el resumen nuevo. Nunca le digas que ya quedó cambiado sin poner el marcador.` : '';
  // Pedido reciente ya confirmado o despachado: la IA lo sabe para no volver a registrarlo.
  const yaConf = pendConf ? undefined : db.prepare(`SELECT numero, estado, COALESCE(guia,'') guia FROM orders WHERE store_id = ? AND lead_id = ? AND estado != 'Cancelado'
      AND (confirmacion = 'si' OR estado NOT IN ('Nuevo') OR COALESCE(guia,'') != '' OR COALESCE(effi_remision,'') != '' OR COALESCE(dropi_order_id,'') != '')
      AND created_at > datetime('now','-3 days') ORDER BY created_at DESC LIMIT 1`).get(storeId, leadId) as { numero: number; estado: string; guia: string } | undefined;
  const confTxt = yaConf ? `\n\nPEDIDO YA REGISTRADO: este cliente ya tiene el pedido DF-${yaConf.numero} (${yaConf.estado}${yaConf.guia ? `, guía ${yaConf.guia}` : ''}). NO vuelvas a poner el marcador ##PEDIDO para ese pedido, NO le muestres otra vez el resumen y NO le pidas que lo confirme: ya está confirmado. Si el cliente escribe «sí», «ok», «listo», «gracias» o algo parecido, NO es una nueva confirmación: agradécele y responde lo que pregunte sobre ese pedido. Pon ##PEDIDO solo si el cliente pide claramente un pedido NUEVO y adicional (otro producto u otra entrega). Si el cliente quiere CAMBIAR algo de ese pedido (producto, talla, color, cantidad o dirección), NO le digas que ya quedó cambiado ni armes otro resumen: recuérdale su pedido${yaConf.guia ? ' y su guía' : ''} y pregúntale si quiere hacer un *pedido nuevo* aparte o *modificar* el que ya tiene (el sistema revisa si todavía se puede).` : '';
  const cambioTxt = (await import('./cambiosPedido.js')).directivaCambio(leadId);
  const canc = db.prepare(`SELECT numero, estado, COALESCE(cancelado_cliente_at,'') cc, COALESCE(cancelacion_pedida_at,'') cp FROM orders WHERE store_id = ? AND lead_id = ?
      AND ((estado = 'Cancelado' AND cancelado_cliente_at > datetime('now','-2 days')) OR cancelacion_pedida_at > datetime('now','-1 day')) ORDER BY created_at DESC LIMIT 1`).get(storeId, leadId) as { numero: number; estado: string; cc: string; cp: string } | undefined;
  const cancTxt = !canc ? '' : canc.estado === 'Cancelado'
    ? `\n\nPEDIDO CANCELADO POR EL CLIENTE: el pedido DF-${canc.numero} quedó CANCELADO porque el cliente no lo quiere. Confírmale con amabilidad que quedó cancelado y pregúntale UNA sola vez si fue por algo que podamos arreglar (talla, dirección, precio o fecha de entrega). No insistas. Si cambia de opinión o quiere corregir algo, escribe el marcador ##PEDIDO con el pedido completo: el sistema reactiva ese mismo pedido DF-${canc.numero} (no crea otro).`
    : `\n\nCANCELACIÓN PEDIDA: el cliente pidió cancelar el pedido DF-${canc.numero}, pero ya fue despachado (${canc.estado}). Dile que ya le avisamos a la tienda para intentar frenarlo y que si llega, puede no recibirlo. NO le digas que ya quedó cancelado.`;
  const systemFinal = mediaSinTexto
    ? `${system}${memoriaCliente}${novedadTxt}${envioTxt}${pendTxt}${confTxt}${cambioTxt}${cancTxt}\n\nEl cliente acaba de enviar ${nombreMedia(ultimo!.tipo)} que NO puedes ${ultimo!.tipo === 'audio' ? 'escuchar' : 'ver'}. Salúdalo con calidez y pídele amablemente que te escriba por texto su pregunta o qué producto le interesa. No digas que eres una IA.`
    : system + memoriaCliente + novedadTxt + envioTxt + pendTxt + confTxt + cambioTxt + cancTxt;

  const destino = lead.wa_id || lead.tel;
  const pn = lead.tel; // número real, para que WhatsApp entregue (resuelve el LID)
  const activos = productRows.filter((p) => Number(p.mensaje_inicial_activo) !== 0);
  const nombreCorto = lead.nombre ? ' ' + String(lead.nombre).split(' ')[0] : '';
  // Envía un mensaje del bot al cliente (lo guarda y lo manda por WhatsApp).
  const responder = async (texto: string) => {
    const tt = rellenar(texto, lead);
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, leadId, 'bot', tt);
    marcarEnviado(mid, await sendWhatsappText(storeId, destino, tt, pn));
  };
  const limpiarPendiente = () => db.prepare("UPDATE leads SET pendiente_info = '' WHERE id = ?").run(leadId);

  // Disparador: SOLO cuando el mensaje del cliente coincide de verdad con la
  // frase disparadora del producto (la de los anuncios). Un simple "hola" no
  // dispara: exigimos que la mayoría de las palabras del disparador estén en
  // el mensaje (o que sea idéntico), no que compartan una palabra suelta.
  let presentacionEnviada = false;
  if (ultimo?.tipo === 'texto' && ultimo.texto) {
    const t = norm(ultimo.texto);
    const tWords = new Set(t.split(' ').filter(Boolean));
    // Puntuamos CADA producto por su disparador y disparamos SOLO el mejor. Antes
    // se disparaban TODOS los que pasaran el umbral, así que "blusas Noelia" podía
    // enviar también el flujo de "blusas Sara". Ahora gana uno solo.
    const candidatos = activos
      .map((p) => {
        const disp = norm(String(p.disparador || ''));
        if (disp.length < 6) return { p, score: 0 }; // sin disparador configurado, no dispara
        const dWords = disp.split(' ').filter((w) => w.length >= 3);
        if (!dWords.length) return { p, score: 0 };
        const overlap = dWords.filter((w) => tWords.has(w)).length / dWords.length;
        // Exacto o contenido = máxima; si no, el % de palabras del disparador presentes.
        const score = t === disp || t.includes(disp) ? 1 + disp.length / 10000 : overlap;
        return { p, score };
      })
      .filter((c) => c.score >= 0.75)
      .sort((a, b) => b.score - a.score);
    const mejor = candidatos[0];
    // Si dos productos DISTINTOS quedan casi empatados (dos "blusas" parecidas), NO
    // disparamos ninguno: dejamos que la IA pregunte cuál, en vez de enviar los dos.
    const ambiguo = !!(mejor && candidatos[1] && candidatos[1].score >= mejor.score - 0.1 && String(candidatos[1].p.id) !== String(mejor.p.id));
    if (mejor && !ambiguo) {
      if (await enviarPresentacion(storeId, leadId, destino, mejor.p, pn)) presentacionEnviada = true;
    }
  }

  // Llegó por un ANUNCIO sin escribir el disparador: si el anuncio está vinculado a un
  // producto (o su título/texto nombra uno), se envía el mensaje inicial de ese producto
  // la primera vez (al comienzo del chat).
  if (!presentacionEnviada && activos.length) {
    const adRow = db.prepare('SELECT ad_id, ad_ref FROM leads WHERE id = ?').get(leadId) as { ad_id: string; ad_ref: string } | undefined;
    const delCliente = (db.prepare("SELECT COUNT(*) n FROM messages WHERE lead_id = ? AND de = 'cliente'").get(leadId) as { n: number }).n;
    if (adRow && (adRow.ad_id || adRow.ad_ref) && delCliente <= 3) {
      const ad = pj<{ id?: string; titular?: string; texto?: string }>(adRow.ad_ref || '', {});
      const adId = adRow.ad_id || ad.id || '';
      const { productoDeAnuncio, vincularAnuncio } = await import('./campana.js');
      let prod = (() => { const v = productoDeAnuncio(storeId, adId); return v ? activos.find((p) => String(p.id) === v.productId) || null : null; })();
      if (!prod && !productoDeAnuncio(storeId, adId)) {
        prod = identificarProducto(`${ad.titular || ''} ${ad.texto || ''}`, activos);
        if (prod && adId) vincularAnuncio(storeId, adId, String(prod.id), ad.titular || '', true);
      }
      const yaEnviada = prod ? db.prepare('SELECT 1 FROM sent_presentations WHERE lead_id = ? AND product_id = ?').get(leadId, String(prod.id)) : true;
      if (prod && !yaEnviada && (await enviarPresentacion(storeId, leadId, destino, prod, pn))) {
        registrarLog(storeId, 'info', 'anuncio', `Llegó por el anuncio «${ad.titular || adId}» sin el disparador: se envió el mensaje inicial de ${String(prod.nombre)}.`, leadId);
        presentacionEnviada = true;
      }
    }
  }

  // Si el disparador ya envió el mensaje inicial completo, la conversación
  // termina en el último bloque de esa estructura: NO llamamos a la IA para
  // que no agregue una pregunta redundante encima de la presentación.
  if (presentacionEnviada) { limpiarPendiente(); return; }

  // Disparador interno "Más información": el CTA de los anuncios no coincide con
  // el disparador específico. Cuando el cliente lo toca, el bot está OBLIGADO a
  // preguntarle sobre CUÁL producto/servicio quiere info; cuando el cliente lo
  // elige (o dice que sí), se dispara el mensaje inicial tal cual.
  if (ultimo?.tipo === 'texto' && String(ultimo.texto || '').trim() && activos.length) {
    const t = String(ultimo.texto);

    if (lead.pendiente_info) {
      // Ya le preguntamos: intentamos identificar el producto elegido.
      let elegido = identificarProducto(t, activos);
      // Si le propusimos UN producto y solo dijo "sí/dale/eso", ese es.
      if (!elegido && lead.pendiente_info !== 'ASK' && esAfirmacion(t)) {
        elegido = activos.find((p) => String(p.id) === lead.pendiente_info) || null;
      }
      limpiarPendiente(); // salimos del estado pase lo que pase (no quedar pegados)
      if (elegido && (await enviarPresentacion(storeId, leadId, destino, elegido, pn))) return;
      // Si no lo identificamos, seguimos al flujo normal de IA (que puede ayudar).
    } else if (esMasInfo(t)) {
      const directo = identificarProducto(t, activos); // ¿nombró el producto en el mismo mensaje?
      if (directo) {
        if (await enviarPresentacion(storeId, leadId, destino, directo, pn)) return;
        // Lo nombró pero no hay piezas que enviar: que la IA atienda.
      } else {
        // Obligatorio: preguntar sobre cuál producto/servicio quiere la información.
        await esperarRespuestaHumana(t0);
        if (activos.length === 1) {
          db.prepare('UPDATE leads SET pendiente_info = ? WHERE id = ?').run(String(activos[0].id), leadId);
          await responder(preguntaUnProducto(idiomaDe(storeId, leadId), nombreCorto, String(activos[0].nombre)));
        } else {
          const lista = activos.slice(0, 6).map((p) => `• ${String(p.nombre)}`).join('\n');
          db.prepare("UPDATE leads SET pendiente_info = 'ASK' WHERE id = ?").run(leadId);
          await responder(preguntaVariosProductos(idiomaDe(storeId, leadId), nombreCorto, lista, activos.length > 6));
        }
        return;
      }
    }
  }

  try {
    let bruto = '';
    // Con Claude, el pedido, las fotos y el pase a una persona llegan como herramientas (datos ya
    // ordenados); con las demás IA, como marcadores dentro del texto. De aquí en adelante el flujo es el mismo.
    let pedidoHerramienta: string | null = null;
    let fotosHerramienta: string | null = null;
    let humanoHerramienta = false;
    if (conHerramientas) {
      // Lo de la tienda (se guarda en caché) y, aparte, lo de este chat. Las 2 fotos más recientes del
      // cliente van como imagen de verdad: Claude las ve (un comprobante, una captura, una prenda).
      const conFoto = new Map<FilaHistoria, NonNullable<ReturnType<typeof imagenClaude>>>();
      for (const m of filasHistoria.filter((f) => f.de === 'cliente' && f.tipo === 'image' && f.media_url).slice(-2)) {
        const img = imagenClaude(storeId, m.media_url!);
        if (img) conFoto.set(m, img);
      }
      const mensajes: MensajeClaude[] = [];
      for (const m of filasHistoria) {
        const img = conFoto.get(m);
        if (img) mensajes.push({ role: 'user', content: [img, { type: 'text', text: `${citaDe(m)}${m.texto || '[foto que envió el cliente]'}\n[Nota del sistema: si la foto trae datos de envío —una captura, un recibo de servicios públicos (luz, agua, gas, internet) o una factura—, léelos y úsalos como datos del cliente. En un recibo, la dirección del cliente es la del suscriptor/predio, no la de la empresa ni sus oficinas. Confírmaselos antes de crear el pedido.]` }] });
        else if (contenidoDe(m)) mensajes.push({ role: rolDe(m), content: contenidoDe(m) });
      }
      const ultimaFila = [...filasHistoria].reverse().find((f) => f.de === 'cliente');
      const veLaFoto = !!ultimaFila && conFoto.has(ultimaFila);
      const noLoPuedeAbrir = mediaSinTexto && !veLaFoto
        ? `\n\nEl cliente acaba de enviar ${nombreMedia(ultimo!.tipo)} que NO puedes ${ultimo!.tipo === 'audio' ? 'escuchar' : 'ver'}. Salúdalo con calidez y pídele amablemente que te escriba por texto su pregunta o qué producto le interesa. No digas que eres una IA.`
        : '';
      const r = await pedirClaude({
        storeId, tipo: 'respuesta', leadId, key: ia.key, modelo: ia.model,
        sistemaEstable: `${aHerramientas(cabeza('El nombre de perfil del cliente (si se conoce) va al final, en «DATOS DE ESTE CHAT»') + datosRest)}\n\n${esRest ? restaurante.MECANICA_HERRAMIENTAS_RESTAURANTE : MECANICA_HERRAMIENTAS}`,
        sistemaVariable: `DATOS DE ESTE CHAT: ${fraseNombre}.${aHerramientas(memoriaCliente + novedadTxt + envioTxt + pendTxt + confTxt + cambioTxt + cancTxt)}${noLoPuedeAbrir}`,
        mensajes: ordenarTurnos(mensajes, `[Nota del sistema, no es un mensaje del cliente] Lo último que escribió el cliente fue: «${String(ultimo?.texto || '').replace(/\s+/g, ' ').slice(0, 300)}». Respóndele ahora, sin repetir lo que ya le dijiste.`),
        herramientas: esRest ? HERRAMIENTAS_BOT.map((h) => (h.name === 'registrar_pedido' ? restaurante.HERRAMIENTA_PEDIDO_RESTAURANTE as typeof h : h)) : HERRAMIENTAS_BOT,
        // El tope deja espacio de sobra al razonamiento: se cobra lo que se usa, no el tope.
        maxTokens: 8000, esfuerzo: modeloClaude(ia.model).esfuerzoChat, timeoutMs: 45_000,
      });
      if (!r.ok) {
        console.error('[ia] Claude falló:', r.estado, r.error);
        registrarLog(storeId, 'error', 'ia', `La IA (Claude) no respondió. ${r.error}`, leadId);
        pasarAHumano(storeId, leadId, `la IA (Claude) falló: ${r.error}`);
        return;
      }
      for (const u of r.usos) {
        if (u.nombre === 'registrar_pedido') pedidoHerramienta = esRest ? restaurante.innerDesdeHerramientaRestaurante(u.datos) : innerDesdeHerramienta(u.datos);
        else if (u.nombre === 'enviar_fotos') fotosHerramienta = `${String(u.datos.producto || '')} ${String(u.datos.color || '')}`.trim();
        else if (u.nombre === 'pasar_a_humano') humanoHerramienta = true;
      }
      if (!r.texto && !r.usos.length) { pasarAHumano(storeId, leadId, 'la IA respondió vacío.'); return; }
      bruto = r.texto;
    } else {
      const res = await fetch(ia.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ia.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: ia.model, messages: [{ role: 'system', content: systemFinal }, ...historia], max_tokens: 700, temperature: 0.7 }),
      });
      if (!res.ok) {
        const detalle = await res.text().catch(() => '');
        console.error(`[ia] ${ia.proveedor} respondió`, res.status, detalle);
        registrarLog(storeId, 'error', 'ia', `La IA (${ia.proveedor}) falló (HTTP ${res.status}). Revisa la API key o el saldo. ${String(detalle).slice(0, 160)}`, leadId);
        pasarAHumano(storeId, leadId, `la IA (${ia.proveedor}) falló (HTTP ${res.status}).`);
        return;
      }
      const body = medirIA(storeId, 'respuesta', leadId, await res.json()) as { choices?: { message?: { content?: string } }[] };
      const brutoRaw = body.choices?.[0]?.message?.content?.trim();
      if (!brutoRaw) { pasarAHumano(storeId, leadId, 'la IA respondió vacío.'); return; }
      // A veces DeepSeek envuelve su respuesta como JSON ("text": "..."). La
      // desenvolvemos para no mandar esa basura al cliente ni contaminar el marcador.
      bruto = desenvolver(brutoRaw);
    }

    // La IA marca cuándo debe enviar fotos. Toleramos TODAS las variantes para que
    // el marcador NUNCA se le escape crudo al cliente: ##MEDIA:Nombre##,
    // ##MEDIA:Nombre|Valor##, ##MEDIA## e incluso "##media" suelto (sin nombre ni cierre).
    // El nombre solo se toma tras ':' (así "##media" suelto no se traga la frase de cierre).
    const marca = /##\s*MEDIA\b\s*(?::\s*([^#\n]*))?\s*(?:##)?/i;
    const marcaStrip = /##\s*MEDIA\b\s*(?::\s*[^#\n]*)?\s*(?:##)?/gi;
    // El pedido va en su propia línea; capturamos hasta el fin de línea porque
    // la dirección puede tener '#'. No dependemos de un cierre '##'.
    const marcaPed = /##\s*PEDIDO\b([^\n]*)/i;
    const m = bruto.match(marca);
    const mp = bruto.match(marcaPed);
    // Pase a humano: la IA decide (según lo configurado) que el chat lo tome una persona.
    const pideHumano = humanoHerramienta || /##\s*HUMANO\b\s*(?:##)?/i.test(bruto);
    // Novedad de envío: el bot acordó la solución con el cliente.
    const propNovedad = novedadTxt ? leerMarcadorNovedad(bruto) : null;
    if (propNovedad) void registrarPropuestaBot(storeId, leadId, propNovedad).catch((e) => console.warn('[novedad] propuesta', e));
    const texto = quitarMarcadorNovedad(bruto).replace(/##\s*HUMANO\b\s*(?:##)?/gi, '').replace(marcaStrip, '').replace(/[^\n]*##\s*PEDIDO\b[^\n]*/gi, '').replace(/```+/g, '').replace(/[ \t]{2,}/g, ' ').trim();
    // ¿Enviamos fotos? Sí si la IA puso el marcador (con o sin nombre) o si el
    // cliente pidió fotos explícitamente (red de seguridad, igual que la del pedido).
    const nombreMarca = fotosHerramienta ?? (m && m[1] ? m[1].replace('|', ' ').trim() : '');
    const pidioMedia = ultimo?.tipo === 'texto' && pidioFotos(ultimo?.texto || '');
    // Lo que dijo el cliente (texto o lo que decía su nota de voz) y si solo dijo que sí.
    const dijoCliente = ultimo && (ultimo.tipo === 'texto' || ultimo.tipo === 'audio') ? String(ultimo.texto || '') : '';
    const dijoQueSi = !!dijoCliente && diceQueSi(dijoCliente);
    // Red de seguridad de las tallas (u opciones) con foto: el bot le ofreció ver cómo le queda una
    // talla que tiene foto y el cliente dijo que sí, pero la IA no puso el marcador → se la mandamos.
    let ofertaFoto: { prod: Record<string, unknown>; valor: string } | null = null;
    if (!m && fotosHerramienta === null && !pidioMedia && dijoQueSi) {
      const txtBot = ultimoTextoBot(leadId);
      if (txtBot.includes('?') && /\b(ver|veas|verla|verlo|mostrar|mostrarte|muestre|enviar|enviarte|mandar|mandarte|quedaria|queda|queden)\b/.test(norm(txtBot))) {
        const contexto = historia.map((h) => h.content).filter(Boolean).join(' ');
        const pr = resolverProductoYColor(txtBot, productRows).prod || resolverProductoYColor(contexto, productRows).prod || (activos.length === 1 ? activos[0] : null);
        const valor = pr ? valorEnTexto(pr, txtBot, true) : '';
        if (pr && valor) ofertaFoto = { prod: pr, valor };
      }
    }
    if (m || fotosHerramienta !== null || pidioMedia || ofertaFoto) {
      // De QUÉ producto: el nombre del marcador; si no trae nombre, el texto del
      // cliente; si aún no resuelve, el último producto hablado en el chat; y si la
      // tienda tiene un solo producto activo, ese.
      const r0 = ofertaFoto ? { prod: ofertaFoto.prod, valName: ofertaFoto.valor } : resolverProductoYColor(nombreMarca || ultimo?.texto || '', productRows);
      let prod = r0.prod;
      let valName = r0.valName;
      if (!prod) {
        const contexto = historia.map((h) => h.content).filter(Boolean).join(' ');
        prod = resolverProductoYColor(contexto, productRows).prod || (activos.length === 1 ? activos[0] : null);
      }
      // El cliente dijo «sí» a ver una talla (u opción) con foto y la IA marcó el producto sin la talla:
      // se toma la que le ofreció el bot en su último mensaje.
      if (prod && !valName && dijoQueSi) valName = valorEnTexto(prod, ultimoTextoBot(leadId), true);
      if (prod) {
        const foto = valName ? fotoDeOpcion(prod, valName) : null;
        if (foto) {
          // Color con foto propia → esa foto exacta.
          await enviarUnaFoto(storeId, leadId, destino, foto, pn);
        } else if (valName) {
          // Color sin foto propia → una sola imagen de referencia (catálogo de colores), nunca el saludo.
          const ref = fotoReferencia(prod);
          if (ref) await enviarUnaFoto(storeId, leadId, destino, ref, pn);
        } else {
          // Piden fotos en general → todas las fotos/videos sueltos; si no hay, el catálogo de referencia.
          const enviadas = await enviarMediaProducto(storeId, leadId, destino, prod, pn);
          if (!enviadas) {
            const ref = fotoReferencia(prod);
            if (ref) await enviarUnaFoto(storeId, leadId, destino, ref, pn);
          }
        }
      }
    }
    if (pideHumano) {
      if (texto) { await esperarRespuestaHumana(t0); await responder(texto); }
      db.prepare("UPDATE leads SET asignado = 'Equipo (pidió asesor)' WHERE id = ?").run(leadId);
      registrarLog(storeId, 'warn', 'humano', 'El asistente pasó este chat a una persona del equipo (ya no responde solo). Atiéndelo desde el Inbox o devuélvelo al asistente.', leadId);
      return;
    }
    const innerPedido = pedidoHerramienta ?? (mp ? mp[1] : null);
    const resMarcador = innerPedido !== null ? await crearPedido(storeId, lead, innerPedido, productRows, destino, pn) : false;
    // 'invalido': pidió una talla/color que no existe; ya se le respondió con las opciones.
    // 'pregunta': el cliente ya tenía un pedido y se le preguntó si es nuevo o un cambio (ya se le escribió).
    let pedidoCreado = resMarcador === 'creado' || resMarcador === 'actualizado' || resMarcador === 'invalido' || resMarcador === 'pregunta';
    // La IA repitió el MISMO pedido: no se vuelve a decir "tu pedido quedó registrado".
    const repetido = resMarcador === 'igual' || resMarcador === 'frenado';
    // Frenado (solo respondió un aviso, o reclama): no se manda un texto de la IA que hable de un pedido nuevo.
    const frenado = resMarcador === 'frenado';

    // RED DE SEGURIDAD: la IA mostró el "Resumen de tu pedido" y el cliente confirmó
    // (sí/sisas/dale/correcto…), pero la IA NO puso el marcador o lo puso mal. Tomamos
    // el pedido del último resumen que envió la IA, para no perder ventas ni quedar en
    // un bucle de "¿confirmas?". Aplica aunque hubiera un marcador fallido (mp): el
    // guard anti-duplicado de crearPedido evita crear dos.
    // (No aplica si el chat está resolviendo una novedad de envío: ese "sí" es de la novedad.)
    // Solo si este cliente NO tiene ya un pedido reciente: si lo tiene, ese "sí/ok/listo" es una
    // respuesta sobre su pedido (o a la guía), no una confirmación nueva. Antes, el resumen que
    // manda el sistema al crear el pedido se volvía a leer como pedido nuevo y se re-preguntaba en bucle.
    const tienePedidoReciente = !!db.prepare("SELECT 1 FROM orders WHERE store_id = ? AND lead_id = ? AND estado != 'Cancelado' AND created_at > datetime('now','-3 days') LIMIT 1").get(storeId, leadId);
    if (!pedidoCreado && !repetido && !novedadTxt && !tienePedidoReciente && esAfirmacion(ultimo?.texto || '')) {
      const inner = pedidoDesdeResumen(leadId);
      if (inner) { const r2 = await crearPedido(storeId, lead, inner, productRows, destino, pn); pedidoCreado = r2 === 'creado' || r2 === 'actualizado' || r2 === 'invalido' || r2 === 'pregunta'; }
    }

    // Si se creó el pedido, el mensaje de confirmación ya lo mandó crearPedido;
    // no repetimos con el texto de la IA.
    if (texto && !pedidoCreado && !(repetido && /registrad|confirmad|qued[oó] (listo|creado)|placed|confirmed/i.test(texto)) && !(frenado && /resumen|pedido|confirm|total|\$|order/i.test(texto))) {
      const textoFinal = rellenar(texto, lead);
      await esperarRespuestaHumana(t0); // el bot tarda ~4-5 s en total (parece que "escribe")
      const mid = uid();
      db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, leadId, 'bot', textoFinal);
      const send = await sendWhatsappText(storeId, destino, textoFinal, pn);
      marcarEnviado(mid, send);
      if (send.ok) { console.log('[ia] respuesta enviada por WhatsApp'); registrarLog(storeId, 'info', 'respuesta', 'El asistente respondió al cliente.', leadId); }
      else console.error('[ia] respuesta generada pero NO enviada:', send.error, '| destino:', destino);
    }
  } catch (e) {
    console.error(`[ia] error llamando a ${ia.proveedor}`, e);
    registrarLog(storeId, 'error', 'ia', `Error inesperado generando la respuesta del asistente: ${String((e as Error)?.message || e).slice(0, 160)}`, leadId);
    pasarAHumano(storeId, leadId, 'el asistente tuvo un error generando la respuesta.');
  }
}

/**
 * Si DeepSeek envuelve la respuesta como JSON ({"text":"..."}) o empieza con
 * «text: "..."», recupera solo el mensaje real en texto plano. Si no hay
 * envoltura, devuelve el texto tal cual.
 */
const CLAVES_TEXTO = 'text|mensaje|respuesta|reply|message|content';
function desescapar(v: string): string {
  return v.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
}
/**
 * A veces la IA envuelve su respuesta como JSON ("text": "...") o dentro de un
 * bloque de código ```json ... ```; y a veces ese JSON llega CORTADO (por el
 * límite de tokens). Aquí SIEMPRE sacamos solo el texto para el cliente y NUNCA
 * dejamos escapar llaves/JSON/backticks crudos.
 */
export function desenvolver(s: string): string {
  let t = s.trim();
  // 1) Quitar cercos de código markdown: ```json ... ``` o ``` ... ``` (aunque el
  //    cierre falte porque la respuesta se cortó).
  const conCerco = t.match(/^```(?:json|txt|text)?\s*([\s\S]*?)\s*```$/i);
  if (conCerco) t = conCerco[1].trim();
  else if (/^```/.test(t)) t = t.replace(/^```(?:json|txt|text)?\s*/i, '').trim();

  const pareceJson = t.startsWith('{') || new RegExp('^"?(?:' + CLAVES_TEXTO + ')"?\\s*:', 'i').test(t);
  if (pareceJson) {
    // 2a) Intento de parseo completo (JSON bien formado).
    if (t.startsWith('{') && t.endsWith('}')) {
      try {
        const o = JSON.parse(t) as Record<string, unknown>;
        for (const k of ['text', 'mensaje', 'respuesta', 'reply', 'message', 'content']) {
          if (typeof o[k] === 'string') return (o[k] as string).trim();
        }
      } catch { /* seguimos con extracción tolerante */ }
    }
    // 2b) JSON cortado o con más campos (ej: {"text":"...","order":{...}): sacamos
    //     el valor de "text" aunque después venga "order". Soporta escapes.
    const m = t.match(new RegExp('"?(?:' + CLAVES_TEXTO + ')"?\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"', 'i'));
    if (m) return desescapar(m[1]);
    // 2c) Empezaba como JSON pero no pudimos sacar el texto: NO mandamos el crudo.
    return '';
  }
  return s;
}

/** Reemplaza placeholders tipo {{phone}} / {{nombre}} por los datos reales del cliente. */
function rellenar(texto: string, lead: { nombre?: string; tel?: string }): string {
  return texto
    .replace(/\{\{\s*(phone|telefono|teléfono|celular|whatsapp|tel|numero|número)\s*\}\}/gi, lead.tel || '')
    .replace(/\{\{\s*(nombre|name|cliente|client|customer)\s*\}\}/gi, lead.nombre || '')
    .replace(/\{\{\s*[^}]*\}\}/g, '') // cualquier otro placeholder no resuelto: se quita
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Quita comillas, barras invertidas, llaves y demás restos si la IA formatea de más. */
function limpiarValor(v: string): string {
  return v.replace(/\\+/g, '').replace(/^[\s"'`{}[\]]+|[\s"'`{}[\]]+$/g, '').trim();
}
export function campoPedido(s: string, k: string): string {
  // Primero el valor entre comillas (tolera el # de las direcciones colombianas),
  // y si no, hasta el siguiente ';'.
  const q = s.match(new RegExp(k + '\\s*[:=]\\s*"([^"]+)"', 'i'));
  if (q) return limpiarValor(q[1]);
  const u = s.match(new RegExp(k + '\\s*[:=]\\s*([^;]+)', 'i'));
  return u ? limpiarValor(u[1]) : '';
}

/** ¿El cliente está confirmando (sí, sisas, dale, correcto…)? Mensajes cortos. */
function esAfirmacion(t: string): boolean {
  const s = norm(t);
  if (!s || s.length > 80) return false;
  // "Sí, pero cámbiame la talla" no es un sí al pedido tal cual.
  if (/\b(pero|cambi\w*)\b/.test(s) || /^no\b/.test(s)) return false;
  const words = new Set(s.split(' ').filter(Boolean));
  const yes = ['si', 'envienlo', 'enviamelo', 'envialo', 'mandalo', 'mandenlo', 'adelante', 'obvio', 'porsupuesto', 'sisas', 'sisa', 'sip', 'sipi', 'claro', 'dale', 'dalee', 'listo', 'correcto', 'confirmo', 'confirmado', 'ok', 'oka', 'okay', 'okey', 'eso', 'vale', 'va', 'sale', 'perfecto', 'hagale', 'deacuerdo', 'acuerdo', 'positivo', 'afirmativo', 'yes', 'yeah', 'yep', 'sure', 'correct', 'confirmed', 'right', 'exactly'];
  if (yes.some((y) => words.has(y))) return true;
  return /\b(si|sisas|dale|listo|correcto|confirm\w*|perfecto|de una|hagale|todo bien|esta bien|asi es|that s right|sounds good|all good|go ahead)\b/.test(s);
}

/**
 * Detecta el CTA genérico de los anuncios ("Más información", "Info", "Me
 * interesa"…), que NO coincide con el disparador específico de ningún producto.
 * Solo mensajes cortos: una frase larga con "más información sobre el envío" no
 * debe activar el disparador interno de producto.
 */
function esMasInfo(t: string): boolean {
  const s = norm(t);
  if (!s || s.split(' ').length > 5) return false;
  if (/\b(mas)\s+(info\w*|detalle\w*)\b/.test(s)) return true;
  if (/\binformacion\b/.test(s)) return true;
  if (/\b(me interesa|quiero saber|quiero mas|deseo informacion|necesito informacion|mas detalles)\b/.test(s)) return true;
  if (/\b(more (info|information|details)|i m interested|im interested|information please|tell me more)\b/.test(s)) return true;
  return ['info', 'mas info', 'interesado', 'interesada', 'informes', 'interested', 'information', 'details'].includes(s);
}

/**
 * Intenta identificar de qué producto habla el cliente, casando su mensaje con
 * el NOMBRE o el disparador de cada producto activo. Devuelve null si no hay una
 * coincidencia clara o si hay empate entre dos productos (para no adivinar).
 */
function identificarProducto(t: string, activos: Record<string, unknown>[]): Record<string, unknown> | null {
  const tn = norm(t);
  if (!tn) return null;
  const tWords = new Set(tn.split(' ').filter(Boolean));
  const puntuar = (cand: string): number => {
    const cn = norm(cand);
    if (cn.length < 3) return 0;
    if (tn.includes(cn)) return 1;
    const words = cn.split(' ').filter((w) => w.length >= 3);
    if (!words.length) return 0;
    return words.filter((w) => tWords.has(w)).length / words.length;
  };
  const scored = activos
    .map((p) => ({ p, s: Math.max(puntuar(String(p.nombre || '')), puntuar(String(p.disparador || ''))) }))
    .sort((a, b) => b.s - a.s);
  if (!scored.length || scored[0].s < 0.6) return null;
  if (scored[1] && scored[1].s >= scored[0].s - 0.01) return null; // empate → no adivinar
  return scored[0].p;
}

/** Limpia un valor tomado del "Resumen de tu pedido": quita asteriscos y emojis del inicio. */
function limpiarResumen(v: string): string {
  return v.replace(/[*_`]/g, '').replace(/^[^\p{L}\p{N}$#]+/u, '').replace(/\s+$/g, '').replace(/[,;]+$/, '').trim();
}
/** Extrae un campo del resumen por su etiqueta (Nombre, Ciudad, Dirección…). */
function campoResumen(txt: string, etiqueta: string): string {
  const m = txt.match(new RegExp('\\*?\\s*' + etiqueta + '[^:*]*:\\*?\\s*([^*\\n]+)', 'i'));
  return m ? limpiarResumen(m[1]) : '';
}

/**
 * RED DE SEGURIDAD: reconstruye el pedido a partir del último "Resumen de tu
 * pedido" que envió la IA, para cuando el cliente confirma pero la IA no puso
 * el marcador ##PEDIDO##. Devuelve el "inner" listo para crearPedido, o ''.
 */
export function pedidoDesdeResumen(leadId: string): string {
  // Miramos bastante atrás: si el bot re-preguntó "¿confirmas?" varias veces, el
  // "Resumen de tu pedido" real pudo quedar varios mensajes atrás.
  // También la plantilla de confirmación que envió una persona desde el chat ("Pediste: … Dirección: …").
  const rows = db.prepare("SELECT texto, created_at FROM messages WHERE lead_id = ? AND de IN ('bot','vendedor') AND texto != '' ORDER BY created_at DESC LIMIT 16").all(leadId) as { texto: string; created_at: string }[];
  const fila = rows.find((r) => /(resumen|summary|pediste|datos de env[ií]o)/i.test(r.texto) && /(direcc|address|ciudad|city)/i.test(r.texto));
  if (!fila) return '';
  const resumen = fila.texto;
  // Un resumen VIEJO no es una confirmación nueva. Antes, el «sí, gracias» al aviso de entrega
  // tomaba el resumen del pedido ya entregado y volvía a crear el mismo pedido (guías repetidas).
  // Solo sirve un resumen de las últimas 48 h y que sea MÁS NUEVO que el último pedido del cliente.
  if (fila.created_at < (db.prepare("SELECT datetime('now','-48 hours') t").get() as { t: string }).t) return '';
  {
    const ld = db.prepare('SELECT store_id, tel, wa_id FROM leads WHERE id = ?').get(leadId) as { store_id: string; tel: string; wa_id: string } | undefined;
    const tels = [...new Set([ld?.tel, ld?.wa_id].map((t) => String(t || '').replace(/\D/g, '').slice(-10)).filter((t) => t.length === 10))];
    const yaHay = ld && db.prepare(
      `SELECT 1 FROM orders WHERE store_id = ? AND estado != 'Cancelado' AND created_at >= datetime(?, '-10 minutes')
         AND (lead_id = ? ${tels.map(() => "OR substr(REPLACE(REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-',''),'(',''), -10) = ?").join(' ')}) LIMIT 1`,
    ).get(ld.store_id, fila.created_at, leadId, ...tels);
    if (yaHay) return '';
  }
  const cliente = campoResumen(resumen, '(?:Nombre|Name)');
  const ciudad = campoResumen(resumen, '(?:Ciudad|City)');
  const direccion = campoResumen(resumen, '(?:Direcci|Address)');
  const total = (campoResumen(resumen, 'Total').match(/\d/g) || []).join('');
  const prodField = campoResumen(resumen, '(?:Producto|Product|Pediste)') || resumen;
  const items: string[] = [];
  // Conserva el detalle (talla/color) que viene tras el nombre: "3 x Bota — Talla: L — Negro, Camel"
  // se convierte en "3x Bota (Talla: L · Negro, Camel)" para que el pedido quede completo.
  const re = /(\d+)\s*[xX×]\s*(.+?)(?=\s+\d+\s*[xX×]|$)/g;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(prodField))) {
    const trozos = mm[2].split(/\s*[—–]\s*/).map((t) => t.trim()).filter(Boolean);
    const base = trozos[0] || mm[2].trim();
    const detalle = trozos.slice(1).join(' · ');
    items.push(detalle ? `${mm[1]}x ${base} (${detalle})` : `${mm[1]}x ${base}`);
  }
  if (!items.length || (!direccion && !ciudad)) return '';
  const departamento = campoResumen(resumen, '(?:Departamento|Department)');
  const telefono = (campoResumen(resumen, '(?:Celular|Tel[eé]fono|Phone)').match(/\d/g) || []).join('');
  console.log(`[ia] pedido tomado del resumen (la IA no puso el marcador) para lead ${leadId}`);
  return ` cliente="${cliente}"; telefono="${telefono}"; departamento="${departamento}"; ciudad="${ciudad}"; direccion="${direccion}"; items="${items.join(', ')}"; total="${total}"`;
}

/**
 * Reparte el TOTAL acordado en el chat entre los productos (en proporción a su precio de catálogo),
 * para que el pedido quede con lo que de verdad se cobró y no con la suma de precios unitarios
 * (promos tipo «2 por $99.900»). Si el total ya cuadra o no hay total, no cambia nada.
 */
export function repartirTotal<T extends { qty: number; precio: number }>(items: T[], total: number): T[] {
  const qty = (it: T) => Math.max(1, Math.round(Number(it.qty) || 1));
  const suma = items.reduce((a, it) => a + qty(it) * Math.max(0, it.precio || 0), 0);
  if (!items.length || !(total > 0) || suma === total) return items;
  const pesos = items.map((it) => (suma > 0 ? qty(it) * Math.max(0, it.precio || 0) : qty(it)));
  const totalPesos = pesos.reduce((a, b) => a + b, 0) || 1;
  let usado = 0;
  return items.map((it, i) => {
    if (i === items.length - 1) return { ...it, precio: Math.max(0, Math.round((total - usado) / qty(it))) };
    const unit = Math.round((total * pesos[i]) / totalPesos / qty(it));
    usado += unit * qty(it);
    return { ...it, precio: unit };
  });
}

/** Registra el pedido cuando la IA cierra la venta y le confirma al cliente. Devuelve true si lo creó. */
export interface PedidoItem { qty: number; nombre: string; precio: number; productId?: string; variantId?: string; label?: string }
export interface PedidoExtraido { cliente: string; departamento: string; ciudad: string; direccion: string; items: PedidoItem[]; total: number }

/**
 * Junta los ítems IDÉNTICOS (mismo nombre exacto = mismo producto + misma variante)
 * sumando la cantidad. Así el pedido no queda como "1x Body, 1x Body" sino "2x Body".
 * Las variantes distintas (otra talla u otro color) quedan en líneas separadas.
 * El orden se conserva por la primera aparición de cada ítem.
 */
export function agruparItems(items: PedidoItem[]): PedidoItem[] {
  const mapa = new Map<string, PedidoItem>();
  for (const it of items) {
    const clave = it.nombre.trim().toLowerCase().replace(/\s+/g, ' ');
    const prev = mapa.get(clave);
    if (prev) { prev.qty += it.qty; if (!prev.precio && it.precio) prev.precio = it.precio; }
    else mapa.set(clave, { qty: it.qty, nombre: it.nombre.trim(), precio: it.precio });
  }
  return [...mapa.values()];
}

/**
 * Convierte el "inner" de un ##PEDIDO (o del resumen) en datos estructurados,
 * casando cada ítem con un producto de la tienda para tomar su precio. NO escribe
 * nada: se usa para el flujo de "completar pedido desde el chat" (con revisión).
 */
export function parsearPedidoInner(storeId: string, inner: string): PedidoExtraido {
  const productRows = db.prepare('SELECT nombre, precio FROM products WHERE store_id = ?').all(storeId) as Record<string, unknown>[];
  const cliente = campoPedido(inner, 'cliente');
  const ciudad = campoPedido(inner, 'ciudad');
  const direccion = campoPedido(inner, 'direccion');
  const departamento = campoPedido(inner, 'departamento');
  const itemsRaw = campoPedido(inner, 'items');
  const partes: string[] = [];
  let buf = ''; let dentro = 0;
  for (const ch of itemsRaw) {
    if (ch === '(') dentro++;
    if (ch === ')') dentro = Math.max(0, dentro - 1);
    if (ch === ',' && dentro === 0) { partes.push(buf); buf = ''; } else buf += ch;
  }
  if (buf.trim()) partes.push(buf);
  const items = agruparItems(partes.map((s) => s.trim()).filter(Boolean).map((it) => {
    const mm = it.match(/(\d+)\s*[xX×]\s*(.+)/);
    const qty = mm ? parseInt(mm[1], 10) || 1 : 1;
    const completo = limpiarValor(mm ? mm[2] : it);
    const base = completo.split('(')[0].split('—')[0].trim().toLowerCase();
    const prod = productRows.find((p) => String(p.nombre).toLowerCase() === base)
      || productRows.find((p) => String(p.nombre).toLowerCase().includes(base) || base.includes(String(p.nombre).toLowerCase()));
    return { qty, nombre: completo, precio: prod ? Number(prod.precio) : 0 };
  }).filter((i) => i.nombre)
    // "3x Camisilla (M · Negro, Blanco, Mostaza)" → una línea por cada variante.
    .flatMap((i) => separarVariantes(i.qty, i.nombre).map((x) => ({ ...x, precio: i.precio }))));
  // Cada ítem queda con SU producto y SU variante del catálogo (para que la ventana de
  // completar pedido ya traiga la talla y el color elegidos, no adivine por texto).
  const todasV = variantesBase(storeId);
  for (const it of items as PedidoItem[]) {
    const r = emparejarItem(it.nombre, todasV);
    if (!r.v) continue;
    it.productId = r.v.productId;
    it.variantId = r.v.variantId || '';
    it.label = r.v.label || '';
    it.nombre = r.v.label ? `${r.v.producto} (${r.v.label})` : r.v.producto;
  }
  const total = parseInt(campoPedido(inner, 'total').replace(/[^0-9]/g, ''), 10) || items.reduce((a, it) => a + it.qty * it.precio, 0);
  return { cliente, departamento, ciudad, direccion, items, total };
}

/**
 * Lee la conversación de un chat y pide a la IA extraer el pedido como marcador
 * ##PEDIDO. Primero intenta reconstruirlo del "Resumen de tu pedido" (determinista)
 * y, si no hay, usa el modelo. Devuelve el "inner" (sin escribir nada) o ''.
 */
export async function extraerPedidoDelChat(storeId: string, leadId: string): Promise<string> {
  // 1) Intento determinista: el resumen que ya envió el bot.
  const porResumen = pedidoDesdeResumen(leadId);
  if (porResumen) return porResumen;
  // 2) IA sobre la conversación.
  const ia = resolverTexto(storeId);
  if (!ia) return '';
  const variantesDe = db.prepare('SELECT label FROM variants WHERE product_id = ? ORDER BY orden LIMIT 120');
  const productos = (db.prepare('SELECT id, nombre, precio FROM products WHERE store_id = ? LIMIT 80').all(storeId) as { id: string; nombre: string; precio: number }[])
    .map((p) => {
      const vs = (variantesDe.all(p.id) as { label: string }[]).map((v) => v.label).filter((l) => l && l.toLowerCase() !== 'única');
      return `- ${p.nombre}: ${Number(p.precio) > 0 ? '$' + Number(p.precio).toLocaleString('es-CO') : 'gratis'}${vs.length ? ` · variantes: ${vs.join(', ')}` : ''}`;
    }).join('\n');
  const historia = (db.prepare('SELECT de, texto, tipo, ia_nota FROM messages WHERE lead_id = ? ORDER BY created_at DESC LIMIT 40').all(leadId) as { de: string; texto: string; tipo: string; ia_nota: string | null }[])
    .reverse()
    // Fotos y PDF del cliente: lo que se leyó de ellos (p. ej. la dirección en una captura) cuenta como dato del cliente.
    .map((m) => `${m.de === 'cliente' ? 'CLIENTE' : 'TIENDA'}: ${[(m.texto || '').trim(), m.de === 'cliente' && m.ia_nota && /Texto:/i.test(m.ia_nota) && !/Texto:\s*ninguno/i.test(m.ia_nota) ? `[en ${m.tipo === 'image' ? 'una foto' : 'un archivo'}: ${m.ia_nota.split(/Texto:/i)[1].replace(/\s+/g, ' ').trim().slice(0, 600)}]` : ''].filter(Boolean).join(' ') || `[${m.tipo}]`}`)
    .filter((l) => l.length > 8)
    .join('\n');
  if (!historia.trim()) return '';
  const system = `Eres un extractor de pedidos de una tienda por WhatsApp en Colombia. Te doy una conversación y el catálogo. Devuelve EXCLUSIVAMENTE una línea con el marcador, sin explicaciones ni texto extra:
##PEDIDO cliente="Nombre y apellido"; telefono="CELULAR QUE EL CLIENTE ESCRIBIÓ"; departamento="Departamento"; ciudad="Ciudad"; direccion="Dirección exacta"; items="2x Nombre EXACTO del catálogo (Talla M · Negro), 1x Otro producto (Talla L · Rojo)"; total="139900"##
Reglas: usa SOLO datos que aparezcan en la conversación; NO inventes. En telefono pon el celular de contacto para la entrega (10 dígitos) SOLO si el cliente lo escribió; nunca lo inventes ni uses un número de ejemplo (si no lo dio, déjalo vacío). Si un dato no está, déjalo vacío ("" ). En items pon la cantidad, el nombre EXACTO del catálogo y entre paréntesis la variante EXACTA de la lista del catálogo. Si el cliente pidió varias tallas o colores, pon UNA LÍNEA POR CADA VARIANTE (ej.: "1x Camisilla (Negro · M), 1x Camisilla (Blanco · L), 1x Camisilla (Mostaza · M)"), nunca "3x Camisilla" sin variantes. En total pon el valor final acordado (solo números). Si no hay un pedido real en la conversación, responde exactamente: SIN_PEDIDO`;
  try {
    const crudo = await completarTexto(storeId, ia, { system, mensajes: [{ role: 'user', content: `CATÁLOGO:\n${productos || '(sin productos)'}\n\nCONVERSACIÓN:\n${historia}` }], maxTokens: 320, temperature: 0, tipo: 'extraer', leadId });
    if (crudo === null) return '';
    let out = crudo.trim();
    out = desenvolver(out) || out;
    if (/SIN_PEDIDO/i.test(out)) return '';
    const m = out.match(/##PEDIDO(.*?)##/s);
    return m ? m[1] : (/(cliente|items)\s*=/.test(out) ? out : '');
  } catch { return ''; }
}

type ResultadoPedido = 'creado' | 'actualizado' | 'igual' | 'invalido' | 'pregunta' | 'frenado' | false;

/**
 * El celular del pedido, SOLO si el cliente lo escribió en la conversación (o dijo que es
 * el mismo de WhatsApp). Devuelve 10 dígitos o '' si la IA lo inventó o no hay ninguno.
 */
export function celularVerificado(leadId: string, valor: string, telLead: string): string {
  const escritos = (db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'cliente' AND TRIM(COALESCE(texto,'')) != ''").all(leadId) as { texto: string }[]).map((m) => m.texto);
  const deLead = String(telLead || '').replace(/\D/g, '').slice(-10);
  // "el mismo", "este número", "el de WhatsApp": vale el número del chat (si es un celular).
  const dijoMismo = () => escritos.some((t) => /\b(el mismo|este mismo|mismo n[uú]mero|este n[uú]mero|este cel|el de (whats\w*|wpp|wsp|wasap|aqu[ií]|este)|al que (te )?(escribo|estoy escribiendo)|por (el )?que (te )?escribo)/i.test(t));
  if (/whats|mismo/i.test(valor)) return /^3\d{9}$/.test(deLead) && dijoMismo() ? deLead : '';
  let d = String(valor || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
  if (!/^(3\d{9}|60\d{8})$/.test(d)) return '';
  // Tiene que aparecer en algún mensaje del cliente (con o sin espacios, guiones o +57).
  if (escritos.some((t) => t.replace(/\D/g, '').includes(d))) return d;
  // …o en la confirmación que le mandó una PERSONA de la tienda (plantilla con sus datos) y él aceptó.
  const deTienda = (db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'vendedor' AND texto != '' ORDER BY created_at DESC LIMIT 10").all(leadId) as { texto: string }[]).map((m) => m.texto);
  if (deTienda.some((t) => t.replace(/\D/g, '').includes(d))) return d;
  // El de WhatsApp solo si el cliente dijo que es el mismo.
  if (d === deLead && dijoMismo()) return d;
  // …o el de un pedido reciente de este mismo chat (lo escribió en el formulario de la landing
  // o de Shopify): así se puede CORREGIR ese pedido (dirección, talla…) sin pedirle el celular otra vez.
  const delPedido = db.prepare("SELECT 1 FROM orders WHERE lead_id = ? AND created_at > datetime('now','-7 days') AND REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-','') LIKE ? LIMIT 1").get(leadId, `%${d}`);
  if (delPedido) return d;
  return '';
}
export async function crearPedido(storeId: string, lead: { id: string; nombre: string; tel: string }, inner: string, productRows: Record<string, unknown>[], destino: string, pn?: string): Promise<ResultadoPedido> {
  // Restaurante: su propio pedido (barrio, domicilio, forma de pago; sin departamento ni transportadora).
  if (restaurante.esRestaurante(storeId)) return restaurante.crearPedidoRestaurante(storeId, lead, inner, productRows, destino, pn);
  // El nombre que el cliente ESCRIBIÓ manda sobre el de perfil (apodos, correos, emojis…).
  let cliente = resolverNombreCliente(lead.id, campoPedido(inner, 'cliente'), lead.nombre);
  // BLINDAJE DEL NOMBRE: nunca un número, correo ni apodo. Si no hay uno válido, se toma
  // el del último "Resumen de tu pedido" que vio el cliente.
  if (!nombreValido(cliente)) {
    const resumenes = (db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'bot' AND texto != '' ORDER BY created_at DESC LIMIT 12").all(lead.id) as { texto: string }[]).map((r) => r.texto);
    for (const t of resumenes) { const n = campoResumen(t, '(?:Nombre|Name|Cliente)'); if (nombreValido(n)) { cliente = limpiarNombre(n); break; } }
  }
  if (!nombreValido(lead.nombre) && cliente !== 'Cliente') db.prepare('UPDATE leads SET nombre = ? WHERE id = ?').run(cliente, lead.id);
  const ciudad = campoPedido(inner, 'ciudad');
  const direccion = campoPedido(inner, 'direccion');
  const itemsRaw = campoPedido(inner, 'items');
  // Teléfono de CONTACTO para la entrega: SOLO el que el cliente escribió (o el de WhatsApp si
  // dijo que es el mismo). Si la IA puso uno que el cliente nunca escribió, no se crea el pedido.
  const tel = celularVerificado(lead.id, campoPedido(inner, 'telefono') || '', lead.tel || '');
  // Departamento: si la IA no lo puso en el marcador, lo rescatamos del último
  // "Resumen de tu pedido" del chat (hay ciudades repetidas entre departamentos).
  let departamento = campoPedido(inner, 'departamento');
  if (!departamento) {
    const rows = db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'bot' AND texto != '' ORDER BY created_at DESC LIMIT 8").all(lead.id) as { texto: string }[];
    const resumen = rows.map((r) => r.texto).find((t) => /departamento/i.test(t));
    if (resumen) departamento = campoResumen(resumen, '(?:Departamento|Department)');
  }
  // Los ítems pueden traer el detalle entre paréntesis: "2x Bota Recta (Talla M · Negro, Gris)".
  // Separamos por comas SOLO fuera de paréntesis para no partir la lista de colores.
  const partes: string[] = [];
  let buf = '';
  let dentro = 0;
  for (const ch of itemsRaw) {
    if (ch === '(') dentro++;
    if (ch === ')') dentro = Math.max(0, dentro - 1);
    if (ch === ',' && dentro === 0) { partes.push(buf); buf = ''; } else buf += ch;
  }
  if (buf.trim()) partes.push(buf);
  const items = agruparItems(partes.map((s) => s.trim()).filter(Boolean).map((it) => {
    const mm = it.match(/(\d+)\s*[xX×]\s*(.+)/);
    const qty = mm ? parseInt(mm[1], 10) || 1 : 1;
    const completo = limpiarValor(mm ? mm[2] : it); // nombre CON el detalle (talla/color)
    const base = completo.split('(')[0].split('—')[0].trim().toLowerCase(); // nombre solo, para buscar el precio
    const prod = productRows.find((p) => String(p.nombre).toLowerCase() === base)
      || productRows.find((p) => String(p.nombre).toLowerCase().includes(base) || base.includes(String(p.nombre).toLowerCase()));
    // Guardamos el nombre COMPLETO (con talla y color): el vendedor lo necesita para despachar.
    return { qty, nombre: completo, precio: prod ? Number(prod.precio) : 0 };
  }).filter((i) => i.nombre).flatMap((i) => separarVariantes(i.qty, i.nombre).map((x) => ({ ...x, precio: i.precio })))); // agrupa idénticos; y "4x Falda (L · Negro, Blanco…)" → un ítem por variante
  if (!items.length || (!direccion && !ciudad)) return false; // datos insuficientes, esperamos

  // CANDADO DEL NOMBRE: sin nombre y apellido de verdad, se le pide y no se crea.
  if (!nombreValido(cliente)) {
    const en = idiomaDe(storeId, lead.id) === 'en';
    const msg = en ? 'Almost done! 😊 What full name (first and last name) should we ship the order to?' : '¡Ya casi! 😊 ¿A nombre de quién enviamos el pedido? (nombre y apellido)';
    registrarLog(storeId, 'warn', 'pedido', `No se creó el pedido: el nombre «${campoPedido(inner, 'cliente') || '(vacío)'}» no es un nombre válido. Se le pidió al cliente.`, lead.id);
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
    marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
    return 'invalido';
  }

  // CANDADO DEL CELULAR: sin un celular que el cliente haya escrito, se le pide y no se crea.
  if (!tel) {
    const en = idiomaDe(storeId, lead.id) === 'en';
    const nombre1 = (cliente || '').split(' ')[0] || '';
    const deWa = /^3\d{9}$/.test(String(lead.tel || '').replace(/\D/g, '').slice(-10));
    const msg = en
      ? `Almost done${nombre1 ? `, ${nombre1}` : ''}! 📞 What mobile number can the courier call you at for the delivery?${deWa ? ' (If it\'s this same WhatsApp number, just tell me "the same").' : ''}`
      : `¡Ya casi${nombre1 ? `, ${nombre1}` : ''}! 📞 ¿A qué número celular te puede llamar la transportadora para la entrega?${deWa ? ' (Si es este mismo de WhatsApp, dime «el mismo»).' : ''}`;
    registrarLog(storeId, 'warn', 'pedido', `No se creó el pedido: el celular «${campoPedido(inner, 'telefono') || '(vacío)'}» no lo escribió el cliente en la conversación. Se le pidió.`, lead.id);
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
    marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
    return 'invalido';
  }

  // CANDADO DEL MUNICIPIO: si la ciudad no es de ese departamento (Ciénaga + Córdoba, cuando Ciénaga es
  // de Magdalena y en Córdoba está Ciénaga de Oro), se le pregunta al cliente y no se crea. Un envío al
  // municipio equivocado no se puede redireccionar: es devolución y fletes que paga la tienda.
  {
    const { chequearCiudad } = await import('./colombiaGeo.js');
    const ch = chequearCiudad(departamento, ciudad);
    if (!ch.ok && ciudad) {
      const en = idiomaDe(storeId, lead.id) === 'en';
      const opciones = [...ch.enOtros.map((d) => `${ciudad}, ${d}`), ...ch.parecidos.map((c) => `${c}, ${ch.departamento}`)];
      const msg = en
        ? `Just to make sure your order reaches the right town 📍: which one is it?${opciones.length ? '\n' + opciones.map((o) => `• ${o}`).join('\n') : ''}\n(Please tell me the town and the department.)`
        : `Para que tu pedido llegue al municipio correcto 📍, ¿me confirmas cuál es?${opciones.length ? '\n' + opciones.map((o) => `• ${o}`).join('\n') : ''}\n(Escríbeme el municipio y el departamento).`;
      registrarLog(storeId, 'warn', 'pedido', `No se creó el pedido: ${ch.motivo} Se le preguntó al cliente.`, lead.id);
      const mid = uid();
      db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
      marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
      return 'invalido';
    }
  }

  // BLINDAJE DE VARIANTES: solo se vende lo que EXISTE en el catálogo. Si el cliente pidió
  // un color/talla que el producto no tiene ("Naranjado" en uno que solo tiene Mostaza),
  // aunque haya convencido a la IA, NO se crea el pedido: se le dice qué hay. Si el
  // producto ni siquiera se reconoce, el chat pasa a una persona.
  {
    const todasV = variantesBase(storeId);
    const nombre1 = (cliente || '').split(' ')[0] || '';
    for (const it of todasV.length ? items : []) {
      const ver = verificarVariante(storeId, it.nombre, todasV);
      if (ver.ok) continue;
      const en = idiomaDe(storeId, lead.id) === 'en';
      let msg: string;
      if (ver.producto) {
        msg = en
          ? `Oops${nombre1 ? `, ${nombre1}` : ''}! 😕 We don't have «${ver.pedido}» in ${ver.producto}.${ver.disponibles ? ` Available: ${ver.disponibles}.` : ''} Which one would you like instead?`
          : `¡Uy${nombre1 ? `, ${nombre1}` : ''}! 😕 De ${ver.producto} no tenemos «${ver.pedido}».${ver.disponibles ? ` Tenemos: ${ver.disponibles}.` : ''} ¿Cuál prefieres en su lugar?`;
        registrarLog(storeId, 'warn', 'pedido', `No se creó el pedido: el cliente pidió «${it.nombre}» y esa talla/color NO existe en ${ver.producto}. Se le mostraron las opciones que sí hay.`, lead.id);
      } else {
        msg = en
          ? `Give me a moment${nombre1 ? `, ${nombre1}` : ''} 🙏 I'm confirming that product with the team and they'll write to you right away.`
          : `Dame un momento${nombre1 ? `, ${nombre1}` : ''} 🙏 Estoy confirmando ese producto con el equipo y ya te escriben.`;
        registrarLog(storeId, 'warn', 'pedido', `No se creó el pedido: «${it.nombre}» no corresponde a ningún producto del catálogo (${ver.motivo}). El chat pasó a una persona.`, lead.id);
        pasarAHumano(storeId, lead.id, `el asistente quiso registrar «${it.nombre}», que no está en el catálogo`);
      }
      const mid = uid();
      db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
      marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
      return 'invalido';
    }
    // El nombre del ítem queda como en TU catálogo ("Vestido Helen (Talla XL · Morado fusión)"),
    // no como lo escribió el cliente. Effi/Dropi despachan por el vínculo de esa variante,
    // aunque allá se llame distinto (p. ej. "Lila").
    for (const it of items) {
      const r = emparejarItem(it.nombre, todasV);
      if (r.v?.producto) it.nombre = r.v.label ? `${r.v.producto} (${r.v.label})` : r.v.producto;
    }
  }

  // BLINDAJE DE PRECIOS: el total lo calcula el servidor con el catálogo (precio de
  // promoción y combos). Si la IA cobró de más (p. ej. ignoró la promo) o de menos, se corrige.
  const totalIA = parseInt(campoPedido(inner, 'total').replace(/[^0-9]/g, ''), 10) || 0;
  const idsItems = items.map((it) => ({ qty: it.qty, productId: idsDeItem(storeId, it.nombre).productId }));
  const rev = revisarTotal(storeId, idsItems, totalIA);
  if (rev) items.forEach((it, i) => { const u = rev.unitarios.get(idsItems[i].productId); if (u) it.precio = u; });
  const total = rev ? rev.totalFinal : totalIA || items.reduce((a, it) => a + it.qty * it.precio, 0);
  let avisoPrecio = '';
  if (rev?.ajuste) {
    const fmt = (n: number) => '$' + n.toLocaleString('es-CO');
    registrarLog(storeId, 'warn', 'pedido', `Precio corregido: el asistente puso ${fmt(totalIA)} y según el catálogo es ${fmt(total)} (${rev.detalle}).`, lead.id);
    avisoPrecio = idiomaDe(storeId, lead.id) === 'en'
      ? `💰 Your order total is *${fmt(total)}* (${rev.detalle}).`
      : `💰 Te confirmo el valor correcto de tu pedido: *${fmt(total)}* (${rev.detalle}).`;
  } else if (rev?.promosEnTexto.length && totalIA && totalIA >= rev.esperado) {
    registrarLog(storeId, 'warn', 'pedido', `Revisa el precio: el pedido quedó en $${totalIA.toLocaleString('es-CO')} pero hay precios más bajos escritos en el producto (${rev.promosEnTexto.join('; ')}). Si es una promo, ponla en «Precio de promoción» del producto para que se cobre sola.`, lead.id);
  }
  const avisarPrecio = async () => {
    if (!avisoPrecio) return;
    const m = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(m, lead.id, 'bot', avisoPrecio);
    marcarEnviado(m, await sendWhatsappText(storeId, destino, avisoPrecio, pn));
  };

  // ¿Este cliente ya tiene un pedido que todavía no se despacha? Entonces NO se crea otro:
  // si es igual (la IA repitió el marcador) no se hace nada; si cambió algo (talla, color,
  // referencia, cantidad, dirección…) se ACTUALIZA ese mismo pedido.
  const d10 = (t: string) => String(t || '').replace(/\D/g, '').slice(-10);
  const tels = [...new Set([d10(lead.tel), d10(tel)].filter((x) => x.length === 10))];
  const previo = db.prepare(
    `SELECT * FROM orders WHERE store_id = ? AND (estado IN ('Nuevo','Confirmado') OR (estado = 'Cancelado' AND COALESCE(cancelado_cliente_at,'') > datetime('now','-7 days')))
       AND (COALESCE(origen,'') NOT IN ('shopify','manual') OR COALESCE(confirmacion,'') IN ('esperando','no'))
       AND COALESCE(effi_remision,'') = '' AND COALESCE(dropi_order_id,'') = '' AND COALESCE(guia,'') = '' AND COALESCE(woo_id,'') = ''
       AND (created_at > datetime('now','-2 days') OR (COALESCE(confirmacion,'') IN ('esperando','no') AND created_at > datetime('now','-7 days')))
       AND (lead_id = ? ${tels.map(() => "OR REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-','') LIKE ?").join(' ')})
     ORDER BY created_at DESC LIMIT 1`,
  ).get(storeId, lead.id, ...tels.map((t) => `%${t}`)) as Record<string, unknown> | undefined;
  if (previo) {
    const firma = (its: { qty: number; nombre: string }[], extra: string[]) => [...its.map((i) => `${i.qty}x${norm(i.nombre)}`).sort(), ...extra.map((x) => norm(String(x || '')))].join('|');
    const itemsPrev = db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?').all(previo.id) as { qty: number; nombre: string }[];
    const antes = firma(itemsPrev, [String(previo.direccion), String(previo.ciudad), String(previo.departamento), String(previo.tel), String(previo.cliente)]);
    const ahora = firma(items, [direccion || String(previo.direccion), ciudad || String(previo.ciudad), departamento || String(previo.departamento), tel || String(previo.tel), cliente || String(previo.cliente)]);
    const numPrev = Number(previo.numero);
    // Pedido ya CONFIRMADO con los mismos productos y el cliente solo dijo "sí/ok/gracias": la IA
    // reescribió el pedido (p. ej. la dirección con otras palabras). No se toca ni se le avisa nada.
    const ultCliente = (db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de = 'cliente' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(lead.id) as { texto: string } | undefined)?.texto || '';
    const mismosItems = firma(itemsPrev, []) === firma(items, []);
    if (antes !== ahora && mismosItems && String(previo.confirmacion || '') === 'si' && (esAfirmacion(ultCliente) || /\b(gracias|thanks|thank you)\b/i.test(norm(ultCliente)))) {
      trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'info', titulo: 'El asistente reescribió el pedido ya confirmado: no se cambió nada', datos: { marcador: inner } });
      return 'igual';
    }
    if (antes === ahora) {
      console.log(`[ia] pedido DF-${numPrev} ya registrado (marcador repetido): no se crea otro`);
      trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'info', titulo: 'El asistente repitió el pedido: no se creó otro', datos: { marcador: inner } });
      return 'igual';
    }
    if (String(previo.estado) === 'Cancelado') {
      // El cliente lo había cancelado y cambió de opinión: se reactiva el MISMO pedido.
      db.prepare("UPDATE orders SET estado = 'Nuevo', cancelado_cliente_at = '' WHERE id = ?").run(previo.id);
      trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numPrev} REACTIVADO: el cliente lo había cancelado y cambió de opinión` });
      registrarLog(storeId, 'info', 'pedido', `DF-${numPrev} reactivado: el cliente lo había cancelado y lo volvió a pedir.`, lead.id);
    }
    db.transaction(() => {
      db.prepare('UPDATE orders SET cliente = ?, ciudad = ?, tel = ?, direccion = ?, departamento = ?, total = ?, lead_id = ? WHERE id = ?')
        .run(nombreValido(cliente) ? cliente : previo.cliente, ciudad || previo.ciudad, tel || previo.tel, direccion || previo.direccion, departamento || previo.departamento, total, lead.id, previo.id);
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(previo.id);
      for (const it of items) {
        const ids = idsDeItem(storeId, it.nombre);
        db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), previo.id, it.qty, it.nombre, it.precio, ids.productId, ids.variantId);
      }
    })();
    if (rev?.ajuste) trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'warn', titulo: `Precio corregido: $${totalIA.toLocaleString('es-CO')} → $${total.toLocaleString('es-CO')}`, detalle: rev.detalle });
    trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numPrev} actualizado por el asistente (el cliente cambió algo)`, detalle: `Antes: ${itemsPrev.map((i) => `${i.qty}x ${i.nombre}`).join(', ')} · ${String(previo.direccion)}, ${String(previo.ciudad)}`, datos: { cliente, tel, ciudad, departamento, direccion, total, items, marcador: inner } });
    registrarLog(storeId, 'info', 'pedido', `Pedido DF-${numPrev} actualizado: ${items.map((i) => i.qty + 'x ' + i.nombre).join(', ')}.`, lead.id);
    const detalle = `${items.map((i) => `• ${i.qty}x ${i.nombre}`).join('\n')}\n📍 ${[direccion || previo.direccion, ciudad || previo.ciudad].filter(Boolean).join(', ')}\n💰 $${total.toLocaleString('es-CO')}`;
    // Si el pedido aún espera el Sí del cliente, va el resumen nuevo con la pregunta Sí/No
    // (un "no" a "¿quieres cambiar algo más?" no debe tomarse como que no lo quiere).
    const sp = await import('./shopifyPedidos.js');
    const confPrev = String(previo.confirmacion || '');
    const idi = idiomaDe(storeId, lead.id) === 'en' ? 'en' : 'es';
    let msg: string;
    if (confPrev !== 'si' && (sp.confirmaAlCambiar(lead.id, String(previo.id)) || sp.confirmoResumenReciente(lead.id))) {
      // «Sí, pero cámbiame…»: ya aceptó; con el cambio hecho queda confirmado.
      msg = sp.textoResumenPedido(storeId, String(previo.id), 'registrado', idi);
      await sp.confirmarPedidoCliente(storeId, String(previo.id), ultCliente, { aviso: false, titulo: 'Pedido confirmado: el cliente dijo que sí y el cambio que pidió ya se hizo' });
    } else if (confPrev !== 'si') {
      // Esperaba el «sí», el cliente dijo que no para cambiar algo, o no le había llegado el
      // resumen: va el resumen nuevo con la pregunta Sí/No y su respuesta lo confirma.
      if (confPrev !== 'esperando') db.prepare("UPDATE orders SET confirmacion = 'esperando', confirmacion_error = '' WHERE id = ?").run(previo.id);
      msg = sp.textoResumenPedido(storeId, String(previo.id), 'preguntar', idi);
    } else msg = pedidoActualizado(idiomaDe(storeId, lead.id), (cliente || 'hola').split(' ')[0], numPrev, detalle);
    if (String(previo.origen || '') === 'shopify') trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'info', titulo: 'Cambio hecho en DealFlow (no en Shopify)', detalle: 'El pedido de Shopify sigue con los datos originales allá; se despacha con los datos corregidos de DealFlow.' });
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
    marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
    return 'actualizado';
  }
  let nuevoPermitido = false; // el cliente dijo «nuevo»: no se frena el pedido adicional
  // Pedido «protegido» de este cliente (con guía/remisión/Dropi, ya despachado, o de Shopify / a mano):
  // el asistente no lo toca ni crea otro encima. Mismos productos = es el mismo (no se hace nada);
  // otra cosa = se le pregunta si quiere un pedido NUEVO aparte o MODIFICAR el que tiene.
  {
    const cp = await import('./cambiosPedido.js');
    const prot = cp.pedidoProtegido(storeId, lead.id, tels);
    if (prot) {
      const firmaItems = (its: { qty: number; nombre: string }[]) => its.map((i) => `${i.qty}x${norm(i.nombre)}`).sort().join('|');
      const itemsProt = db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?').all(String(prot.id)) as { qty: number; nombre: string }[];
      if (firmaItems(itemsProt) === firmaItems(items)) {
        console.log(`[ia] pedido DF-${prot.numero} ya existe (${prot.estado}): no se crea un duplicado`);
        trazar(storeId, String(prot.id), { etapa: 'pedido', nivel: 'info', titulo: 'Se evitó un pedido duplicado', detalle: `El asistente volvió a escribir este mismo pedido (${String(prot.estado).toLowerCase()}${prot.origen === 'shopify' ? ', de Shopify' : ''}). No se creó otro ni se pidió confirmación de nuevo.`, datos: { marcador: inner } });
        return 'igual';
      }
      if (cp.permiteNuevo(lead.id)) {
        cp.usarPermisoNuevo(lead.id);
        nuevoPermitido = true;
        registrarLog(storeId, 'info', 'pedido', `${cliente} pidió un pedido NUEVO aparte de DF-${prot.numero}: se registra como pedido adicional.`, lead.id);
      } else {
        const msg = cp.preguntaNuevoOModificar(storeId, lead.id, prot, inner);
        const mid = uid();
        db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
        marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
        return 'pregunta';
      }
    }
  }

  // REPETIDO: mismos productos que un pedido de los últimos 20 días que ya tiene guía, va en camino o
  // ya se entregó (el «protegido» de arriba no mira los entregados). Si el cliente no pidió «otro»
  // claramente, no se crea; si lo pidió, se le pregunta primero (y su «nuevo» lo deja pasar).
  if (!nuevoPermitido) {
    const cp = await import('./cambiosPedido.js');
    const rep = cp.pedidoRepetido(storeId, lead.id, tels, items.map((it, i) => ({ nombre: it.nombre, productId: idsItems[i]?.productId })));
    if (rep) {
      const num = `DF-${String(rep.numero)}`;
      if (cp.permiteNuevo(lead.id)) {
        cp.usarPermisoNuevo(lead.id);
        nuevoPermitido = true;
        registrarLog(storeId, 'info', 'pedido', `${cliente} pidió un pedido NUEVO igual a ${num}: se registra como pedido adicional.`, lead.id);
      } else if (cp.pideOtraVez(lead.id, String(rep.created_at))) {
        const msg = cp.preguntaPedidoRepetido(storeId, lead.id, rep, inner);
        const mid = uid();
        db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
        marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
        return 'pregunta';
      } else {
        trazar(storeId, String(rep.id), { etapa: 'pedido', nivel: 'info', titulo: 'Se evitó un pedido repetido', detalle: `El asistente iba a registrar otra vez los mismos productos de ${num} (${String(rep.estado).toLowerCase()}) sin que el cliente pidiera otro. No se creó.`, datos: { marcador: inner } });
        registrarLog(storeId, 'info', 'pedido', `Se evitó un pedido repetido: ${cliente} ya tiene ${num} con los mismos productos.`, lead.id);
        return 'frenado';
      }
    }
  }

  // FRENO: el cliente solo respondió «ok/gracias» a un aviso de su pedido (guía, en camino, en
  // oficina, entregado…), o tiene un reclamo abierto. Antes el asistente volvía a registrar la misma
  // compra (DF-2518 tras «Tu pedido ya te fue entregado» → «Ok») o convertía un reclamo en una venta.
  if (!nuevoPermitido) {
    const cp = await import('./cambiosPedido.js');
    const freno = cp.frenoPedidoNuevo(storeId, lead.id, tels);
    if (freno) {
      const num = `DF-${String(freno.pedido.numero)}`;
      if (freno.motivo === 'aviso') {
        trazar(storeId, String(freno.pedido.id), { etapa: 'pedido', nivel: 'info', titulo: 'Se evitó un pedido repetido', detalle: `El cliente solo respondió al aviso de su pedido ${num}; el asistente iba a registrar otro (no se creó).`, datos: { marcador: inner } });
        registrarLog(storeId, 'info', 'pedido', `Se evitó un pedido repetido: ${cliente} solo respondió al aviso de ${num}.`, lead.id);
      } else {
        trazar(storeId, String(freno.pedido.id), { etapa: 'pedido', nivel: 'warn', titulo: 'Reclamo del cliente: no se creó un pedido nuevo', detalle: `El asistente iba a registrar otro pedido mientras el cliente reclama por ${num}. El chat pasó al equipo.`, datos: { marcador: inner } });
        (await import('./pasoHumano.js')).pasarAHumano(storeId, lead.id, `${cliente} tiene un reclamo por ${num} y el asistente iba a registrar un pedido nuevo (no se creó). Revisa qué necesita.`,
          { titulo: `Reclamo en ${num} 🙋`, cuerpo: `${cliente} está reclamando. El asistente no creó otro pedido: atiéndelo desde el Inbox.` });
      }
      return 'frenado';
    }
  }

  const numero = siguienteNumeroPedido(storeId);
  const oid = uid();
  // Atribución exacta: copiamos el anuncio del que vino este chat al pedido.
  const adLead = db.prepare('SELECT ad_id, ad_ref, canal FROM leads WHERE id = ?').get(lead.id) as { ad_id: string; ad_ref: string; canal: string } | undefined;
  const origen = ['messenger', 'instagram', 'web'].includes(adLead?.canal || '') ? adLead!.canal : 'whatsapp';
  db.prepare('INSERT INTO orders (id, store_id, numero, cliente, ciudad, tel, direccion, estado, total, departamento, ad_id, ad_ref, lead_id, origen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(oid, storeId, numero, cliente, ciudad, tel, direccion, 'Nuevo', total, departamento, adLead?.ad_id || '', adLead?.ad_ref || '', lead.id, origen);
  for (const it of items) {
    const ids = idsDeItem(storeId, it.nombre);
    db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), oid, it.qty, it.nombre, it.precio, ids.productId, ids.variantId);
  }
  db.prepare("UPDATE leads SET etapa = 'Listo para comprar', etiqueta = 'Venta' WHERE id = ?").run(lead.id);
  if (rev?.ajuste) trazar(storeId, oid, { etapa: 'pedido', nivel: 'warn', titulo: `Precio corregido: el asistente puso $${totalIA.toLocaleString('es-CO')} y según el catálogo es $${total.toLocaleString('es-CO')}`, detalle: `${rev.ajuste === 'sobrecobro' ? 'Cobró de más' : 'Cobró de menos'} · ${rev.detalle}` });
  else if (rev?.promosEnTexto.length && totalIA >= rev.esperado) trazar(storeId, oid, { etapa: 'pedido', nivel: 'warn', titulo: 'Revisa el precio: hay una posible promo escrita en el producto', detalle: `${rev.promosEnTexto.join('; ')}. Ponla en «Precio de promoción» para que se cobre sola.` });
  void import('./historialCliente.js').then((h) => h.avisarSiRiesgo(storeId, oid, tel, numero)).catch(() => {});
  trazar(storeId, oid, { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numero} creado por el asistente`, detalle: `Origen: ${origen}`, datos: { cliente, tel, ciudad, departamento, direccion, total, items, marcador: inner } });
  console.log(`[ia] pedido DF-${numero} creado para ${cliente} · ${items.map((i) => i.qty + 'x ' + i.nombre).join(', ')}`);
  registrarLog(storeId, 'info', 'pedido', `Pedido DF-${numero} creado para ${cliente} (${items.map((i) => i.qty + 'x ' + i.nombre).join(', ')}).`, lead.id);
  // Notifica al dueño por Web Push (app cerrada) con un resumen corto del pedido.
  {
    const nprod = items.reduce((a, i) => a + i.qty, 0);
    void import('./push.js').then((p) => p.enviarPush(storeId, 'pedidos', `Nuevo pedido DF-${numero} 🛒`, `${cliente} · $${total.toLocaleString('es-CO')} · ${nprod} producto${nprod === 1 ? '' : 's'}`, { url: '/' })).catch(() => {});
    void import('./correo.js').then((c) => c.correoPedidoNuevo(storeId, oid, origen === 'whatsapp' ? 'WhatsApp (asistente)' : origen)).catch(() => {});
    void import('./metaCapi.js').then((c) => c.avisarCapi(storeId)).catch(() => {});
  }

  // Resumen OBLIGATORIO al cliente: con todos los datos del pedido. Si el asistente no lo
  // mostró antes (o el cliente no lo confirmó), va con la pregunta Sí/No y el pedido no se
  // despacha hasta que responda Sí.
  let confirmado = false;
  try {
    const sp = await import('./shopifyPedidos.js');
    confirmado = (await sp.resumenPedidoDelBot(storeId, oid, lead.id, destino, pn, idiomaDe(storeId, lead.id) === 'en' ? 'en' : 'es')).confirmado;
  } catch (e) {
    console.error('[ia] resumen del pedido', e);
    const primerNombre = cliente.split(' ')[0];
    const producto = (items[0]?.nombre || 'tu pedido').split('(')[0].split('—')[0].trim();
    const confirmacion = confirmacionPedido(idiomaDe(storeId, lead.id), primerNombre, producto);
    const midConf = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(midConf, lead.id, 'bot', confirmacion);
    marcarEnviado(midConf, await sendWhatsappText(storeId, destino, confirmacion, pn));
  }

  // Auto-despacho a Effi por API (si la tienda lo activó) SOLO si el cliente ya confirmó;
  // si no, sale cuando responda Sí. Si falla, el pedido queda para despacharlo a mano.
  if (confirmado) void (async () => {
    try {
      // Logística propia (ej. Haney en Bogotá): el proveedor recibe el aviso ya mismo y no va a Effi.
      const lp = await import('./logisticaPropia.js');
      if (lp.entregaPropia(storeId, oid)) { await lp.revisarPedidosNuevos(); return; }
      const ef = await import('./effiApi.js');
      if (ef.effiApiListo(storeId) && ef.cfgEffi(storeId)?.autoDespacho) {
        const re = await ef.despacharEffi(storeId, oid, false, '', '', false, { auto: true });
        if ('error' in re) console.warn(`[effi] pedido DF-${numero} NO se envió: ${re.error}`);
      }
    } catch (e) { console.error('[effi] error auto-enviando pedido', e); }
  })();

  await avisarPrecio();
  return 'creado';
}

/** Normaliza texto: minúsculas, sin acentos ni signos, para comparar. */
/** Productos de los que se está hablando en el chat: nombrados por el cliente o el bot, las presentaciones enviadas y los de sus pedidos recientes. */
function productosDeLaConversacion(storeId: string, leadId: string, productRows: Record<string, unknown>[]): Set<string> {
  const ids = new Set<string>();
  const textos = (db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de IN ('cliente','bot','vendedor') AND TRIM(COALESCE(texto,'')) != '' ORDER BY created_at DESC LIMIT 20").all(leadId) as { texto: string }[]).map((m) => m.texto);
  for (const t of textos) { const p = identificarProducto(t, productRows); if (p) ids.add(String(p.id)); }
  const todo = ' ' + norm(textos.join(' ')) + ' ';
  for (const p of productRows) { const n = norm(String(p.nombre || '')); if (n.length >= 4 && todo.includes(' ' + n + ' ')) ids.add(String(p.id)); }
  for (const r of db.prepare('SELECT product_id FROM sent_presentations WHERE lead_id = ?').all(leadId) as { product_id: string }[]) ids.add(String(r.product_id));
  for (const r of db.prepare("SELECT DISTINCT i.product_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.store_id = ? AND o.lead_id = ? AND o.created_at > datetime('now','-7 days')").all(storeId, leadId) as { product_id: string | null }[]) if (r.product_id) ids.add(String(r.product_id));
  return ids;
}

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Imagen de referencia del producto (típicamente el catálogo de colores):
 * la primera foto suelta y, si no hay, la primera imagen del mensaje inicial.
 * Se usa cuando piden un color que no tiene su propia foto: mostramos UNA sola
 * imagen de referencia, no todo el saludo.
 */
function fotoReferencia(p: Record<string, unknown>): string | null {
  const fotos = pj<string[]>(p.fotos_subidas as string, []);
  if (fotos.length) return fotos[0];
  const img = pj<{ tipo: string; valor?: string; valores?: string[] }[]>(p.mensaje_bloques as string, []).find((b) => b.tipo === 'imagen');
  return img?.valores?.[0] || img?.valor || null;
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Pausa "humana" entre piezas de un envío en secuencia (saludo, flujo…).
 * ANTI-BANEO: el bot nunca dispara fotos/videos en tromba (0 s), que fue lo que
 * hizo que Meta desactivara números. Media espera más que texto, con variación
 * aleatoria (+0–50%). El tope mínimo y una escala global son configurables.
 */
function pausaHumana(tipo: string, len = 0): number {
  const gapMin = Number(process.env.BOT_MSG_GAP) || 1200;
  const escala = Number(process.env.BOT_PACE_SCALE) || 1;
  const base = tipo === 'texto' ? 1300 + Math.min(len * 25, 2500)
    : tipo === 'video' ? 3800
    : tipo === 'audio' ? 2600
    : 2800; // imagen u otros
  const conJitter = base + Math.floor(Math.random() * base * 0.5);
  return Math.max(gapMin, Math.round(conJitter * escala));
}
/**
 * Hace que el bot tarde entre BOT_DELAY_MIN y BOT_DELAY_MAX ms (por defecto 4–5 s)
 * en responder, contando desde que llegó el mensaje. Si la IA ya se demoró más,
 * no espera de más. Se siente natural, como si el vendedor estuviera escribiendo.
 */
async function esperarRespuestaHumana(desde: number): Promise<void> {
  const min = Number(process.env.BOT_DELAY_MIN) || 4000;
  const max = Number(process.env.BOT_DELAY_MAX) || 5000;
  if (max <= 0) return;
  const objetivo = min + Math.random() * Math.max(0, max - min);
  const restante = objetivo - (Date.now() - desde);
  if (restante > 0) await dormir(restante);
}

/** ¿El cliente está pidiendo fotos/imágenes/catálogo de un producto? */
function pidioFotos(t: string): boolean {
  return /\b(foto|fotos|imagen|imagenes|muestrame|muestra|enviame|mandame|ensename|catalogo|fotico|fotos?porfa)\b/.test(norm(t));
}

const STOP = new Set(['los', 'las', 'del', 'con', 'por', 'para', 'que', 'una', 'uno', 'unos', 'unas', 'mis', 'tus', 'sus', 'este', 'esta', 'esos', 'esas', 'porfa', 'hola', 'tienes', 'tiene', 'quiero', 'dame', 'foto', 'fotos', 'imagen', 'imagenes', 'muestrame', 'muestra', 'enviame', 'mandame', 'ver', 'the', 'and']);

/** Palabras distintivas (nombre + disparador) que identifican a un producto. */
function tokensProducto(p: Record<string, unknown>): Set<string> {
  const txt = norm(String(p.nombre) + ' ' + String(p.disparador || ''));
  return new Set(txt.split(' ').filter((w) => w.length >= 3 && !STOP.has(w)));
}
/** Igualdad tolerante a plurales: jogger↔joggers, negro↔negros. */
function coincide(a: string, b: string): boolean {
  return a === b || a === b + 's' || b === a + 's' || a === b + 'es' || b === a + 'es';
}
const enQuery = (t: string, qw: Set<string>) => [...qw].some((w) => coincide(t, w));

/**
 * Resuelve a qué producto (y opción/color) se refiere un texto, por coincidencia
 * de PALABRAS distintivas del nombre y el disparador (los clientes lo nombran
 * informal, ej. "jogger negro" para "Bota Recta Ambar" cuyo disparador menciona
 * "jogger"). Si dos productos empatan (ambiguo), devuelve null para que la IA
 * pregunte cuál.
 */
function resolverProductoYColor(query: string, productRows: Record<string, unknown>[]): { prod: Record<string, unknown> | null; valName: string } {
  const q = norm(query);
  const qw = new Set(q.split(' ').filter(Boolean));
  let best: Record<string, unknown> | null = null;
  let bestScore = 0;
  let empate = false;
  for (const p of productRows) {
    const pn = norm(String(p.nombre));
    const toks = tokensProducto(p);
    if (!toks.size) continue;
    let score = [...toks].filter((t) => enQuery(t, qw)).length; // # de palabras distintivas del producto presentes
    if (pn.length >= 4 && q.includes(pn)) score += 5; // nombre completo tal cual: gana claro
    if (score > bestScore + 1e-9) { best = p; bestScore = score; empate = false; }
    else if (Math.abs(score - bestScore) < 1e-9 && score > 0) empate = true;
  }
  if (!best || bestScore < 1 || empate) return { prod: null, valName: '' };
  return { prod: best, valName: valorEnTexto(best, query) };
}

/**
 * Color/talla/valor de opción de un producto que aparece en un texto (valores de 1 o 2 palabras).
 * Las tallas cortas (S, M, L, XL, 38…) deben coincidir EXACTO: si no, «les» contaría como talla L.
 * Con `soloConFoto`, solo cuenta los valores que tienen foto propia.
 */
function valorEnTexto(prod: Record<string, unknown>, texto: string, soloConFoto = false): string {
  const q = norm(texto);
  const qw = new Set(q.split(' ').filter(Boolean));
  let valName = '';
  for (const o of pj<{ valores: (string | { valor: string; foto?: string })[] }[]>(prod.opciones as string, [])) {
    for (const v of o.valores || []) {
      const val = typeof v === 'string' ? v : v?.valor;
      if (!val || (soloConFoto && (typeof v === 'string' || !v.foto))) continue;
      const nv = norm(val);
      if (!nv) continue;
      const corto = nv.length <= 2 || /^\d+$/.test(nv);
      if ((corto ? qw.has(nv) : enQuery(nv, qw)) || (nv.includes(' ') && q.includes(nv))) valName = val;
    }
  }
  return valName;
}

/** Último texto que le escribió el bot (o el equipo) al cliente: lo que le ofreció antes de su respuesta. */
function ultimoTextoBot(leadId: string): string {
  const r = db.prepare("SELECT texto FROM messages WHERE lead_id = ? AND de != 'cliente' AND COALESCE(texto, '') != '' ORDER BY created_at DESC LIMIT 1").get(leadId) as { texto: string } | undefined;
  return r?.texto || '';
}

/** ¿El cliente dice que sí a ver algo que le ofrecieron? (sí, dale, quiero verla, muéstrame…) */
const diceQueSi = (t: string) => esAfirmacion(t) || (/^(quiero verla|quiero verlo|quiero ver|a ver|muestrame|muestramela|enviamela|mandamela|porfa|por favor|bueno)\b/.test(norm(t)) && norm(t).split(' ').length <= 6);

/** Busca la foto de una opción por su valor (ej: "Blanco"). */
function fotoDeOpcion(prod: Record<string, unknown>, valName: string): string | null {
  const v = norm(valName);
  const ops = pj<{ valores: (string | { valor: string; foto?: string })[] }[]>(prod.opciones as string, []);
  const items = ops.flatMap((o) => o.valores || []).filter((x): x is { valor: string; foto?: string } => typeof x !== 'string' && !!x.foto);
  const exacta = items.find((x) => norm(x.valor) === v);
  if (exacta) return exacta.foto || null;
  // Parecida solo con valores largos: con tallas cortas, «L» no puede traer la foto de «XL».
  if (v.length < 3) return null;
  return items.find((x) => norm(x.valor).length >= 3 && (norm(x.valor).includes(v) || v.includes(norm(x.valor))))?.foto || null;
}

/** Envía una sola foto (ej: la de una opción de color) sin marcar presentación. */
async function enviarUnaFoto(storeId: string, leadId: string, destino: string, valor: string, pn?: string) {
  const media = materializar(storeId, valor);
  if (!media) return;
  const r = await sendWhatsappMedia(storeId, destino, { buffer: media.buffer, mime: media.mime, tipo: media.tipo }, '', '', pn);
  const mid = uid();
  db.prepare('INSERT INTO messages (id, lead_id, de, texto, tipo, media_url, media_mime, media_nombre) VALUES (?,?,?,?,?,?,?,?)')
    .run(mid, leadId, 'bot', '', media.tipo, media.url, media.mime, null);
  marcarEnviado(mid, r);
  console.log(`[ia] foto de opción enviada`);
}

/**
 * Envía una vez por chat la presentación de un producto: bloques
 * (texto/imagen/video) o, si no hay, sus fotos y videos.
 * Devuelve true si realmente envió la presentación (para que la IA NO agregue
 * una respuesta encima y el chat termine en el último bloque del mensaje inicial).
 */
async function enviarPresentacion(storeId: string, leadId: string, destino: string, p: Record<string, unknown>, pn?: string, forzar = false): Promise<boolean> {
  if (!forzar && Number(p.mensaje_inicial_activo) === 0) return false; // mensaje inicial apagado para este producto
  const pid = String(p.id);
  // Candado por TIEMPO: evita repetir la misma presentación en ráfaga (mismos
  // minutos), pero permite volver a mostrarla más tarde (p. ej. una 2.ª compra).
  // Un envío MANUAL (forzar) desde el inbox se salta el candado.
  const reciente = db.prepare("SELECT 1 FROM sent_presentations WHERE lead_id = ? AND product_id = ? AND created_at > datetime('now','-3 minutes')").get(leadId, pid);
  if (!forzar && reciente) return false;
  db.prepare(
    `INSERT INTO sent_presentations (lead_id, product_id, created_at) VALUES (?,?,datetime('now'))
     ON CONFLICT(lead_id, product_id) DO UPDATE SET created_at = datetime('now')`,
  ).run(leadId, pid);

  // Varios mensajes iniciales encendidos → uno al azar para este chat.
  const elegido = elegirMensaje(p);
  const bloques = elegido ? elegido.bloques : pj<{ tipo: string; valor?: string; valores?: string[] }[]>(p.mensaje_bloques as string, []);
  if (elegido && mensajesDe(p).filter((m) => m.activo && m.bloques.length).length > 1) console.log(`[ia] "${p.nombre}": mensaje inicial al azar → ${elegido.nombre}`);
  const fotos = pj<string[]>(p.fotos_subidas as string, []);
  const videos = pj<string[]>(p.videos as string, []);
  // Si armaste el mensaje inicial con bloques, se envía EXACTAMENTE esa
  // estructura (textos, imágenes y videos en tu orden), sin repetir con las
  // fotos principales. Un bloque de imagen/video puede traer VARIAS piezas
  // (valores[]); se envía una tras otra, en orden. Solo si no hay bloques
  // usamos fotos + videos.
  const piezas: { tipo: string; valor: string }[] = bloques.length
    ? bloques.flatMap((b) => {
        if (b.tipo === 'texto') return [{ tipo: 'texto', valor: b.valor || '' }];
        const lista = Array.isArray(b.valores) && b.valores.length ? b.valores : b.valor ? [b.valor] : [];
        return lista.map((v) => ({ tipo: b.tipo, valor: v }));
      })
    : [...fotos.slice(0, 6).map((v) => ({ tipo: 'imagen', valor: v })), ...videos.slice(0, 2).map((v) => ({ tipo: 'video', valor: v }))];
  // El mensaje inicial se envía COMPLETO. Para cuidar el número (anti-spam de Meta):
  //  - los textos seguidos se juntan en un solo mensaje (menos mensajes, mismo contenido);
  //  - de la 6.ª pieza en adelante la pausa entre piezas es más larga (ritmo de persona).
  for (let i = piezas.length - 1; i > 0; i--) {
    if (piezas[i].tipo === 'texto' && piezas[i - 1].tipo === 'texto') {
      piezas[i - 1] = { tipo: 'texto', valor: `${piezas[i - 1].valor}\n\n${piezas[i].valor}` };
      piezas.splice(i, 1);
    }
  }
  if (piezas.length > 5) registrarLog(storeId, 'info', 'calidad', `El mensaje inicial de "${p.nombre}" tiene ${piezas.length} piezas: se envía completo, con pausas más largas a partir de la 6.ª para no parecer spam.`, leadId);
  if (!piezas.length) {
    console.log(`[ia] "${p.nombre}": el cliente lo pidió pero no hay fotos/videos cargados`);
    return false;
  }

  const lead = db.prepare('SELECT nombre, tel FROM leads WHERE id = ?').get(leadId) as { nombre: string; tel: string } | undefined;
  // Pausa entre piezas. Cumple dos cosas:
  //  1) Que WhatsApp ENTREGUE en el orden en que se armó el mensaje inicial
  //     (sin pausa salen en el mismo segundo y los videos se adelantan al texto).
  //  2) ANTI-BANEO: el bot no dispara una ráfaga de fotos/videos en un instante
  //     (patrón que genera reportes/bloqueos). Simula el ritmo de una persona:
  //     una pausa más larga para media que para texto, con variación aleatoria.
  let enviadas = 0;
  let idx = 0;
  const fallidas: number[] = [];
  for (const b of piezas) {
    let ok = false;
    if (b.tipo === 'texto') {
      const valor = rellenar(b.valor, lead || {});
      if (valor.trim()) {
        const mid = uid();
        db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, leadId, 'bot', valor);
        const r = await sendWhatsappText(storeId, destino, valor, pn);
        marcarEnviado(mid, r);
        ok = r.ok;
      }
    } else {
      const media = materializar(storeId, b.valor);
      if (media) {
        const r = await sendWhatsappMedia(storeId, destino, { buffer: media.buffer, mime: media.mime, tipo: media.tipo }, '', '', pn);
        // Si la foto/video falla, NO se marca como falla del bot (eso pasaba el chat a una
        // persona y el bot dejaba de responder): se reintenta al final del mensaje inicial.
        if (r.ok) {
          const mid = uid();
          db.prepare('INSERT INTO messages (id, lead_id, de, texto, tipo, media_url, media_mime, media_nombre) VALUES (?,?,?,?,?,?,?,?)')
            .run(mid, leadId, 'bot', '', media.tipo, media.url, media.mime, null);
          marcarEnviado(mid, r);
        }
        ok = r.ok;
      }
    }
    if (ok) enviadas++;
    else fallidas.push(idx);
    // Espera antes de la SIGUIENTE pieza (no tras la última), SIEMPRE (aunque esta
    // haya fallado): ritmo humano según el tipo de lo que viene, sin ráfagas. El
    // mensaje inicial va completo pero más despacio: +1,5–3 s por pieza, y más
    // calma desde la 5.ª.
    if (idx < piezas.length - 1) {
      const sig = piezas[idx + 1];
      const calma = 1500 + Math.floor(Math.random() * 1500);
      const extra = idx + 1 >= 5 ? 2500 + Math.floor(Math.random() * 2500) : 0;
      await dormir(pausaHumana(sig.tipo, sig.tipo === 'texto' ? (sig.valor || '').length : 0) + calma + extra);
    }
    idx++;
  }
  // Reintento (una vez, con calma) de las piezas que Meta no aceptó a la primera:
  // así el mensaje inicial llega COMPLETO aunque una foto falle por un momento.
  for (const i of fallidas) {
    const b = piezas[i];
    if (b.tipo === 'texto') continue; // el texto ya quedó en el chat como fallido; no se duplica
    await dormir(4000 + Math.floor(Math.random() * 2000));
    const media = materializar(storeId, b.valor);
    if (!media) { registrarLog(storeId, 'warn', 'disparador', `Una pieza del mensaje inicial de "${p.nombre}" no se envió porque su archivo ya no está en el servidor: vuelve a subirla en el producto.`, leadId); continue; }
    const r = await sendWhatsappMedia(storeId, destino, { buffer: media.buffer, mime: media.mime, tipo: media.tipo }, '', '', pn);
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto, tipo, media_url, media_mime, media_nombre) VALUES (?,?,?,?,?,?,?,?)')
      .run(mid, leadId, 'bot', '', media.tipo, media.url, media.mime, null);
    if (r.ok) { marcarEnviado(mid, r); enviadas++; }
    // Falla definitiva: queda marcada en el chat, pero sin quitarle la conversación al bot.
    else { db.prepare("UPDATE messages SET estado = 'fallido', error = ? WHERE id = ?").run(String(r.error || '').slice(0, 300), mid); registrarLog(storeId, 'warn', 'disparador', `Una ${media.tipo === 'video' ? 'pieza de video' : 'imagen'} del mensaje inicial de "${p.nombre}" no se pudo enviar ni al reintentar: ${r.error || 'Meta no la aceptó'}. Revisa el tamaño o el formato del archivo.`, leadId); }
  }
  console.log(`[ia] presentación de "${p.nombre}" enviada (${enviadas}/${piezas.length} piezas, en orden)`);
  if (enviadas > 0) registrarLog(storeId, 'info', 'disparador', `Mensaje inicial de "${p.nombre}" enviado (${enviadas} de ${piezas.length} piezas).`, leadId);
  else registrarLog(storeId, 'warn', 'disparador', `Se activó "${p.nombre}" pero NO se envió ninguna pieza del mensaje inicial (revisa la conexión de WhatsApp).`, leadId);
  return enviadas > 0;
}

/**
 * Envío MANUAL del mensaje inicial de un producto desde el inbox (útil cuando el
 * disparador de Meta falla o hay que reactivar el chat a mano). Envía la
 * presentación completa y deja el chat en manos del asistente, esperando la
 * respuesta del cliente.
 */
export async function enviarMensajeInicialManual(storeId: string, leadId: string, productId: string): Promise<{ ok: boolean; error?: string }> {
  const p = db.prepare('SELECT * FROM products WHERE id = ? AND store_id = ?').get(productId, storeId) as Record<string, unknown> | undefined;
  if (!p) return { ok: false, error: 'Producto no encontrado en esta tienda.' };
  const lead = db.prepare('SELECT wa_id, tel FROM leads WHERE id = ? AND store_id = ?').get(leadId, storeId) as { wa_id: string | null; tel: string } | undefined;
  if (!lead) return { ok: false, error: 'Chat no encontrado.' };
  const destino = lead.wa_id || lead.tel;
  const enviado = await enviarPresentacion(storeId, leadId, destino, p, lead.tel, true);
  if (!enviado) return { ok: false, error: 'Este producto no tiene mensaje inicial cargado (fotos/textos).' };
  // El bot queda a cargo, esperando la respuesta del cliente. Se reinicia el
  // contador de seguimiento para no encimar recordatorios.
  db.prepare("UPDATE leads SET asignado = 'Asistente (bot)', seguimiento_nivel = 0 WHERE id = ?").run(leadId);
  return { ok: true };
}

/**
 * Envía las fotos y videos SUELTOS del producto (cuando el cliente los pide).
 * NO usa los bloques del mensaje inicial: esos están reservados para el
 * disparador, así una petición de fotos nunca reenvía el saludo. Sin candado.
 */
async function enviarMediaProducto(storeId: string, leadId: string, destino: string, p: Record<string, unknown>, pn?: string): Promise<number> {
  const fotos = pj<string[]>(p.fotos_subidas as string, []);
  const videos = pj<string[]>(p.videos as string, []);
  const piezas: { tipo: string; valor: string }[] = [
    ...fotos.slice(0, 8).map((v) => ({ tipo: 'imagen', valor: v })),
    ...videos.slice(0, 3).map((v) => ({ tipo: 'video', valor: v })),
  ];
  if (!piezas.length) return 0;
  let enviadas = 0;
  for (const b of piezas) {
    const media = materializar(storeId, b.valor);
    if (!media) { registrarLog(storeId, 'warn', 'disparador', `Una foto o video de "${p.nombre}" no se envió porque su archivo ya no está en el servidor: vuelve a subirla en el producto.`, leadId); continue; }
    const r = await sendWhatsappMedia(storeId, destino, { buffer: media.buffer, mime: media.mime, tipo: media.tipo }, '', '', pn);
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto, tipo, media_url, media_mime, media_nombre) VALUES (?,?,?,?,?,?,?,?)')
      .run(mid, leadId, 'bot', '', media.tipo, media.url, media.mime, null);
    marcarEnviado(mid, r);
    if (r.ok) enviadas++;
  }
  console.log(`[ia] multimedia de "${p.nombre}" enviada a pedido (${enviadas}/${piezas.length})`);
  return enviadas;
}

