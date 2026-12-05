/**
 * Catálogo de HERRAMIENTAS de DealFlow para asistentes de IA. Un solo catálogo con dos puertas:
 *   - el conector de Claude (MCP, mcp.ts): la tienda o el equipo DealFlow usan DealFlow desde Claude;
 *   - SKY dentro del panel (soporteChat.ts): SKY consulta y hace cambios en la tienda.
 *
 * Seguridad:
 *   - Cada llamada corre con la sesión de quien se conectó: ve solo su tienda y respeta su rol y
 *     permisos (los cambios pasan por la MISMA API del panel, con sus validaciones y registros).
 *   - El equipo DealFlow (admin / superadmin) puede trabajar sobre cualquier tienda con `tienda`
 *     (entra como el dueño, igual que «Entrar a la tienda» del panel, y queda registrado).
 *   - Lo que le llega a un cliente final (mensajes, confirmaciones, despachos, remarketing, correos)
 *     exige `confirmado: true`: el asistente tiene que mostrar qué va a hacer y esperar el «sí».
 *   - Las reglas contra el baneo de WhatsApp siguen valiendo: todo sale por los mismos módulos.
 */
import { db, pj, registrarLog } from './db.js';
import { tokenInterno, COOKIE_SESION, esDuenoDeTienda, type AuthUser } from './auth.js';
import { permisosDe } from './roles.js';
import { VAL_PEDIDO, FECHA_CO, ventasDesde } from './ventas.js';
import { ASIGNADO_EQUIPO } from './pasoHumano.js';

export type TipoHerramienta = 'leer' | 'cambiar' | 'cliente';
export type Alcance = 'tienda' | 'equipo' | 'super';
type Props = Record<string, { type: string; description: string; enum?: string[]; items?: { type: string }; minimum?: number; maximum?: number }>;

export interface CtxHerramienta { user: AuthUser; via: 'mcp' | 'sky' }
interface Sesion { user: AuthUser; storeId: string; tienda: string }
export interface Herramienta {
  nombre: string;
  titulo: string;
  descripcion: string;
  tipo: TipoHerramienta;
  alcance: Alcance;
  props: Props;
  requeridos?: string[];
  /** Solo por orden directa desde el conector de Claude (MCP): SKY no la tiene. */
  soloMcp?: boolean;
  ejecutar: (args: Record<string, unknown>, s: Sesion, ctx: CtxHerramienta) => Promise<unknown>;
}

// ── Utilidades ─────────────────────────────────────────────────────────────────────────────────────
const EQUIPO = ['ADMIN', 'SUPERADMIN'];
const esEquipo = (u: AuthUser) => EQUIPO.includes(u.role);
const txt = (v: unknown) => (v == null ? '' : String(v));
const pesos = (n: unknown) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');
const hoyCO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const diaCO = (offset: number) => new Date(Date.now() - 5 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10);
const horaCO = (utc: unknown) => { const s = txt(utc); if (!s) return ''; const d = new Date(s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z')); return Number.isNaN(d.getTime()) ? s : d.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
const diez = (t: unknown) => txt(t).replace(/\D/g, '').slice(-10);
const TEL10 = (c: string) => `substr(replace(replace(replace(replace(replace(${c},' ',''),'+',''),'-',''),'(',''),')',''), -10)`;
// Valor real del pedido y día en Colombia: la MISMA regla de ventas del panel y la administración.
const VAL = VAL_PEDIDO;
const FECHA_O = FECHA_CO;
/** Chats que el bot pasó al equipo y en los que el último en escribir es el cliente (siguen esperando). */
const ESPERA_EQUIPO = `asignado = '${ASIGNADO_EQUIPO}' AND ult_de = 'cliente' AND ult_at > datetime('now','-7 days')`;
const NIVEL_CALIDAD: Record<string, string> = { GREEN: 'alta', YELLOW: 'media', RED: 'baja' };

class ErrorHerramienta extends Error {}
const fallo = (m: string): never => { throw new ErrorHerramienta(m); };

function exigir(s: Sesion, permiso: string) {
  if (!permisosDe(s.user).includes(permiso as never)) fallo(`Tu usuario no tiene permiso para esto (${permiso.replace('_', ' ')}). Pídeselo al dueño de la tienda en Equipo.`);
}
function exigirDueno(s: Sesion) {
  if (!s.user.imp && !esDuenoDeTienda(s.user)) fallo('Esto solo lo puede hacer el dueño de la tienda.');
}
/** Pide el «sí» antes de algo que le llega a un cliente final. */
function confirmar(args: Record<string, unknown>, queHara: string) {
  if (args.confirmado !== true) {
    return { necesitaConfirmacion: true, queHara, instruccion: 'Muéstrale esto a la persona con tus palabras y pregúntale si lo hace. Solo si dice que sí, vuelve a llamar a la herramienta con los mismos datos y confirmado=true.' };
  }
  return null;
}

/** Resuelve una tienda por id, nombre o correo (para el equipo DealFlow). */
function buscarTienda(q: string): { id: string; nombre: string } {
  const t = q.trim();
  const exacta = db.prepare('SELECT id, nombre FROM stores WHERE id = ?').get(t) as { id: string; nombre: string } | undefined;
  if (exacta) return exacta;
  const filas = db.prepare("SELECT id, nombre FROM stores WHERE lower(nombre) LIKE ? OR lower(correo) LIKE ? ORDER BY created_at DESC LIMIT 6").all(`%${t.toLowerCase()}%`, `%${t.toLowerCase()}%`) as { id: string; nombre: string }[];
  if (!filas.length) fallo(`No encontré ninguna tienda con «${t}».`);
  const igual = filas.filter((f) => f.nombre.toLowerCase() === t.toLowerCase());
  if (igual.length === 1) return igual[0];
  if (filas.length > 1) fallo(`Hay varias tiendas con «${t}»: ${filas.map((f) => `${f.nombre} (id ${f.id})`).join('; ')}. Usa el id.`);
  return filas[0];
}

/**
 * Tiendas activas en las que puede trabajar esta persona: si es DUEÑO, todas las suyas (las de
 * «Mis tiendas» del panel); si es del equipo de una tienda, solo esa.
 */
export function tiendasDe(u: AuthUser): { id: string; nombre: string }[] {
  if (esEquipo(u)) return [];
  const propia = u.storeId ? db.prepare('SELECT id, nombre FROM stores WHERE id = ? AND activa = 1').get(u.storeId) as { id: string; nombre: string } | undefined : undefined;
  if (!esDuenoDeTienda(u)) return propia ? [propia] : [];
  const todas = db.prepare("SELECT id, nombre FROM stores WHERE activa = 1 AND (owner_user_id = ? OR (COALESCE(owner_user_id,'') = '' AND correo = ?)) ORDER BY created_at").all(u.id, u.email) as { id: string; nombre: string }[];
  if (propia && !todas.some((t) => t.id === propia.id)) todas.unshift(propia);
  return todas;
}

/** Sesión con la que corre la herramienta: la propia, otra de sus tiendas si es dueño, o cualquiera si es el equipo DealFlow. */
function sesionPara(ctx: CtxHerramienta, tiendaArg: unknown, alcance: Alcance): Sesion {
  const u = ctx.user;
  if (alcance === 'super' && u.role !== 'SUPERADMIN') fallo('Solo el superadmin de DealFlow puede usar esto.');
  if (alcance === 'equipo' && !esEquipo(u)) fallo('Solo el equipo de DealFlow puede usar esto.');
  if (alcance !== 'tienda') return { user: u, storeId: u.storeId || '', tienda: '' };
  const pedida = txt(tiendaArg).trim();
  if (pedida && esEquipo(u)) {
    const t = buscarTienda(pedida);
    if (t.id === u.storeId) return { user: u, storeId: t.id, tienda: t.nombre };
    const s = db.prepare('SELECT correo, owner_user_id FROM stores WHERE id = ?').get(t.id) as { correo: string; owner_user_id: string | null };
    const dueno = (s.owner_user_id ? db.prepare('SELECT id, email, nombre, role FROM users WHERE id = ?').get(s.owner_user_id) : undefined)
      || db.prepare("SELECT id, email, nombre, role FROM users WHERE email = ? ORDER BY (role = 'VENDEDOR') DESC, rowid LIMIT 1").get(s.correo);
    if (!dueno) fallo('Esa tienda no tiene dueño para entrar.');
    const d = dueno as { id: string; email: string; nombre: string; role: AuthUser['role'] };
    return { user: { id: d.id, email: d.email, nombre: d.nombre, role: d.role, storeId: t.id, imp: u.id }, storeId: t.id, tienda: t.nombre };
  }
  if (pedida && !esEquipo(u)) {
    // Un dueño con varias tiendas (las de «Mis tiendas») trabaja en cualquiera con la misma conexión.
    const mias = tiendasDe(u);
    const q = pedida.toLowerCase();
    const t = mias.find((x) => x.id === pedida || x.nombre.toLowerCase() === q)
      || (mias.filter((x) => x.nombre.toLowerCase().includes(q)).length === 1 ? mias.find((x) => x.nombre.toLowerCase().includes(q)) : undefined);
    if (t) return { user: { ...u, storeId: t.id }, storeId: t.id, tienda: t.nombre };
    if (mias.length > 1) fallo(`No encontré «${pedida}» entre tus tiendas: ${mias.map((x) => x.nombre).join(', ')}.`);
    const otra = db.prepare('SELECT id FROM stores WHERE id = ? OR lower(nombre) = ?').get(pedida, q) as { id: string } | undefined;
    if (otra && otra.id !== u.storeId) fallo('Solo puedes trabajar con tus propias tiendas.');
  }
  if (!u.storeId) fallo('Dime en qué tienda trabajar: pon su nombre o id en «tienda» (puedes buscarla con listar_cuentas).');
  const st = db.prepare('SELECT nombre FROM stores WHERE id = ?').get(u.storeId) as { nombre: string } | undefined;
  return { user: u, storeId: u.storeId!, tienda: st?.nombre || '' };
}

/** Llama a la API del panel con la sesión (mismas validaciones, permisos y registros que el panel). */
async function api(s: Sesion, method: string, ruta: string, body?: unknown): Promise<Record<string, unknown>> {
  const port = process.env.PORT || 3001;
  const r = await fetch(`http://127.0.0.1:${port}/api${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: `${COOKIE_SESION}=${tokenInterno(s.user)}`, 'X-DF-Origen': 'asistente-ia' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const b = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) fallo(txt(b.error) || `La acción falló (error ${r.status}).`);
  return b;
}

// ── Guía de Effi con la transportadora elegida (mismo flujo que el panel con la guía manual) ──
type OpcionEffi = { id: string; nombre: string };
type TranspEffi = OpcionEffi & { effi?: string; servicios: OpcionEffi[]; formasPago: OpcionEffi[] };
const normal = (v: unknown) => txt(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_\s]+/g, ' ').toLowerCase().trim();
/** Kilos que dice el nombre del servicio («Paquete 6 kg»): se usa el más liviano para no pagar flete de más. */
const kgServicio = (n: string) => { const m = normal(n).match(/(\d+(?:[.,]\d+)?)\s*(kg|kgs|kilo|kilos|kilogramos?)\b/); return m ? parseFloat(m[1].replace(',', '.')) : null; };
/** Busca una opción por id o por nombre (exacto o parecido). Si hay varias parecidas o ninguna, falla con la lista. */
function elegirOpcion<T extends OpcionEffi>(lista: T[], pedida: string, que: string, extra: (x: T) => string[] = () => []): T {
  const q = normal(pedida);
  const textos = (x: T) => [x.id, x.nombre, ...extra(x)].map(normal).filter(Boolean);
  const exacta = lista.filter((x) => textos(x).includes(q));
  if (exacta.length === 1) return exacta[0];
  const parecida = lista.filter((x) => textos(x).some((t) => t.includes(q) || (t.length > 3 && q.includes(t))));
  if (parecida.length === 1) return parecida[0];
  const muestra = (parecida.length ? parecida : lista).slice(0, 15).map((x) => x.nombre || x.id).join(' · ');
  return fallo(`${parecida.length ? `Hay varias opciones de ${que} que coinciden con «${pedida}»` : `No encontré «${pedida}» en ${que}`}. Opciones: ${muestra || 'ninguna'}.`);
}
interface PlanGuiaEffi { transportadora: string; servicio: string; formaPagoFlete: string; remitente: string; recordar: boolean; texto: string; medidas: Record<string, number> }
/** Arma la guía de Effi para un pedido con lo que pidió la persona y lo que falte, de la configuración de la tienda. */
async function planGuiaEffi(s: Sesion, o: Record<string, unknown>, a: Record<string, unknown>): Promise<PlanGuiaEffi> {
  const ops = await api(s, 'GET', `/effi-api/opciones-guia?orderId=${encodeURIComponent(txt(o.id))}`) as {
    transportadoras?: TranspEffi[]; remitentes?: (OpcionEffi & { corto?: string; ciudad?: string; alias?: string; direccion?: string })[];
    defaults?: Record<string, unknown>; sugerido?: { remitente?: string; nombre?: string; motivo?: string; pendiente?: boolean } | null };
  const ts = ops.transportadoras || []; const def = ops.defaults || {};
  if (!ts.length) fallo('Effi no devolvió transportadoras para esta cuenta. Revisa la conexión en Integraciones → Effi.');
  if (!txt(a.transportadora) && !txt(def.transportadora)) fallo(`Dime con qué transportadora despachar (cotiza con cotizar_envio para ver precios): ${ts.map((x) => x.nombre).join(' · ')}.`);
  const t =elegirOpcion(ts, txt(a.transportadora) || txt(def.transportadora), 'las transportadoras de Effi', (x) => [txt(x.effi)]);
  // Servicio: el pedido; si no, el más liviano; si no, el de la configuración o el único.
  let servicio = '';
  if (t.servicios.length) {
    if (a.servicio) servicio = elegirOpcion(t.servicios, txt(a.servicio), `los servicios de ${t.nombre}`).id;
    else {
      const conKg = t.servicios.map((v) => ({ v, kg: kgServicio(v.nombre) })).filter((x) => x.kg != null).sort((x, y) => x.kg! - y.kg!);
      servicio = conKg[0]?.v.id || (t.servicios.some((v) => v.id === txt(def.servicio)) ? txt(def.servicio) : t.servicios.length === 1 ? t.servicios[0].id : '');
      if (!servicio) fallo(`Dime qué servicio de ${t.nombre} usar: ${t.servicios.map((v) => v.nombre).join(' · ')}.`);
    }
  } else servicio = txt(a.servicio) || txt(def.servicio);
  let formaPagoFlete = '';
  if (t.formasPago.length) {
    if (a.forma_pago_flete) formaPagoFlete = elegirOpcion(t.formasPago, txt(a.forma_pago_flete), `las formas de pago del flete de ${t.nombre}`).id;
    else {
      formaPagoFlete = t.formasPago.some((v) => v.id === txt(def.formaPagoFlete)) ? txt(def.formaPagoFlete) : t.formasPago.length === 1 ? t.formasPago[0].id : '';
      if (!formaPagoFlete) fallo(`Dime cómo se paga el flete con ${t.nombre}: ${t.formasPago.map((v) => v.nombre).join(' · ')}.`);
    }
  } else formaPagoFlete = txt(a.forma_pago_flete) || txt(def.formaPagoFlete);
  if (!servicio || !formaPagoFlete) fallo(`Falta el servicio o la forma de pago del flete de ${t.nombre}. Ponlos en Integraciones → Effi → Guía de transporte o dímelos.`);
  // Remitente (bodega desde donde sale): el pedido; si no, el que le toca (bodega del proveedor); si no hay más, el único.
  const rems = ops.remitentes || [];
  let remitente = ''; let recordar = false; let porque = '';
  if (a.remitente) remitente = elegirOpcion(rems, txt(a.remitente), 'las bodegas (remitentes) de Effi', (x) => [txt(x.corto), txt(x.ciudad), txt(x.alias)]).id;
  else if (ops.sugerido?.remitente) { remitente = ops.sugerido.remitente; recordar = !!ops.sugerido.pendiente; porque = ops.sugerido.motivo || ''; }
  else if (rems.length === 1) remitente = rems[0].id;
  else fallo(`Dime desde qué bodega sale el pedido (remitente): ${rems.slice(0, 12).map((x) => `${x.nombre}${x.ciudad ? ` (${x.ciudad})` : ''} · código ${x.id}`).join(' — ') || 'no hay remitentes en Effi'}.`);
  const rem = rems.find((x) => x.id === remitente);
  const nom = (l: OpcionEffi[], id: string) => l.find((x) => x.id === id)?.nombre || id;
  // Precio aproximado según el cotizador (si no responde, se despacha igual).
  let precio = '';
  try {
    const c = await api(s, 'GET', `/orders/${encodeURIComponent(txt(o.id))}/effi/cotizar?remitente=${encodeURIComponent(remitente)}`) as { opciones?: { id: string; nombre: string; flete: number; dias: number | null; llega: boolean | null }[] };
    const op = (c.opciones || []).find((x) => x.id === t.id || normal(x.nombre) === normal(t.nombre) || normal(x.nombre).includes(normal(t.nombre)));
    if (op) precio = `${op.flete ? ` Flete aprox. ${pesos(op.flete)}` : ''}${op.dias ? `, llega en unos ${op.dias} día(s)` : ''}${op.llega === false ? '. OJO: según los envíos anteriores esta transportadora NO llega a esa ciudad' : ''}.`;
  } catch { /* sin cotización */ }
  const n = (v: unknown, d: number) => (Number(v) > 0 ? Number(v) : d);
  return {
    transportadora: t.id, servicio, formaPagoFlete, remitente, recordar,
    medidas: { peso: n(a.peso_kg, n(def.peso, 1)), volumen: n(def.volumen, 1), alto: n(def.alto, 10), ancho: n(def.ancho, 10), largo: n(def.largo, 10) },
    texto: `con ${t.nombre} (servicio ${nom(t.servicios, servicio)}, flete ${nom(t.formasPago, formaPagoFlete)}), saliendo de la bodega ${rem?.nombre || `#${remitente}`}${rem?.ciudad ? ` en ${rem.ciudad}` : ''}${porque ? ` (${porque})` : ''}.${precio}`,
  };
}

/** Pedido por «DF-123», «123» o su id interno, dentro de la tienda. */
function pedidoDe(s: Sesion, ref: unknown): Record<string, unknown> {
  const r = txt(ref).trim();
  const num = r.match(/^(?:DF-?)?(\d{1,9})$/i)?.[1];
  const o = (num
    ? db.prepare('SELECT * FROM orders WHERE store_id = ? AND numero = ?').get(s.storeId, Number(num))
    : db.prepare('SELECT * FROM orders WHERE store_id = ? AND id = ?').get(s.storeId, r)) as Record<string, unknown> | undefined;
  if (!o) fallo(`No encontré el pedido «${r}» en esta tienda.`);
  return o!;
}
/**
 * Aviso de cliente que devuelve seguido (pago contra entrega: cada devolución le cuesta el flete a la
 * tienda). Mira sus otros pedidos en la tienda por celular. Avisa con 2 o más devoluciones, o si
 * devolvió al menos tantos como recibió. Devuelve '' si no hay nada que avisar.
 */
function alertaDevoluciones(storeId: string, tel: unknown, excluirId?: unknown): string {
  const t = diez(tel);
  if (t.length !== 10) return '';
  const h = db.prepare(`SELECT SUM(estado = 'Devuelto') dev, SUM(estado = 'Entregado') ent FROM orders WHERE store_id = ? AND ${TEL10('tel')} = ? AND id != ?`).get(storeId, t, txt(excluirId)) as { dev: number | null; ent: number | null };
  const dev = h.dev || 0, ent = h.ent || 0;
  if (dev < 1 || (dev < 2 && ent > dev)) return '';
  return `OJO: este cliente ya devolvió ${dev} pedido(s) y recibió ${ent}. Antes de seguir, considera llamarlo para confirmar que sí lo va a recibir, o pedirle que pague el envío por adelantado.`;
}
const conAlerta = (m: string) => (m ? ' ' + m : '');
/** Chat por id, celular o nombre. */
function chatDe(s: Sesion, ref: unknown): Record<string, unknown> {
  const r = txt(ref).trim();
  let l = db.prepare('SELECT * FROM leads WHERE store_id = ? AND id = ?').get(s.storeId, r) as Record<string, unknown> | undefined;
  if (!l && diez(r).length >= 7) l = db.prepare(`SELECT * FROM leads WHERE store_id = ? AND ${TEL10('tel')} = ? ORDER BY ult_at DESC LIMIT 1`).get(s.storeId, diez(r)) as Record<string, unknown> | undefined;
  if (!l && r) {
    const filas = db.prepare('SELECT * FROM leads WHERE store_id = ? AND lower(nombre) LIKE ? ORDER BY ult_at DESC LIMIT 5').all(s.storeId, `%${r.toLowerCase()}%`) as Record<string, unknown>[];
    if (filas.length > 1) fallo(`Hay varios chats con «${r}»: ${filas.map((f) => `${f.nombre} (${f.tel}, id ${f.id})`).join('; ')}. Usa el id o el celular.`);
    l = filas[0];
  }
  if (!l) fallo(`No encontré el chat «${r}».`);
  return l!;
}
function productoDe(s: Sesion, ref: unknown): Record<string, unknown> {
  const r = txt(ref).trim();
  let p = db.prepare('SELECT * FROM products WHERE store_id = ? AND id = ?').get(s.storeId, r) as Record<string, unknown> | undefined;
  if (!p) {
    const filas = db.prepare('SELECT * FROM products WHERE store_id = ? AND lower(nombre) LIKE ? LIMIT 6').all(s.storeId, `%${r.toLowerCase()}%`) as Record<string, unknown>[];
    const igual = filas.filter((f) => txt(f.nombre).toLowerCase() === r.toLowerCase());
    if (igual.length === 1) p = igual[0];
    else if (filas.length > 1) fallo(`Hay varios productos con «${r}»: ${filas.map((f) => `${f.nombre} (id ${f.id})`).join('; ')}. Usa el id.`);
    else p = filas[0];
  }
  if (!p) fallo(`No encontré el producto «${r}».`);
  return p!;
}
const itemsDe = (orderId: unknown) => db.prepare('SELECT qty, nombre, precio FROM order_items WHERE order_id = ?').all(txt(orderId)) as { qty: number; nombre: string; precio: number }[];
const resumenPedido = (o: Record<string, unknown>) => ({
  pedido: 'DF-' + o.numero, fecha: horaCO(o.created_at), estado: o.estado, confirmacion: o.confirmacion || '', cliente: o.cliente, celular: o.tel,
  ciudad: o.ciudad, departamento: o.departamento, total: pesos(o.total), guia: o.guia || '', transportadora: o.transportadora || '', despacho: o.despacho_proveedor || '',
  productos: itemsDe(o.id).map((i) => `${i.qty}× ${i.nombre}`).join(', '),
});
const rango = (args: Record<string, unknown>) => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const p = txt(args.periodo);
  let desde = txt(args.desde), hasta = txt(args.hasta);
  if (!re.test(desde)) desde = p === 'ayer' ? diaCO(1) : p === 'semana' ? diaCO(6) : p === 'mes' ? hoyCO().slice(0, 8) + '01' : p === '30dias' ? diaCO(29) : hoyCO();
  if (!re.test(hasta)) hasta = p === 'ayer' ? diaCO(1) : hoyCO();
  return desde > hasta ? { desde: hasta, hasta: desde } : { desde, hasta };
};
const P_TIENDA = { tienda: { type: 'string', description: 'En qué tienda trabajar (nombre o id). Solo hace falta si la persona tiene varias tiendas en DealFlow (las lista resumen_tienda en «tusTiendas») o si es el equipo DealFlow. Si no, déjalo vacío: se usa su tienda.' } };
const P_PERIODO = {
  periodo: { type: 'string', enum: ['hoy', 'ayer', 'semana', 'mes', '30dias'], description: 'Periodo rápido (hora de Colombia). Por defecto: hoy.' },
  desde: { type: 'string', description: 'Fecha inicial AAAA-MM-DD (opcional, reemplaza el periodo).' },
  hasta: { type: 'string', description: 'Fecha final AAAA-MM-DD (opcional).' },
};
const P_CONFIRMADO = { confirmado: { type: 'boolean', description: 'true solo después de que la persona dijo que sí. La primera vez déjalo vacío: te digo qué se va a hacer para que lo confirme.' } };

// ── Cuidado del número de WhatsApp (anti-baneo) ──────────────────────────────────────────────────
// Una IA puede hacer en segundos lo que una persona hace en una hora. Para que eso no se vea como
// spam ante Meta, todo lo que le llega a un cliente por WhatsApp desde Claude o SKY pasa por aquí,
// ADEMÁS de las reglas de siempre (las de cada módulo: avisos de pedido, remarketing, etc.).
/** Herramientas que le escriben al cliente por WhatsApp. */
const TOCAN_WHATSAPP = new Set(['responder_chat', 'enviar_plantilla', 'enviar_archivo_chat', 'poner_guia_a_mano', 'reenviar_guia', 'comentarios', 'cambiar_estado_pedido', 'confirmar_pedido', 'crear_pedido', 'despachar_pedido', 'crear_pedido_del_resumen', 'avisar_novedad', 'resolver_novedad']);
/** Máximo de acciones de la IA que le escriben a clientes, por tienda y por hora. */
const CUPO_HORA_WHATSAPP = 30;
/** Espera mínima entre una y otra, por tienda (como lo haría una persona). */
const ESPACIO_MS = 8_000;
const colaWhatsApp = new Map<string, Promise<unknown>>();
const ultimoWhatsApp = new Map<string, number>();
/** Pone la acción en la fila de la tienda: una a la vez y con espacio entre ellas. */
function enFilaWhatsApp<T>(storeId: string, fn: () => Promise<T>): Promise<T> {
  const antes = colaWhatsApp.get(storeId) || Promise.resolve();
  const turno = antes.catch(() => {}).then(async () => {
    const falta = (ultimoWhatsApp.get(storeId) || 0) + ESPACIO_MS - Date.now();
    if (falta > 0) await new Promise((r) => setTimeout(r, falta));
    try { return await fn(); } finally { ultimoWhatsApp.set(storeId, Date.now()); }
  });
  colaWhatsApp.set(storeId, turno);
  return turno;
}
function revisarCupoWhatsApp(storeId: string) {
  const n = (db.prepare(`SELECT COUNT(*) n FROM ia_acciones WHERE store_id = ? AND ok = 1 AND created_at > datetime('now','-1 hour') AND herramienta IN (${[...TOCAN_WHATSAPP].map(() => '?').join(',')})`).get(storeId, ...TOCAN_WHATSAPP) as { n: number }).n;
  if (n >= CUPO_HORA_WHATSAPP) fallo(`Para cuidar tu número de WhatsApp, la IA puede hacer como máximo ${CUPO_HORA_WHATSAPP} acciones por hora que le escriban a clientes, y ya van ${n}. Espera un rato o hazlo desde el panel.`);
}
const esDeNoche = () => { const h = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota', hour: 'numeric', hour12: false })) % 24; return h >= 21 || h < 7; };
/** Texto comparable para detectar el mismo mensaje a muchos (sin saludo ni nombre). */
// Se comparan sus \u00faltimas 6 palabras: el saludo y el nombre del cliente suelen ir al principio.
const firmaTexto = (t: string) => {
  const w = txt(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(Boolean);
  return (w.length >= 7 ? w.slice(-6) : w).join(' ');
};

// ── Descargas desde internet (links de proveedores y fotos) ──────────────────────────────────────
// Solo direcciones públicas: nunca la red interna del servidor (se revisa cada salto de redirección).
async function direccionPublica(u: URL): Promise<boolean> {
  if (!/^https?:$/.test(u.protocol)) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  const { lookup } = await import('node:dns/promises');
  let ips: { address: string }[] = [];
  try { ips = await lookup(host, { all: true }); } catch { return false; }
  return ips.length > 0 && ips.every(({ address: ip }) => {
    if (ip.includes(':')) { const v = ip.toLowerCase(); return !(v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:')); }
    const [a, b] = ip.split('.').map(Number);
    return !(a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  });
}
async function bajar(url: string, maxBytes: number): Promise<{ buffer: Buffer; tipo: string; final: string }> {
  let actual = url;
  for (let salto = 0; salto < 4; salto++) {
    let u: URL;
    try { u = new URL(actual); } catch { fallo('Ese enlace no es válido.'); }
    if (!(await direccionPublica(u!))) fallo('Ese enlace no se puede abrir (no es una página pública).');
    const r = await fetch(u!, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DealFlowBot/1.0)', Accept: 'text/html,image/*,*/*' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { actual = new URL(r.headers.get('location')!, u!).toString(); continue; }
    if (!r.ok) fallo(`La página respondió con error ${r.status}.`);
    const largo = Number(r.headers.get('content-length') || 0);
    if (largo > maxBytes) fallo('El archivo es demasiado pesado.');
    const buffer = Buffer.from(await r.arrayBuffer());
    if (buffer.length > maxBytes) fallo('El archivo es demasiado pesado.');
    return { buffer, tipo: String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), final: u!.toString() };
  }
  fallo('El enlace redirige demasiadas veces.');
  throw new Error('inalcanzable');
}
const meta = (html: string, prop: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, 'i'))?.[1] || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, 'i'))?.[1] || '';
const desHtml = (t: string) => t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function landingDe(s: Sesion, ref: unknown): { id: string; nombre: string } {
  const r = txt(ref).trim();
  const l = (db.prepare('SELECT id, nombre FROM landings WHERE store_id = ? AND (id = ? OR slug = ?)').get(s.storeId, r, r)
    || db.prepare('SELECT id, nombre FROM landings WHERE store_id = ? AND lower(nombre) LIKE ? ORDER BY updated_at DESC LIMIT 1').get(s.storeId, `%${r.toLowerCase()}%`)) as { id: string; nombre: string } | undefined;
  if (!l) fallo(`No encontré la landing «${r}».`);
  return l!;
}
/** Campos de una landing que el asistente puede escribir o cambiar. */
const PROPS_LANDING: Props = {
  nombre: { type: 'string', description: 'Título del producto en la página.' },
  direccion: { type: 'string', description: 'Final de la dirección web (ej. «camisa-lino»).' },
  destacado: { type: 'string', description: 'Frase gancho bajo el título (ej. «La camisa fresca para el calor»).' },
  descripcion: { type: 'string', description: 'Descripción de venta (párrafos cortos).' },
  beneficios: { type: 'array', items: { type: 'string' }, description: 'Beneficios en viñetas (3 a 6, cortos).' },
  anuncios: { type: 'array', items: { type: 'string' }, description: 'Frases de la barra que se mueve arriba (ej. «ENVÍO GRATIS», «PAGO CONTRA ENTREGA»).' },
  precio: { type: 'number', description: 'Precio de 1 unidad.' },
  precio_antes: { type: 'number', description: 'Precio normal tachado (opcional).' },
  ofertas: { type: 'array', items: { type: 'object' }, description: 'Ofertas por cantidad: [{cantidad, precio, precioAntes?, titulo?, subtitulo?, insignia?}] (ej. 2 unidades a $99.900 con insignia «MÁS VENDIDO»).' },
  boton: { type: 'string', description: 'Texto del botón de compra.' },
  titulo_formulario: { type: 'string', description: 'Título del formulario de pedido.' },
  gracias: { type: 'string', description: 'Mensaje de la página de gracias.' },
  color_principal: { type: 'string', description: 'Color principal en hex (#111827).' },
  color_boton: { type: 'string', description: 'Color del botón en hex.' },
  seo_titulo: { type: 'string', description: 'Título para Google y al compartir.' },
  seo_descripcion: { type: 'string', description: 'Descripción para Google y al compartir.' },
};
function aplicarLanding(d: Record<string, unknown>, a: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...d };
  const mapa: [string, string][] = [['nombre', 'nombre'], ['destacado', 'destacado'], ['descripcion', 'descripcion'], ['boton', 'boton'], ['titulo_formulario', 'tituloForm'], ['gracias', 'gracias'], ['color_principal', 'colorPrincipal'], ['color_boton', 'colorBoton'], ['seo_titulo', 'seoTitulo'], ['seo_descripcion', 'seoDescripcion']];
  for (const [k, campo] of mapa) if (a[k] !== undefined && a[k] !== '') o[campo] = txt(a[k]);
  if (Array.isArray(a.beneficios)) o.beneficios = (a.beneficios as unknown[]).map(txt).filter(Boolean).slice(0, 10);
  if (Array.isArray(a.anuncios)) o.anuncios = (a.anuncios as unknown[]).map(txt).filter(Boolean).slice(0, 8);
  if (a.precio !== undefined) o.precio = Math.max(0, Math.round(Number(a.precio) || 0));
  if (a.precio_antes !== undefined) o.precioAntes = Math.max(0, Math.round(Number(a.precio_antes) || 0));
  if (Array.isArray(a.ofertas)) {
    o.bundles = (a.ofertas as Record<string, unknown>[]).slice(0, 6).map((b) => {
      const c = Math.max(1, Math.round(Number(b.cantidad) || 1));
      return { cantidad: c, titulo: txt(b.titulo) || `${c} ${c === 1 ? 'unidad' : 'unidades'}`, subtitulo: txt(b.subtitulo), precio: Math.max(0, Math.round(Number(b.precio) || 0)), precioAntes: Math.max(0, Math.round(Number(b.precioAntes ?? b.precio_antes) || 0)), insignia: txt(b.insignia), imagen: txt(b.imagen) };
    });
  }
  return o;
}

// ── Catálogo ───────────────────────────────────────────────────────────────────────────────────────
export const HERRAMIENTAS: Herramienta[] = [
  // ─── Resumen y reportes ───
  {
    nombre: 'resumen_tienda', titulo: 'Resumen de la tienda', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Foto rápida de la tienda: ventas y pedidos de hoy, la semana y el mes; pedidos por despachar, con novedad o sin confirmar; chats esperando respuesta; calidad del número de WhatsApp; días de plan y créditos. Úsala para «¿cómo voy?», «resumen del día» o antes de un reporte.',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) {
      exigir(s, 'estadisticas');
      const tot = (desde: string) => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(${VAL}),0) t FROM orders o WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} >= ?`).get(s.storeId, desde) as { n: number; t: number };
      const hoy = tot(hoyCO()), semana = tot(diaCO(6)), mes = tot(hoyCO().slice(0, 8) + '01');
      const porEstado = db.prepare("SELECT estado, COUNT(*) n FROM orders WHERE store_id = ? AND created_at > datetime('now','-60 days') GROUP BY estado ORDER BY n DESC").all(s.storeId) as { estado: string; n: number }[];
      const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(s.storeId, ...p) as { n: number }).n;
      const st = db.prepare('SELECT plan, plan_vence, creditos FROM stores WHERE id = ?').get(s.storeId) as { plan: string; plan_vence: string | null; creditos: number };
      let calidad: unknown = null;
      try {
        const c = (await import('./calidad.js')).resumenCalidad(s.storeId);
        calidad = { calidad: NIVEL_CALIDAD[c.calidadMeta] || 'sin dato de Meta todavía', actualizada: c.calidadAt ? horaCO(c.calidadAt) : '', recordatoriosYRemarketingPausados: c.freno };
      } catch { /* sin datos */ }
      return {
        tienda: s.tienda,
        ...((): { tusTiendas?: string[] } => { const t = tiendasDe(s.user); return t.length > 1 ? { tusTiendas: t.map((x) => x.nombre) } : {}; })(),
        ventas: { hoy: { pedidos: hoy.n, valor: pesos(hoy.t) }, ultimos7dias: { pedidos: semana.n, valor: pesos(semana.t) }, esteMes: { pedidos: mes.n, valor: pesos(mes.t) } },
        porDespachar: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Confirmado' AND COALESCE(guia,'') = ''"),
        sinConfirmar: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Nuevo' AND created_at > datetime('now','-7 days')"),
        conNovedad: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Novedad'"),
        enOficina: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'En oficina'"),
        chatsEsperandoRespuesta: n("SELECT COUNT(*) n FROM leads WHERE store_id = ? AND ult_de = 'cliente' AND ult_at > datetime('now','-1 day')"),
        chatsEsperandoAlEquipo: n(`SELECT COUNT(*) n FROM leads WHERE store_id = ? AND ${ESPERA_EQUIPO}`),
        pedidosUltimos60DiasPorEstado: Object.fromEntries(porEstado.map((e) => [e.estado, e.n])),
        whatsapp: calidad,
        plan: { nombre: st?.plan || '', vence: st?.plan_vence || '', creditos: st?.creditos || 0 },
      };
    },
  },
  {
    nombre: 'estadisticas', titulo: 'Estadísticas de ventas', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Ventas, pedidos, chats y conversión en un periodo, con ventas por día, por canal, por anuncio y por producto. Para reportes, comparar periodos o ver qué se vende.',
    props: { ...P_TIENDA, ...P_PERIODO },
    async ejecutar(a, s) {
      exigir(s, 'estadisticas');
      const { desde, hasta } = rango(a);
      const q = (sql: string) => db.prepare(sql);
      const base = `FROM orders o WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} BETWEEN ? AND ?`;
      const tot = q(`SELECT COUNT(*) n, COALESCE(SUM(${VAL}),0) t ${base}`).get(s.storeId, desde, hasta) as { n: number; t: number };
      const chats = (q("SELECT COUNT(*) n FROM leads WHERE store_id = ? AND date(created_at,'-5 hours') BETWEEN ? AND ?").get(s.storeId, desde, hasta) as { n: number }).n;
      const porDia = q(`SELECT ${FECHA_O} dia, COUNT(*) n, COALESCE(SUM(${VAL}),0) t ${base} GROUP BY dia ORDER BY dia`).all(s.storeId, desde, hasta) as { dia: string; n: number; t: number }[];
      const porCanal = q(`SELECT COALESCE(NULLIF(o.origen,''),'whatsapp') canal, COUNT(*) n, COALESCE(SUM(${VAL}),0) t ${base} GROUP BY canal ORDER BY t DESC`).all(s.storeId, desde, hasta) as { canal: string; n: number; t: number }[];
      const porProducto = q(`SELECT trim(CASE WHEN instr(i.nombre,'(') > 0 THEN substr(i.nombre,1,instr(i.nombre,'(')-1) ELSE i.nombre END) prod, SUM(i.qty) u, COUNT(DISTINCT o.id) n
        FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} BETWEEN ? AND ? GROUP BY prod ORDER BY u DESC LIMIT 15`).all(s.storeId, desde, hasta) as { prod: string; u: number; n: number }[];
      const devueltos = (q(`SELECT COUNT(*) n FROM orders o WHERE o.store_id = ? AND o.estado = 'Devuelto' AND ${FECHA_O} BETWEEN ? AND ?`).get(s.storeId, desde, hasta) as { n: number }).n;
      const entregados = (q(`SELECT COUNT(*) n FROM orders o WHERE o.store_id = ? AND o.estado = 'Entregado' AND ${FECHA_O} BETWEEN ? AND ?`).get(s.storeId, desde, hasta) as { n: number }).n;
      let anuncios: unknown = null;
      try { const st = await api(s, 'GET', `/stats?desde=${desde}&hasta=${hasta}`); anuncios = Array.isArray(st.anuncios) ? (st.anuncios as Record<string, unknown>[]).slice(0, 10).map((x) => ({ anuncio: x.titulo || x.nombre || x.adId || x.ad_id, chats: x.chats, ventas: x.ventas, valor: x.valor != null ? pesos(x.valor) : undefined })) : null; } catch { /* sin anuncios */ }
      return {
        desde, hasta, pedidos: tot.n, ventas: pesos(tot.t), ticketPromedio: pesos(tot.n ? tot.t / tot.n : 0), chatsNuevos: chats,
        conversion: chats ? `${Math.round((tot.n / chats) * 1000) / 10}%` : 'sin chats',
        entregados, devueltos,
        porDia: porDia.map((d) => ({ dia: d.dia, pedidos: d.n, ventas: pesos(d.t) })),
        porCanal: porCanal.map((c) => ({ canal: c.canal, pedidos: c.n, ventas: pesos(c.t) })),
        productosMasVendidos: porProducto.map((p) => ({ producto: p.prod, unidades: p.u, pedidos: p.n })),
        anuncios,
      };
    },
  },
  {
    nombre: 'consumo_ia', titulo: 'Gasto de IA de la tienda', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Cuánto ha gastado la IA de la tienda (con su propia clave) en los últimos días y en qué (respuestas, seguimientos, etc.).',
    props: { ...P_TIENDA, dias: { type: 'number', description: 'Días hacia atrás (1 a 60). Por defecto 14.' } },
    async ejecutar(a, s) {
      exigir(s, 'estadisticas');
      const { resumenConsumo } = await import('./consumoIA.js');
      return resumenConsumo(s.storeId, Math.min(60, Math.max(1, Number(a.dias) || 14)));
    },
  },
  {
    nombre: 'calidad_whatsapp', titulo: 'Calidad del número de WhatsApp', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Calidad del número según Meta, mensajes proactivos enviados por tipo, clientes que pidieron no ser contactados y si los recordatorios/remarketing están pausados por calidad.',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) { const { resumenCalidad } = await import('./calidad.js'); return resumenCalidad(s.storeId); },
  },
  {
    nombre: 'devoluciones', titulo: 'Análisis de devoluciones', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Dónde se devuelven los pedidos: porcentaje de devolución por ciudad, por producto y por transportadora, y los clientes que más devuelven. Para decidir a qué ciudades no venderle contra entrega, qué producto revisar o con qué transportadora no enviar.',
    props: { ...P_TIENDA, dias: { type: 'number', description: 'Días hacia atrás según la fecha del pedido (14 a 180). Por defecto 60.' } },
    async ejecutar(a, s) {
      exigir(s, 'estadisticas');
      const dias = Math.min(180, Math.max(14, Number(a.dias) || 60));
      const desde = diaCO(dias);
      // Solo pedidos que ya terminaron (entregados o devueltos): los que van en camino aún no dicen nada.
      const fin = `o.store_id = ? AND o.estado IN ('Entregado','Devuelto') AND ${FECHA_O} >= ?`;
      const MIN = 3; // grupos con menos pedidos terminados no se listan (un caso suelto no es tendencia)
      const pct = (d: number, t: number) => `${Math.round((d / t) * 1000) / 10}%`;
      type Fila = { k: string; t: number; d: number };
      const fmt = (filas: Fila[], clave: string) => filas
        .filter((f) => f.t >= MIN && f.d > 0)
        .sort((x, y) => y.d / y.t - x.d / x.t || y.d - x.d)
        .slice(0, 12)
        .map((f) => ({ [clave]: f.k || '(sin dato)', terminados: f.t, devueltos: f.d, devolucion: pct(f.d, f.t) }));
      const tot = db.prepare(`SELECT COUNT(*) t, COALESCE(SUM(o.estado = 'Devuelto'),0) d, COALESCE(SUM(CASE WHEN o.estado = 'Devuelto' THEN o.envio ELSE 0 END),0) flete FROM orders o WHERE ${fin}`).get(s.storeId, desde) as { t: number; d: number; flete: number };
      if (!tot.t) return { dias, aviso: `No hay pedidos entregados ni devueltos en los últimos ${dias} días.` };
      const porCiudad = db.prepare(`SELECT trim(o.ciudad) k, COUNT(*) t, SUM(o.estado = 'Devuelto') d FROM orders o WHERE ${fin} GROUP BY lower(trim(o.ciudad))`).all(s.storeId, desde) as Fila[];
      const porTransp = db.prepare(`SELECT trim(COALESCE(o.transportadora,'')) k, COUNT(*) t, SUM(o.estado = 'Devuelto') d FROM orders o WHERE ${fin} GROUP BY lower(trim(COALESCE(o.transportadora,'')))`).all(s.storeId, desde) as Fila[];
      const porProd = db.prepare(`SELECT trim(CASE WHEN instr(i.nombre,'(') > 0 THEN substr(i.nombre,1,instr(i.nombre,'(')-1) ELSE i.nombre END) k, COUNT(DISTINCT o.id) t, COUNT(DISTINCT CASE WHEN o.estado = 'Devuelto' THEN o.id END) d
        FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${fin} GROUP BY k`).all(s.storeId, desde) as Fila[];
      const clientes = db.prepare(`SELECT MAX(o.cliente) nombre, ${TEL10('o.tel')} cel, SUM(o.estado = 'Devuelto') d, SUM(o.estado = 'Entregado') e FROM orders o
        WHERE o.store_id = ? AND o.estado IN ('Entregado','Devuelto') AND length(${TEL10('o.tel')}) = 10 GROUP BY cel HAVING d >= 2 ORDER BY d DESC, e ASC LIMIT 10`).all(s.storeId) as { nombre: string; cel: string; d: number; e: number }[];
      return {
        dias, desde,
        total: { terminados: tot.t, devueltos: tot.d, devolucion: pct(tot.d, tot.t), fletePerdidoAprox: tot.flete ? pesos(tot.flete) : undefined },
        nota: `Se cuentan solo pedidos que ya llegaron o se devolvieron. Ciudades, productos y transportadoras con menos de ${MIN} pedidos terminados no se listan.`,
        porCiudad: fmt(porCiudad, 'ciudad'),
        porProducto: fmt(porProd, 'producto'),
        porTransportadora: fmt(porTransp, 'transportadora'),
        clientesQueMasDevuelven: clientes.map((c) => ({ cliente: c.nombre, celular: c.cel, devueltos: c.d, recibidos: c.e })),
      };
    },
  },

  // ─── Pedidos ───
  {
    nombre: 'buscar_pedidos', titulo: 'Buscar pedidos', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Busca pedidos por cliente, celular, número (DF-123), ciudad, producto o guía, y/o por estado y fechas. Devuelve lo principal de cada uno.',
    props: {
      ...P_TIENDA,
      texto: { type: 'string', description: 'Lo que se busca: nombre, celular, DF-123, ciudad, producto o guía (opcional).' },
      estado: { type: 'string', enum: ['Nuevo', 'Confirmado', 'Guía generada', 'En tránsito', 'En reparto', 'En oficina', 'Novedad', 'Entregado', 'Devuelto', 'Cancelado', 'por_despachar'], description: 'Filtrar por estado. «por_despachar» = confirmados sin guía.' },
      ...P_PERIODO,
      limite: { type: 'number', description: 'Máximo de pedidos (1 a 50). Por defecto 15.' },
    },
    async ejecutar(a, s) {
      exigir(s, 'pedidos');
      const w: string[] = ['o.store_id = ?']; const p: unknown[] = [s.storeId];
      const t = txt(a.texto).trim();
      if (t) {
        const num = t.match(/^(?:DF-?)?(\d{1,7})$/i)?.[1];
        const d = t.replace(/\D/g, '');
        const conds = ['lower(o.cliente) LIKE ?', 'lower(o.ciudad) LIKE ?', "lower(COALESCE(o.guia,'')) LIKE ?", 'EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND lower(i.nombre) LIKE ?)'];
        const lk = `%${t.toLowerCase()}%`; p.push(lk, lk, lk, lk);
        if (num) { conds.push('o.numero = ?'); p.push(Number(num)); }
        if (d.length >= 7) { conds.push(`${TEL10('o.tel')} = ?`); p.push(d.slice(-10)); }
        w.push(`(${conds.join(' OR ')})`);
      }
      if (a.estado === 'por_despachar') w.push("o.estado = 'Confirmado' AND COALESCE(o.guia,'') = ''");
      else if (a.estado) { w.push('o.estado = ?'); p.push(txt(a.estado)); }
      if (a.periodo || a.desde || a.hasta) { const r = rango(a); w.push(`${FECHA_O} BETWEEN ? AND ?`); p.push(r.desde, r.hasta); }
      const lim = Math.min(50, Math.max(1, Number(a.limite) || 15));
      const filas = db.prepare(`SELECT o.* FROM orders o WHERE ${w.join(' AND ')} ORDER BY o.numero DESC LIMIT ${lim}`).all(...p) as Record<string, unknown>[];
      const total = (db.prepare(`SELECT COUNT(*) n FROM orders o WHERE ${w.join(' AND ')}`).get(...p) as { n: number }).n;
      return { encontrados: total, mostrando: filas.length, pedidos: filas.map(resumenPedido) };
    },
  },
  {
    nombre: 'ver_pedido', titulo: 'Ver un pedido', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Todo sobre un pedido: cliente, dirección, productos con precio, total, estado, guía, novedad, historial de devoluciones del cliente y su línea de tiempo (qué pasó y cuándo).',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123 o 123).' } }, requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos');
      const o = pedidoDe(s, a.pedido);
      const eventos = db.prepare('SELECT created_at, nivel, titulo, detalle FROM order_eventos WHERE order_id = ? ORDER BY id DESC LIMIT 25').all(o.id) as Record<string, unknown>[];
      const nov = db.prepare('SELECT estado_txt, aclaracion, transportadora, est FROM novedades WHERE order_id = ? ORDER BY rowid DESC LIMIT 1').get(o.id) as Record<string, unknown> | undefined;
      const historial = diez(o.tel).length === 10 ? db.prepare(`SELECT estado, COUNT(*) n FROM orders WHERE store_id = ? AND ${TEL10('tel')} = ? AND id != ? GROUP BY estado`).all(s.storeId, diez(o.tel), o.id) as { estado: string; n: number }[] : [];
      return {
        ...resumenPedido(o), direccion: o.direccion, nota: o.nota || '', envio: pesos(o.envio), origen: o.origen || '',
        items: itemsDe(o.id).map((i) => ({ cantidad: i.qty, producto: i.nombre, precioUnidad: pesos(i.precio) })),
        novedad: nov ? { detalle: nov.estado_txt, aclaracion: nov.aclaracion, transportadora: nov.transportadora } : null,
        otrosPedidosDelCliente: Object.fromEntries(historial.map((h) => [h.estado, h.n])),
        alertaDevoluciones: alertaDevoluciones(s.storeId, o.tel, o.id) || undefined,
        lineaDeTiempo: eventos.reverse().map((e) => `${horaCO(e.created_at)} · ${e.titulo}${e.detalle ? ' — ' + txt(e.detalle).slice(0, 200) : ''}`),
      };
    },
  },
  {
    nombre: 'rastrear_guia', titulo: 'Rastrear la guía de un pedido', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Consulta en la transportadora en qué va el envío del pedido (paso a paso).',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' } }, requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos');
      const o = pedidoDe(s, a.pedido);
      if (!o.guia) return { pedido: 'DF-' + o.numero, aviso: 'Este pedido todavía no tiene guía.' };
      const r = await api(s, 'GET', `/orders/${o.id}/rastreo`);
      return { pedido: 'DF-' + o.numero, guia: o.guia, transportadora: o.transportadora, pasos: r.pasos };
    },
  },
  {
    nombre: 'crear_pedido', titulo: 'Crear un pedido', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Crea un pedido a mano. Si «enviar_confirmacion» es true (por defecto) y hay celular, al cliente le llega el resumen por WhatsApp para que responda Sí/No. Los precios de los productos se toman del catálogo si no se dan; «total» es lo que paga el cliente.',
    props: {
      ...P_TIENDA,
      cliente: { type: 'string', description: 'Nombre y apellido del cliente.' },
      celular: { type: 'string', description: 'Celular de 10 dígitos.' },
      departamento: { type: 'string', description: 'Departamento.' },
      ciudad: { type: 'string', description: 'Ciudad o municipio.' },
      direccion: { type: 'string', description: 'Dirección completa con barrio.' },
      productos: { type: 'string', description: 'Productos en texto, uno por línea o separados por coma: «2x Camisa Lino (M · Negro), 1x Gorra». Usa los nombres del catálogo (ver listar_productos).' },
      total: { type: 'number', description: 'Total que paga el cliente (opcional; si no, la suma de los productos más el envío).' },
      envio: { type: 'number', description: 'Valor del envío (opcional).' },
      nota: { type: 'string', description: 'Nota interna (opcional).' },
      chat: { type: 'string', description: 'Id o celular del chat del que sale el pedido (opcional: así la guía se le avisa en ese chat).' },
      enviar_confirmacion: { type: 'boolean', description: 'Enviarle al cliente el resumen por WhatsApp para que confirme. Por defecto true.' },
      ...P_CONFIRMADO,
    },
    requeridos: ['cliente', 'productos'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const { parsearPedidoInner, repartirTotal } = await import('./ai.js');
      const lista = txt(a.productos).split(/\n|,(?![^(]*\))/).map((x) => x.trim()).filter(Boolean).map((x) => (/^\d+\s*[xX×]/.test(x) ? x.replace(/^(\d+)\s*[xX×]\s*/, '$1x ') : `1x ${x}`));
      const p = parsearPedidoInner(s.storeId, ` cliente="${txt(a.cliente).replace(/"/g, '')}"; items="${lista.join(', ').replace(/"/g, '')}"`);
      if (!p.items.length) fallo('No entendí los productos. Escríbelos como «2x Nombre del producto».');
      const sinPrecio = p.items.filter((i) => !i.precio).map((i) => i.nombre);
      const total = Number(a.total) || 0;
      const items = repartirTotal(p.items.map((i) => ({ qty: i.qty, nombre: i.nombre.replace(/\s*\(única\)$/i, ''), precio: i.precio })), total > 0 ? total - (Number(a.envio) || 0) : 0);
      const enviar = a.enviar_confirmacion !== false && diez(a.celular).length === 10;
      const suma = items.reduce((x, i) => x + i.qty * i.precio, 0) + (Number(a.envio) || 0);
      const pide = confirmar(a, `Crear el pedido de ${txt(a.cliente)}: ${items.map((i) => `${i.qty}× ${i.nombre} a ${pesos(i.precio)}`).join(', ')}; total ${pesos(total || suma)}; envío a ${[a.direccion, a.ciudad, a.departamento].filter(Boolean).join(', ') || '(sin dirección)'}.${enviar ? ' Al cliente le llega el resumen por WhatsApp para que confirme.' : ' No se le envía nada al cliente.'}${sinPrecio.length ? ` OJO: no encontré en el catálogo: ${sinPrecio.join(', ')} (quedan en $0).` : ''}${conAlerta(alertaDevoluciones(s.storeId, a.celular))}`);
      if (pide) return pide;
      const lead = a.chat ? chatDe(s, a.chat) : null;
      const r = await api(s, 'POST', '/orders', { cliente: txt(a.cliente).trim(), tel: diez(a.celular), departamento: txt(a.departamento), ciudad: txt(a.ciudad), direccion: txt(a.direccion), nota: txt(a.nota), envio: Number(a.envio) || 0, total: total || undefined, items, leadId: lead?.id, confirmar: enviar });
      return { ok: true, pedido: r.id, aviso: enviar ? 'Al cliente le llegó el resumen para confirmar.' : 'Pedido creado sin avisarle al cliente.' };
    },
  },
  {
    nombre: 'editar_pedido', titulo: 'Corregir datos de un pedido', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Corrige datos de un pedido: nombre, celular, departamento, ciudad, dirección, nota, envío o total. Solo cambia lo que mandes. No le avisa nada al cliente.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' },
      cliente: { type: 'string', description: 'Nuevo nombre.' }, celular: { type: 'string', description: 'Nuevo celular.' },
      departamento: { type: 'string', description: 'Nuevo departamento.' }, ciudad: { type: 'string', description: 'Nueva ciudad.' },
      direccion: { type: 'string', description: 'Nueva dirección.' }, nota: { type: 'string', description: 'Nueva nota.' },
      envio: { type: 'number', description: 'Nuevo valor del envío.' }, total: { type: 'number', description: 'Nuevo total que paga el cliente.' },
    },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const o = pedidoDe(s, a.pedido);
      if (['Entregado', 'Devuelto'].includes(txt(o.estado))) fallo(`El pedido está ${txt(o.estado).toLowerCase()}: ya no se edita.`);
      const v = (k: string, actual: unknown) => (a[k] !== undefined && a[k] !== null && a[k] !== '' ? a[k] : actual);
      const cambios = ['cliente', 'celular', 'departamento', 'ciudad', 'direccion', 'nota', 'envio', 'total'].filter((k) => a[k] !== undefined && a[k] !== '');
      if (!cambios.length) fallo('Dime qué dato cambiar.');
      await api(s, 'PUT', `/orders/${o.id}`, { cliente: v('cliente', o.cliente), tel: a.celular ? diez(a.celular) : o.tel, departamento: v('departamento', o.departamento), ciudad: v('ciudad', o.ciudad), direccion: v('direccion', o.direccion), nota: v('nota', o.nota), envio: Number(v('envio', o.envio)) || 0, total: Number(v('total', o.total)) || 0 });
      return { ok: true, pedido: 'DF-' + o.numero, cambiado: cambios };
    },
  },
  {
    nombre: 'cambiar_estado_pedido', titulo: 'Cambiar el estado de un pedido', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Pasa un pedido a otro estado (Confirmado, Cancelado, Entregado…). Confirmado y Cancelado le avisan al cliente por WhatsApp. Para confirmar como si el cliente hubiera dicho «Sí» (sale a despacho automático), usa confirmar_pedido.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, estado: { type: 'string', enum: ['Nuevo', 'Confirmado', 'Guía generada', 'En tránsito', 'En reparto', 'En oficina', 'Novedad', 'Entregado', 'Devuelto', 'Cancelado'], description: 'Estado nuevo.' }, ...P_CONFIRMADO },
    requeridos: ['pedido', 'estado'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const o = pedidoDe(s, a.pedido);
      const avisa = ['Confirmado', 'Cancelado'].includes(txt(a.estado));
      const pide = confirmar(a, `Pasar el pedido DF-${o.numero} de ${o.cliente} de «${o.estado}» a «${a.estado}».${avisa ? ' Al cliente le llega un aviso por WhatsApp.' : ''}${a.estado === 'Confirmado' ? conAlerta(alertaDevoluciones(s.storeId, o.tel, o.id)) : ''}`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/orders/${o.id}/estado`, { estado: a.estado });
      return { ok: true, pedido: 'DF-' + o.numero, estado: r.estado };
    },
  },
  {
    nombre: 'confirmar_pedido', titulo: 'Confirmar un pedido', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Confirma un pedido como si el cliente hubiera dicho «Sí»: queda Confirmado, se le avisa por WhatsApp y sale el despacho automático (si la tienda lo tiene).',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, avisar_cliente: { type: 'boolean', description: 'Avisarle al cliente. Por defecto true.' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const o = pedidoDe(s, a.pedido);
      const pide = confirmar(a, `Confirmar el pedido DF-${o.numero} de ${o.cliente} (${pesos(o.total)}).${a.avisar_cliente === false ? '' : ' Se le avisa por WhatsApp'} y sale a despacho.${conAlerta(alertaDevoluciones(s.storeId, o.tel, o.id))}`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/orders/${o.id}/confirmar-chat`, { avisar: a.avisar_cliente !== false });
      return { ok: true, pedido: 'DF-' + o.numero, yaEstabaConfirmado: !!r.yaEstaba };
    },
  },
  {
    nombre: 'cotizar_envio', titulo: 'Cotizar el envío de un pedido', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Cotiza con qué transportadoras y a qué precio se puede enviar un pedido, por Effi o por Dropi (precio del flete, días y si llega a esa ciudad). Úsala antes de despachar para que la persona elija la transportadora; luego pásala a despachar_pedido.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, proveedor: { type: 'string', enum: ['effi', 'dropi'], description: 'Con quién cotizar.' } },
    requeridos: ['pedido', 'proveedor'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      if (a.proveedor === 'dropi') return await api(s, 'POST', `/orders/${o.id}/dropi/cotizar`, { recaudo: true });
      return await api(s, 'GET', `/orders/${o.id}/effi/cotizar`);
    },
  },
  {
    nombre: 'despachar_pedido', titulo: 'Despachar un pedido', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Crea el envío del pedido con la transportadora que se elija, igual que en el panel: por Effi (crea la remisión y la guía; si dices la transportadora se usa esa para ESTE pedido, si no, la configurada en la tienda) o por Dropi (con la transportadora elegida en cotizar_envio). También crea la guía de un pedido que ya tiene remisión en Effi pero quedó sin guía. La guía se le avisa al cliente. Para elegir bien, cotiza antes con cotizar_envio y muéstrale a la persona las opciones con precio.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' },
      proveedor: { type: 'string', enum: ['effi', 'dropi'], description: 'Por dónde despachar.' },
      transportadora: { type: 'string', description: 'La transportadora para este pedido (nombre como sale en cotizar_envio, p. ej. «Coordinadora» o «Interrapidísimo»). Obligatoria en Dropi; en Effi, si no la dices, se usa la configurada en la tienda.' },
      servicio: { type: 'string', description: 'Solo Effi, opcional: servicio de la transportadora (si no, el más liviano).' },
      forma_pago_flete: { type: 'string', description: 'Solo Effi, opcional: cómo se paga el flete (si no, el de la configuración de la tienda).' },
      remitente: { type: 'string', description: 'Solo Effi, opcional: bodega desde donde sale (nombre, ciudad o código). Si no, la que le toca al pedido según su proveedor.' },
      peso_kg: { type: 'number', description: 'Solo Effi, opcional: peso del paquete en kg (si no, el de la configuración).' },
      ...P_CONFIRMADO,
    },
    requeridos: ['pedido', 'proveedor'],
    async ejecutar(a, s, ctx) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      if (o.guia) fallo(`El pedido DF-${o.numero} ya tiene guía ${o.guia}.`);
      if (a.proveedor === 'dropi' && !a.transportadora) fallo('Para Dropi dime la transportadora (cotízala primero con cotizar_envio).');
      const alerta = conAlerta(alertaDevoluciones(s.storeId, o.tel, o.id));
      // SKY (asistente del panel) despacha por Effi solo con la configuración de la tienda; elegir
      // transportadora, bodega o servicio de Effi es solo por orden directa desde el conector (MCP).
      if (ctx.via !== 'mcp' && a.proveedor !== 'dropi') {
        const pide = confirmar(a, `Despachar el pedido DF-${o.numero} de ${o.cliente}${o.ciudad ? ` a ${o.ciudad}` : ''} por Effi con la configuración de la tienda. Se crea la guía y al cliente le llega el número.${alerta}`);
        if (pide) return pide;
        return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/effi/despachar`, {})) };
      }
      if (a.proveedor === 'dropi') {
        const pide = confirmar(a, `Despachar el pedido DF-${o.numero} de ${o.cliente} a ${o.ciudad} por Dropi con ${a.transportadora}. Se crea la guía y al cliente le llega el número.${alerta}`);
        if (pide) return pide;
        return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/dropi/crear`, { transportadora: a.transportadora, recaudo: true })) };
      }
      // Effi: ¿ya tiene remisión vigente sin guía? Entonces solo falta la guía.
      const conRemision = !!txt(o.effi_remision) && !/anulada/i.test(txt(o.effi_remision));
      const guiaHecha = !!pj<Record<string, unknown>>(txt(o.effi_guia), {}).id;
      if (conRemision && guiaHecha) fallo(`El pedido DF-${o.numero} ya tiene la guía creada en Effi; el número lo pone la transportadora en unos minutos.`);
      const cfg = (await import('./effiApi.js')).cfgEffi(s.storeId);
      if (!cfg?.apiKey) fallo('Esta tienda no tiene Effi conectado (Integraciones → Effi).');
      const guiaAuto = !!(cfg!.guia?.activa && cfg!.guia.transportadora && cfg!.guia.servicio && cfg!.guia.formaPagoFlete);
      // Se arma la guía a mano (con la transportadora elegida) si la pidió, o si ya hay remisión, o si la tienda no tiene guía automática.
      const manual = !!a.transportadora || conRemision || !guiaAuto;
      if (!manual) {
        const pide = confirmar(a, `Despachar el pedido DF-${o.numero} de ${o.cliente}${o.ciudad ? ` a ${o.ciudad}` : ''} por Effi con la transportadora configurada en la tienda. Se crea la remisión y la guía, y al cliente le llega el número. (Si quieres otra transportadora para este pedido, dímela y la cambio).${alerta}`);
        if (pide) return pide;
        return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/effi/despachar`, {})) };
      }
      const plan = await planGuiaEffi(s, o, a);
      const pide = confirmar(a, `${conRemision ? `Crear la guía del pedido DF-${o.numero} (ya tiene la remisión ${txt(o.effi_remision)} en Effi)` : `Despachar el pedido DF-${o.numero} por Effi`} de ${o.cliente}${o.ciudad ? ` a ${o.ciudad}` : ''} ${plan.texto} Al cliente le llega el número de guía.${alerta}`);
      if (pide) return pide;
      let remision = txt(o.effi_remision);
      if (!conRemision) {
        const r = await api(s, 'POST', `/orders/${o.id}/effi/despachar`, { sinGuia: true, remitente: plan.remitente, recordar: plan.recordar });
        remision = txt(r.remision);
        // Ya tenía guía (otra persona la hizo mientras tanto): no se hace otra.
        if (r.guiaCreada) return { ok: true, ...r };
      }
      try {
        const g = await api(s, 'POST', `/orders/${o.id}/effi/guia`, {
          transportadora: plan.transportadora, servicio: plan.servicio, formaPagoFlete: plan.formaPagoFlete, remitente: plan.remitente, recordar: plan.recordar, ...plan.medidas,
        });
        return { ok: true, remision, ...g };
      } catch (e) {
        // La remisión sí quedó: la guía se puede volver a intentar (con esta u otra transportadora).
        return fallo(`${remision ? `La remisión ${remision} quedó creada en Effi, pero la guía no: ` : 'La guía no se creó: '}${(e as Error).message} Puedes intentarlo otra vez (con la misma u otra transportadora) y solo se crea la guía.`);
      }
    },
  },
  {
    nombre: 'vincular_effi', titulo: 'Vincular variantes con artículos de Effi', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Revisa y corrige con qué artículo de Effi sale cada variante de un producto (p. ej. «L · 10 Boxers» de Shopify ↔ «Surtidos · L» en Effi). Sin «cambios» muestra cada variante con su vínculo actual, el sugerido y el estado (ok, cambiar, revisar, sin); con «buscar» busca artículos en Effi. Con «cambios» o «aplicar_sugeridos» los guarda (pide confirmación). Úsala cuando un pedido no se puede despachar a Effi porque una variante no está vinculada; después vuelve a despachar.',
    props: {
      ...P_TIENDA,
      producto: { type: 'string', description: 'Nombre o id del producto en DealFlow.' },
      pedido: { type: 'string', description: 'En vez del producto: número del pedido (DF-123) para revisar los productos que lleva.' },
      buscar: { type: 'string', description: 'Texto o id para buscar artículos en Effi (ej. «boxer surtido L» o «1234»).' },
      cambios: { type: 'array', items: { type: 'object' }, description: 'Vínculos a guardar: [{ "variante": "L · 10 Boxers" (nombre o id de la variante), "articulo_effi": "1234" (id del artículo en Effi; vacío = quitar el vínculo) }].' },
      aplicar_sugeridos: { type: 'boolean', description: 'true = guardar el vínculo sugerido en todas las variantes que están en «cambiar» o «sin vínculo» y tienen sugerido.' },
      ...P_CONFIRMADO,
    },
    async ejecutar(a, s) {
      exigir(s, 'productos_editar');
      // Productos a revisar: el pedido o el que se nombró.
      let pids: string[] = [];
      if (a.producto) pids = [txt(productoDe(s, a.producto).id)];
      else if (a.pedido) {
        const o = pedidoDe(s, a.pedido);
        pids = (db.prepare("SELECT DISTINCT product_id FROM order_items WHERE order_id = ? AND COALESCE(product_id,'') != ''").all(txt(o.id)) as { product_id: string }[]).map((x) => x.product_id).slice(0, 5);
        if (!pids.length) fallo(`Los productos del pedido DF-${o.numero} no están enlazados a productos de la tienda. Corrígelos primero con corregir_variante_pedido.`);
      }
      const encontrados = a.buscar ? await api(s, 'GET', `/effi-api/articulos/buscar?q=${encodeURIComponent(txt(a.buscar))}`) : null;
      const arts = encontrados ? ((encontrados.articulos || []) as { id: string; descripcion: string; referencia: string; stock: number | null }[]).slice(0, 25).map((x) => ({ id: x.id, articulo: x.descripcion, referencia: x.referencia, stock: x.stock })) : undefined;
      if (!pids.length) {
        if (!arts) fallo('Dime el producto (o el pedido) a revisar, o qué buscar en Effi.');
        return { articulosEffi: arts };
      }
      type Fila = { variantId: string; label: string; actual: { id: string; descripcion: string; stock: number | null } | null; sugerido: { id: string; descripcion: string; stock: number | null } | null; estado: string };
      const revisiones = [] as { id: string; producto: string; filas: Fila[] }[];
      for (const id of pids) {
        const r = await api(s, 'GET', `/effi-api/producto/${encodeURIComponent(id)}/vinculos`) as { producto: string; filas: Fila[] };
        revisiones.push({ id, producto: r.producto, filas: r.filas || [] });
      }
      const ver = () => revisiones.map((r) => ({
        producto: r.producto, productoId: r.id,
        variantes: r.filas.map((f) => ({ variante: f.label, varianteId: f.variantId, estado: f.estado,
          vinculadaA: f.actual ? `#${f.actual.id} ${f.actual.descripcion}${f.actual.stock != null ? ` (stock ${f.actual.stock})` : ''}` : 'sin vínculo',
          sugerido: f.sugerido ? `#${f.sugerido.id} ${f.sugerido.descripcion}${f.sugerido.stock != null ? ` (stock ${f.sugerido.stock})` : ''}` : null })),
      }));
      const lista = Array.isArray(a.cambios) ? (a.cambios as Record<string, unknown>[]) : [];
      if (!lista.length && a.aplicar_sugeridos !== true) return { productos: ver(), ...(arts ? { articulosEffi: arts } : {}) };
      // Arma los cambios por producto.
      const porProducto = new Map<string, { variantId: string; effiId: string; texto: string }[]>();
      const poner = (pid: string, c: { variantId: string; effiId: string; texto: string }) => porProducto.set(pid, [...(porProducto.get(pid) || []), c]);
      if (a.aplicar_sugeridos === true) {
        for (const r of revisiones) for (const f of r.filas) {
          if (f.sugerido && (f.estado === 'cambiar' || f.estado === 'sin' || !f.actual)) poner(r.id, { variantId: f.variantId, effiId: f.sugerido.id, texto: `${r.producto} «${f.label}» → #${f.sugerido.id} ${f.sugerido.descripcion}` });
        }
      }
      for (const c of lista) {
        const q = normal(c.variante);
        const cand = revisiones.flatMap((r) => r.filas.map((f) => ({ r, f }))).filter(({ f }) => f.variantId === txt(c.variante) || normal(f.label) === q);
        const parecidas = cand.length ? cand : revisiones.flatMap((r) => r.filas.map((f) => ({ r, f }))).filter(({ f }) => q && normal(f.label).includes(q));
        if (parecidas.length !== 1) fallo(`${parecidas.length ? 'Varias variantes coinciden' : 'No encontré la variante'} «${txt(c.variante)}». Variantes: ${revisiones.flatMap((r) => r.filas.map((f) => f.label)).join(' · ')}.`);
        const { r, f } = parecidas[0];
        const effiId = txt(c.articulo_effi).replace(/\D/g, '');
        poner(r.id, { variantId: f.variantId, effiId, texto: `${r.producto} «${f.label}» → ${effiId ? `artículo #${effiId}` : 'sin vínculo (se quita)'}` });
      }
      const todos = [...porProducto.values()].flat();
      if (!todos.length) return { nadaQueCambiar: true, productos: ver() };
      // Que los artículos existan en Effi antes de pedir el sí.
      const effiMod = await import('./effiApi.js');
      for (const c of todos) {
        if (!c.effiId) continue;
        const art = await effiMod.verArticuloEffi(s.storeId, c.effiId);
        if (!art) fallo(`En Effi no existe el artículo #${c.effiId} (o la API key no lo ve). Búscalo con «buscar».`);
        c.texto = c.texto.replace(`artículo #${c.effiId}`, `#${c.effiId} ${art!.descripcion}${art!.stock != null ? ` (stock ${art!.stock})` : ''}`);
      }
      const pide = confirmar(a, `Guardar ${todos.length} vínculo(s) con Effi:\n- ${todos.map((c) => c.texto).join('\n- ')}\nLos próximos envíos a Effi de esas variantes saldrán con ese artículo.`);
      if (pide) return pide;
      let n = 0;
      for (const [pid, cambios] of porProducto) {
        const r = await api(s, 'POST', `/effi-api/producto/${encodeURIComponent(pid)}/vinculos`, { cambios: cambios.map((c) => ({ variantId: c.variantId, effiId: c.effiId })) });
        n += Number(r.cambios) || 0;
      }
      return { ok: true, vinculosGuardados: n, siguiente: 'Ya puedes volver a despachar los pedidos de esas variantes.' };
    },
  },
  {
    nombre: 'corregir_variante_pedido', titulo: 'Corregir la variante de un producto del pedido', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Cambia la talla/color (variante) de un producto dentro de un pedido, como el selector del pedido en el panel. Úsala cuando el pedido trae una variante que no existe en el producto (p. ej. de Shopify) o el cliente pidió otra. Sin «variante» muestra los productos del pedido y las variantes que hay. No le avisa nada al cliente.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' },
      producto_del_pedido: { type: 'string', description: 'Cuál producto del pedido (como aparece en el pedido). Si el pedido tiene uno solo, no hace falta.' },
      variante: { type: 'string', description: 'La variante correcta (como se llama en el producto, ej. «L · Surtidos») o su id.' },
      producto: { type: 'string', description: 'Opcional: el producto correcto de la tienda, si el del pedido quedó enlazado a otro.' },
      ...P_CONFIRMADO,
    },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const o = pedidoDe(s, a.pedido);
      if (o.guia || (txt(o.effi_remision) && !/anulada/i.test(txt(o.effi_remision)))) fallo(`El pedido DF-${o.numero} ya salió a ${txt(o.effi_remision) ? 'Effi' : 'la transportadora'}: para cambiar el producto primero hay que anular el envío (anular_envio_effi).`);
      const items = db.prepare("SELECT id, qty, nombre, COALESCE(product_id,'') product_id, COALESCE(variant_id,'') variant_id FROM order_items WHERE order_id = ?").all(txt(o.id)) as { id: string; qty: number; nombre: string; product_id: string; variant_id: string }[];
      if (!items.length) fallo('El pedido no tiene productos.');
      const faltan = ((await api(s, 'GET', `/orders/${o.id}/variantes-faltantes`)).faltan || []) as { itemId: string; producto: string; opciones: { variantId: string; label: string }[] }[];
      const varsDe = (pid: string) => (pid ? db.prepare('SELECT id, label FROM variants WHERE product_id = ? ORDER BY label').all(pid) as { id: string; label: string }[] : []);
      const pidDe = (it: typeof items[number]) => it.product_id || txt((db.prepare('SELECT id FROM products WHERE store_id = ? AND nombre = ?').get(s.storeId, faltan.find((f) => f.itemId === it.id)?.producto || '') as { id: string } | undefined)?.id);
      if (!a.variante) {
        return { pedido: `DF-${o.numero}`, productos: items.map((it) => ({
          producto: it.nombre, cantidad: it.qty, varianteNoExiste: faltan.some((f) => f.itemId === it.id),
          variantesDisponibles: (varsDe(pidDe(it)).length ? varsDe(pidDe(it)).map((v) => v.label) : faltan.find((f) => f.itemId === it.id)?.opciones.map((v) => v.label)) || [],
        })) };
      }
      let it = items[0];
      if (items.length > 1) {
        if (!a.producto_del_pedido) fallo(`El pedido tiene varios productos: ${items.map((x) => x.nombre).join(' · ')}. Dime cuál.`);
        it = elegirOpcion(items.map((x) => ({ ...x, id: x.id, nombre: x.nombre })), txt(a.producto_del_pedido), 'los productos del pedido');
      }
      const pid = a.producto ? txt(productoDe(s, a.producto).id) : pidDe(it);
      const vars = varsDe(pid);
      if (!vars.length) fallo(`No sé a qué producto de la tienda corresponde «${it.nombre}». Dime el producto correcto (parámetro «producto»).`);
      const v = elegirOpcion(vars.map((x) => ({ id: x.id, nombre: x.label })), txt(a.variante), 'las variantes del producto');
      const pide = confirmar(a, `En el pedido DF-${o.numero}: cambiar «${it.nombre}» por la variante «${v.nombre}».`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/orders/${o.id}/items/${it.id}/variante`, { variantId: v.id });
      return { ok: true, ahoraDice: r.nombre };
    },
  },
  {
    nombre: 'anular_envio_effi', titulo: 'Anular el envío de un pedido en Effi', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Anula en Effi la guía y la remisión de un pedido (como el botón «Anular en Effi» del pedido), para corregirlo y volver a despacharlo (p. ej. con otra transportadora). Si la transportadora ya recogió el paquete, Effi no deja anular.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, motivo: { type: 'string', description: 'Por qué se anula (queda en Effi).' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      if (!txt(o.effi_remision) || /anulada/i.test(txt(o.effi_remision))) fallo(`El pedido DF-${o.numero} no tiene un envío vigente en Effi.`);
      const pide = confirmar(a, `Anular en Effi el envío del pedido DF-${o.numero} de ${o.cliente}: la remisión ${txt(o.effi_remision)}${o.guia ? ` y la guía ${txt(o.guia)}${o.transportadora ? ` de ${txt(o.transportadora)}` : ''}` : ''}. Después se puede volver a despachar.${a.motivo ? ` Motivo: ${txt(a.motivo)}.` : ''}`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/effi/anular`, { motivo: txt(a.motivo) })) };
    },
  },
  {
    nombre: 'poner_guia_a_mano', titulo: 'Poner la guía de un pedido a mano', tipo: 'cliente', alcance: 'tienda', soloMcp: true,
    descripcion: 'Pone el número de guía de un pedido que se despachó por fuera (como «Guía manual» en el pedido) y, si quieres, se la manda al cliente por WhatsApp.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' },
      guia: { type: 'string', description: 'Número de guía.' }, transportadora: { type: 'string', description: 'Transportadora (ej. Servientrega).' },
      avisar_cliente: { type: 'boolean', description: 'Mandarle la guía al cliente (por defecto sí).' }, ...P_CONFIRMADO,
    },
    requeridos: ['pedido', 'guia'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      const avisar = a.avisar_cliente !== false;
      const pide = confirmar(a, `Poner en el pedido DF-${o.numero} de ${o.cliente} la guía ${txt(a.guia)}${a.transportadora ? ` de ${txt(a.transportadora)}` : ''}${o.guia ? ` (reemplaza la ${txt(o.guia)})` : ''}.${avisar ? ' Al cliente le llega el número por WhatsApp.' : ' No se le avisa al cliente.'}`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/guia-manual`, { guia: a.guia, transportadora: a.transportadora || '', avisar })) };
    },
  },
  {
    nombre: 'reenviar_guia', titulo: 'Reenviarle la guía al cliente o al proveedor', tipo: 'cliente', alcance: 'tienda', soloMcp: true,
    descripcion: 'Vuelve a mandar la guía del pedido (número e imagen/PDF) al cliente por WhatsApp, o al proveedor/bodega que lo despacha.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, a_quien: { type: 'string', enum: ['cliente', 'proveedor'], description: 'A quién (por defecto el cliente).' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      if (!o.guia) fallo(`El pedido DF-${o.numero} todavía no tiene guía.`);
      const prov = a.a_quien === 'proveedor';
      const pide = confirmar(a, `Reenviar la guía ${txt(o.guia)} del pedido DF-${o.numero} ${prov ? 'al proveedor que lo despacha' : `a ${o.cliente} por WhatsApp`}.`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/${prov ? 'proveedor/reenviar' : 'guia-enviar'}`, {})) };
    },
  },
  {
    nombre: 'actualizar_envio', titulo: 'Actualizar el estado del envío', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Le pregunta ya a Effi/Skydropx/Dropi cómo va el envío del pedido y actualiza su estado en DealFlow (como «Actualizar» en el pedido).',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' } },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/despachar/sync`, {})) };
    },
  },
  {
    nombre: 'registrar_devolucion_effi', titulo: 'Registrar la devolución en Effi', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Registra en Effi la devolución de un pedido que volvió (para que el inventario y la cuenta queden bien), como el botón del pedido.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      const pide = confirmar(a, `Registrar en Effi la devolución del pedido DF-${o.numero} de ${o.cliente} (estado actual: ${txt(o.estado)}).`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/orders/${o.id}/devolucion-effi`, {})) };
    },
  },
  {
    nombre: 'pedidos_repetidos', titulo: 'Pedidos repetidos', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Lista los pedidos que parecen repetidos (mismo cliente y productos) y, con «accion», cancela el repetido o marca que no es repetido.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'El pedido repetido (DF-123), para usar con «accion».' },
      accion: { type: 'string', enum: ['cancelar', 'no_es_repetido'], description: 'Qué hacer con ese pedido.' }, ...P_CONFIRMADO,
    },
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      if (!a.accion) {
        const pares = ((await api(s, 'GET', '/pedidos-repetidos')).pares || []) as { repetido: Record<string, unknown>; original: Record<string, unknown>; cliente: string; tel: string }[];
        return { pares: pares.slice(0, 40).map((p) => ({ cliente: p.cliente, tel: p.tel, repetido: `DF-${p.repetido.numero} (${p.repetido.estado}, ${pesos(p.repetido.total)}) ${p.repetido.items}`, original: `DF-${p.original.numero} (${p.original.estado}${p.original.guia ? `, guía ${p.original.guia}` : ''})` })) };
      }
      const o = pedidoDe(s, a.pedido);
      const cancelar = a.accion === 'cancelar';
      const pide = confirmar(a, cancelar ? `Cancelar el pedido DF-${o.numero} de ${o.cliente} por estar repetido.` : `Marcar que el pedido DF-${o.numero} de ${o.cliente} NO es repetido (deja de aparecer en la lista).`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/pedidos-repetidos/${o.id}/${cancelar ? 'cancelar' : 'no-es'}`, {})) };
    },
  },
  {
    nombre: 'eliminar_pedido', titulo: 'Eliminar un pedido', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Borra un pedido de DealFlow (como «Eliminar» en el pedido). No se puede deshacer; si vino de Shopify, no se vuelve a importar. Si solo no va, mejor cambiarlo a Cancelado.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido (DF-123).' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const o = pedidoDe(s, a.pedido);
      if (o.guia || (txt(o.effi_remision) && !/anulada/i.test(txt(o.effi_remision)))) fallo(`El pedido DF-${o.numero} ya tiene envío (${txt(o.guia) || txt(o.effi_remision)}). Anula primero el envío o cámbialo a Cancelado.`);
      const pide = confirmar(a, `ELIMINAR para siempre el pedido DF-${o.numero} de ${o.cliente} (${pesos(o.total)}, ${txt(o.estado)}). No se puede deshacer.`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'DELETE', `/orders/${o.id}`)) };
    },
  },
  {
    nombre: 'bloquear_chat', titulo: 'Bloquear o desbloquear un contacto', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Bloquea a un contacto (spam, groserías, estafas): el bot deja de responderle. O lo desbloquea.',
    props: { ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' }, bloquear: { type: 'boolean', description: 'true bloquea (por defecto), false desbloquea.' }, ...P_CONFIRMADO },
    requeridos: ['chat'],
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const l = chatDe(s, a.chat);
      const bloquear = a.bloquear !== false;
      const pide = confirmar(a, `${bloquear ? 'Bloquear' : 'Desbloquear'} a ${l.nombre} (${l.tel}).`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/leads/${l.id}/${bloquear ? 'bloquear' : 'desbloquear'}`, {})) };
    },
  },
  {
    nombre: 'comentarios', titulo: 'Comentarios de Facebook e Instagram', tipo: 'cliente', alcance: 'tienda', soloMcp: true,
    descripcion: 'Lista los comentarios de las publicaciones y anuncios (por defecto los nuevos sin responder). Con «comentario» y «responder» / «privado» les contesta en público o por mensaje privado; con «accion» los oculta, los muestra o los ignora.',
    props: {
      ...P_TIENDA, estado: { type: 'string', enum: ['nuevo', 'respondido', 'oculto', 'ignorado'], description: 'Cuáles listar (por defecto «nuevo»).' },
      comentario: { type: 'string', description: 'Id del comentario a gestionar.' },
      responder: { type: 'string', description: 'Respuesta pública.' }, privado: { type: 'string', description: 'Mensaje privado a quien comentó.' },
      accion: { type: 'string', enum: ['ocultar', 'mostrar', 'ignorar'], description: 'Ocultar, volver a mostrar o ignorar el comentario.' }, ...P_CONFIRMADO,
    },
    async ejecutar(a, s) {
      exigir(s, 'chats');
      if (!a.comentario) {
        const r = await api(s, 'GET', `/comentarios?estado=${encodeURIComponent(txt(a.estado) || 'nuevo')}`) as { comentarios?: Record<string, unknown>[]; resumen?: unknown };
        return { resumen: r.resumen, comentarios: (r.comentarios || []).slice(0, 40).map((c) => ({ id: c.id, canal: c.canal, autor: c.autor, texto: c.texto, publicacion: txt(c.postTexto).slice(0, 80), deAnuncio: !!c.adId, estado: c.estado, respuesta: c.respuesta || undefined, fecha: horaCO(c.creado) })) };
      }
      const c = db.prepare('SELECT autor, texto FROM comentarios WHERE store_id = ? AND id = ?').get(s.storeId, txt(a.comentario)) as { autor: string; texto: string } | undefined;
      if (!c) fallo('No encontré ese comentario. Lístalos primero.');
      if (!a.responder && !a.privado && !a.accion) fallo('Dime qué hacer: «responder», «privado» o «accion».');
      const partes = [a.responder ? `responder en público «${txt(a.responder)}»` : '', a.privado ? `mandarle por privado «${txt(a.privado)}»` : '', a.accion ? `${txt(a.accion)} el comentario` : ''].filter(Boolean).join(', ');
      const pide = confirmar(a, `Al comentario de ${c!.autor} («${c!.texto.slice(0, 120)}»): ${partes}.`);
      if (pide) return pide;
      if (a.responder || a.privado) await api(s, 'POST', `/comentarios/${encodeURIComponent(txt(a.comentario))}/responder`, { texto: a.responder || '', privado: a.privado || '' });
      if (a.accion === 'ignorar') await api(s, 'POST', `/comentarios/${encodeURIComponent(txt(a.comentario))}/ignorar`, { ignorar: true });
      else if (a.accion) await api(s, 'POST', `/comentarios/${encodeURIComponent(txt(a.comentario))}/ocultar`, { ocultar: a.accion === 'ocultar' });
      return { ok: true };
    },
  },
  {
    nombre: 'gestionar_novedad', titulo: 'Gestionar novedades de envío', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Lo que se hace con las novedades en el panel, aparte de resolverlas o avisar al cliente: «revisar_effi» pregunta ya a Effi por novedades nuevas; «sin_pedido» lista las novedades que Effi reportó pero no se encontró su pedido; «vincular» une una de esas al pedido correcto; «ocultar» quita una novedad de la lista (ya se gestionó por fuera).',
    props: {
      ...P_TIENDA, accion: { type: 'string', enum: ['revisar_effi', 'sin_pedido', 'vincular', 'ocultar'], description: 'Qué hacer.' },
      novedad: { type: 'string', description: 'Id de la novedad (de «sin_pedido» o de la herramienta novedades).' },
      pedido: { type: 'string', description: 'El pedido (DF-123): con «vincular», al que pertenece; con «ocultar», se oculta su novedad abierta.' }, ...P_CONFIRMADO,
    },
    requeridos: ['accion'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos');
      if (a.accion === 'revisar_effi') return { ok: true, ...(await api(s, 'POST', '/novedades/sync', {})) };
      if (a.accion === 'sin_pedido') {
        const r = await api(s, 'GET', '/novedades/estado') as { ts?: string; error?: string; sinPedido?: Record<string, unknown>[] };
        return { ultimaRevision: horaCO(r.ts), errorEffi: r.error || undefined, sinPedido: (r.sinPedido || []).map((n) => ({ novedad: n.id, guia: n.guia, destinatario: n.destinatario, transportadora: n.transportadora, estado: n.estado, aclaracion: n.aclaracion, dias: n.dias })) };
      }
      let id = txt(a.novedad);
      let o: Record<string, unknown> | undefined;
      if (a.pedido) o = pedidoDe(s, a.pedido);
      if (a.accion === 'ocultar' && !id && o) id = txt((db.prepare('SELECT id FROM novedades WHERE store_id = ? AND order_id = ? AND abierta = 1 AND oculta = 0 ORDER BY created_at DESC LIMIT 1').get(s.storeId, txt(o.id)) as { id: string } | undefined)?.id);
      if (!id) fallo('Dime cuál novedad (su id) o el pedido.');
      const n = db.prepare('SELECT guia, destinatario, estado_txt FROM novedades WHERE store_id = ? AND id = ?').get(s.storeId, id) as { guia: string; destinatario: string; estado_txt: string } | undefined;
      if (!n) fallo('No encontré esa novedad.');
      const deQuien = `la novedad de la guía ${n!.guia}${n!.destinatario ? ` (${n!.destinatario})` : ''}${n!.estado_txt ? `: ${n!.estado_txt}` : ''}`;
      if (a.accion === 'vincular') {
        if (!o) fallo('Dime a qué pedido pertenece (DF-123).');
        const pide = confirmar(a, `Unir ${deQuien} al pedido DF-${o!.numero} de ${o!.cliente}.`);
        if (pide) return pide;
        return { ok: true, ...(await api(s, 'POST', `/novedades/${encodeURIComponent(id)}/vincular`, { numero: o!.numero })) };
      }
      const pide = confirmar(a, `Ocultar ${deQuien} de la lista de novedades (no se le avisa nada a nadie).`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/novedades/${encodeURIComponent(id)}/ocultar`, {})) };
    },
  },
  {
    nombre: 'novedades', titulo: 'Pedidos con novedad', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Envíos con novedad (la transportadora no pudo entregar: dirección errada, cliente ausente…) y pedidos en oficina, para gestionarlos.',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) {
      exigir(s, 'pedidos');
      const filas = db.prepare(`SELECT o.numero, o.cliente, o.tel, o.ciudad, o.estado, o.guia, o.transportadora, n.id nid, n.estado_txt, n.aclaracion
        FROM orders o LEFT JOIN novedades n ON n.order_id = o.id AND n.est = 1
        WHERE o.store_id = ? AND o.estado IN ('Novedad','En oficina') ORDER BY o.numero DESC LIMIT 40`).all(s.storeId) as Record<string, unknown>[];
      return { total: filas.length, pedidos: filas.map((f) => ({ pedido: 'DF-' + f.numero, cliente: f.cliente, celular: f.tel, ciudad: f.ciudad, estado: f.estado, guia: f.guia, transportadora: f.transportadora, novedad: f.estado_txt || '', aclaracion: f.aclaracion || '', puedeResolverse: !!f.nid })), aviso: 'Para gestionar una, usa resolver_novedad (volver a ofrecer, cambiar dirección o devolver) o avisar_novedad para escribirle al cliente.' };
    },
  },
  {
    nombre: 'resolver_novedad', titulo: 'Resolver una novedad de envío', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Le responde a la transportadora (Effi) qué hacer con un envío que no se pudo entregar: volver a ofrecerlo (otro día), redireccionarlo (otra dirección dentro del mismo municipio) o devolverlo. Queda en la línea de tiempo del pedido.',
    props: {
      ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido con novedad (DF-123).' },
      solucion: { type: 'string', enum: ['ofrecer', 'redireccionar', 'devolver'], description: 'ofrecer = intentar de nuevo · redireccionar = otra dirección · devolver = que regrese.' },
      fecha: { type: 'string', description: 'Para ofrecer: el día AAAA-MM-DD.' },
      recibe: { type: 'string', description: 'Quién recibe (opcional).' },
      direccion: { type: 'string', description: 'Para redireccionar: la dirección nueva (mismo municipio).' },
      telefono: { type: 'string', description: 'Celular de contacto (opcional).' },
      nota: { type: 'string', description: 'Nota para la transportadora (opcional).' },
      ...P_CONFIRMADO,
    },
    requeridos: ['pedido', 'solucion'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      const n = db.prepare('SELECT id, estado_txt FROM novedades WHERE order_id = ? AND est = 1 ORDER BY rowid DESC LIMIT 1').get(o.id) as { id: string; estado_txt: string } | undefined;
      if (!n) fallo(`El pedido DF-${o.numero} no tiene una novedad abierta en Effi.`);
      if (a.solucion === 'redireccionar' && !txt(a.direccion).trim()) fallo('Para redireccionar dime la dirección nueva.');
      if (a.solucion === 'ofrecer' && !/^\d{4}-\d{2}-\d{2}$/.test(txt(a.fecha))) fallo('Para volver a ofrecerlo dime el día (AAAA-MM-DD).');
      const que = a.solucion === 'ofrecer' ? `volver a ofrecerlo el ${a.fecha}` : a.solucion === 'redireccionar' ? `llevarlo a ${a.direccion}` : 'devolverlo';
      const pide = confirmar(a, `Responderle a la transportadora sobre el pedido DF-${o.numero} de ${o.cliente} (novedad: ${n!.estado_txt || 'sin detalle'}): ${que}.`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/novedades/${n!.id}/solucion`, { solucion: a.solucion, fecha: txt(a.fecha), recibe: txt(a.recibe), direccion: txt(a.direccion), telefono: txt(a.telefono), nota: txt(a.nota) });
      return { ok: true, pedido: 'DF-' + o.numero, ...r };
    },
  },
  {
    nombre: 'avisar_novedad', titulo: 'Avisarle al cliente de su novedad', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Le vuelve a escribir al cliente por WhatsApp sobre la novedad de su envío (qué pasó y qué tiene que hacer). Respeta los topes del número.',
    props: { ...P_TIENDA, pedido: { type: 'string', description: 'Número del pedido con novedad (DF-123).' }, ...P_CONFIRMADO },
    requeridos: ['pedido'],
    async ejecutar(a, s) {
      exigir(s, 'despachar');
      const o = pedidoDe(s, a.pedido);
      const n = db.prepare('SELECT id FROM novedades WHERE order_id = ? AND est = 1 ORDER BY rowid DESC LIMIT 1').get(o.id) as { id: string } | undefined;
      if (!n) fallo(`El pedido DF-${o.numero} no tiene una novedad abierta.`);
      const pide = confirmar(a, `Escribirle a ${o.cliente} (${o.tel}) por WhatsApp sobre la novedad de su pedido DF-${o.numero}.`);
      if (pide) return pide;
      return { ok: true, ...(await api(s, 'POST', `/novedades/${n!.id}/avisar`)) };
    },
  },
  {
    nombre: 'recaudos', titulo: 'Recaudos de la transportadora', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Cuánto ha recogido Effi en pagos contra entrega en un mes, cuánto ya te pagó y cuánto te debe.',
    props: { ...P_TIENDA, mes: { type: 'string', description: 'Mes AAAA-MM (por defecto el actual).' } },
    async ejecutar(a, s) { return await api(s, 'GET', `/effi-api/recaudos${/^\d{4}-\d{2}$/.test(txt(a.mes)) ? `?mes=${a.mes}` : ''}`); },
  },

  // ─── Chats ───
  {
    nombre: 'buscar_chats', titulo: 'Buscar chats', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Lista los chats: los que esperan respuesta, los que pidieron un asesor, los que atiende el bot, o busca por nombre o celular.',
    props: {
      ...P_TIENDA,
      filtro: { type: 'string', enum: ['esperando_respuesta', 'pidieron_asesor', 'con_persona', 'con_bot', 'todos'], description: 'Qué chats. Por defecto esperando_respuesta. «pidieron_asesor» = el bot los pasó al equipo y el cliente sigue esperando respuesta.' },
      texto: { type: 'string', description: 'Nombre o celular (opcional).' },
      limite: { type: 'number', description: 'Máximo (1 a 50). Por defecto 20.' },
    },
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const w = ['store_id = ?']; const p: unknown[] = [s.storeId];
      const f = txt(a.filtro) || 'esperando_respuesta';
      if (f === 'esperando_respuesta') w.push("ult_de = 'cliente' AND ult_at > datetime('now','-2 days')");
      if (f === 'pidieron_asesor') w.push(ESPERA_EQUIPO);
      if (f === 'con_bot') w.push("(asignado LIKE '%Asistente%' OR asignado LIKE '%bot%')");
      if (f === 'con_persona') w.push("asignado NOT LIKE '%Asistente%' AND asignado NOT LIKE '%bot%'");
      const t = txt(a.texto).trim();
      if (t) { const d = t.replace(/\D/g, ''); if (d.length >= 7) { w.push(`${TEL10('tel')} = ?`); p.push(d.slice(-10)); } else { w.push('lower(nombre) LIKE ?'); p.push(`%${t.toLowerCase()}%`); } }
      const lim = Math.min(50, Math.max(1, Number(a.limite) || 20));
      const filas = db.prepare(`SELECT id, nombre, tel, canal, asignado, etiqueta, ult_at, ult_de, ult_texto FROM leads WHERE ${w.join(' AND ')} ORDER BY ult_at DESC LIMIT ${lim}`).all(...p) as Record<string, unknown>[];
      return { chats: filas.map((l) => ({ id: l.id, nombre: l.nombre, celular: l.tel, canal: l.canal, atiende: l.asignado, etiqueta: l.etiqueta || '', ultimo: `${l.ult_de === 'cliente' ? 'Cliente' : 'Tienda'}: ${txt(l.ult_texto).slice(0, 140)}`, hora: horaCO(l.ult_at) })) };
    },
  },
  {
    nombre: 'leer_chat', titulo: 'Leer una conversación', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Muestra los últimos mensajes de un chat (cliente, bot y equipo), con quién lo atiende y sus pedidos.',
    props: { ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre del cliente.' }, mensajes: { type: 'number', description: 'Cuántos mensajes (5 a 80). Por defecto 30.' } },
    requeridos: ['chat'],
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const l = chatDe(s, a.chat);
      const n = Math.min(80, Math.max(5, Number(a.mensajes) || 30));
      const msgs = (db.prepare('SELECT de, texto, tipo, created_at FROM messages WHERE lead_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(l.id, n) as Record<string, unknown>[]).reverse();
      const pedidos = diez(l.tel).length === 10 ? db.prepare(`SELECT numero, estado, total FROM orders WHERE store_id = ? AND (lead_id = ? OR ${TEL10('tel')} = ?) ORDER BY numero DESC LIMIT 5`).all(s.storeId, l.id, diez(l.tel)) as Record<string, unknown>[] : [];
      const quien: Record<string, string> = { cliente: 'Cliente', bot: 'Bot', vendedor: 'Equipo' };
      return {
        id: l.id, nombre: l.nombre, celular: l.tel, canal: l.canal, atiende: l.asignado, etiqueta: l.etiqueta || '', nota: l.nota_interna || '',
        pedidos: pedidos.map((o) => `DF-${o.numero} · ${o.estado} · ${pesos(o.total)}`),
        conversacion: msgs.map((m) => `[${horaCO(m.created_at)}] ${quien[txt(m.de)] || m.de}: ${txt(m.texto).trim() || `(${m.tipo})`}`),
      };
    },
  },
  {
    nombre: 'responder_chat', titulo: 'Responderle a un cliente', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Envía un mensaje de texto a UN cliente por su chat (WhatsApp, Instagram o Messenger). El chat pasa a la persona que responde (el bot deja de contestar ahí hasta que se le devuelva). Reglas para cuidar el número: solo dentro de las 24 h desde que el cliente escribió; si el cliente no ha respondido cuenta como mensaje proactivo (máximo 2 al día por cliente, nada de 9 p. m. a 7 a. m., nada si la calidad del número bajó); no se manda el mismo texto a varios clientes (para eso está remarketing); los envíos salen en fila, con espacio entre uno y otro.',
    props: { ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' }, mensaje: { type: 'string', description: 'El texto a enviar, simple y claro.' }, ...P_CONFIRMADO },
    requeridos: ['chat', 'mensaje'],
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const l = chatDe(s, a.chat);
      const mensaje = txt(a.mensaje).trim();
      if (!mensaje) fallo('Escribe el mensaje.');
      // Reglas del número: quien pidió no ser contactado, mensajes masivos y mensajes «en frío».
      if (Number(l.no_contactar)) fallo('Este cliente pidió que no le escribamos. No se le envía nada.');
      const calidad = await import('./calidad.js');
      const proactivo = txt(l.ult_de) !== 'cliente'; // el cliente no ha respondido: le escribimos nosotros primero
      if (proactivo) {
        if (esDeNoche()) fallo('El cliente no ha respondido y es de noche: entre 9 p. m. y 7 a. m. no se le escribe a quien no está esperando respuesta. Hazlo desde las 7 a. m.');
        if (calidad.frenoActivo(s.storeId)) fallo(`No se envía: ${calidad.MOTIVO_FRENO}. Solo se pueden responder chats donde el cliente escribió de último.`);
        const p = calidad.puedeEscribirle(s.storeId, txt(l.tel), txt(l.id));
        if (!p.ok) fallo(`No se envía: ${p.motivo}.`);
      }
      const recientes = (db.prepare("SELECT args, created_at FROM ia_acciones WHERE store_id = ? AND herramienta = 'responder_chat' AND ok = 1 AND created_at > datetime('now','-6 hours') ORDER BY id DESC LIMIT 300").all(s.storeId) as { args: string; created_at: string }[])
        .map((r) => ({ ...pj<Record<string, unknown>>(r.args, {}), at: r.created_at }) as Record<string, unknown>);
      const firma = firmaTexto(mensaje);
      const mismos = new Set(recientes.filter((r) => firma.length >= 12 && firmaTexto(txt(r.mensaje)) === firma).map((r) => txt(r.chat)));
      mismos.delete(txt(a.chat));
      if (mismos.size >= 2) fallo('Ese mismo mensaje ya salió a varios clientes desde la IA. Mandar lo mismo a muchos por chat es lo que Meta castiga: para eso usa remarketing (sale con plantilla aprobada, de a poco y con los topes del número).');
      const aEste = recientes.filter((r) => txt(r.chat) === txt(a.chat) || txt(r.chat) === txt(l.id) || txt(r.chat) === txt(l.tel));
      if (aEste.length >= 5) fallo('La IA ya le escribió 5 veces a este cliente en las últimas horas. Espera su respuesta.');
      const pide = confirmar(a, `Enviarle a ${l.nombre} (${l.tel}) este mensaje: «${mensaje}».${proactivo ? ' Ojo: el cliente no ha respondido, así que cuenta como mensaje proactivo (máximo 2 al día por cliente).' : ''}`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/leads/${l.id}/messages`, { texto: mensaje });
      if (proactivo && r.enviadoPorWhatsapp !== false) calidad.contarProactivo(s.storeId, txt(l.tel), 'recordatorio');
      return { ok: true, enviado: r.enviadoPorWhatsapp !== false, aviso: r.aviso || undefined };
    },
  },
  {
    nombre: 'enviar_plantilla', titulo: 'Enviar una plantilla aprobada a un cliente', tipo: 'cliente', alcance: 'tienda', soloMcp: true,
    descripcion: 'Envía a UN cliente la plantilla de WhatsApp aprobada por Meta que la persona elija (como «Enviar plantilla» en el chat del panel). Sirve aunque hayan pasado más de 24 h. Las variables se llenan solas con los datos reales del chat y su pedido (nombre, guía, dirección de la oficina…); las que mandes en «variables» reemplazan a esas. Sin «plantilla» lista las aprobadas. Si el cliente no tiene chat, con «celular» se inicia la conversación. Cuida el número: máximo 2 mensajes proactivos por cliente al día y nada de 9 p. m. a 7 a. m.',
    props: {
      ...P_TIENDA,
      chat: { type: 'string', description: 'Id del chat, celular o nombre del cliente.' },
      pedido: { type: 'string', description: 'En vez del chat: el pedido (DF-123); se usa el chat de su cliente.' },
      celular: { type: 'string', description: 'Si el cliente no tiene chat en DealFlow: su celular, para iniciar la conversación con la plantilla.' },
      nombre_cliente: { type: 'string', description: 'Con «celular»: el nombre del cliente nuevo.' },
      plantilla: { type: 'string', description: 'Nombre o id de la plantilla aprobada (ver plantillas_whatsapp).' },
      variables: { type: 'array', items: { type: 'string' }, description: 'Opcional: valores de {{1}}, {{2}}… en orden. Vacío = se llena solo con los datos del cliente.' },
      bot_atiende: { type: 'boolean', description: 'Quién atiende lo que responda el cliente: true (por defecto) el bot; false, el equipo.' },
      ...P_CONFIRMADO,
    },
    async ejecutar(a, s) {
      exigir(s, 'chats');
      type Plantilla = { id: string; nombre: string; categoria: string; cuerpo: string; encabezado: string; variables: number; campos: string[] };
      const todas = ((await api(s, 'GET', '/plantillas-aprobadas')).plantillas || []) as Plantilla[];
      if (!todas.length) fallo('Esta tienda no tiene plantillas aprobadas por Meta todavía.');
      if (!a.plantilla) return { plantillas: todas.map((p) => ({ nombre: p.nombre, categoria: p.categoria, variables: p.variables, texto: p.cuerpo.slice(0, 220) })) };
      const p = elegirOpcion(todas, txt(a.plantilla), 'las plantillas aprobadas');
      // A quién: el chat, el chat del cliente del pedido, o un celular nuevo.
      let l: Record<string, unknown> | undefined;
      let o: Record<string, unknown> | undefined;
      if (a.chat) l = chatDe(s, a.chat);
      else if (a.pedido) {
        o = pedidoDe(s, a.pedido);
        l = (db.prepare('SELECT * FROM leads WHERE store_id = ? AND id = ?').get(s.storeId, txt(o.lead_id))
          || (diez(o.tel).length >= 7 ? db.prepare(`SELECT * FROM leads WHERE store_id = ? AND ${TEL10('tel')} = ? ORDER BY ult_at DESC LIMIT 1`).get(s.storeId, diez(o.tel)) : undefined)) as Record<string, unknown> | undefined;
      }
      const telNuevo = !l ? diez(a.celular || o?.tel) : '';
      if (!l && telNuevo.length < 10) fallo(a.pedido ? `El cliente del pedido DF-${o!.numero} no tiene chat en DealFlow ni un celular válido. Dame su celular.` : 'Dime el chat, el pedido o el celular del cliente.');
      const tel = l ? txt(l.tel) : telNuevo;
      const nombre = l ? txt(l.nombre) : txt(a.nombre_cliente || o?.cliente) || tel;
      if (!l) exigir(s, 'iniciar_conversacion');
      // Reglas del número (las mismas de responder_chat).
      if (l && Number(l.no_contactar)) fallo('Este cliente pidió que no le escribamos. No se le envía nada.');
      if (esDeNoche()) fallo('Entre 9 p. m. y 7 a. m. no se le escribe a un cliente con plantilla. Hazlo desde las 7 a. m.');
      const calidad = await import('./calidad.js');
      const esMarketing = /marketing/i.test(p.categoria);
      if (esMarketing && calidad.frenoActivo(s.storeId)) fallo(`No se envía: ${calidad.MOTIVO_FRENO}. Las plantillas de avisos de pedido sí se pueden mandar.`);
      const puede = calidad.puedeEscribirle(s.storeId, tel, l ? txt(l.id) : null);
      if (!puede.ok) fallo(`No se envía: ${puede.motivo}.`);
      const ya = (db.prepare("SELECT args FROM ia_acciones WHERE store_id = ? AND herramienta = 'enviar_plantilla' AND ok = 1 AND created_at > datetime('now','-12 hours')").all(s.storeId) as { args: string }[])
        .map((r) => pj<Record<string, unknown>>(r.args, {})).some((r) => normal(r.plantilla) === normal(a.plantilla) && [txt(r.chat), txt(r.pedido), txt(r.celular)].some((x) => x && [txt(a.chat), txt(a.pedido), txt(a.celular)].includes(x)));
      if (ya) fallo(`A este cliente ya se le mandó la plantilla «${p.nombre}» en las últimas 12 horas desde la IA.`);
      // Variables: las del chat y su pedido; las que se manden ganan.
      const dadas = (Array.isArray(a.variables) ? a.variables : []).map((x) => txt(x).trim());
      let params: string[] = [];
      if (l) params = (((await api(s, 'GET', `/leads/${l.id}/plantilla-datos?plantillaId=${encodeURIComponent(p.id)}`)).params || []) as string[]).map(txt);
      params = Array.from({ length: p.variables }, (_, i) => dadas[i] || params[i] || '');
      const faltan = params.map((v, i) => (v ? '' : `{{${i + 1}}}${p.campos?.[i] ? ` (${p.campos[i]})` : ''}`)).filter(Boolean);
      if (faltan.length) fallo(`Falta llenar ${faltan.join(', ')} de «${p.nombre}»: no está en el chat ni en su pedido. Mándalo en «variables».`);
      const texto = p.cuerpo.replace(/\{\{(\d+)\}\}/g, (_m, n) => params[Number(n) - 1] || `{{${n}}}`);
      const bot = a.bot_atiende !== false;
      const pide = confirmar(a, `Enviarle a ${nombre} (${tel})${l ? '' : ', que no tiene chat en DealFlow (se crea),'} la plantilla «${p.nombre}»:\n«${texto}»\nLo que responda lo atiende ${bot ? 'el bot' : 'el equipo'}. Cuenta como mensaje proactivo (máximo 2 al día por cliente).`);
      if (pide) return pide;
      if (l) {
        await api(s, 'POST', `/leads/${l.id}/enviar-plantilla`, { plantillaId: p.id, params, asistente: bot });
      } else {
        const r = await api(s, 'POST', '/leads/iniciar-plantilla', { plantillaId: p.id, contactos: [{ tel: telNuevo, nombre }], params, asistente: bot });
        const x = ((r.resultados || []) as { ok: boolean; error?: string }[])[0];
        if (!x?.ok) fallo(x?.error || 'WhatsApp no envió la plantilla.');
      }
      calidad.contarProactivo(s.storeId, tel, esMarketing ? 'remarketing' : 'novedad');
      return { ok: true, enviada: p.nombre, a: nombre, texto };
    },
  },
  {
    nombre: 'enviar_archivo_chat', titulo: 'Enviar fotos o archivos por el chat', tipo: 'cliente', alcance: 'tienda', soloMcp: true,
    descripcion: 'Envía a UN cliente por su chat las fotos de un producto (o de una variante: talla/color) que están en DealFlow, o una imagen/PDF/video desde un enlace. Como en el panel: solo dentro de las 24 h desde que el cliente escribió (si no, usa enviar_plantilla) y el chat pasa a la persona. Máximo 4 archivos por vez, con pausa entre uno y otro.',
    props: {
      ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' },
      producto: { type: 'string', description: 'Producto del que se mandan las fotos.' },
      variante: { type: 'string', description: 'Opcional: la variante (ej. «M · Negro»); si tiene fotos propias se mandan esas.' },
      url: { type: 'string', description: 'En vez del producto: enlace (https) de la imagen, PDF o video.' },
      cuantas: { type: 'number', description: 'Cuántas fotos del producto (1 a 4, por defecto 1).' },
      texto: { type: 'string', description: 'Texto que acompaña la primera foto (opcional).' }, ...P_CONFIRMADO,
    },
    requeridos: ['chat'],
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const l = chatDe(s, a.chat);
      if (Number(l.no_contactar)) fallo('Este cliente pidió que no le escribamos. No se le envía nada.');
      const { ventanaDeLead } = await import('./wa.js');
      const v = ventanaDeLead(s.storeId, txt(l.id));
      if (v.aplica && !v.abierta) fallo('Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no deja mandarle fotos. Escríbele primero con una plantilla (enviar_plantilla) y, cuando responda, le mandas las fotos.');
      let fuentes: string[] = []; let que = '';
      if (a.url) {
        if (!/^https:\/\//i.test(txt(a.url))) fallo('El enlace tiene que empezar por https://');
        fuentes = [txt(a.url)]; que = 'el archivo del enlace';
      } else if (a.producto) {
        const p = productoDe(s, a.producto);
        let fotos: string[] = [];
        if (a.variante) {
          const vars = db.prepare('SELECT id, label, fotos_subidas FROM variants WHERE product_id = ?').all(txt(p.id)) as { id: string; label: string; fotos_subidas: string }[];
          const vv = elegirOpcion(vars.map((x) => ({ ...x, nombre: x.label })), txt(a.variante), `las variantes de ${p.nombre}`);
          fotos = pj<string[]>(vv.fotos_subidas, []);
          // Foto del color/talla en las opciones del producto.
          if (!fotos.length) for (const g of pj<{ valores?: { valor?: string; foto?: string }[] }[]>(txt(p.opciones), [])) for (const x of g.valores || []) if (x.foto && x.valor && normal(vv.label).split(' · ').includes(normal(x.valor))) fotos.push(x.foto);
          que = `${p.nombre} «${vv.label}»`;
        }
        if (!fotos.length) { fotos = pj<string[]>(txt(p.fotos_subidas), []); que = que ? `${que} (no tiene fotos propias: van las del producto)` : txt(p.nombre); }
        fuentes = fotos.filter(Boolean).slice(0, Math.min(4, Math.max(1, Number(a.cuantas) || 1)));
        if (!fuentes.length) fallo(`El producto ${p.nombre} no tiene fotos subidas en DealFlow.`);
      } else fallo('Dime el producto (y si quieres la variante) o el enlace del archivo.');
      const pide = confirmar(a, `Enviarle a ${l.nombre} (${l.tel}) ${a.url ? `el archivo ${txt(a.url)}` : `${fuentes.length > 1 ? `${fuentes.length} fotos` : 'la foto'} de ${que}`}${a.texto ? ` con el texto «${txt(a.texto)}»` : ''}. El chat pasa a ti (el bot deja de contestar ahí hasta que se lo devuelvas).`);
      if (pide) return pide;
      const fs = await import('node:fs'); const { mediaPath } = await import('./media.js');
      const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', pdf: 'application/pdf' };
      let enviadas = 0; const avisos: string[] = [];
      for (let i = 0; i < fuentes.length; i++) {
        const f = fuentes[i];
        let buf: Buffer; let mime = MIME[(f.split('?')[0].split('.').pop() || '').toLowerCase()] || '';
        const local = f.match(/^\/api\/media\/([^/]+)\/([^/?#]+)/);
        if (local) {
          const ruta = mediaPath(local[1], decodeURIComponent(local[2]));
          if (!fs.existsSync(ruta)) { avisos.push(`No encontré el archivo ${local[2]}.`); continue; }
          buf = fs.readFileSync(ruta);
        } else if (/^https?:\/\//i.test(f)) {
          const r = await fetch(f, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
          if (!r?.ok) { avisos.push(`No se pudo bajar ${f}.`); continue; }
          buf = Buffer.from(await r.arrayBuffer());
          mime = (r.headers.get('content-type') || '').split(';')[0].trim() || mime;
        } else { avisos.push(`Archivo no válido: ${f}.`); continue; }
        if (buf.length > 15 * 1024 * 1024) { avisos.push('Un archivo pesa más de 15 MB: WhatsApp no lo deja enviar.'); continue; }
        if (!/^(image|video)\/|^application\/pdf$/.test(mime)) { avisos.push(`El archivo ${f.split('/').pop()} no es imagen, video ni PDF.`); continue; }
        const nombre = decodeURIComponent(f.split('?')[0].split('/').pop() || 'archivo');
        const r = await api(s, 'POST', `/leads/${l.id}/media`, { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, nombre, caption: i === 0 ? txt(a.texto) : '' });
        if (r.enviadoPorWhatsapp === false) avisos.push(txt(r.aviso) || 'WhatsApp no lo envió.'); else enviadas++;
        if (i < fuentes.length - 1) await new Promise((ok) => setTimeout(ok, 3000));
      }
      if (!enviadas) fallo(avisos.join(' ') || 'No se envió nada.');
      return { ok: true, enviadas, avisos: avisos.length ? avisos : undefined };
    },
  },
  {
    nombre: 'asignar_chat', titulo: 'Pasar un chat al bot o a una persona', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Devuelve el chat al bot (vuelve a responder solo) o lo pasa a una persona del equipo. También cambia la etiqueta o la nota interna del chat.',
    props: {
      ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' },
      atiende: { type: 'string', description: '«bot» para devolverlo al asistente, o el nombre de la persona del equipo.' },
      etiqueta: { type: 'string', description: 'Etiqueta nueva (opcional; vacío la quita).' },
      nota: { type: 'string', description: 'Nota interna (opcional).' },
    },
    requeridos: ['chat'],
    async ejecutar(a, s) {
      exigir(s, 'chats');
      const l = chatDe(s, a.chat);
      const body: Record<string, unknown> = {};
      if (a.atiende) body.asignado = /^(bot|asistente|ia)$/i.test(txt(a.atiende).trim()) ? 'Asistente (bot)' : txt(a.atiende).trim();
      if (a.etiqueta !== undefined) body.etiqueta = txt(a.etiqueta);
      if (a.nota !== undefined) body.notaInterna = txt(a.nota);
      if (!Object.keys(body).length) fallo('Dime qué cambiar: a quién pasarlo, la etiqueta o la nota.');
      await api(s, 'PATCH', `/leads/${l.id}`, body);
      if (body.asignado === 'Asistente (bot)') db.prepare('UPDATE leads SET seguimiento_nivel = 0 WHERE id = ?').run(l.id);
      return { ok: true, chat: l.nombre, ...body };
    },
  },
  {
    nombre: 'pedido_del_chat', titulo: 'Pedido pendiente en un chat', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Revisa el último resumen de pedido que vio el cliente en el chat y su pedido más reciente. Si el resumen todavía no tiene pedido, lo muestra listo para crear con crear_pedido_del_resumen.',
    props: { ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' } }, requeridos: ['chat'],
    async ejecutar(a, s) { exigir(s, 'pedidos'); const l = chatDe(s, a.chat); return await api(s, 'GET', `/leads/${l.id}/pedido-reciente`); },
  },
  {
    nombre: 'crear_pedido_del_resumen', titulo: 'Crear el pedido del último resumen del chat', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Crea el pedido con el último resumen que vio el cliente en el chat (repartiendo el total acordado) y lo deja confirmado: se le avisa por WhatsApp y sale a despacho.',
    props: { ...P_TIENDA, chat: { type: 'string', description: 'Id del chat, celular o nombre.' }, ...P_CONFIRMADO }, requeridos: ['chat'],
    async ejecutar(a, s) {
      exigir(s, 'pedidos_editar');
      const l = chatDe(s, a.chat);
      const rec = await api(s, 'GET', `/leads/${l.id}/pedido-reciente`);
      const pc = rec.porCrear as { items: { qty: number; nombre: string; precio: number }[]; total: number; ciudad: string; direccion: string } | null;
      if (!pc) fallo('En este chat no hay un resumen nuevo sin pedido.');
      const pide = confirmar(a, `Crear y confirmar el pedido de ${l.nombre}: ${pc!.items.map((i) => `${i.qty}× ${i.nombre}`).join(', ')}; total ${pesos(pc!.total)}; envío a ${pc!.direccion}, ${pc!.ciudad}. Se le avisa por WhatsApp y sale a despacho.${conAlerta(alertaDevoluciones(s.storeId, l.tel))}`);
      if (pide) return pide;
      const r = await api(s, 'POST', `/leads/${l.id}/crear-desde-resumen`);
      return { ok: true, pedido: r.id };
    },
  },

  // ─── Productos ───
  {
    nombre: 'listar_productos', titulo: 'Ver el catálogo', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Productos de la tienda con precio, precio de promoción, variantes (talla/color) y stock. Puede buscar por nombre.',
    props: { ...P_TIENDA, texto: { type: 'string', description: 'Buscar por nombre (opcional).' }, con_variantes: { type: 'boolean', description: 'Incluir variantes y stock. Por defecto true.' } },
    async ejecutar(a, s) {
      exigir(s, 'productos');
      const t = txt(a.texto).trim().toLowerCase();
      const prods = db.prepare(`SELECT id, nombre, precio, precio_promo, tipo, despacho_proveedor FROM products WHERE store_id = ? ${t ? 'AND lower(nombre) LIKE ?' : ''} ORDER BY nombre LIMIT 80`).all(...(t ? [s.storeId, `%${t}%`] : [s.storeId])) as Record<string, unknown>[];
      const vs = db.prepare('SELECT id, label, stock, sku FROM variants WHERE product_id = ? ORDER BY orden, rowid');
      return {
        total: prods.length,
        productos: prods.map((p) => ({
          id: p.id, nombre: p.nombre, precio: pesos(p.precio), promo: Number(p.precio_promo) ? pesos(p.precio_promo) : '', tipo: p.tipo, despacha: p.despacho_proveedor || '',
          ...(a.con_variantes === false ? {} : { variantes: (vs.all(p.id) as Record<string, unknown>[]).map((v) => ({ id: v.id, variante: v.label, stock: v.stock, sku: v.sku || '' })) }),
        })),
      };
    },
  },
  {
    nombre: 'editar_producto', titulo: 'Cambiar precio o datos de un producto', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Cambia el precio, el precio de promoción (0 la quita), el nombre o la descripción de un producto. El bot usa el nuevo precio de inmediato.',
    props: {
      ...P_TIENDA, producto: { type: 'string', description: 'Nombre o id del producto.' },
      precio: { type: 'number', description: 'Precio nuevo.' }, precio_promo: { type: 'number', description: 'Precio de promoción por unidad (0 la quita).' },
      nombre: { type: 'string', description: 'Nombre nuevo.' }, descripcion: { type: 'string', description: 'Descripción nueva.' },
    },
    requeridos: ['producto'],
    async ejecutar(a, s) {
      exigir(s, 'productos_editar');
      const p = productoDe(s, a.producto);
      const body: Record<string, unknown> = {};
      if (a.precio !== undefined) body.precio = Math.max(0, Math.round(Number(a.precio) || 0));
      if (a.precio_promo !== undefined) body.precioPromo = Math.max(0, Math.round(Number(a.precio_promo) || 0));
      if (a.nombre) body.nombre = txt(a.nombre).trim();
      if (a.descripcion !== undefined) body.descripcion = txt(a.descripcion);
      if (!Object.keys(body).length) fallo('Dime qué cambiar del producto.');
      const r = await api(s, 'PATCH', `/products/${p.id}`, body);
      return { ok: true, producto: p.nombre, cambiado: Object.keys(body), aviso: r.bloqueado ? 'Es un producto de la biblioteca: solo se cambia el precio y la promo.' : undefined };
    },
  },
  {
    nombre: 'variantes_producto', titulo: 'Ver, agregar o quitar variantes de un producto', tipo: 'cambiar', alcance: 'tienda', soloMcp: true,
    descripcion: 'Las variantes (tallas, colores…) de un producto, como en el panel. «ver» las lista con su stock, su vínculo con Effi y los pedidos abiertos que las usan. «agregar» / «quitar»: si el producto tiene opciones (ej. Talla: S, M, L × Color), se agrega o quita un VALOR de una opción y las variantes se arman solas (todas las combinaciones); si no tiene opciones, se agregan o quitan variantes sueltas por su nombre.',
    props: {
      ...P_TIENDA, producto: { type: 'string', description: 'Nombre o id del producto.' },
      accion: { type: 'string', enum: ['ver', 'agregar', 'quitar'], description: 'Qué hacer (por defecto «ver»).' },
      valores: { type: 'array', items: { type: 'string' }, description: 'Con opciones: los valores a agregar o quitar (ej. ["XL"]). Sin opciones: las variantes completas (ej. ["XL · Negro"]).' },
      opcion: { type: 'string', description: 'Con opciones: a cuál opción (ej. «Talla»). Si el producto tiene una sola, no hace falta.' },
      stock: { type: 'number', description: 'Stock de las variantes nuevas (por defecto 0).' }, ...P_CONFIRMADO,
    },
    requeridos: ['producto'],
    async ejecutar(a, s) {
      exigir(s, 'productos_editar');
      const p = productoDe(s, a.producto);
      type Grupo = { nombre: string; valores: { valor: string; foto?: string }[] };
      const grupos = pj<Grupo[]>(txt(p.opciones), []).filter((g) => (g.valores || []).some((v) => txt(v.valor).trim()));
      const vars = db.prepare("SELECT id, label, stock, COALESCE(json_extract(refs,'$.effi_id'),'') effi FROM variants WHERE product_id = ? ORDER BY orden").all(txt(p.id)) as { id: string; label: string; stock: number; effi: string }[];
      // Pedidos abiertos que usan cada variante (para no dejarlos sin su variante).
      const abiertos = (vid: string) => (db.prepare("SELECT o.numero FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.variant_id = ? AND o.estado NOT IN ('Entregado','Cancelado','Devuelto') LIMIT 10").all(vid) as { numero: number }[]).map((x) => `DF-${x.numero}`);
      const accion = txt(a.accion) || 'ver';
      if (accion === 'ver') {
        return { producto: p.nombre, opciones: grupos.map((g) => ({ opcion: g.nombre, valores: g.valores.map((v) => v.valor) })),
          variantes: vars.map((v) => ({ variante: v.label, stock: v.stock, effi: v.effi ? `#${v.effi}` : 'sin vincular', pedidosAbiertos: abiertos(v.id) })) };
      }
      const valores = (Array.isArray(a.valores) ? a.valores : []).map((x) => txt(x).trim()).filter(Boolean);
      if (!valores.length) fallo(`Dime qué ${grupos.length ? 'valores' : 'variantes'} ${accion === 'agregar' ? 'agregar' : 'quitar'}.`);
      const stock = Math.max(0, Math.round(Number(a.stock) || 0));
      if (grupos.length) {
        const g = grupos.length === 1 && !a.opcion ? grupos[0] : a.opcion ? elegirOpcion(grupos.map((x) => ({ ...x, id: x.nombre })), txt(a.opcion), `las opciones de ${p.nombre}`) : fallo(`¿A cuál opción? ${grupos.map((x) => x.nombre).join(' · ')}.`);
        const actuales = g.valores.map((v) => txt(v.valor));
        const otras = grupos.filter((x) => x.nombre !== g.nombre).reduce((n, x) => n * x.valores.filter((v) => txt(v.valor).trim()).length, 1);
        let nuevos: Grupo['valores'];
        let texto: string;
        if (accion === 'agregar') {
          const add = valores.filter((v) => !actuales.some((x) => normal(x) === normal(v)));
          if (!add.length) fallo(`${g.nombre} ya tiene ${valores.join(', ')}.`);
          nuevos = [...g.valores, ...add.map((valor) => ({ valor }))];
          texto = `Agregar a «${g.nombre}» de ${p.nombre}: ${add.join(', ')}. Se crean ${add.length * otras} variante(s) nueva(s) con stock 0 (luego se ajusta con cambiar_stock).`;
        } else {
          const quita = actuales.filter((x) => valores.some((v) => normal(v) === normal(x)));
          if (!quita.length) fallo(`«${g.nombre}» no tiene ${valores.join(', ')}. Tiene: ${actuales.join(', ')}.`);
          if (quita.length === actuales.length) fallo(`No puedo dejar «${g.nombre}» sin valores.`);
          nuevos = g.valores.filter((v) => !quita.includes(txt(v.valor)));
          const caen = vars.filter((v) => v.label.split(' · ').some((t) => quita.some((q) => normal(q) === normal(t))));
          const usados = caen.flatMap((v) => abiertos(v.id));
          texto = `Quitar de «${g.nombre}» de ${p.nombre}: ${quita.join(', ')}. Se borran ${caen.length} variante(s): ${caen.map((v) => `${v.label} (stock ${v.stock})`).join(', ')}.${usados.length ? ` OJO: hay pedidos abiertos con esas variantes (${usados.join(', ')}); quedarían sin variante para despachar.` : ''}`;
        }
        const pide = confirmar(a, texto);
        if (pide) return pide;
        const todos = pj<Grupo[]>(txt(p.opciones), []).map((x) => (x.nombre === g.nombre ? { ...x, valores: nuevos } : x));
        await api(s, 'PATCH', `/products/${p.id}`, { opciones: todos });
        const ahora = db.prepare('SELECT label FROM variants WHERE product_id = ? ORDER BY orden').all(txt(p.id)) as { label: string }[];
        return { ok: true, variantes: ahora.map((v) => v.label) };
      }
      // Sin opciones: variantes sueltas.
      if (accion === 'agregar') {
        const add = valores.filter((v) => !vars.some((x) => normal(x.label) === normal(v)));
        if (!add.length) fallo(`${p.nombre} ya tiene esas variantes.`);
        const pide = confirmar(a, `Agregar a ${p.nombre} la(s) variante(s): ${add.join(', ')} con stock ${stock}.`);
        if (pide) return pide;
        for (const label of add) await api(s, 'POST', `/products/${p.id}/variants`, { label, stock });
        return { ok: true, agregadas: add };
      }
      // Cada valor: la variante exacta; si no, todas las que tengan ese valor («Verde» → M · Verde y L · Verde).
      const quitar = [...new Map(valores.flatMap((v) => {
        const exacta = vars.filter((x) => normal(x.label) === normal(v));
        if (exacta.length) return exacta;
        const conValor = vars.filter((x) => x.label.split(/\s*·\s*/).some((t) => normal(t) === normal(v)));
        return conValor.length ? conValor : [elegirOpcion(vars.map((x) => ({ ...x, nombre: x.label })), v, `las variantes de ${p.nombre}`)];
      }).map((x) => [x.id, x])).values()];
      if (quitar.length === vars.length) fallo(`Eso borraría todas las variantes de ${p.nombre}.`);
      const usados = quitar.flatMap((v) => abiertos(v.id));
      const pide = confirmar(a, `Borrar de ${p.nombre} la(s) variante(s): ${quitar.map((v) => `${v.label} (stock ${v.stock})`).join(', ')}.${usados.length ? ` OJO: hay pedidos abiertos con esas variantes (${usados.join(', ')}).` : ''}`);
      if (pide) return pide;
      for (const v of quitar) await api(s, 'DELETE', `/variants/${v.id}`);
      return { ok: true, borradas: quitar.map((v) => v.label) };
    },
  },
  {
    nombre: 'cambiar_stock', titulo: 'Cambiar el stock', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Pone el stock de una variante (talla/color) o de un producto de variante única.',
    props: { ...P_TIENDA, producto: { type: 'string', description: 'Nombre o id del producto.' }, variante: { type: 'string', description: 'La variante como sale en listar_productos (ej. «M · Negro»). Vacío si el producto no tiene variantes.' }, stock: { type: 'number', description: 'Unidades disponibles.' } },
    requeridos: ['producto', 'stock'],
    async ejecutar(a, s) {
      exigir(s, 'productos_editar');
      const p = productoDe(s, a.producto);
      const vars = db.prepare('SELECT id, label FROM variants WHERE product_id = ?').all(p.id) as { id: string; label: string }[];
      const q = txt(a.variante).trim().toLowerCase();
      const v = q ? vars.find((x) => x.label.toLowerCase() === q) || vars.find((x) => x.label.toLowerCase().includes(q)) : vars.length === 1 ? vars[0] : undefined;
      if (!v) fallo(`Dime la variante. Las de ${p.nombre} son: ${vars.map((x) => x.label).join(', ')}.`);
      await api(s, 'PATCH', `/variants/${v!.id}`, { stock: Math.max(0, Math.round(Number(a.stock) || 0)) });
      return { ok: true, producto: p.nombre, variante: v!.label, stock: Math.max(0, Math.round(Number(a.stock) || 0)) };
    },
  },
  {
    nombre: 'leer_link_producto', titulo: 'Leer un producto desde un link', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Abre el link de un producto (proveedor, tienda o catálogo) y saca su nombre, descripción, precio y fotos. Úsalo antes de crear_producto cuando te pasen un link. El precio que se ve allá es del proveedor: pregúntale a la persona a cuánto lo va a vender.',
    props: { ...P_TIENDA, link: { type: 'string', description: 'La dirección web del producto.' } }, requeridos: ['link'],
    async ejecutar(a) {
      const r = await bajar(txt(a.link).trim(), 3_000_000);
      if (!/html|xml|text/.test(r.tipo)) fallo('Ese link no es una página web.');
      const html = r.buffer.toString('utf8');
      const out = { titulo: desHtml(meta(html, 'og:title') || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || ''), descripcion: desHtml(meta(html, 'og:description') || meta(html, 'description')).slice(0, 1200), precio: Number(String(meta(html, 'product:price:amount') || meta(html, 'og:price:amount')).replace(/[^\d.]/g, '')) || 0, moneda: meta(html, 'product:price:currency') || '', fotos: [] as string[] };
      const fotos = new Set<string>();
      const og = meta(html, 'og:image'); if (og) fotos.add(og);
      for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
          const j = JSON.parse(m[1]); const lista = Array.isArray(j) ? j : j['@graph'] || [j];
          for (const x of lista) {
            if (!/product/i.test(String(x?.['@type'] || ''))) continue;
            out.titulo = out.titulo || desHtml(String(x.name || '')); out.descripcion = out.descripcion || desHtml(String(x.description || '')).slice(0, 1200);
            for (const im of [x.image].flat()) if (typeof im === 'string') fotos.add(im); else if (im?.url) fotos.add(String(im.url));
            const of = [x.offers].flat()[0]; if (of && !out.precio) { out.precio = Number(of.price || of.lowPrice) || 0; out.moneda = out.moneda || String(of.priceCurrency || ''); }
          }
        } catch { /* JSON roto */ }
      }
      out.fotos = [...fotos].map((f) => { try { return new URL(f, r.final).toString(); } catch { return ''; } }).filter((f) => /^https?:/.test(f)).slice(0, 8);
      if (!out.titulo && !out.fotos.length) fallo('No pude leer el producto en esa página (puede que pida iniciar sesión). Pídele a la persona el nombre, el precio y los links de las fotos.');
      return out;
    },
  },
  {
    nombre: 'crear_producto', titulo: 'Crear un producto', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Crea un producto con nombre, precio, stock, descripción, fotos (links de imágenes, por ejemplo los que trae leer_link_producto) y variantes (talla, color…). El bot lo empieza a vender de inmediato.',
    props: {
      ...P_TIENDA, nombre: { type: 'string', description: 'Nombre del producto.' }, precio: { type: 'number', description: 'Precio de venta.' }, stock: { type: 'number', description: 'Stock inicial (opcional).' },
      descripcion: { type: 'string', description: 'Descripción para el bot y la landing (opcional).' },
      caracteristicas: { type: 'string', description: 'Características: material, medidas, cuidados… (opcional).' },
      fotos: { type: 'array', items: { type: 'string' }, description: 'Links de las fotos (https), hasta 8.' },
      variantes: { type: 'array', items: { type: 'object' }, description: 'Opciones: [{nombre:"Talla", valores:["S","M","L"]}, {nombre:"Color", valores:["Negro","Blanco"]}].' },
    },
    requeridos: ['nombre', 'precio'],
    async ejecutar(a, s) {
      exigir(s, 'productos_editar');
      const r = await api(s, 'POST', '/products', { nombre: txt(a.nombre).trim(), precio: Math.round(Number(a.precio) || 0), stock: Math.max(0, Math.round(Number(a.stock) || 0)) });
      const id = txt(r.id);
      const cambios: Record<string, unknown> = {};
      const avisos: string[] = [];
      if (Array.isArray(a.fotos) && a.fotos.length) {
        const { saveOutgoingMedia } = await import('./media.js');
        const urls: string[] = [];
        for (const f of (a.fotos as unknown[]).map(txt).slice(0, 8)) {
          try {
            const d = await bajar(f, 8_000_000);
            if (!/^image\/(jpeg|png|webp|gif)$/.test(d.tipo)) { avisos.push(`no es una imagen: ${f.slice(0, 80)}`); continue; }
            const g = saveOutgoingMedia(s.storeId, `data:${d.tipo};base64,${d.buffer.toString('base64')}`, 'foto');
            if (g) urls.push(g.url);
          } catch (e) { avisos.push(`no se pudo bajar ${f.slice(0, 80)}: ${(e as Error).message}`); }
        }
        if (urls.length) cambios.fotosSubidas = urls;
      }
      if (a.descripcion) cambios.descripcion = txt(a.descripcion);
      if (a.caracteristicas) cambios.caracteristicas = txt(a.caracteristicas);
      if (Array.isArray(a.variantes) && a.variantes.length) {
        cambios.opciones = (a.variantes as Record<string, unknown>[]).slice(0, 3).map((g) => ({ nombre: txt(g.nombre).trim().slice(0, 40), valores: (Array.isArray(g.valores) ? g.valores : []).map(txt).filter(Boolean).slice(0, 30).map((v) => ({ valor: v.slice(0, 40), foto: '' })) })).filter((g) => g.nombre && g.valores.length);
      }
      if (Object.keys(cambios).length) await api(s, 'PATCH', `/products/${id}`, cambios);
      return { ok: true, id, fotos: (cambios.fotosSubidas as string[] | undefined)?.length || 0, variantes: (cambios.opciones as unknown[] | undefined)?.length ? 'creadas (el stock de cada una arranca en 0: ponlo con cambiar_stock)' : 'sin variantes', avisos: avisos.length ? avisos : undefined };
    },
  },

  // ─── Asistente (bot) ───
  {
    nombre: 'ver_asistente', titulo: 'Ver cómo está configurado el bot', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Instrucciones de venta, reglas, preguntas frecuentes, datos del negocio, estilo y si el mensaje de actividad está encendido.',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) {
      const a = db.prepare('SELECT nombre, instrucciones, reglas, estilo, seguimiento_on FROM assistants WHERE store_id = ?').get(s.storeId) as Record<string, unknown> | undefined;
      const e = pj<Record<string, unknown>>(txt(a?.estilo), {});
      return {
        nombre: a?.nombre || '', instrucciones: a?.instrucciones || '', reglas: pj(txt(a?.reglas) || '[]', []),
        preguntasFrecuentes: e.faqs || [], negocio: e.negocio || {}, nuncaDebe: e.prohibido || '',
        estilo: { trato: e.trato, emojis: e.emojis, largo: e.largo, personalidad: e.personalidad, insistencia: e.insistencia },
        mensajeDeActividad: a?.seguimiento_on ? ((e.seguimiento as { personalizado?: boolean })?.personalizado ? 'encendido (personalizado)' : 'encendido (5 min, 30 min y 1 h)') : 'apagado',
      };
    },
  },
  {
    nombre: 'editar_asistente', titulo: 'Enseñarle algo al bot', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Cambia lo que sabe y hace el bot: agrega o quita reglas, agrega una pregunta frecuente, agrega o reemplaza las instrucciones de venta, o cambia lo que «nunca debe» decir. Aplica de inmediato en los chats.',
    props: {
      ...P_TIENDA,
      agregar_regla: { type: 'string', description: 'Regla nueva (ej. «Nunca ofrezcas descuentos mayores al 10%»).' },
      quitar_regla: { type: 'string', description: 'Texto (o parte) de la regla a quitar.' },
      pregunta: { type: 'string', description: 'Pregunta frecuente nueva.' }, respuesta: { type: 'string', description: 'Respuesta de esa pregunta.' },
      agregar_instrucciones: { type: 'string', description: 'Texto que se suma al final de las instrucciones de venta.' },
      reemplazar_instrucciones: { type: 'string', description: 'Instrucciones de venta completas nuevas (reemplaza las actuales; úsalo solo si lo piden).' },
      nunca_debe: { type: 'string', description: 'Lo que el bot nunca debe hacer o decir (reemplaza lo actual).' },
    },
    async ejecutar(a, s) {
      exigirDueno(s);
      const fila = db.prepare('SELECT nombre, instrucciones, reglas, estilo, seguimiento_on FROM assistants WHERE store_id = ?').get(s.storeId) as Record<string, unknown> | undefined;
      let instrucciones = txt(fila?.instrucciones);
      let reglas = pj<string[]>(txt(fila?.reglas) || '[]', []);
      const estilo = pj<Record<string, unknown>>(txt(fila?.estilo), {});
      const hecho: string[] = [];
      if (a.agregar_regla) { reglas.push(txt(a.agregar_regla).trim()); hecho.push('regla agregada'); }
      if (a.quitar_regla) {
        const q = txt(a.quitar_regla).toLowerCase(); const antes = reglas.length;
        reglas = reglas.filter((r) => !r.toLowerCase().includes(q));
        if (reglas.length === antes) fallo(`No encontré una regla con «${a.quitar_regla}».`);
        hecho.push(`${antes - reglas.length} regla(s) quitada(s)`);
      }
      if (a.pregunta && a.respuesta) { estilo.faqs = [...((estilo.faqs as unknown[]) || []), { pregunta: txt(a.pregunta).trim(), respuesta: txt(a.respuesta).trim() }]; hecho.push('pregunta frecuente agregada'); }
      if (a.reemplazar_instrucciones) { instrucciones = txt(a.reemplazar_instrucciones).trim(); hecho.push('instrucciones reemplazadas'); }
      else if (a.agregar_instrucciones) { instrucciones = `${instrucciones.trim()}\n\n${txt(a.agregar_instrucciones).trim()}`.trim(); hecho.push('instrucciones ampliadas'); }
      if (a.nunca_debe !== undefined) { estilo.prohibido = txt(a.nunca_debe); hecho.push('«nunca debe» actualizado'); }
      if (!hecho.length) fallo('Dime qué cambiarle al bot.');
      await api(s, 'PUT', '/assistant', { instrucciones, reglas, nombre: txt(fila?.nombre), seguimientoActivo: !!fila?.seguimiento_on, estilo });
      return { ok: true, hecho };
    },
  },

  // ─── Tienda en línea (landings) ───
  {
    nombre: 'listar_landings', titulo: 'Ver las landings', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Páginas de venta (landings) de la tienda en línea: nombre, dirección, si están publicadas, visitas y pedidos.',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) {
      const r = await api(s, 'GET', '/landings');
      return { landings: ((r.landings as Record<string, unknown>[]) || []).map((l) => ({ id: l.id, nombre: l.nombre, url: l.url, estado: l.estado, visitas: l.vistas, pedidos: l.pedidos, conCodigoPropio: l.modoCodigo })), dominio: r.dominio };
    },
  },
  {
    nombre: 'ver_landing', titulo: 'Ver una landing', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Todo el contenido de una landing (textos, precios, ofertas, fotos, colores) y si usa código propio.',
    props: { ...P_TIENDA, landing: { type: 'string', description: 'Id o nombre de la landing.' } }, requeridos: ['landing'],
    async ejecutar(a, s) { const l = landingDe(s, a.landing); const r = await api(s, 'GET', `/landings/${l.id}`); const c = await api(s, 'GET', `/landings/${l.id}/codigo`).catch(() => null); return { ...(r.landing as object), codigoPropio: c ? { activo: c.modo, avisos: c.avisos } : null }; },
  },
  {
    nombre: 'crear_landing', titulo: 'Crear una landing', tipo: 'cambiar', alcance: 'tienda',
    descripcion: `Crea una página de venta (landing) con el diseño de DealFlow, a partir de un producto del catálogo (trae sus fotos, precio y variantes). Tú escribes los textos de venta: titular, descripción, beneficios, barra de anuncios, botón y ofertas por cantidad. Queda en borrador: revísala y publícala con publicar_landing. Escribe textos reales del producto, sin inventar reseñas, testimonios ni datos.`,
    props: { ...P_TIENDA, producto: { type: 'string', description: 'Nombre o id del producto del catálogo.' }, ...PROPS_LANDING },
    requeridos: ['producto'],
    async ejecutar(a, s) {
      const p = productoDe(s, a.producto);
      const r = await api(s, 'POST', '/landings', { nombre: txt(a.nombre) || txt(p.nombre), productId: p.id });
      const l = r.landing as { id: string; datos: Record<string, unknown>; url: string };
      const datos = aplicarLanding(l.datos, a);
      const g = await api(s, 'PUT', `/landings/${l.id}`, { datos, ...(a.direccion ? { slug: a.direccion } : {}) });
      return { ok: true, id: l.id, url: (g.landing as { url: string }).url, estado: 'borrador', aviso: 'Revísala en Tienda en línea y publícala con publicar_landing.' };
    },
  },
  {
    nombre: 'editar_landing', titulo: 'Cambiar textos, precios u ofertas de una landing', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Cambia lo que mandes de una landing: titular, descripción, beneficios, anuncios, botón, precio, ofertas, colores, dirección. Lo demás queda igual. Si está publicada, el cambio sale de inmediato.',
    props: { ...P_TIENDA, landing: { type: 'string', description: 'Id o nombre de la landing.' }, ...PROPS_LANDING },
    requeridos: ['landing'],
    async ejecutar(a, s) {
      const l0 = landingDe(s, a.landing);
      const r = await api(s, 'GET', `/landings/${l0.id}`);
      const l = r.landing as { datos: Record<string, unknown> };
      const g = await api(s, 'PUT', `/landings/${l0.id}`, { datos: aplicarLanding(l.datos, a), ...(a.direccion ? { slug: a.direccion } : {}) });
      return { ok: true, url: (g.landing as { url: string }).url };
    },
  },
  {
    nombre: 'landing_codigo_propio', titulo: 'Diseñar una landing con código propio', tipo: 'cambiar', alcance: 'tienda',
    descripcion: `Pone una página HTML completa (diseñada por ti) en una landing y la activa. Reglas para que venda en DealFlow:
- Página completa (<html>…<body>), responsive (celular primero), en español, con las fotos del producto (sácalas de ver_landing: galeria/imagenes).
- El formulario de pedido DEBE ser <form data-dealflow="pedido"> con campos name="nombre", name="telefono", name="departamento", name="ciudad", name="direccion" (y opcional name="oferta" con el índice de la oferta elegida). DealFlow conecta el formulario solo, crea el pedido y lleva a la página de gracias.
- Puedes mostrar datos en vivo con data-dealflow="precio", "precio-antes" y "producto".
- Pago contra entrega y envío a toda Colombia. Sin reseñas, testimonios ni datos inventados.
Si la landing no existe, créala primero con crear_landing. Queda como está (publicada o borrador).`,
    props: { ...P_TIENDA, landing: { type: 'string', description: 'Id o nombre de la landing.' }, html: { type: 'string', description: 'El código HTML completo de la página.' }, html_gracias: { type: 'string', description: 'Página de gracias propia (opcional). Puede usar data-dealflow="numero" y "total".' } },
    requeridos: ['landing', 'html'],
    async ejecutar(a, s) {
      const l = landingDe(s, a.landing);
      await api(s, 'PUT', `/landings/${l.id}/codigo`, { codigo: txt(a.html), ...(a.html_gracias ? { gracias: txt(a.html_gracias) } : {}) });
      const r = await api(s, 'PUT', `/landings/${l.id}/codigo`, { modo: true });
      return { ok: true, avisos: r.avisos, aviso: (r.avisos as string[])?.length ? 'Corrige los avisos para que la página cree pedidos.' : 'Listo: la landing ya usa tu diseño.' };
    },
  },
  {
    nombre: 'publicar_landing', titulo: 'Publicar o pausar una landing', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Publica una landing (queda visible en internet para los clientes) o la vuelve a borrador. Publicar puede requerir el pago de la Tienda en línea.',
    props: { ...P_TIENDA, landing: { type: 'string', description: 'Id o nombre de la landing.' }, publicar: { type: 'boolean', description: 'true publica, false la pasa a borrador.' }, ...P_CONFIRMADO },
    requeridos: ['landing', 'publicar'],
    async ejecutar(a, s) {
      const l = landingDe(s, a.landing);
      const pide = confirmar(a, a.publicar === false ? `Pasar a borrador la landing «${l.nombre}» (deja de verse en internet).` : `Publicar la landing «${l.nombre}»: queda visible para los clientes en internet.`);
      if (pide) return pide;
      if (a.publicar === false) { await api(s, 'POST', `/landings/${l.id}/despublicar`); return { ok: true, estado: 'borrador' }; }
      const r = await api(s, 'POST', `/landings/${l.id}/publicar`);
      if (r.requierePago) return { ok: false, aviso: `Para publicar hay que activar la Tienda en línea (${pesos(r.precio)}). Se paga en el panel, en Tienda en línea.` };
      return { ok: true, url: (r.landing as { url: string })?.url };
    },
  },

  // ─── Anuncios de Meta ───
  {
    nombre: 'anuncios', titulo: 'Anuncios de Meta', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Cómo van los anuncios de Meta de la tienda en un periodo: gasto, chats, ventas, costo por venta y sugerencias (qué pausar o a qué subirle presupuesto).',
    props: { ...P_TIENDA, ...P_PERIODO },
    async ejecutar(a, s) { exigirDueno(s); const { desde, hasta } = rango(a); return await api(s, 'GET', `/anuncios/panel?desde=${desde}&hasta=${hasta}`); },
  },
  {
    nombre: 'cambiar_anuncio', titulo: 'Pausar, activar o cambiar presupuesto de un anuncio', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Pausa o activa una campaña, conjunto o anuncio de Meta, o cambia su presupuesto diario. Mueve plata de la tienda: siempre con confirmación.',
    props: {
      ...P_TIENDA, id: { type: 'string', description: 'Id de la campaña, conjunto o anuncio (sale en la herramienta anuncios).' },
      accion: { type: 'string', enum: ['pausar', 'activar', 'presupuesto'], description: 'Qué hacer.' },
      valor: { type: 'number', description: 'Para presupuesto: el nuevo presupuesto diario en pesos.' },
      ...P_CONFIRMADO,
    },
    requeridos: ['id', 'accion'],
    async ejecutar(a, s) {
      exigirDueno(s);
      if (a.accion === 'presupuesto' && !(Number(a.valor) > 0)) fallo('Dime el nuevo presupuesto diario.');
      const pide = confirmar(a, a.accion === 'presupuesto' ? `Cambiar el presupuesto diario de ${a.id} a ${pesos(a.valor)}.` : `${a.accion === 'pausar' ? 'Pausar' : 'Activar'} ${a.id} en Meta.`);
      if (pide) return pide;
      if (a.accion === 'presupuesto') return { ok: true, ...(await api(s, 'POST', '/anuncios/presupuesto', { id: a.id, valor: Math.round(Number(a.valor)) })) };
      return { ok: true, ...(await api(s, 'POST', '/anuncios/estado', { id: a.id, activar: a.accion === 'activar' })) };
    },
  },

  // ─── Reporte de cada mañana ───
  {
    nombre: 'reporte_diario', titulo: 'Reporte de cada mañana', tipo: 'cambiar', alcance: 'tienda',
    descripcion: 'Activa, apaga, revisa o envía ya el reporte de cada mañana: a las 7 a. m. llega al correo de la tienda y como notificación al celular del dueño (ventas de ayer, lo más vendido y lo pendiente de hoy).',
    props: { ...P_TIENDA, accion: { type: 'string', enum: ['ver', 'activar', 'apagar', 'enviar_ahora'], description: 'Qué hacer. «ver» muestra el reporte de hoy sin enviarlo.' } },
    requeridos: ['accion'],
    async ejecutar(a, s) {
      const R = await import('./reporteDiario.js');
      if (a.accion === 'ver') return { activo: R.reporteActivo(s.storeId), reporte: R.armarReporte(s.storeId) };
      exigirDueno(s);
      if (a.accion === 'activar' || a.accion === 'apagar') { R.activarReporte(s.storeId, a.accion === 'activar'); return { ok: true, activo: a.accion === 'activar', aviso: a.accion === 'activar' ? 'Desde mañana llega a las 7 a. m. al correo y al celular del dueño.' : 'Reporte apagado.' }; }
      return { ok: await R.enviarReporte(s.storeId) };
    },
  },

  // ─── Remarketing ───
  {
    nombre: 'remarketing_panel', titulo: 'Remarketing: grupos y envíos', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Grupos de clientes para volver a escribirles (no compraron, compraron, abandonaron…), con cuántos hay en cada uno, y los envíos de remarketing en curso o hechos.',
    props: { ...P_TIENDA, dias: { type: 'number', description: 'Días hacia atrás (7 a 365). Por defecto 60.' } },
    async ejecutar(a, s) { exigirDueno(s); return await api(s, 'GET', `/remarketing?dias=${Math.min(365, Math.max(7, Number(a.dias) || 60))}`); },
  },
  {
    nombre: 'plantillas_whatsapp', titulo: 'Plantillas de WhatsApp aprobadas', tipo: 'leer', alcance: 'tienda',
    descripcion: 'Plantillas de WhatsApp aprobadas por Meta (las únicas que se pueden usar para escribirle a quien no ha escrito en 24 h y para remarketing).',
    props: { ...P_TIENDA },
    async ejecutar(_a, s) { return await api(s, 'GET', '/plantillas-aprobadas'); },
  },
  {
    nombre: 'remarketing_enviar', titulo: 'Lanzar un envío de remarketing', tipo: 'cliente', alcance: 'tienda',
    descripcion: 'Envía una plantilla aprobada a un grupo de clientes (por defecto excluye a quien ya compró). Respeta los topes contra el baneo (2 mensajes por cliente al día, nada de 9 p. m. a 7 a. m.; si la calidad del número baja, se pausa).',
    props: {
      ...P_TIENDA,
      plantilla: { type: 'string', description: 'Id de la plantilla aprobada (ver plantillas_whatsapp).' },
      grupos: { type: 'array', items: { type: 'string' }, description: 'Grupos (ids de remarketing_panel, ej. «no_compraron»).' },
      dias: { type: 'number', description: 'Clientes de los últimos N días (7 a 365). Por defecto 60.' },
      limite: { type: 'number', description: 'Máximo de clientes. Por defecto 200.' },
      nombre: { type: 'string', description: 'Nombre del envío (opcional).' },
      ...P_CONFIRMADO,
    },
    requeridos: ['plantilla', 'grupos'],
    async ejecutar(a, s) {
      exigirDueno(s);
      { const c = await import('./calidad.js'); if (c.frenoActivo(s.storeId)) fallo(`No se lanza: ${c.MOTIVO_FRENO}.`); }
      const filtro = { segmentos: (a.grupos as string[]) || [], dias: Number(a.dias) || 60, excluir: { compraron: true } };
      const aud = await api(s, 'POST', '/remarketing/audiencia', filtro);
      const pide = confirmar(a, `Enviar la plantilla «${a.plantilla}» a ${Math.min(Number(aud.aptos) || 0, Number(a.limite) || 200)} clientes de los grupos ${filtro.segmentos.join(', ')} (excluye a quien ya compró). Sale de a poco, respetando los topes contra el baneo.`);
      if (pide) return { ...pide, aptos: aud.aptos, total: aud.total };
      const r = await api(s, 'POST', '/remarketing/campanas-plantilla', { plantillaId: a.plantilla, ...filtro, limite: Number(a.limite) || 200, nombre: a.nombre || undefined });
      return { ok: true, ...r };
    },
  },

  // ─── Equipo DealFlow ───
  {
    nombre: 'listar_cuentas', titulo: 'Cuentas de DealFlow', tipo: 'leer', alcance: 'equipo',
    descripcion: 'Tiendas de DealFlow con plan, días restantes, créditos y ventas del mes. Filtra por las que vencen pronto, vencidas, sin plan, desactivadas o por nombre/correo.',
    props: {
      filtro: { type: 'string', enum: ['todas', 'vencen_pronto', 'vencen_hoy', 'vencidas', 'sin_plan', 'desactivadas'], description: 'Qué cuentas. Por defecto todas.' },
      texto: { type: 'string', description: 'Nombre o correo (opcional).' },
      dias: { type: 'number', description: 'Para vencen_pronto: en cuántos días (por defecto 3).' },
      limite: { type: 'number', description: 'Máximo (1 a 200). Por defecto 50.' },
    },
    async ejecutar(a, s) {
      const r = await api(s, 'GET', '/admin/overview');
      let st = (r.stores as Record<string, unknown>[]) || [];
      const f = txt(a.filtro) || 'todas';
      const d = (x: Record<string, unknown>) => (x.diasRestantes == null ? null : Number(x.diasRestantes));
      if (f === 'vencen_pronto') st = st.filter((x) => x.inicialPagado && d(x) != null && d(x)! >= 0 && d(x)! <= (Number(a.dias) || 3));
      if (f === 'vencen_hoy') st = st.filter((x) => x.inicialPagado && d(x) === 0);
      if (f === 'vencidas') st = st.filter((x) => x.inicialPagado && d(x) != null && d(x)! < 0);
      if (f === 'sin_plan') st = st.filter((x) => !x.inicialPagado);
      if (f === 'desactivadas') st = st.filter((x) => !x.activa);
      const t = txt(a.texto).trim().toLowerCase();
      if (t) st = st.filter((x) => txt(x.tienda).toLowerCase().includes(t) || txt(x.correo).toLowerCase().includes(t));
      const lim = Math.min(200, Math.max(1, Number(a.limite) || 50));
      return { total: st.length, cuentas: st.slice(0, lim).map((x) => ({ id: x.id, tienda: x.tienda, correo: x.correo, plan: x.plan, estadoPlan: x.planEstado, vence: x.planVence, diasRestantes: x.diasRestantes, pago: !!x.inicialPagado, activa: x.activa, creditos: x.creditos, ventasMes: pesos(x.ventas), oculta: x.oculta || undefined })) };
    },
  },
  {
    nombre: 'ver_cuenta', titulo: 'Ver una cuenta', tipo: 'leer', alcance: 'equipo',
    descripcion: 'Detalle de una tienda: plan, WhatsApp conectado, productos, pedidos por estado, chats, equipo, ventas del mes y últimos pedidos.',
    props: { tienda: { type: 'string', description: 'Nombre, correo o id de la tienda.' } }, requeridos: ['tienda'],
    async ejecutar(a, s) { const t = buscarTienda(txt(a.tienda)); return await api(s, 'GET', `/admin/stores/${t.id}`); },
  },
  {
    nombre: 'alertas_equipo', titulo: 'Alertas del equipo DealFlow', tipo: 'leer', alcance: 'equipo',
    descripcion: 'Lo que el equipo DealFlow debería mirar hoy: cuentas que vencen pronto o vencieron hace poco, tiendas pagas sin ventas en la semana, números de WhatsApp con calidad media o baja, chats que el bot pasó al equipo y llevan rato sin respuesta y (solo superadmin) las tiendas que más gastan en IA.',
    props: { dias_vence: { type: 'number', description: 'Cuentas que vencen en estos días o menos (1 a 15). Por defecto 3.' } },
    async ejecutar(a, s) {
      const r = await api(s, 'GET', '/admin/overview');
      // Fuera las ocultas y la cuenta interna «DealFlow» (la de SKY): no son clientes.
      const interna = (process.env.SKY_EMAIL || 'sky@dealflow.sbs').toLowerCase().trim();
      const st = ((r.stores as Record<string, unknown>[]) || []).filter((x) => !x.oculta && txt(x.correo).toLowerCase().trim() !== interna);
      const nombre = new Map(st.map((x) => [txt(x.id), txt(x.tienda)]));
      const d = (x: Record<string, unknown>) => (x.diasRestantes == null ? null : Number(x.diasRestantes));
      const pagas = st.filter((x) => x.inicialPagado);
      const limite = Math.min(15, Math.max(1, Number(a.dias_vence) || 3));
      const cuenta = (x: Record<string, unknown>) => ({ tienda: x.tienda, correo: x.correo, plan: x.plan, vence: x.planVence, diasRestantes: x.diasRestantes });
      const vencenPronto = pagas.filter((x) => d(x) != null && d(x)! >= 0 && d(x)! <= limite).sort((p, q) => d(p)! - d(q)!).map(cuenta);
      const vencieron = pagas.filter((x) => d(x) != null && d(x)! < 0 && d(x)! >= -7).sort((p, q) => d(q)! - d(p)!).map(cuenta);
      const sinVentas = pagas.filter((x) => x.activa && (d(x) == null || d(x)! >= 0) && ventasDesde(txt(x.id), diaCO(6)).pedidos === 0)
        .map((x) => ({ tienda: x.tienda, correo: x.correo, ventasDelMes: pesos(x.ventas) }));
      const calidad = (db.prepare("SELECT store_id, calidad_meta, calidad_at FROM whatsapp WHERE conectado = 1 AND calidad_meta IN ('YELLOW','RED')").all() as { store_id: string; calidad_meta: string; calidad_at: string | null }[])
        .filter((w) => nombre.has(w.store_id))
        .map((w) => ({ tienda: nombre.get(w.store_id), calidad: NIVEL_CALIDAD[w.calidad_meta], desde: w.calidad_at ? horaCO(w.calidad_at) : '' }));
      const chats = (db.prepare(`SELECT store_id, COUNT(*) n, MIN(ult_at) mas_viejo FROM leads WHERE ${ESPERA_EQUIPO} AND ult_at < datetime('now','-1 hour') GROUP BY store_id ORDER BY n DESC LIMIT 15`).all() as { store_id: string; n: number; mas_viejo: string }[])
        .filter((c) => nombre.has(c.store_id))
        .map((c) => ({ tienda: nombre.get(c.store_id), chatsEsperando: c.n, elMasViejoDesde: horaCO(c.mas_viejo) }));
      let gastoIA: unknown;
      if (s.user.role === 'SUPERADMIN') {
        const { rankingConsumo } = await import('./consumoIA.js');
        const idInterna = (db.prepare('SELECT id FROM stores WHERE lower(correo) = ?').get(interna) as { id: string } | undefined)?.id;
        gastoIA = rankingConsumo(7).filter((x) => x.usd > 0 && x.store_id !== idInterna).sort((p, q) => q.usd - p.usd).slice(0, 5)
          .map((x) => ({ tienda: x.nombre || x.store_id, usd7dias: Math.round(x.usd * 100) / 100, respuestas: x.respuestas, tamanoPromedioRespuesta: x.promedioRespuesta }));
      }
      const resumen = [
        vencenPronto.length && `${vencenPronto.length} cuenta(s) vencen en ${limite} día(s) o menos`,
        vencieron.length && `${vencieron.length} vencieron esta semana`,
        sinVentas.length && `${sinVentas.length} tienda(s) paga(s) sin ventas en 7 días`,
        calidad.length && `${calidad.length} número(s) de WhatsApp con calidad media o baja`,
        chats.length && `${chats.reduce((x, c) => x + c.chatsEsperando, 0)} chat(s) pasados al equipo sin respuesta hace más de 1 hora`,
      ].filter(Boolean) as string[];
      return {
        resumen: resumen.length ? resumen.join('; ') + '.' : 'Todo en orden: nada urgente.',
        vencenPronto, vencieronEstaSemana: vencieron, pagasSinVentas7dias: sinVentas, whatsappEnRiesgo: calidad, chatsSinAtenderDelEquipo: chats,
        ...(gastoIA !== undefined ? { masGastoIA7dias: gastoIA } : {}),
      };
    },
  },
  {
    nombre: 'recordar_vencimiento', titulo: 'Recordar que el plan vence', tipo: 'cliente', alcance: 'equipo',
    descripcion: 'Envía a las tiendas el correo (y aviso en el panel) de que su plan vence o venció. No repite a quien ya se le recordó en las últimas 12 h.',
    props: { tiendas: { type: 'array', items: { type: 'string' }, description: 'Nombres o ids de las tiendas (puedes sacarlos de listar_cuentas).' }, ...P_CONFIRMADO },
    requeridos: ['tiendas'],
    async ejecutar(a, s) {
      const ts = ((a.tiendas as string[]) || []).map((x) => buscarTienda(txt(x)));
      if (!ts.length) fallo('Dime a qué tiendas.');
      const pide = confirmar(a, `Enviar el recordatorio de vencimiento a ${ts.length} tienda(s): ${ts.map((t) => t.nombre).join(', ')}.`);
      if (pide) return pide;
      return await api(s, 'POST', '/admin/recordar-vencimiento', { storeIds: ts.map((t) => t.id) });
    },
  },
  {
    nombre: 'activar_cuenta', titulo: 'Activar o desactivar una cuenta', tipo: 'cambiar', alcance: 'equipo',
    descripcion: 'Activa o desactiva una tienda (desactivada: nadie entra y el bot no responde).',
    props: { tienda: { type: 'string', description: 'Nombre o id.' }, activa: { type: 'boolean', description: 'true activa, false desactiva.' }, ...P_CONFIRMADO },
    requeridos: ['tienda', 'activa'],
    async ejecutar(a, s) {
      const t = buscarTienda(txt(a.tienda));
      const pide = confirmar(a, `${a.activa ? 'Activar' : 'Desactivar'} la cuenta ${t.nombre}.${a.activa ? '' : ' Nadie podrá entrar y el bot deja de responder.'}`);
      if (pide) return pide;
      await api(s, 'PATCH', `/admin/stores/${t.id}`, { activa: a.activa === true });
      return { ok: true, tienda: t.nombre, activa: a.activa === true };
    },
  },
  {
    nombre: 'trazabilidad', titulo: 'Línea de tiempo de un pedido (equipo)', tipo: 'leer', alcance: 'equipo',
    descripcion: 'Para soporte: todo lo que pasó con un pedido de cualquier tienda (creación, confirmación, despacho, avisos, errores).',
    props: { tienda: { type: 'string', description: 'Nombre o id de la tienda.' }, pedido: { type: 'string', description: 'Número del pedido (DF-123).' } },
    requeridos: ['tienda', 'pedido'],
    async ejecutar(a, s) {
      const t = buscarTienda(txt(a.tienda));
      const num = txt(a.pedido).match(/(\d+)/)?.[1];
      const o = db.prepare('SELECT id FROM orders WHERE store_id = ? AND numero = ?').get(t.id, Number(num)) as { id: string } | undefined;
      if (!o) fallo('No encontré ese pedido en esa tienda.');
      return await api(s, 'GET', `/admin/trazabilidad/pedido/${o!.id}`);
    },
  },
  {
    nombre: 'dar_creditos', titulo: 'Dar o quitar créditos', tipo: 'cambiar', alcance: 'super',
    descripcion: 'Solo superadmin: suma créditos a una tienda (o los quita con un número negativo).',
    props: { tienda: { type: 'string', description: 'Nombre o id.' }, cantidad: { type: 'number', description: 'Créditos a dar (negativo para quitar).' }, ...P_CONFIRMADO },
    requeridos: ['tienda', 'cantidad'],
    async ejecutar(a, s) {
      const t = buscarTienda(txt(a.tienda));
      const n = Math.round(Number(a.cantidad) || 0);
      if (!n) fallo('Dime cuántos créditos.');
      const pide = confirmar(a, `${n > 0 ? 'Dar' : 'Quitar'} ${Math.abs(n)} créditos a ${t.nombre}.`);
      if (pide) return pide;
      await api(s, 'POST', `/admin/stores/${t.id}/creditos`, { cantidad: n });
      return { ok: true, tienda: t.nombre, cantidad: n };
    },
  },
  {
    nombre: 'consumo_ia_cuentas', titulo: 'Gasto de IA por cuenta', tipo: 'leer', alcance: 'super',
    descripcion: 'Solo superadmin: ranking de cuánto gasta en IA cada tienda en los últimos días.',
    props: { dias: { type: 'number', description: 'Días hacia atrás (1 a 60). Por defecto 7.' } },
    async ejecutar(a) { const { rankingConsumo } = await import('./consumoIA.js'); return rankingConsumo(Math.min(60, Math.max(1, Number(a.dias) || 7))); },
  },
  {
    nombre: 'referidos', titulo: 'Programa de referidos', tipo: 'leer', alcance: 'super',
    descripcion: 'Solo superadmin: cuentas con programa de referidos, su red y lo que han ganado.',
    props: {},
    async ejecutar(_a, s) { return await api(s, 'GET', '/superadmin/referidos'); },
  },
];

// ── Ejecución ──────────────────────────────────────────────────────────────────────────────────────
/** Herramientas que puede ver este usuario (las del equipo solo para el equipo, las de super solo para él). */
export function herramientasPara(user: AuthUser, via: CtxHerramienta['via'] = 'mcp'): Herramienta[] {
  return HERRAMIENTAS.filter((h) => (via === 'mcp' || !h.soloMcp)).filter((h) => h.alcance === 'tienda' ? (!!user.storeId || esEquipo(user)) : h.alcance === 'equipo' ? esEquipo(user) : user.role === 'SUPERADMIN');
}

/** Esquema JSON de los parámetros (lo mismo para MCP y para SKY). */
export function esquemaDe(h: Herramienta, user: AuthUser): { type: 'object'; properties: Props; required?: string[] } {
  const props = { ...h.props };
  if (!esEquipo(user)) delete props.tienda;
  return { type: 'object', properties: props, ...(h.requeridos?.length ? { required: h.requeridos } : {}) };
}

// Registro de lo que hacen los asistentes (para auditoría).
db.exec(`CREATE TABLE IF NOT EXISTS ia_acciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, store_id TEXT NOT NULL DEFAULT '', via TEXT NOT NULL,
  herramienta TEXT NOT NULL, args TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL DEFAULT 1, detalle TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_ia_acciones_store ON ia_acciones(store_id, id)');

/** Ejecuta una herramienta y devuelve el resultado o un error claro (nunca lanza). */
export async function ejecutarHerramienta(nombre: string, args: Record<string, unknown>, ctx: CtxHerramienta): Promise<{ ok: true; resultado: unknown } | { ok: false; error: string }> {
  const h = herramientasPara(ctx.user, ctx.via).find((x) => x.nombre === nombre);
  if (!h) return { ok: false, error: `La herramienta «${nombre}» no existe o no la puedes usar.` };
  let storeId = '';
  try {
    const s = sesionPara(ctx, args?.tienda, h.alcance);
    storeId = s.storeId;
    // Lo que le escribe a un cliente: cupo por hora y en fila, con espacio entre una y otra.
    const tocaWhatsApp = TOCAN_WHATSAPP.has(h.nombre) && args?.confirmado === true && !!s.storeId;
    if (tocaWhatsApp) revisarCupoWhatsApp(s.storeId);
    const resultado = tocaWhatsApp ? await enFilaWhatsApp(s.storeId, () => h.ejecutar(args || {}, s, ctx)) : await h.ejecutar(args || {}, s, ctx);
    if (h.tipo !== 'leer' && !(resultado as { necesitaConfirmacion?: boolean })?.necesitaConfirmacion) {
      db.prepare('INSERT INTO ia_acciones (user_id, store_id, via, herramienta, args, ok) VALUES (?,?,?,?,?,1)').run(ctx.user.id, storeId, ctx.via, nombre, JSON.stringify(args || {}).slice(0, 2000));
      if (storeId) { try { registrarLog(storeId, 'info', 'ia', `${ctx.via === 'sky' ? 'SKY' : 'Claude'} (${ctx.user.nombre || ctx.user.email}) usó «${h.titulo}».`); } catch { /* sin registro */ } }
    }
    return { ok: true, resultado };
  } catch (e) {
    const msg = e instanceof ErrorHerramienta ? e.message : `No se pudo completar: ${(e as Error)?.message || 'error inesperado'}`;
    if (!(e instanceof ErrorHerramienta)) console.warn(`[herramientas] ${nombre}:`, e);
    if (h.tipo !== 'leer') db.prepare('INSERT INTO ia_acciones (user_id, store_id, via, herramienta, args, ok, detalle) VALUES (?,?,?,?,?,0,?)').run(ctx.user.id, storeId, ctx.via, nombre, JSON.stringify(args || {}).slice(0, 2000), msg.slice(0, 500));
    return { ok: false, error: msg };
  }
}
