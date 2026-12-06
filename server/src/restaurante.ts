/**
 * Restaurantes (domicilios por WhatsApp).
 *
 *  - Ajustes del restaurante: barrios con el valor del domicilio, horario, medios de pago,
 *    tiempo estimado, pedido mínimo y si se puede recoger en el local.
 *  - Lo que el asistente necesita saber de esos ajustes (va en su prompt) y cómo registra el pedido.
 *  - El pedido del restaurante: sin departamento, transportadora ni guía. El total lo calcula el
 *    servidor (carta + domicilio del barrio), así el asistente no puede cobrar de más ni de menos.
 *  - Estados con nombre de restaurante sobre los mismos estados de siempre (así funcionan filtros,
 *    estadísticas y todo lo demás): Nuevo = Recibido, Confirmado = En preparación,
 *    En reparto = En camino, Entregado = Entregado. El cliente recibe un aviso corto cuando
 *    sale el pedido y cuando se entrega (máximo 2 al día: regla anti-baneo).
 */
import { db, pj, uid, registrarLog, siguienteNumeroPedido } from './db.js';
import { trazar } from './trazabilidad.js';
import { precioDesdeTexto } from './carta.js';

for (const col of ["barrio TEXT NOT NULL DEFAULT ''", "pago TEXT NOT NULL DEFAULT ''", 'domicilio INTEGER NOT NULL DEFAULT 0', "entrega TEXT NOT NULL DEFAULT ''"]) {
  try { db.exec(`ALTER TABLE orders ADD COLUMN ${col}`); } catch { /* ya existe */ }
}

export type DiaSemana = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';
export const DIAS: DiaSemana[] = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
const NOMBRE_DIA: Record<DiaSemana, string> = { lun: 'lunes', mar: 'martes', mie: 'miércoles', jue: 'jueves', vie: 'viernes', sab: 'sábado', dom: 'domingo' };
export interface DiaHorario { abierto: boolean; abre: string; cierra: string }
export interface Zona { barrio: string; valor: number }
export interface CfgRestaurante {
  ciudad: string;
  departamento: string;
  zonas: Zona[];
  /** Valor para barrios que no están en la lista. null = no se llega: el chat pasa a una persona. */
  otrosBarrios: number | null;
  usarHorario: boolean;
  horario: Record<DiaSemana, DiaHorario>;
  pagos: string[];
  tiempo: string;
  pedidoMinimo: number;
  recoger: boolean;
  /** Orden de las categorías de la carta. */
  categorias: string[];
  /** Mesas con su código (va en el QR de cada mesa). */
  mesas: Mesa[];
  /** Cómo se ve la carta en línea. */
  web: WebCarta;
}
/** Diseño de los QR (mesas y carta). */
export interface DisenoQR { color: string; fondo: string; estilo: 'cuadrado' | 'redondo' | 'puntos'; logo: boolean; texto: string }
/** Diseño y secciones de la carta en línea. */
export interface WebCarta {
  tema: 'claro' | 'oscuro';
  estilo: 'moderno' | 'elegante' | 'divertido';
  vista: 'lista' | 'cuadricula';
  portada: 'grande' | 'compacta';
  buscador: boolean;
  recomendados: boolean;
  whatsappFlotante: boolean;
  sobre: string;
  direccion: string;
  instagram: string;
  facebook: string;
  tiktok: string;
  qr: DisenoQR;
}
export const WEB_BASE: WebCarta = {
  tema: 'claro', estilo: 'moderno', vista: 'lista', portada: 'grande', buscador: true, recomendados: true, whatsappFlotante: false,
  sobre: '', direccion: '', instagram: '', facebook: '', tiktok: '',
  qr: { color: '#111111', fondo: '#ffffff', estilo: 'redondo', logo: true, texto: 'Escanea y pide desde tu mesa' },
};
const colorHex = (v: unknown, def: string) => (/^#[0-9a-f]{6}$/i.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : def);
const red = (v: unknown) => String(v ?? '').trim().replace(/^@/, '').replace(/\s+/g, '').slice(0, 120);
export function normalizarWeb(v: unknown): WebCarta {
  const w = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const q = (w.qr && typeof w.qr === 'object' ? w.qr : {}) as Record<string, unknown>;
  const B = WEB_BASE;
  const bool = (x: unknown, def: boolean) => (typeof x === 'boolean' ? x : def);
  return {
    tema: w.tema === 'oscuro' ? 'oscuro' : 'claro',
    estilo: w.estilo === 'elegante' || w.estilo === 'divertido' ? w.estilo : 'moderno',
    vista: w.vista === 'cuadricula' ? 'cuadricula' : 'lista',
    portada: w.portada === 'compacta' ? 'compacta' : 'grande',
    buscador: bool(w.buscador, B.buscador), recomendados: bool(w.recomendados, B.recomendados), whatsappFlotante: bool(w.whatsappFlotante, B.whatsappFlotante),
    sobre: String(w.sobre ?? '').trim().slice(0, 500), direccion: texto(w.direccion, 120),
    instagram: red(w.instagram), facebook: red(w.facebook), tiktok: red(w.tiktok),
    qr: {
      color: colorHex(q.color, B.qr.color), fondo: colorHex(q.fondo, B.qr.fondo),
      estilo: q.estilo === 'cuadrado' || q.estilo === 'puntos' ? q.estilo : 'redondo',
      logo: bool(q.logo, B.qr.logo), texto: texto(q.texto, 60) || B.qr.texto,
    },
  };
}
export interface Mesa { id: string; nombre: string }

const HORARIO_BASE: Record<DiaSemana, DiaHorario> = Object.fromEntries(DIAS.map((d) => [d, { abierto: true, abre: '11:00', cierra: '22:00' }])) as Record<DiaSemana, DiaHorario>;
const BASE: CfgRestaurante = {
  ciudad: '', departamento: '', zonas: [], otrosBarrios: null, usarHorario: false, horario: HORARIO_BASE,
  pagos: ['Efectivo', 'Nequi'], tiempo: '30 a 45 minutos', pedidoMinimo: 0, recoger: false,
  categorias: [], mesas: [], web: WEB_BASE,
};
const codigoMesa = () => Math.random().toString(36).slice(2, 8);

const hora = (v: unknown, def: string) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim()) ? String(v).trim().padStart(5, '0') : def);
const entero = (v: unknown) => Math.max(0, Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0));
const texto = (v: unknown, max = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Limpia lo que llega del panel (o de la base) para que siempre tenga la forma correcta. */
function normalizar(c: Partial<CfgRestaurante> | Record<string, unknown>): CfgRestaurante {
  const r = c as Record<string, unknown>;
  const zonas = (Array.isArray(r.zonas) ? r.zonas : []).map((z) => ({ barrio: texto((z as Zona)?.barrio), valor: entero((z as Zona)?.valor) }))
    .filter((z) => z.barrio).slice(0, 300);
  const h = (r.horario && typeof r.horario === 'object' ? r.horario : {}) as Record<string, Partial<DiaHorario>>;
  const horario = Object.fromEntries(DIAS.map((d) => [d, { abierto: h[d]?.abierto !== false, abre: hora(h[d]?.abre, HORARIO_BASE[d].abre), cierra: hora(h[d]?.cierra, HORARIO_BASE[d].cierra) }])) as Record<DiaSemana, DiaHorario>;
  const pagos = (Array.isArray(r.pagos) ? r.pagos : BASE.pagos).map((p) => texto(p, 40)).filter(Boolean).slice(0, 10);
  const categorias = (Array.isArray(r.categorias) ? r.categorias : []).map((c) => texto(c, 40)).filter(Boolean).slice(0, 40);
  const mesas = (Array.isArray(r.mesas) ? r.mesas : []).map((m) => ({ id: /^[a-z0-9]{4,12}$/.test(String((m as Mesa)?.id || '')) ? String((m as Mesa).id) : codigoMesa(), nombre: texto((m as Mesa)?.nombre, 30) }))
    .filter((m) => m.nombre).slice(0, 200);
  const web = (r.web && typeof r.web === 'object' ? r.web : {}) as Record<string, unknown>;
  return {
    ciudad: texto(r.ciudad), departamento: texto(r.departamento), zonas,
    otrosBarrios: r.otrosBarrios === null || r.otrosBarrios === undefined || r.otrosBarrios === '' ? null : entero(r.otrosBarrios),
    usarHorario: r.usarHorario === true, horario, pagos,
    tiempo: texto(r.tiempo, 60) || BASE.tiempo, pedidoMinimo: entero(r.pedidoMinimo), recoger: r.recoger === true,
    categorias, mesas, web: normalizarWeb(web),
  };
}

export function cfgRestaurante(storeId: string): CfgRestaurante {
  const row = db.prepare("SELECT config FROM store_integrations WHERE store_id = ? AND tipo = 'restaurante'").get(storeId) as { config: string } | undefined;
  return row ? normalizar(pj<Record<string, unknown>>(row.config, {})) : { ...BASE, horario: { ...HORARIO_BASE }, categorias: [], mesas: [], web: normalizarWeb({}) };
}
export function guardarCfgRestaurante(storeId: string, parcial: Partial<Omit<CfgRestaurante, 'web'>> & { web?: Partial<Omit<WebCarta, 'qr'>> & { qr?: Partial<DisenoQR> } }): CfgRestaurante {
  const actual = cfgRestaurante(storeId);
  // El diseño se mezcla con lo guardado: se puede cambiar una sola cosa (ej. solo el tema).
  const web = parcial.web ? { ...actual.web, ...parcial.web, qr: { ...actual.web.qr, ...((parcial.web as Partial<WebCarta>).qr || {}) } } : actual.web;
  const nuevo = normalizar({ ...actual, ...parcial, web });
  db.prepare("INSERT INTO store_integrations (store_id, tipo, config, updated_at) VALUES (?, 'restaurante', ?, datetime('now')) ON CONFLICT(store_id, tipo) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at")
    .run(storeId, JSON.stringify(nuevo));
  return nuevo;
}

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');
const norm = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^(barrio|b\/|br\.?)\s+/, '').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
const a12h = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); const p = h >= 12 ? 'p. m.' : 'a. m.'; const h12 = h % 12 || 12; return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''} ${p}`; };

/** Día y hora de Colombia ahora. */
function ahoraCO(): { dia: DiaSemana; min: number } {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date());
  const wd = f.find((p) => p.type === 'weekday')?.value || 'Mon';
  const h = Number(f.find((p) => p.type === 'hour')?.value || 0) % 24;
  const m = Number(f.find((p) => p.type === 'minute')?.value || 0);
  const dia = ({ Mon: 'lun', Tue: 'mar', Wed: 'mie', Thu: 'jue', Fri: 'vie', Sat: 'sab', Sun: 'dom' } as Record<string, DiaSemana>)[wd] || 'lun';
  return { dia, min: h * 60 + m };
}
const aMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** ¿Está abierto ahora? Y si no, cuándo abre (texto para el cliente). */
export function estadoHorario(storeId: string, cfg = cfgRestaurante(storeId)): { abierto: boolean; abre: string } {
  if (!cfg.usarHorario) return { abierto: true, abre: '' };
  const { dia, min } = ahoraCO();
  const i = DIAS.indexOf(dia);
  const hoy = cfg.horario[dia];
  // Turno de hoy (si cierra después de medianoche, cierra < abre).
  if (hoy.abierto) {
    const a = aMin(hoy.abre); const c = aMin(hoy.cierra);
    if (c > a ? min >= a && min < c : min >= a || min < c) return { abierto: true, abre: '' };
  }
  // Turno de ayer que pasa de medianoche.
  const ayer = cfg.horario[DIAS[(i + 6) % 7]];
  if (ayer.abierto && aMin(ayer.cierra) < aMin(ayer.abre) && min < aMin(ayer.cierra)) return { abierto: true, abre: '' };
  // Próxima apertura.
  if (hoy.abierto && min < aMin(hoy.abre)) return { abierto: false, abre: `hoy a las ${a12h(hoy.abre)}` };
  for (let k = 1; k <= 7; k++) {
    const d = DIAS[(i + k) % 7];
    if (cfg.horario[d].abierto) return { abierto: false, abre: `${k === 1 ? 'mañana' : `el ${NOMBRE_DIA[d]}`} a las ${a12h(cfg.horario[d].abre)}` };
  }
  return { abierto: false, abre: '' };
}

/** Valor del domicilio para un barrio. null = ese barrio no está en la lista y no se llega. */
export function valorDomicilio(cfg: CfgRestaurante, barrio: string): { valor: number | null; zona: string } {
  const b = norm(barrio);
  if (!cfg.zonas.length) return { valor: cfg.otrosBarrios, zona: '' };
  if (b) {
    const exacta = cfg.zonas.find((z) => norm(z.barrio) === b);
    const parecida = exacta || cfg.zonas.find((z) => { const n = norm(z.barrio); return n.length >= 4 && (b.includes(n) || n.includes(b)); });
    if (parecida) return { valor: parecida.valor, zona: parecida.barrio };
  }
  return { valor: cfg.otrosBarrios, zona: '' };
}

const ETIQUETA_ESTADO: Record<string, string> = { Nuevo: 'recibido', Confirmado: 'en preparación', 'En reparto': 'en camino', Entregado: 'entregado' };
/** Pedidos de las últimas horas del cliente. Los de la carta en línea (sin chat) quedan ligados a su chat por el celular. */
function pedidosRecientes(storeId: string, leadId: string): { numero: number; estado: string; origen: string; total: number; items: string }[] {
  const l = db.prepare('SELECT tel FROM leads WHERE id = ? AND store_id = ?').get(leadId, storeId) as { tel: string } | undefined;
  const tel = String(l?.tel || '').replace(/\D/g, '').slice(-10);
  if (tel.length === 10) db.prepare(`UPDATE orders SET lead_id = ? WHERE store_id = ? AND (lead_id = '' OR lead_id IS NULL) AND REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-','') LIKE ? AND created_at > datetime('now','-12 hours')`).run(leadId, storeId, `%${tel}`);
  const filas = db.prepare(`SELECT id, numero, estado, origen, total FROM orders WHERE store_id = ? AND lead_id = ? AND estado NOT IN ('Cancelado','Devuelto') AND created_at > datetime('now','-12 hours') ORDER BY created_at DESC LIMIT 3`).all(storeId, leadId) as { id: string; numero: number; estado: string; origen: string; total: number }[];
  return filas.map((o) => ({ ...o, items: (db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?').all(o.id) as { qty: number; nombre: string }[]).map((i) => `${i.qty}x ${i.nombre}`).join(', ') }));
}

/**
 * Dirección y barrio del último domicilio del cliente (por su chat o su celular, de cualquier fecha),
 * para no volver a preguntárselo todo: el bot le ofrece enviarlo al mismo lugar.
 */
export function ultimaEntrega(storeId: string, leadId: string): { cliente: string; direccion: string; barrio: string } | null {
  const l = db.prepare('SELECT tel FROM leads WHERE id = ? AND store_id = ?').get(leadId, storeId) as { tel: string } | undefined;
  const tel = String(l?.tel || '').replace(/\D/g, '').slice(-10);
  const o = db.prepare(`SELECT cliente, direccion, barrio FROM orders WHERE store_id = ? AND entrega = 'domicilio' AND direccion != '' AND estado NOT IN ('Cancelado','Devuelto')
      AND (lead_id = ? OR (? != '' AND REPLACE(REPLACE(REPLACE(tel,' ',''),'+',''),'-','') LIKE ?)) ORDER BY created_at DESC LIMIT 1`)
    .get(storeId, leadId, tel.length === 10 ? tel : '', `%${tel}`) as { cliente: string; direccion: string; barrio: string } | undefined;
  return o ? { cliente: o.cliente || '', direccion: o.direccion, barrio: o.barrio || '' } : null;
}

/** Lo que el asistente debe saber del restaurante (va en su prompt, después de la carta). */
export function contextoBot(storeId: string, leadId = ''): string {
  const cfg = cfgRestaurante(storeId);
  const h = estadoHorario(storeId, cfg);
  const lineas: string[] = ['DATOS DEL RESTAURANTE (son la única fuente válida; no inventes otros):'];
  const recientes = leadId ? pedidosRecientes(storeId, leadId) : [];
  if (recientes.length) {
    lineas.push('- PEDIDOS QUE ESTE CLIENTE YA HIZO HOY (ya están registrados: NO los registres otra vez; si pregunta, dile en qué van):');
    for (const o of recientes) lineas.push(`  · DF-${o.numero} (${ETIQUETA_ESTADO[o.estado] || o.estado}${o.origen === 'web' ? ', lo hizo en la carta en línea' : ''}): ${o.items}. Total ${pesos(o.total)}.`);
  }
  const ultima = leadId ? ultimaEntrega(storeId, leadId) : null;
  if (ultima) {
    lineas.push(`- CLIENTE QUE YA NOS PIDIÓ A DOMICILIO. La última vez fue a: ${ultima.direccion}${ultima.barrio ? `, barrio ${ultima.barrio}` : ''}${ultima.cliente ? ` (a nombre de ${ultima.cliente})` : ''}.`);
    lineas.push('  Si pide a domicilio, no le vuelvas a pedir todo: pregúntale si se lo enviamos a esa misma dirección. Si dice que sí, usa esa dirección, ese barrio y ese nombre tal cual. Si da otra, usa la nueva.');
  }
  if (cfg.ciudad) lineas.push(`- Ciudad: ${cfg.ciudad}${cfg.departamento ? `, ${cfg.departamento}` : ''}. Solo hacemos domicilios en esta ciudad.`);
  if (cfg.zonas.length) {
    lineas.push('- TABLA DE DOMICILIOS (barrio → valor del domicilio):');
    for (const z of cfg.zonas.slice(0, 150)) lineas.push(`  · ${z.barrio}: ${z.valor ? pesos(z.valor) : 'gratis'}`);
    lineas.push(cfg.otrosBarrios === null
      ? '  · Otros barrios: NO están en la tabla. Dile al cliente que vas a confirmar si llegamos allá y pasa el chat a una persona.'
      : `  · Cualquier otro barrio: ${cfg.otrosBarrios ? pesos(cfg.otrosBarrios) : 'gratis'}.`);
  } else if (cfg.otrosBarrios !== null) {
    lineas.push(`- Domicilio: ${cfg.otrosBarrios ? pesos(cfg.otrosBarrios) : 'gratis'} a cualquier barrio.`);
  } else {
    lineas.push('- Domicilio: el restaurante todavía no configuró el valor. No digas un precio: dile al cliente que en un momento le confirman el valor del domicilio, toma el pedido igual y pon domicilio="0".');
  }
  if (cfg.recoger) lineas.push('- También se puede RECOGER en el local (sin domicilio). Pregunta si es a domicilio o para recoger solo si el cliente no lo dijo.');
  if (cfg.pedidoMinimo) lineas.push(`- Pedido mínimo para domicilio: ${pesos(cfg.pedidoMinimo)} (sin contar el domicilio).`);
  if (cfg.pagos.length) lineas.push(`- Medios de pago: ${cfg.pagos.join(', ')}. No aceptes otros.`);
  lineas.push(`- Tiempo estimado de entrega: ${cfg.tiempo}.`);
  if (cfg.usarHorario) {
    const dias = DIAS.map((d) => `${NOMBRE_DIA[d]}: ${cfg.horario[d].abierto ? `${a12h(cfg.horario[d].abre)} a ${a12h(cfg.horario[d].cierra)}` : 'cerrado'}`).join('; ');
    lineas.push(`- Horario: ${dias}.`);
    lineas.push(h.abierto ? '- AHORA MISMO: el restaurante está ABIERTO.' : `- AHORA MISMO: el restaurante está CERRADO${h.abre ? ` (abre ${h.abre})` : ''}. Dilo con amabilidad, muestra la carta si la piden, pero NO tomes ni registres pedidos para ya.`);
  }
  return '\n\n' + lineas.join('\n');
}

const FORMATO = `FORMATO DE RESPUESTA (OBLIGATORIO): responde SIEMPRE en texto plano normal, como se escribe por WhatsApp, con mensajes cortos. NUNCA respondas en JSON, ni uses llaves { } ni bloques de código.`;
const CIERRE = `FLUJO DEL CIERRE: primero muestra el "Resumen de tu pedido" (platos con cantidad y cómo los quiere, domicilio, total, dirección con barrio, nombre y forma de pago) y pregunta si está todo bien. Cuando el cliente confirme ("sí", "dale", "listo", "correcto"…), registra el pedido en ese mismo mensaje. Nunca digas que el pedido quedó registrado sin registrarlo, y no vuelvas a preguntar "¿confirmas?" si ya dijo que sí. El mensaje de confirmación con el número del pedido lo envía el sistema: tú no lo escribas.
Usa los nombres EXACTOS de los platos de la carta. Entre paréntesis, junto al plato, va: el tamaño (si el plato tiene tamaños, pregúntalo siempre), los adicionales con «+» y su nombre exacto, lo que se quita con «sin», y otras indicaciones. Ejemplo: 2x Pizza Hawaiana (Mediana, + Extra queso, sin cebolla). Los adicionales suman su precio; quitar ingredientes es gratis. Un plato AGOTADO no se vende. El total es la suma de los platos más el domicilio; el sistema lo vuelve a calcular con la carta.
El celular: si el cliente no da otro, se usa el mismo de WhatsApp (escribe WHATSAPP); no lo pidas si no hace falta.`;

/** Mecánica con marcadores de texto (DeepSeek, OpenAI, Grok) para restaurantes. */
export const MECANICA_RESTAURANTE = `${FORMATO}

FOTOS: si el cliente pide la foto de un plato, pon al inicio de tu respuesta, en una línea sola, ##MEDIA:Nombre exacto del plato## y una frase corta.

PASAR A UNA PERSONA: si hay un reclamo, el barrio no está en la tabla o no sabes responder, escribe un mensaje amable y al final, en una línea sola, ##HUMANO##.

REGISTRAR EL PEDIDO: cuando el cliente confirme el resumen, agrega al final de tu respuesta, en una línea sola, EXACTAMENTE con este formato:
##PEDIDO cliente="Nombre"; telefono="WHATSAPP o el celular que escribió"; entrega="domicilio"; direccion="Dirección exacta"; barrio="Barrio"; items="2x Nombre exacto del plato (sin cebolla), 1x Bebida"; pago="Efectivo"; paga_con="50000"; notas="Indicaciones para el domiciliario"; domicilio="5000"; total="45000"##
entrega es "domicilio" o "recoger". paga_con solo si paga en efectivo (con cuánto paga, para el cambio); si no, déjalo vacío. Usa comillas dobles normales, sin JSON ni barras invertidas. No le muestres el marcador al cliente.

${CIERRE}`;

/** Mecánica con herramientas (Claude) para restaurantes. */
export const MECANICA_HERRAMIENTAS_RESTAURANTE = `${FORMATO} Lo que escribas como texto es exactamente lo que el cliente lee. Para actuar tienes tres herramientas: registrar_pedido, enviar_fotos y pasar_a_humano; el cliente no las ve y no te devuelven nada, así que lo que quieras decirle escríbelo en el mismo turno.

FOTOS: si el cliente pide la foto de un plato, llama a enviar_fotos con el nombre exacto del plato.
PASAR A UNA PERSONA: si hay un reclamo, el barrio no está en la tabla o no sabes responder, llama a pasar_a_humano.
REGISTRAR EL PEDIDO: cuando el cliente confirme el resumen, llama a registrar_pedido una sola vez.

${CIERRE}`;

const cadena = (descripcion: string) => ({ type: 'string', description: descripcion });
/** registrar_pedido para restaurantes (reemplaza a la de tiendas; enviar_fotos y pasar_a_humano son las mismas). */
export const HERRAMIENTA_PEDIDO_RESTAURANTE = {
  name: 'registrar_pedido',
  description: 'Registra el pedido del restaurante. Llámala SOLO cuando el cliente ya confirmó el "Resumen de tu pedido".',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['cliente', 'telefono', 'entrega', 'direccion', 'barrio', 'items', 'pago', 'paga_con', 'notas', 'domicilio', 'total'],
    properties: {
      cliente: cadena('Nombre de quien recibe, como lo escribió el cliente.'),
      telefono: cadena('Celular que el cliente escribió (10 dígitos), o WHATSAPP si es el mismo del chat o no dio otro.'),
      entrega: { type: 'string', enum: ['domicilio', 'recoger'], description: 'domicilio, o recoger en el local.' },
      direccion: cadena('Dirección exacta con punto de referencia. Vacío si recoge en el local.'),
      barrio: cadena('Barrio de la entrega. Vacío si recoge en el local.'),
      items: {
        type: 'array',
        description: 'Una línea por plato o bebida.',
        items: {
          type: 'object', additionalProperties: false, required: ['cantidad', 'producto', 'detalle'],
          properties: {
            cantidad: { type: 'integer', description: 'Unidades.' },
            producto: cadena('Nombre EXACTO del plato como aparece en la carta.'),
            detalle: cadena('Tamaño (si el plato tiene tamaños), adicionales con + y su nombre exacto, lo que se quita con «sin», y otras indicaciones. Ej: "Mediana, + Extra queso, sin cebolla". Vacío si nada.'),
          },
        },
      },
      pago: cadena('Medio de pago elegido (uno de los del restaurante).'),
      paga_con: cadena('Si paga en efectivo: con cuánto paga, en números. Vacío si no aplica.'),
      notas: cadena('Indicaciones para el domiciliario o la cocina. Vacío si no hay.'),
      domicilio: { type: 'integer', description: 'Valor del domicilio según la tabla (0 si recoge o es gratis).' },
      total: { type: 'integer', description: 'Total en pesos: platos + domicilio.' },
    },
  },
};

const limpio = (v: unknown, max = 200) => String(v ?? '').replace(/["\\]/g, ' ').replace(/[;#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Pasa lo que mandó la herramienta al mismo texto del marcador ##PEDIDO. */
export function innerDesdeHerramientaRestaurante(d: Record<string, unknown>): string {
  const items = (Array.isArray(d.items) ? d.items : []).map((raw) => {
    const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const producto = limpio(it.producto, 160).replace(/[(),]/g, ' ').trim();
    if (!producto) return '';
    const detalle = limpio(it.detalle, 120).replace(/[()]/g, ' ').replace(/,/g, ' ·').trim();
    const cantidad = Math.max(1, Math.min(99, Math.round(Number(it.cantidad)) || 1));
    return `${cantidad}x ${producto}${detalle ? ` (${detalle})` : ''}`;
  }).filter(Boolean);
  const campos: Record<string, string> = {
    cliente: limpio(d.cliente, 120), telefono: limpio(d.telefono, 30), entrega: limpio(d.entrega, 20), direccion: limpio(d.direccion), barrio: limpio(d.barrio, 80),
    items: items.join(', '), pago: limpio(d.pago, 40), paga_con: limpio(d.paga_con, 20), notas: limpio(d.notas, 200),
    domicilio: String(Math.max(0, Math.round(Number(d.domicilio)) || 0)), total: String(Math.max(0, Math.round(Number(d.total)) || 0)),
  };
  return ' ' + Object.entries(campos).map(([k, v]) => `${k}="${v}"`).join('; ');
}

type ResultadoPedido = 'creado' | 'actualizado' | 'igual' | 'invalido' | 'pregunta' | 'frenado' | false;
type Lead = { id: string; nombre: string; tel: string };
type Item = { qty: number; nombre: string; precio: number; productId: string };

/** Separa "2x Hamburguesa (sin cebolla, salsa aparte), 1x Coca-Cola" respetando los paréntesis. */
function partirItems(raw: string): string[] {
  const partes: string[] = []; let buf = ''; let dentro = 0;
  for (const ch of raw) {
    if (ch === '(') dentro++;
    if (ch === ')') dentro = Math.max(0, dentro - 1);
    if (ch === ',' && dentro === 0) { partes.push(buf); buf = ''; } else buf += ch;
  }
  if (buf.trim()) partes.push(buf);
  return partes.map((s) => s.trim()).filter(Boolean);
}

/** Resumen del pedido para el cliente (al crearlo o al cambiarlo). */
function textoPedido(o: { nombre: string; numero: number; items: Item[]; domicilio: number; total: number; entrega: string; direccion: string; barrio: string; pago: string; pagaCon: number; tiempo: string; cambio?: boolean }): string {
  const l: string[] = [];
  l.push(o.cambio ? `Listo${o.nombre ? `, ${o.nombre}` : ''} ✍️ Actualizamos tu pedido DF-${o.numero}:` : `¡Listo${o.nombre ? `, ${o.nombre}` : ''}! 🙌 Recibimos tu pedido DF-${o.numero}:`);
  for (const it of o.items) l.push(`• ${it.qty}x ${it.nombre}`);
  if (o.entrega === 'recoger') l.push('🏠 Para recoger en el local');
  else l.push(`🛵 Domicilio: ${o.domicilio ? pesos(o.domicilio) : 'gratis'}`);
  l.push(`💰 Total: ${pesos(o.total)}${o.pago ? ` · ${o.pago}` : ''}${o.pagaCon > o.total ? ` (pagas con ${pesos(o.pagaCon)}, te llevamos ${pesos(o.pagaCon - o.total)} de cambio)` : ''}`);
  if (o.entrega !== 'recoger' && o.direccion) l.push(`📍 ${o.direccion}${o.barrio ? `, ${o.barrio}` : ''}`);
  l.push(o.entrega === 'recoger' ? `⏱️ Te avisamos cuando esté listo.` : `⏱️ Llega en ${o.tiempo}. Te avisamos cuando salga.`);
  return l.join('\n');
}

/**
 * Crea (o corrige) el pedido de un restaurante a partir del marcador ##PEDIDO / la herramienta.
 * Mismo contrato que crearPedido de las tiendas (ai.ts).
 */
export async function crearPedidoRestaurante(storeId: string, lead: Lead, inner: string, productRows: Record<string, unknown>[], destino: string, pn?: string): Promise<ResultadoPedido> {
  const { campoPedido, celularVerificado } = await import('./ai.js');
  const { sendWhatsappText, marcarEnviado } = await import('./wa.js');
  const { pasarAHumano } = await import('./pasoHumano.js');
  const cfg = cfgRestaurante(storeId);
  const decir = async (msg: string) => {
    const mid = uid();
    db.prepare('INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?,?,?)').run(mid, lead.id, 'bot', msg);
    marcarEnviado(mid, await sendWhatsappText(storeId, destino, msg, pn));
  };

  const recoger = cfg.recoger && /recog|local|pasar/i.test(campoPedido(inner, 'entrega'));
  const direccion = recoger ? '' : campoPedido(inner, 'direccion');
  let barrio = recoger ? '' : campoPedido(inner, 'barrio');
  const nombreCliente = campoPedido(inner, 'cliente') || lead.nombre || 'Cliente';
  const primerNombre = nombreCliente.split(' ')[0] || '';
  // Celular: el que escribió el cliente, o el mismo de WhatsApp.
  const tel = celularVerificado(lead.id, campoPedido(inner, 'telefono') || 'WHATSAPP', lead.tel || '') || String(lead.tel || '').replace(/\D/g, '').slice(-10);
  const pago = campoPedido(inner, 'pago');
  const pagaCon = entero(campoPedido(inner, 'paga_con'));
  const notas = campoPedido(inner, 'notas');

  // Platos: cada uno con su precio de la carta. Uno que no está en la carta no se inventa.
  const items: Item[] = [];
  for (const parte of partirItems(campoPedido(inner, 'items'))) {
    const mm = parte.match(/^(\d+)\s*[xX×]\s*(.+)$/);
    const qty = mm ? Math.max(1, parseInt(mm[1], 10) || 1) : 1;
    const completo = (mm ? mm[2] : parte).trim();
    const base = norm(completo.split('(')[0]);
    const prod = productRows.find((p) => norm(String(p.nombre)) === base)
      || productRows.find((p) => { const n = norm(String(p.nombre)); return n.length >= 3 && (n.includes(base) || base.includes(n)); });
    if (!prod) {
      registrarLog(storeId, 'warn', 'pedido', `No se registró el pedido: «${completo}» no está en la carta. El chat pasó a una persona.`, lead.id);
      pasarAHumano(storeId, lead.id, `el asistente quiso registrar «${completo}», que no está en la carta`);
      await decir(`Dame un momento${primerNombre ? `, ${primerNombre}` : ''} 🙏 Confirmo ese plato con la cocina y ya te escriben.`);
      return 'invalido';
    }
    const pr = precioDesdeTexto(prod, completo);
    if (!pr.ok) {
      registrarLog(storeId, 'info', 'pedido', `No se registró el pedido todavía: ${pr.motivo === 'agotado' ? `«${String(prod.nombre)}» está agotado` : `falta el tamaño de «${String(prod.nombre)}»`}.`, lead.id);
      await decir(pr.texto);
      return 'invalido';
    }
    items.push({ qty, nombre: pr.nombre, precio: pr.precio, productId: String(prod.id) });
  }
  if (!items.length || (!recoger && !direccion)) return false; // faltan datos: el asistente sigue preguntando

  // Cerrado: no se toma el pedido para ya.
  const h = estadoHorario(storeId, cfg);
  if (!h.abierto) {
    registrarLog(storeId, 'info', 'pedido', 'No se registró el pedido: el restaurante está cerrado según el horario.', lead.id);
    await decir(`Ahora estamos cerrados 🕐${h.abre ? ` Abrimos ${h.abre}.` : ''} ¡Te esperamos!`);
    return 'invalido';
  }

  // Domicilio según el barrio. Barrio que no está en la lista (y no hay valor para otros) → una persona confirma.
  let domicilio = 0;
  if (!recoger) {
    const v = valorDomicilio(cfg, barrio);
    if (v.valor === null && (cfg.zonas.length || cfg.otrosBarrios !== null)) {
      registrarLog(storeId, 'warn', 'pedido', `No se registró el pedido: el barrio «${barrio || '(vacío)'}» no está en la tabla de domicilios. El chat pasó a una persona.`, lead.id);
      pasarAHumano(storeId, lead.id, `hay que confirmar si llegan al barrio «${barrio || 'sin barrio'}»`, { titulo: 'Confirmar barrio de un domicilio 🛵', cuerpo: `${nombreCliente} pide a «${barrio || 'sin barrio'}», que no está en tu tabla de domicilios.` });
      await decir(`Déjame confirmar si llegamos a ${barrio ? `«${barrio}»` : 'tu barrio'} 🛵 Ya te escriben.`);
      return 'invalido';
    }
    domicilio = v.valor ?? entero(campoPedido(inner, 'domicilio'));
    if (v.zona) barrio = v.zona; // como está en la tabla («Cabecera», no «barrio cabecera»)
  }
  const subtotal = items.reduce((a, it) => a + it.qty * it.precio, 0);
  if (!recoger && cfg.pedidoMinimo && subtotal < cfg.pedidoMinimo) {
    await decir(`El pedido mínimo para domicilio es de ${pesos(cfg.pedidoMinimo)} 🙏 Te faltan ${pesos(cfg.pedidoMinimo - subtotal)}. ¿Quieres agregar algo más?`);
    return 'invalido';
  }
  const total = subtotal + domicilio;
  const totalIA = entero(campoPedido(inner, 'total'));
  const nota = [recoger ? '🏠 Recoge en el local' : `🛵 Domicilio${barrio ? ` · ${barrio}` : ''} · ${domicilio ? pesos(domicilio) : 'gratis'}`,
    pago ? `💵 ${pago}${pagaCon > total ? ` (paga con ${pesos(pagaCon)} → cambio ${pesos(pagaCon - total)})` : ''}` : '', notas ? `📝 ${notas}` : ''].filter(Boolean).join(' | ');
  const firma = (its: { qty: number; nombre: string }[], extra: string) => [...its.map((i) => `${i.qty}x${norm(i.nombre)}`).sort(), norm(extra)].join('|');

  // ¿Ya tiene un pedido de hace poco? Recibido (sin empezar) → se corrige ese mismo. Ya en cocina o en camino → no se toca.
  pedidosRecientes(storeId, lead.id); // liga al chat el pedido que hizo en la carta en línea con este celular
  const previo = db.prepare(`SELECT * FROM orders WHERE store_id = ? AND lead_id = ? AND estado IN ('Nuevo','Confirmado','En reparto') AND entrega != 'mesa' AND created_at > datetime('now','-4 hours') ORDER BY created_at DESC LIMIT 1`).get(storeId, lead.id) as Record<string, unknown> | undefined;
  if (previo) {
    const itemsPrev = db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?').all(previo.id) as { qty: number; nombre: string }[];
    const igual = firma(itemsPrev, `${previo.direccion}|${previo.barrio}|${previo.pago}`) === firma(items, `${direccion}|${barrio}|${pago}`);
    if (igual) return 'igual';
    const num = Number(previo.numero);
    if (String(previo.estado) !== 'Nuevo') {
      pasarAHumano(storeId, lead.id, `${nombreCliente} quiere cambiar el pedido DF-${num}, que ya está ${String(previo.estado) === 'Confirmado' ? 'en preparación' : 'en camino'}`, { titulo: `Cambio en DF-${num} 🍽️`, cuerpo: `${nombreCliente} pide un cambio y el pedido ya está ${String(previo.estado) === 'Confirmado' ? 'en preparación' : 'en camino'}.` });
      await decir(`Tu pedido DF-${num} ya ${String(previo.estado) === 'Confirmado' ? 'se está preparando' : 'va en camino'} 🙏 Le paso tu cambio al equipo y ya te escriben.`);
      return 'pregunta';
    }
    db.transaction(() => {
      db.prepare('UPDATE orders SET cliente = ?, tel = ?, direccion = ?, barrio = ?, pago = ?, domicilio = ?, entrega = ?, total = ?, nota = ? WHERE id = ?')
        .run(nombreCliente, tel, direccion, barrio, pago, domicilio, recoger ? 'recoger' : 'domicilio', total, nota, previo.id);
      db.prepare('DELETE FROM order_items WHERE order_id = ?').run(previo.id);
      for (const it of items) db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), previo.id, it.qty, it.nombre, it.precio, it.productId, '');
    })();
    trazar(storeId, String(previo.id), { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${num} actualizado (el cliente cambió algo)`, detalle: `Antes: ${itemsPrev.map((i) => `${i.qty}x ${i.nombre}`).join(', ')}`, datos: { items, total, marcador: inner } });
    registrarLog(storeId, 'info', 'pedido', `DF-${num} actualizado: ${items.map((i) => `${i.qty}x ${i.nombre}`).join(', ')}.`, lead.id);
    await decir(textoPedido({ nombre: primerNombre, numero: num, items, domicilio, total, entrega: recoger ? 'recoger' : 'domicilio', direccion, barrio, pago, pagaCon, tiempo: cfg.tiempo, cambio: true }));
    return 'actualizado';
  }

  const numero = siguienteNumeroPedido(storeId);
  const oid = uid();
  const adLead = db.prepare('SELECT ad_id, ad_ref, canal FROM leads WHERE id = ?').get(lead.id) as { ad_id: string; ad_ref: string; canal: string } | undefined;
  const origen = ['messenger', 'instagram', 'web'].includes(adLead?.canal || '') ? adLead!.canal : 'whatsapp';
  db.transaction(() => {
    // El cliente ya confirmó el resumen con el asistente: el pedido entra «Recibido» (Nuevo) y confirmado.
    db.prepare(`INSERT INTO orders (id, store_id, numero, cliente, ciudad, tel, direccion, estado, total, departamento, ad_id, ad_ref, lead_id, origen, confirmacion, nota, barrio, pago, domicilio, entrega)
      VALUES (?,?,?,?,?,?,?,'Nuevo',?,?,?,?,?,?,'si',?,?,?,?,?)`)
      .run(oid, storeId, numero, nombreCliente, cfg.ciudad, tel, direccion, total, cfg.departamento, adLead?.ad_id || '', adLead?.ad_ref || '', lead.id, origen, nota, barrio, pago, domicilio, recoger ? 'recoger' : 'domicilio');
    for (const it of items) db.prepare('INSERT INTO order_items (id, order_id, qty, nombre, precio, product_id, variant_id) VALUES (?,?,?,?,?,?,?)').run(uid(), oid, it.qty, it.nombre, it.precio, it.productId, '');
    db.prepare("UPDATE leads SET etapa = 'Listo para comprar', etiqueta = 'Venta' WHERE id = ?").run(lead.id);
  })();
  if (totalIA && totalIA !== total) trazar(storeId, oid, { etapa: 'pedido', nivel: 'warn', titulo: `Total corregido: el asistente puso ${pesos(totalIA)} y con la carta y el domicilio es ${pesos(total)}` });
  trazar(storeId, oid, { etapa: 'pedido', nivel: 'ok', titulo: `Pedido DF-${numero} recibido por el asistente`, detalle: nota, datos: { cliente: nombreCliente, tel, direccion, barrio, items, total, marcador: inner } });
  registrarLog(storeId, 'info', 'pedido', `Pedido DF-${numero} recibido de ${nombreCliente} (${items.map((i) => `${i.qty}x ${i.nombre}`).join(', ')}).`, lead.id);
  void import('./push.js').then((p) => p.enviarPush(storeId, 'pedidos', `Nuevo pedido DF-${numero} 🍽️`, `${nombreCliente} · ${pesos(total)} · ${recoger ? 'recoge en el local' : barrio || 'domicilio'}`, { url: '/' })).catch(() => {});
  await decir(textoPedido({ nombre: primerNombre, numero, items, domicilio, total, entrega: recoger ? 'recoger' : 'domicilio', direccion, barrio, pago, pagaCon, tiempo: cfg.tiempo }));
  return 'creado';
}

/**
 * Aviso al cliente cuando cambia el estado de un pedido de restaurante. Por el chat y, si el cliente no
 * escribe hace más de 24 h, con plantilla (solo «en camino / listo» y «cancelado»). Sin seguimientos. «En preparación» no se avisa, para no pasar
 * de 2 mensajes al día (regla anti-baneo): se avisa cuando sale y cuando se entrega.
 * A diferencia de la tienda online, también se avisa entre 9 p. m. y 7 a. m.
 */
export async function avisoRestaurante(storeId: string, o: Record<string, unknown>, estado: string, seguimiento: boolean): Promise<{ resultado: 'enviado' | 'omitido'; detalle: string }> {
  if (seguimiento) return { resultado: 'omitido', detalle: 'Restaurante: no lleva seguimiento del día siguiente.' };
  if (String(o.entrega || '') === 'mesa') return { resultado: 'omitido', detalle: 'Pedido de mesa: se atiende en el local, no se le escribe al cliente.' };
  const recoger = String(o.entrega || '') === 'recoger';
  const nombre = String(o.cliente || '').trim().split(/\s+/)[0] || '';
  const num = `DF-${String(o.numero)}`;
  const tienda = (db.prepare('SELECT nombre FROM stores WHERE id = ?').get(storeId) as { nombre: string } | undefined)?.nombre || '';
  const efectivo = /efectivo/i.test(String(o.pago || ''));
  const textos: Record<string, string> = {
    'En reparto': recoger
      ? `🍽️ ${nombre ? `${nombre}, t` : 'T'}u pedido ${num} ya está listo para recoger. ¡Te esperamos!`
      : `🛵 ¡${nombre ? `${nombre}, t` : 'T'}u pedido ${num} va en camino!${efectivo ? ` Ten listo el pago: ${pesos(Number(o.total) || 0)}.` : ''}`,
    Entregado: `✅ ¡Pedido entregado! Gracias por pedir${tienda ? ` en ${tienda}` : ''}. ¡Buen provecho! 😋`,
    Cancelado: `Tu pedido ${num} fue cancelado. Si fue un error, escríbenos por aquí 🙏`,
  };
  const msg = textos[estado];
  if (!msg) return { resultado: 'omitido', detalle: `Restaurante: el estado «${estado}» no se le avisa al cliente.` };
  // Excepción decidida con el dueño: el restaurante SÍ avisa de noche (muchos trabajan hasta tarde y el
  // cliente está esperando su comida). Sigue el tope de 2 mensajes por cliente al día.
  const { chatDelPedido } = await import('./avisoGuia.js');
  const chat = chatDelPedido(storeId, o);
  if (!chat) return { resultado: 'omitido', detalle: 'El pedido no tiene chat.' };
  const { puedeEscribirle, contarProactivo, frenoSpam, MOTIVO_SPAM } = await import('./calidad.js');
  if (frenoSpam(storeId)) return { resultado: 'omitido', detalle: `Aviso ${MOTIVO_SPAM}.` };
  const permiso = puedeEscribirle(storeId, chat.tel, chat.id);
  if (!permiso.ok) return { resultado: 'omitido', detalle: `No se le escribe: ${permiso.motivo}.` };
  const { sendWhatsappText, sendWhatsappTemplate } = await import('./wa.js');
  const envio = await sendWhatsappText(storeId, chat.wa_id || chat.tel, msg, chat.tel);
  if (!envio.ok && envio.bloqueadoVentana) {
    // El cliente no escribe hace más de 24 h (p. ej. pidió por la carta en línea y no respondió la
    // confirmación): «en camino», «listo» y «cancelado» salen con plantilla. «Entregado» no.
    const frases: Record<string, string> = {
      'En reparto': recoger ? 'ya está listo para recoger 🍽️ ¡Te esperamos!' : `va en camino 🛵${efectivo ? ` Ten listo el pago: ${pesos(Number(o.total) || 0)}` : ''}`,
      Cancelado: 'fue cancelado. Si fue un error, respóndenos por aquí',
    };
    const { plantillaAprobada } = await import('./avisoGuia.js');
    const pl = frases[estado] ? plantillaAprobada(storeId, PLANTILLA_REST_ESTADO) : null;
    if (!pl) return { resultado: 'omitido', detalle: frases[estado] ? `El cliente no escribe hace más de 24 h y la plantilla «${PLANTILLA_REST_ESTADO}» aún no está aprobada en Meta: no se le avisa.` : 'El cliente no escribe hace más de 24 h: no se le avisa.' };
    const r = await sendWhatsappTemplate(storeId, chat.wa_id || chat.tel, pl, [nombre || 'hola', tienda || 'el restaurante', num, frases[estado]], chat.tel);
    if (!r.ok) return { resultado: 'omitido', detalle: `WhatsApp no envió la plantilla: ${r.error || 'error'}` };
    if (!r.repetido) {
      db.prepare("INSERT INTO messages (id, lead_id, de, texto, estado, wa_msg_id) VALUES (?,?,'bot',?,'enviado',?)").run(uid(), chat.id, r.textoRender || msg, r.wamid || null);
      contarProactivo(storeId, chat.tel, 'estado');
    }
    return { resultado: 'enviado', detalle: 'Aviso del restaurante con plantilla (el cliente no escribía hace más de 24 h).' };
  }
  if (!envio.ok) return { resultado: 'omitido', detalle: `WhatsApp no lo envió: ${envio.error || 'error'}` };
  if (!envio.repetido) {
    db.prepare("INSERT INTO messages (id, lead_id, de, texto, estado, wa_msg_id) VALUES (?,?,'bot',?,'enviado',?)").run(uid(), chat.id, msg, envio.wamid || null);
    contarProactivo(storeId, chat.tel, 'estado');
  }
  return { resultado: 'enviado', detalle: 'Aviso del restaurante por el chat.' };
}

/** Plantillas de WhatsApp del restaurante (precargadas en seedPlantillas). */
export const PLANTILLA_REST_RECIBIDO = 'pedido_restaurante_recibido';
export const PLANTILLA_REST_ESTADO = 'pedido_restaurante_estado';

/**
 * Confirmación del pedido que entró por la carta en línea: el bot se la manda al cliente apenas
 * pide, aunque nunca le haya escrito al restaurante (por eso va con plantilla). Si el cliente
 * toca un botón o responde, se abre el chat y los avisos siguientes salen como mensaje normal.
 * Como los demás avisos del restaurante, también sale de noche; cuenta para el tope de 2 al día.
 */
export async function confirmarPedidoWeb(storeId: string, orderId: string): Promise<{ enviado: boolean; detalle: string }> {
  const o = db.prepare('SELECT * FROM orders WHERE id = ? AND store_id = ?').get(orderId, storeId) as Record<string, unknown> | undefined;
  if (!o) return { enviado: false, detalle: 'Pedido no encontrado.' };
  const tel = String(o.tel || '').replace(/\D/g, '').slice(-10);
  if (!/^3\d{9}$/.test(tel)) return { enviado: false, detalle: 'El celular del pedido no es válido.' };
  const wa = '57' + tel;
  const num = `DF-${String(o.numero)}`;
  const items = db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?').all(orderId) as { qty: number; nombre: string }[];
  const tienda = (db.prepare('SELECT nombre FROM stores WHERE id = ?').get(storeId) as { nombre: string } | undefined)?.nombre || 'el restaurante';
  const cliente = String(o.cliente || '').trim();
  const nombre = cliente.split(/\s+/)[0] || 'hola';
  const recoger = String(o.entrega || '') === 'recoger';
  const cfg = cfgRestaurante(storeId);
  // WhatsApp no acepta saltos de línea dentro de una variable: cada dato va en una sola línea.
  const linea = (v: string, max: number) => v.replace(/\s+/g, ' ').trim().slice(0, max) || '—';
  const pedido = linea(items.map((i) => `${i.qty}× ${i.nombre}`).join(', '), 300);
  const porConfirmar = /valor por confirmar/.test(String(o.nota || ''));
  const total = linea(`${pesos(Number(o.total) || 0)}${porConfirmar ? ' + domicilio (te confirmamos el valor)' : ''} · ${String(o.pago || 'Efectivo')}`, 120);
  const entrega = recoger
    ? '🏠 Lo recoges en el local'
    : linea(`🛵 Llega en ${cfg.tiempo} a ${String(o.direccion || '')}${o.barrio ? `, ${String(o.barrio)}` : ''}`, 200);

  const { ensureLead, sendWhatsappTemplate, sendWhatsappText, marcarEnviado } = await import('./wa.js');
  const { id: leadId } = ensureLead(storeId, wa, cliente, '+' + wa);
  db.prepare('UPDATE orders SET lead_id = ? WHERE id = ?').run(leadId, orderId);
  db.prepare('UPDATE leads SET seguimiento_nivel = 3 WHERE id = ?').run(leadId); // sin «¿sigues ahí?»: ya pidió
  const nota = (titulo: string, detalle: string, ok: boolean) => trazar(storeId, orderId, { etapa: 'pedido', nivel: ok ? 'ok' : 'warn', titulo, detalle });

  const { puedeEscribirle, contarProactivo, frenoSpam, MOTIVO_SPAM } = await import('./calidad.js');
  if (frenoSpam(storeId)) { nota('No se envió la confirmación por WhatsApp', `Confirmación ${MOTIVO_SPAM}.`, false); return { enviado: false, detalle: MOTIVO_SPAM }; }
  const permiso = puedeEscribirle(storeId, wa, leadId);
  if (!permiso.ok) { nota('No se envió la confirmación por WhatsApp', permiso.motivo, false); return { enviado: false, detalle: permiso.motivo }; }

  const { plantillaAprobada } = await import('./avisoGuia.js');
  const pl = plantillaAprobada(storeId, PLANTILLA_REST_RECIBIDO);
  const texto = `Hola ${nombre} 👋 Te escribimos de ${tienda}.\nRecibimos tu pedido ${num} 🍽️\n\nPediste: ${pedido}\nTotal: ${total}\n${entrega}\n\nTe vamos avisando por aquí. Si tienes una duda, responde este mensaje.`;
  let r: { ok: boolean; error?: string; wamid?: string; repetido?: boolean; bloqueadoVentana?: boolean; textoRender?: string };
  if (pl) r = await sendWhatsappTemplate(storeId, wa, pl, [nombre, tienda, num, pedido, total, entrega], wa);
  else r = await sendWhatsappText(storeId, wa, texto, wa); // sin plantilla aprobada solo sale si escribió en las últimas 24 h
  const mid = uid();
  db.prepare("INSERT INTO messages (id, lead_id, de, texto) VALUES (?,?, 'bot', ?)").run(mid, leadId, r.textoRender || texto);
  marcarEnviado(mid, r);
  if (r.ok) {
    if (!r.repetido) contarProactivo(storeId, wa, 'confirmacion');
    nota('Confirmación enviada por WhatsApp', pl ? `Plantilla ${PLANTILLA_REST_RECIBIDO}` : 'Mensaje normal (el cliente había escrito en las últimas 24 h)', true);
    return { enviado: true, detalle: '' };
  }
  const motivo = pl ? `WhatsApp rechazó la plantilla: ${r.error || 'error'}` : !r.bloqueadoVentana && r.error ? r.error : `La plantilla «${PLANTILLA_REST_RECIBIDO}» aún no está aprobada en Meta y el cliente no te ha escrito, así que WhatsApp no deja escribirle.`;
  nota('No se envió la confirmación por WhatsApp', motivo, false);
  registrarLog(storeId, 'warn', 'pedido', `${num}: no le llegó al cliente la confirmación por WhatsApp (${motivo.slice(0, 180)})`, leadId);
  return { enviado: false, detalle: motivo };
}

/** ¿La tienda es un restaurante? */
export function esRestaurante(storeId: string): boolean {
  return (db.prepare('SELECT tipo_negocio FROM stores WHERE id = ?').get(storeId) as { tipo_negocio: string } | undefined)?.tipo_negocio === 'restaurante';
}
