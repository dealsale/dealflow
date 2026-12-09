/**
 * Importar productos desde otros bots (por ahora LucidSales / Lucid Bot) con la extensión de
 * navegador "DealFlow · Importar productos". La extensión abre cada sección del producto en el
 * panel del otro bot, lee sus campos, bundles, variantes, mensaje inicial y multimedia, sube los
 * archivos a DealFlow y manda todo aquí. Lo que viene con etiqueta conocida se copia directo;
 * lo demás (bundles, opciones, reglas, preguntas, guion del mensaje inicial) lo ordena la IA.
 * El producto queda creado con la estructura completa de DealFlow, listo para revisar.
 */
import { db, uid, j, registrarLog } from './db.js';

type Fila = Record<string, unknown>;
const txt = (v: unknown) => (v == null ? '' : String(v)).trim();
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** "69.900", "$ 139,900.00" o 139900 → pesos enteros (los centavos de 2 cifras al final se quitan). */
const pesos = (v: unknown) => Number(String(v ?? '').trim().replace(/[.,]\d{2}$/, '').replace(/[^\d]/g, '')) || 0;

export interface CampoExt { etiqueta: string; valor: string; seccion: string }
export interface MediaExt { url: string; tipo: 'imagen' | 'video' | 'audio' | 'archivo'; seccion: string; orden: number; contexto?: string }
export interface BloqueExt { tipo: 'texto' | 'imagen' | 'video' | 'audio'; valor: string }
export interface ImportacionExt {
  fuente: string; urlOrigen: string; titulo: string;
  campos: CampoExt[];
  secciones: { titulo: string; texto: string }[];
  bundles: { titulo: string; campos: CampoExt[]; texto: string }[];
  media: MediaExt[];
  /** El mensaje inicial en el orden en que aparece (texto y piezas ya subidas a DealFlow). */
  mensaje: BloqueExt[];
}

/** Valor del primer campo cuya etiqueta contenga alguna de las palabras. */
function campo(campos: CampoExt[], ...claves: string[]): string {
  for (const k of claves) {
    const f = campos.find((c) => norm(c.etiqueta).includes(norm(k)) && txt(c.valor));
    if (f) return txt(f.valor);
  }
  return '';
}

interface Estructura {
  combos: { cantidad: number; precio: number; etiqueta?: string }[];
  opciones: { nombre: string; valores: string[] }[];
  reglas: string[];
  faqs: { pregunta: string; respuesta: string }[];
  disparador: string;
  precioPromo: number;
}

/** La IA ordena lo que no trae etiqueta exacta (bundles, variantes, reglas, preguntas…). */
async function estructurarConIA(storeId: string, imp: ImportacionExt, precio: number): Promise<Partial<Estructura>> {
  const { resolverTexto, completarTexto } = await import('./ai.js');
  const ia = resolverTexto(storeId);
  if (!ia) return {};
  const material = [
    `Producto: ${imp.titulo}`,
    `Precio de 1 unidad: ${precio}`,
    ...imp.bundles.map((b, i) => `BUNDLE ${i + 1}: ${b.titulo}\n${b.campos.map((c) => `${c.etiqueta}: ${c.valor}`).join('\n')}\n${b.texto}`),
    ...imp.secciones.filter((s) => /variante|regla|pregunta|upsell|bundle|mensaje/i.test(s.titulo)).map((s) => `SECCIÓN «${s.titulo}»:\n${s.texto}`),
    ...imp.campos.filter((c) => /variante|regla|pregunta|respuesta|upsell|disparador|palabra|bundle|color|talla|opci/i.test(`${c.seccion} ${c.etiqueta}`)).map((c) => `[${c.seccion}] ${c.etiqueta}: ${c.valor}`),
  ].join('\n\n').slice(0, 24000);
  const system = `Te doy lo que se leyó del panel de otro bot de ventas por WhatsApp (LucidSales) para UN producto. Devuelve SOLO un JSON válido, sin explicaciones, con esta forma:
{"combos":[{"cantidad":2,"precio":99900,"etiqueta":"Paga 1 lleva 2"}],"opciones":[{"nombre":"Talla","valores":["S","M"]},{"nombre":"Color","valores":["Negro"]}],"reglas":["…"],"faqs":[{"pregunta":"…","respuesta":"…"}],"disparador":"","precioPromo":0}
Reglas:
- "combos": cada bundle o promoción de VARIAS unidades con su precio TOTAL en pesos (número sin puntos). No incluyas el de 1 unidad al precio normal. "etiqueta" es el nombre del bundle (ej. "PAGA 2 LLEVAS 3"). Si un bundle dice "paga 2 lleva 3", cantidad = 3.
- "precioPromo": solo si hay un precio de 1 unidad con descuento distinto al precio normal; si no, 0.
- "opciones": los grupos de variantes (Talla, Color, Sabor…) con sus valores tal cual.
- "reglas": instrucciones para el asistente de ventas que estén escritas en el panel (no inventes).
- "faqs": preguntas frecuentes con su respuesta exacta.
- "disparador": la frase o palabra clave que activa el mensaje inicial, si aparece.
- Usa SOLO lo que está en el texto. Si algo no aparece, déjalo vacío.`;
  try {
    const crudo = String((await completarTexto(storeId, ia, { system, mensajes: [{ role: 'user', content: material }], maxTokens: 2500, temperature: 0, timeoutMs: 60_000 })) || '');
    const m = crudo.match(/\{[\s\S]*\}/);
    return m ? (JSON.parse(m[0]) as Partial<Estructura>) : {};
  } catch { return {}; }
}

/** Sin IA: lo mínimo de los bundles ("PAGA 2 LLEVAS 3", "LLEVA 2" + su precio). */
function combosBasicos(imp: ImportacionExt, precio: number): Estructura['combos'] {
  const out: Estructura['combos'] = [];
  for (const b of imp.bundles) {
    const t = `${b.titulo} ${b.texto} ${b.campos.map((c) => `${c.etiqueta} ${c.valor}`).join(' ')}`;
    const lleva = /llev\w*\s*(\d+)/i.exec(t) || /(\d+)\s*unidad/i.exec(t);
    const cantidad = Number(lleva?.[1]) || 0;
    const precioCampo = pesos(campo(b.campos, 'precio total', 'precio', 'valor'));
    if (cantidad > 1 && precioCampo > 0 && precioCampo !== precio) out.push({ cantidad, precio: precioCampo, etiqueta: b.titulo.replace(/^#\d+\s*/, '').trim() });
  }
  return out;
}

/** Sin IA: líneas "Talla: S, M, L" de la sección de variantes. */
function opcionesBasicas(imp: ImportacionExt): Estructura['opciones'] {
  const out: Estructura['opciones'] = [];
  for (const s of imp.secciones.filter((x) => /variante/i.test(x.titulo))) {
    for (const l of s.texto.split('\n')) {
      const m = /^\s*([A-Za-zÁÉÍÓÚáéíóúñÑ ]{2,30}):\s*(.+)$/.exec(l);
      const valores = m ? m[2].split(/\s*[,/|]\s*/).filter(Boolean) : [];
      if (m && valores.length > 1 && !out.some((o) => norm(o.nombre) === norm(m[1]))) out.push({ nombre: m[1].trim(), valores });
    }
  }
  return out;
}

export async function importarProducto(storeId: string, imp: ImportacionExt): Promise<{ id: string; nombre: string; resumen: string[] } | { error: string }> {
  const campos = Array.isArray(imp.campos) ? imp.campos.map((c) => ({ etiqueta: txt(c.etiqueta), valor: txt(c.valor), seccion: txt(c.seccion) })) : [];
  const media = Array.isArray(imp.media) ? imp.media.filter((m) => /^\/api\/media\//.test(txt(m.url))) : [];
  const nombre = campo(campos, 'nombre del producto', 'nombre') || txt(imp.titulo).replace(/^#\d+\s*/, '');
  if (!nombre) return { error: 'No encontramos el nombre del producto en la página. Abre el producto en Lucid y vuelve a intentar.' };
  const precio = pesos(campo(campos, 'precio'));
  const descripcion = campo(campos, 'descripcion');
  const modoUso = campo(campos, 'modo de uso', 'como usar');
  const caracteristicas = campo(campos, 'caracteristicas');
  const contenido = campo(campos, 'contenido del paquete', 'contenido');

  const ia = await estructurarConIA(storeId, { ...imp, campos }, precio);
  const combos = (Array.isArray(ia.combos) && ia.combos.length ? ia.combos : combosBasicos({ ...imp, campos }, precio))
    .map((c) => ({ cantidad: Math.max(1, Math.round(Number(c.cantidad) || 0)), precio: pesos(c.precio), ...(c.etiqueta ? { etiqueta: txt(c.etiqueta).slice(0, 60) } : {}) }))
    .filter((c) => c.cantidad > 1 && c.precio > 0).slice(0, 10);
  const opciones = (Array.isArray(ia.opciones) && ia.opciones.length ? ia.opciones : opcionesBasicas(imp))
    .map((o) => ({ nombre: txt(o.nombre).slice(0, 40), valores: [...new Set((Array.isArray(o.valores) ? o.valores : []).map((v) => txt(v).slice(0, 40)).filter(Boolean))].slice(0, 30).map((valor) => ({ valor })) }))
    .filter((o) => o.nombre && o.valores.length).slice(0, 4);
  const reglas = (Array.isArray(ia.reglas) ? ia.reglas : []).map((r) => txt(r).slice(0, 500)).filter(Boolean).slice(0, 40);
  const faqs = (Array.isArray(ia.faqs) ? ia.faqs : []).map((f) => ({ pregunta: txt(f.pregunta).slice(0, 300), respuesta: txt(f.respuesta).slice(0, 1500) })).filter((f) => f.pregunta && f.respuesta).slice(0, 40);

  // Multimedia: fotos del producto, testimonios y videos (por la sección donde estaban).
  const esTestimonio = (m: MediaExt) => /testimon|opinion|resena|review|cliente/i.test(norm(`${m.contexto || ''} ${m.seccion}`));
  const multimedia = [...new Map(media.filter((m) => !/mensaje/i.test(m.seccion) && (/multimedia|galer|foto|imagen/i.test(m.seccion) || esTestimonio(m))).map((m) => [m.url, m])).values()];
  const fotos = multimedia.filter((m) => m.tipo === 'imagen' && !esTestimonio(m)).map((m) => m.url).slice(0, 20);
  const testimonios = multimedia.filter((m) => m.tipo === 'imagen' && esTestimonio(m)).map((m) => m.url).slice(0, 20);
  const videos = multimedia.filter((m) => m.tipo === 'video').map((m) => m.url).slice(0, 10);

  // Mensaje inicial: los bloques tal cual el orden del otro bot (imágenes seguidas en un solo bloque).
  const bloques: { tipo: string; valor?: string; valores?: string[] }[] = [];
  for (const b of Array.isArray(imp.mensaje) ? imp.mensaje : []) {
    const valor = txt(b.valor);
    if (!valor) continue;
    if (b.tipo === 'texto') bloques.push({ tipo: 'texto', valor: valor.slice(0, 4000) });
    else if (/^\/api\/media\//.test(valor) && ['imagen', 'video', 'audio'].includes(b.tipo)) {
      const ult = bloques[bloques.length - 1];
      if (ult && ult.tipo === b.tipo && b.tipo !== 'audio') ult.valores = [...(ult.valores || []), valor];
      else bloques.push({ tipo: b.tipo, valores: [valor] });
    }
  }
  if (!bloques.length && fotos.length) bloques.push({ tipo: 'imagen', valores: fotos.slice(0, 3) });

  const id = uid();
  db.transaction(() => {
    db.prepare(`INSERT INTO products (id, store_id, nombre, precio, descripcion, caracteristicas, modos_uso, contenido_paquete, bundles, opciones, reglas, faqs,
      fotos_subidas, testimonios, videos, mensaje_bloques, mensajes_iniciales, disparador, precio_promo, mensaje_inicial_activo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(
      id, storeId, nombre.slice(0, 120), precio, descripcion, caracteristicas, modoUso, contenido, j(combos), j(opciones), j(reglas), j(faqs),
      j(fotos), j(testimonios), j(videos), j(bloques), j([{ id: 'm1', nombre: 'Mensaje 1', activo: true, bloques }]),
      txt(ia.disparador).slice(0, 200), Math.max(0, pesos(ia.precioPromo)),
    );
    // Variantes: una por combinación de opciones (o "Única" si no hay opciones).
    let combs: string[][] = [[]];
    for (const o of opciones) combs = combs.flatMap((c) => o.valores.map((v) => [...c, v.valor]));
    const labels = opciones.length ? combs.map((c) => c.join(' · ')).slice(0, 300) : ['Única'];
    const ins = db.prepare('INSERT INTO variants (id, product_id, label, stock, fotos, orden) VALUES (?,?,?,0,0,?)');
    labels.forEach((l, i) => ins.run(uid(), id, l, i + 1));
  })();

  const resumen = [
    precio ? `Precio ${precio.toLocaleString('es-CO')}` : 'Sin precio (revísalo)',
    `${combos.length} combo${combos.length === 1 ? '' : 's'}`,
    `${opciones.length ? opciones.map((o) => `${o.nombre} (${o.valores.length})`).join(' × ') : 'sin variantes'}`,
    `${fotos.length} foto${fotos.length === 1 ? '' : 's'}${videos.length ? ` · ${videos.length} video${videos.length === 1 ? '' : 's'}` : ''}${testimonios.length ? ` · ${testimonios.length} testimonio${testimonios.length === 1 ? '' : 's'}` : ''}`,
    `mensaje inicial de ${bloques.length} bloque${bloques.length === 1 ? '' : 's'}`,
    `${reglas.length} regla${reglas.length === 1 ? '' : 's'} · ${faqs.length} pregunta${faqs.length === 1 ? '' : 's'}`,
  ];
  registrarLog(storeId, 'info', 'producto', `Producto «${nombre}» importado desde ${imp.fuente || 'otro bot'}: ${resumen.join(' · ')}.`);
  return { id, nombre, resumen };
}

export const datosImportacion = (b: Fila): ImportacionExt => ({
  fuente: txt(b.fuente) || 'lucid', urlOrigen: txt(b.urlOrigen).slice(0, 300), titulo: txt(b.titulo).slice(0, 200),
  campos: (Array.isArray(b.campos) ? b.campos : []).slice(0, 400) as CampoExt[],
  secciones: (Array.isArray(b.secciones) ? b.secciones : []).slice(0, 40) as ImportacionExt['secciones'],
  bundles: (Array.isArray(b.bundles) ? b.bundles : []).slice(0, 20) as ImportacionExt['bundles'],
  media: (Array.isArray(b.media) ? b.media : []).slice(0, 120) as MediaExt[],
  mensaje: (Array.isArray(b.mensaje) ? b.mensaje : []).slice(0, 80) as BloqueExt[],
});

// ════════════════════════════════════════════════════════════════════════════════════════════
// LucidSales por sus datos (extensión 2.x): la extensión lee la lista y el detalle de cada producto
// tal como los guarda Lucid (sin dar clics en su pantalla), la persona elige cuáles traer y aquí
// se pasa SOLO lo que DealFlow usa. Las fotos, videos y audios se descargan del servidor de
// archivos de Lucid y quedan guardados en DealFlow (no dependen de Lucid después).
// Lo que DealFlow no tiene (landing, píxeles, campañas, upsell, integraciones de Lucid, preguntas
// de seguimiento…) no se trae.
// ════════════════════════════════════════════════════════════════════════════════════════════

db.exec(`CREATE TABLE IF NOT EXISTS ext_importados (
  store_id TEXT NOT NULL,
  fuente TEXT NOT NULL,
  origen_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (store_id, fuente, origen_id)
)`);

/** Productos de Lucid que ya están en la tienda (por su número en Lucid) y nombres que ya existen. */
export function importadosLucid(storeId: string): { ids: Record<string, string>; nombres: string[] } {
  const filas = db.prepare(`SELECT e.origen_id, e.product_id FROM ext_importados e JOIN products p ON p.id = e.product_id
    WHERE e.store_id = ? AND e.fuente = 'lucid'`).all(storeId) as { origen_id: string; product_id: string }[];
  const nombres = (db.prepare('SELECT nombre FROM products WHERE store_id = ?').all(storeId) as { nombre: string }[]).map((r) => norm(r.nombre));
  return { ids: Object.fromEntries(filas.map((f) => [f.origen_id, f.product_id])), nombres };
}

/** Lucid guarda varias listas como texto JSON y otras ya como objeto: acepta ambas. */
const lista = <T>(v: unknown): T[] => {
  let x = v;
  if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return []; } }
  return Array.isArray(x) ? (x as T[]) : [];
};
const MAX_ARCHIVO = 40 * 1024 * 1024;
/** Solo archivos del servidor de Lucid (nunca otra dirección que venga en los datos). */
const deLucid = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)lucidsales\.co$/i.test(x.hostname); } catch { return false; } };

/** Descarga un archivo de Lucid y lo guarda en DealFlow. '' si no se pudo. */
async function bajarDeLucid(storeId: string, url: string): Promise<string> {
  if (!deLucid(url)) return '';
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(90_000), redirect: 'error' });
    if (!r.ok) return '';
    if (Number(r.headers.get('content-length') || 0) > MAX_ARCHIVO) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > MAX_ARCHIVO) return '';
    let mime = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^(image|video|audio)\//.test(mime)) {
      const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
      mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', opus: 'audio/ogg', wav: 'audio/wav' }[ext] || '';
      if (!mime) return '';
    }
    const { mediaDir, mediaExt, tipoDeMime } = await import('./media.js');
    const { writeFileSync } = await import('node:fs');
    const path = (await import('node:path')).default;
    const file = `${uid()}.${mediaExt(tipoDeMime(mime), mime)}`;
    writeFileSync(path.join(mediaDir(storeId), file), buf);
    return `/api/media/${storeId}/${file}`;
  } catch { return ''; }
}

export interface ProductoLucid {
  id: number | string; Nombre?: string; Precio?: unknown; sku?: string;
  Descripcion?: string; CaracteristicasTecnicas?: string; ModoDeUso?: string; ContenidoPaquete?: string;
  Reglas?: unknown; PreguntasFrecuentes?: unknown;
  imagenes?: unknown; videos?: unknown; Testimonios?: unknown;
  bundle?: unknown; variantes?: unknown; mixedvariantes?: unknown;
  MensajeInicial?: unknown; initialMessages?: unknown;
  /** Códigos de cada variante en Effi/Dropi (de los bundles de Lucid), ya resumidos por la extensión. */
  refsVariantes?: { items: string[]; effi?: string; dropi?: string }[];
}

type BloqueDF = { tipo: string; valor?: string; valores?: string[] };

export async function importarLucid(storeId: string, p: ProductoLucid): Promise<{ id: string; nombre: string; resumen: string[]; avisos: string[] } | { error: string }> {
  const nombre = txt(p.Nombre).slice(0, 120);
  const origenId = txt(p.id).slice(0, 40);
  if (!nombre || !origenId) return { error: 'El producto llegó sin nombre. Recarga LucidSales e intenta de nuevo.' };
  const precio = pesos(p.Precio);
  const avisos: string[] = [];

  // Multimedia: fotos del producto, videos y testimonios (urls de Lucid, en su orden).
  const urlsDe = (v: unknown, k: 'image' | 'url') => lista<Record<string, unknown> | string>(v).map((x) => txt(typeof x === 'string' ? x : x?.[k] ?? x?.url ?? x?.image)).filter(Boolean);
  const fotosL = urlsDe(p.imagenes, 'image');
  const videosL = urlsDe(p.videos, 'url');
  const testL = urlsDe(p.Testimonios, 'image');

  // Mensajes iniciales: Lucid puede tener varios (A, B, C…) para probar cuál vende más; DealFlow también.
  type MsjL = { letter?: string; message?: unknown; enabled?: boolean };
  let msjs = lista<MsjL>(p.initialMessages).map((m) => ({ letra: txt(m.letter), activo: m.enabled !== false, bloques: lista<{ type?: string; content?: unknown }>(m.message) }));
  if (!msjs.some((m) => m.bloques.length)) msjs = [{ letra: '', activo: true, bloques: lista<{ type?: string; content?: unknown }>(p.MensajeInicial) }];
  msjs = msjs.filter((m) => m.bloques.length).slice(0, 10);

  // Se descarga cada archivo una sola vez (la misma foto suele estar en la galería y en el mensaje).
  const urlsMsj = msjs.flatMap((m) => m.bloques.flatMap((b) => (/(imagenes|videos|audios)$/.test(txt(b.type)) ? (Array.isArray(b.content) ? b.content : [b.content]).map(txt) : [])));
  const todas = [...new Set([...fotosL, ...videosL, ...testL, ...urlsMsj].filter(deLucid))];
  const enlace = new Map<string, string>();
  for (let i = 0; i < todas.length; i += 4) {
    await Promise.all(todas.slice(i, i + 4).map(async (u) => { const l = await bajarDeLucid(storeId, u); if (l) enlace.set(u, l); }));
  }
  const fallidos = todas.filter((u) => !enlace.has(u)).length;
  if (fallidos) avisos.push(`${fallidos} archivo${fallidos === 1 ? '' : 's'} no se pudo${fallidos === 1 ? '' : 'ieron'} descargar de Lucid: súbelo${fallidos === 1 ? '' : 's'} a mano.`);
  const nuevos = (us: string[]) => us.map((u) => enlace.get(u) || '').filter(Boolean);
  const fotos = nuevos(fotosL).slice(0, 20);
  const videos = nuevos(videosL).slice(0, 10);
  const testimonios = nuevos(testL).slice(0, 20);

  const TIPO: Record<string, string> = { mensaje_inicial_texto: 'texto', mensaje_inicial_pregunta: 'texto', mensaje_inicial_imagenes: 'imagen', mensaje_inicial_videos: 'video', mensaje_inicial_audios: 'audio' };
  let omitidos = 0;
  const mensajes = msjs.map((m, i) => {
    const bloques: BloqueDF[] = [];
    for (const b of m.bloques) {
      const tipo = TIPO[txt(b.type)];
      if (!tipo) { omitidos++; continue; } // esperas y archivos: DealFlow ya pone sus pausas y no manda documentos en el saludo
      if (tipo === 'texto') { const v = txt(b.content).slice(0, 4000); if (v) bloques.push({ tipo, valor: v }); continue; }
      const valores = nuevos((Array.isArray(b.content) ? b.content : [b.content]).map(txt));
      if (valores.length) bloques.push({ tipo, valores });
    }
    return { id: `m${i + 1}`, nombre: m.letra ? `Mensaje ${m.letra}` : `Mensaje ${i + 1}`, activo: m.activo, bloques };
  }).filter((m) => m.bloques.length);
  if (mensajes.length && !mensajes.some((m) => m.activo)) mensajes[0].activo = true;
  if (omitidos) avisos.push(`El mensaje inicial tenía ${omitidos} pieza${omitidos === 1 ? '' : 's'} de espera o documento que DealFlow no usa: no se trajeron.`);
  const bloquesPrincipal = (mensajes.find((m) => m.activo) || mensajes[0])?.bloques || (fotos.length ? [{ tipo: 'imagen', valores: fotos.slice(0, 3) }] : []);

  // Combos: los bundles de Lucid de 2 o más unidades con su precio total. El de 1 unidad con
  // precio distinto al normal es un precio de promoción.
  type BundleL = { cant?: unknown; precio?: unknown; name?: string; hide?: boolean };
  const bundlesL = lista<BundleL>(p.bundle);
  const visibles = bundlesL.filter((b) => !b.hide).length ? bundlesL.filter((b) => !b.hide) : bundlesL;
  const combos: Estructura['combos'] = [];
  for (const b of visibles) {
    const cantidad = Math.round(Number(b.cant) || 0); const total = pesos(b.precio);
    if (cantidad > 1 && total > 0 && !combos.some((c) => c.cantidad === cantidad)) combos.push({ cantidad, precio: total, ...(txt(b.name) ? { etiqueta: txt(b.name).slice(0, 60) } : {}) });
  }
  combos.sort((a, b) => a.cantidad - b.cantidad);
  const uno = bundlesL.find((b) => Math.round(Number(b.cant) || 0) === 1);
  const precioPromo = uno && pesos(uno.precio) > 0 && precio > 0 && pesos(uno.precio) < precio ? pesos(uno.precio) : 0;

  // Variantes: los grupos (Color, Talla…) y una variante por combinación, con sus códigos de Effi/Dropi si Lucid los tenía.
  const grupos = lista<{ nombre?: string; opciones?: { nombre?: string }[] }>(p.variantes)
    .map((g) => ({ nombre: txt(g.nombre).slice(0, 40), valores: [...new Set((g.opciones || []).map((o) => txt(o?.nombre).slice(0, 40)).filter(Boolean))].slice(0, 30).map((valor) => ({ valor })) }))
    .filter((g) => g.nombre && g.valores.length).slice(0, 4);
  let combs: string[][] = [[]];
  for (const g of grupos) combs = combs.flatMap((c) => g.valores.map((v) => [...c, v.valor]));
  const mixtas = lista<{ items?: string[]; realSku?: string }>(p.mixedvariantes);
  const skuDe = new Map(mixtas.map((m) => [(m.items || []).map(txt).join('|'), txt(m.realSku)]));
  const refsDe = new Map((Array.isArray(p.refsVariantes) ? p.refsVariantes : []).map((r) => [(r.items || []).map(txt).join('|'), r]));
  const variantes = (grupos.length ? combs : [[]]).slice(0, 300).map((c, i) => {
    const k = c.join('|'); const r = refsDe.get(k);
    const refs: Record<string, string> = {};
    if (txt(r?.effi)) refs.effi = txt(r?.effi).slice(0, 60);
    if (txt(r?.dropi)) refs.dropi = txt(r?.dropi).slice(0, 60);
    return { label: c.length ? c.join(' · ') : 'Única', sku: (skuDe.get(k) || '').slice(0, 60), refs, orden: i + 1 };
  });

  const reglas = lista<unknown>(p.Reglas).map((r) => txt(r).slice(0, 500)).filter(Boolean).slice(0, 40);
  const faqs = lista<{ pregunta?: string; respuesta?: string }>(p.PreguntasFrecuentes)
    .map((f) => ({ pregunta: txt(f?.pregunta).slice(0, 300), respuesta: txt(f?.respuesta).slice(0, 1500) })).filter((f) => f.pregunta && f.respuesta).slice(0, 40);

  const id = uid();
  db.transaction(() => {
    db.prepare(`INSERT INTO products (id, store_id, nombre, precio, descripcion, caracteristicas, modos_uso, contenido_paquete, bundles, opciones, reglas, faqs,
      fotos_subidas, testimonios, videos, mensaje_bloques, mensajes_iniciales, precio_promo, mensaje_inicial_activo, sku)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, storeId, nombre, precio, txt(p.Descripcion).slice(0, 8000), txt(p.CaracteristicasTecnicas).slice(0, 8000), txt(p.ModoDeUso).slice(0, 8000), txt(p.ContenidoPaquete).slice(0, 2000),
      j(combos), j(grupos), j(reglas), j(faqs), j(fotos), j(testimonios), j(videos), j(bloquesPrincipal),
      mensajes.length ? j(mensajes) : '', precioPromo, bloquesPrincipal.length ? 1 : 0, txt(p.sku).slice(0, 60),
    );
    const ins = db.prepare('INSERT INTO variants (id, product_id, label, stock, fotos, orden, sku, refs) VALUES (?,?,?,0,0,?,?,?)');
    for (const v of variantes) ins.run(uid(), id, v.label, v.orden, v.sku, j(v.refs));
    db.prepare(`INSERT INTO ext_importados (store_id, fuente, origen_id, product_id) VALUES (?, 'lucid', ?, ?)
      ON CONFLICT(store_id, fuente, origen_id) DO UPDATE SET product_id = excluded.product_id, created_at = datetime('now')`).run(storeId, origenId, id);
  })();

  const conRefs = variantes.filter((v) => Object.keys(v.refs).length).length;
  const resumen = [
    precio ? `Precio $${precio.toLocaleString('es-CO')}${precioPromo ? ` (promo $${precioPromo.toLocaleString('es-CO')})` : ''}` : 'Sin precio (revísalo)',
    `${combos.length} combo${combos.length === 1 ? '' : 's'}`,
    grupos.length ? `${grupos.map((g) => `${g.nombre} (${g.valores.length})`).join(' × ')} = ${variantes.length} variantes${conRefs ? ` (${conRefs} con código de Effi/Dropi)` : ''}` : 'sin variantes',
    `${fotos.length} foto${fotos.length === 1 ? '' : 's'} · ${videos.length} video${videos.length === 1 ? '' : 's'} · ${testimonios.length} testimonio${testimonios.length === 1 ? '' : 's'}`,
    mensajes.length ? `${mensajes.length > 1 ? `${mensajes.length} mensajes iniciales` : 'mensaje inicial'} (${mensajes.map((m) => m.bloques.length).join(' / ')} piezas)` : 'sin mensaje inicial',
    `${reglas.length} regla${reglas.length === 1 ? '' : 's'} · ${faqs.length} pregunta${faqs.length === 1 ? '' : 's'} frecuente${faqs.length === 1 ? '' : 's'}`,
  ];
  registrarLog(storeId, 'info', 'producto', `Producto «${nombre}» importado desde LucidSales (#${origenId}): ${resumen.join(' · ')}.${avisos.length ? ' ' + avisos.join(' ') : ''}`);
  return { id, nombre, resumen, avisos };
}
