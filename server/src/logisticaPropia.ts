/**
 * Logística propia de un proveedor (primero: Haney en Bogotá).
 *
 * Un proveedor con logística propia entrega él mismo los pedidos de sus productos en sus
 * ciudades, sin transportadora:
 *  - Le tocan los pedidos de CUALQUIER tienda cuyos productos son todos de sus convenios de
 *    Effi y que van para una de sus ciudades.
 *  - Esos pedidos NO se envían a Effi (ni solos ni a mano).
 *  - Cuando el cliente confirma, al proveedor le llega una notificación al celular y el pedido
 *    aparece en «Entregas» de su portal.
 *  - El proveedor lo marca «En ruta», «Entregado» o «Novedad». La tienda ve el mismo estado y
 *    al cliente le llegan los avisos de siempre por WhatsApp.
 */
import { db } from './db.js';
import { trazar } from './trazabilidad.js';

type Fila = Record<string, unknown>;
const txt = (v: unknown) => (v == null ? '' : String(v).trim());
const pj = <T>(s: string, d: T): T => { try { return s ? (JSON.parse(s) as T) : d; } catch { return d; } };
const norm = (s: string) => txt(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
/** «Bogotá», «BOGOTA D.C.», «Santafé de Bogotá», «Bogotá, Distrito Capital» → «bogota». */
export const claveCiudad = (s: string) => {
  const n = norm(s).replace(/\b(d c|dc|distrito capital)\b/g, '').replace(/\bsanta ?fe de\b/g, '').replace(/\s+/g, ' ').trim();
  return n;
};

// La columna proveedor_cuentas.logistica la crea proveedores.ts (dueño de esa tabla).
for (const c of ["barrio TEXT NOT NULL DEFAULT ''", "prov_logistica TEXT NOT NULL DEFAULT ''", "prov_estado TEXT NOT NULL DEFAULT ''", "prov_nota TEXT NOT NULL DEFAULT ''", "prov_at TEXT NOT NULL DEFAULT ''"]) {
  try { db.exec(`ALTER TABLE orders ADD COLUMN ${c}`); } catch { /* ya existe */ }
}
db.exec("CREATE INDEX IF NOT EXISTS idx_orders_prov_logistica ON orders(prov_logistica, created_at)");

export interface CfgLogistica { activa: boolean; ciudades: string[] }
export function cfgLogistica(r: Fila | undefined): CfgLogistica {
  const c = pj<Partial<CfgLogistica>>(txt(r?.logistica), {});
  const ciudades = (Array.isArray(c.ciudades) ? c.ciudades : []).map((x) => txt(x).slice(0, 60)).filter(Boolean).slice(0, 20);
  return { activa: c.activa === true && ciudades.length > 0, ciudades };
}
export function limpiarCfgLogistica(v: unknown): CfgLogistica {
  const c = (v && typeof v === 'object' ? v : {}) as Partial<CfgLogistica>;
  const ciudades = [...new Set((Array.isArray(c.ciudades) ? c.ciudades : []).map((x) => txt(x).slice(0, 60)).filter(Boolean))].slice(0, 20);
  return { activa: c.activa === true && ciudades.length > 0, ciudades };
}

interface ProvLogistica { id: string; nombre: string; convenios: Set<string>; ciudades: Set<string>; ciudadTexto: string }
/** Proveedores activos con logística propia prendida. */
function proveedoresConLogistica(): ProvLogistica[] {
  let filas: Fila[] = [];
  try { filas = db.prepare("SELECT id, nombre, convenios, logistica FROM proveedor_cuentas WHERE activo = 1 AND logistica LIKE '%\"activa\":true%'").all() as Fila[]; }
  catch { return []; } // la tabla de proveedores aún no existe
  return filas.map((r) => {
    const cfg = cfgLogistica(r);
    return { id: txt(r.id), nombre: txt(r.nombre), convenios: new Set(pj<string[]>(txt(r.convenios), [])), ciudades: new Set(cfg.ciudades.map(claveCiudad)), ciudadTexto: cfg.ciudades.join(', '), activa: cfg.activa };
  }).filter((p) => p.activa && p.convenios.size && p.ciudades.size).map(({ activa: _a, ...p }) => p);
}

/** Convenio de Effi de cada producto de la tienda (el puesto a mano o el aprendido de Effi). */
function convenioDelPedido(storeId: string, orderId: string): string {
  const items = db.prepare('SELECT product_id FROM order_items WHERE order_id = ?').all(orderId) as { product_id: string | null }[];
  if (!items.length) return '';
  const porProducto = new Map<string, string>();
  for (const r of db.prepare('SELECT product_id, convenio FROM effi_convenio_producto WHERE store_id = ?').all(storeId) as { product_id: string; convenio: string }[]) porProducto.set(r.product_id, r.convenio);
  for (const r of db.prepare("SELECT id, effi_convenio FROM products WHERE store_id = ? AND effi_convenio != ''").all(storeId) as { id: string; effi_convenio: string }[]) porProducto.set(r.id, r.effi_convenio === 'propio' ? '-' : r.effi_convenio);
  // Solo si TODOS los productos son del mismo convenio (un pedido mezclado sale normal por Effi).
  const set = new Set(items.map((i) => porProducto.get(txt(i.product_id)) || ''));
  return set.size === 1 ? [...set][0] : '';
}

/** ¿El pedido va para una ciudad de ese proveedor? El departamento «Bogotá D.C.» también cuenta. */
const vaParaCiudad = (o: Fila, p: ProvLogistica) => p.ciudades.has(claveCiudad(txt(o.ciudad))) || p.ciudades.has(claveCiudad(txt(o.departamento)));

/**
 * El proveedor que entrega este pedido con su logística propia, o null.
 * Un pedido ya asignado lo sigue siendo; uno nuevo se evalúa (productos + ciudad), salvo que
 * ya haya salido a Effi.
 */
export function entregaPropia(storeId: string, orderId: string): { id: string; nombre: string; ciudad: string } | null {
  const o = db.prepare('SELECT ciudad, departamento, prov_logistica, effi_remision FROM orders WHERE id = ? AND store_id = ?').get(orderId, storeId) as Fila | undefined;
  if (!o) return null;
  if (txt(o.prov_logistica)) {
    const r = db.prepare('SELECT id, nombre FROM proveedor_cuentas WHERE id = ?').get(txt(o.prov_logistica)) as Fila | undefined;
    return r ? { id: txt(r.id), nombre: txt(r.nombre), ciudad: txt(o.ciudad) } : null;
  }
  if (txt(o.effi_remision) && !/anulada/i.test(txt(o.effi_remision))) return null;
  const provs = proveedoresConLogistica().filter((p) => vaParaCiudad(o, p));
  if (!provs.length) return null;
  const conv = convenioDelPedido(storeId, orderId);
  const p = conv ? provs.find((x) => x.convenios.has(conv)) : undefined;
  return p ? { id: p.id, nombre: p.nombre, ciudad: txt(o.ciudad) } : null;
}

const pesos = (n: number) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');

/**
 * Revisa los pedidos confirmados de los últimos días: los que le tocan a un proveedor con
 * logística propia le quedan asignados y le llega la notificación al celular.
 */
export async function revisarPedidosNuevos(): Promise<number> {
  const provs = proveedoresConLogistica();
  if (!provs.length) return 0;
  const filas = db.prepare(`SELECT o.id, o.store_id, o.numero, o.cliente, o.ciudad, o.departamento, o.direccion, o.total, s.nombre AS tienda
    FROM orders o JOIN stores s ON s.id = o.store_id
    WHERE o.prov_logistica = '' AND (o.estado = 'Confirmado' OR o.confirmacion = 'si') AND o.estado NOT IN ('Cancelado','Entregado','Devuelto')
      AND COALESCE(o.effi_remision,'') = '' AND COALESCE(o.guia,'') = '' AND COALESCE(o.dropi_order_id,'') = ''
      AND o.created_at > datetime('now','-7 days') LIMIT 2000`).all() as Fila[];
  let n = 0;
  for (const o of filas) {
    const ciudadOk = provs.filter((p) => vaParaCiudad(o, p));
    if (!ciudadOk.length) continue;
    const conv = convenioDelPedido(txt(o.store_id), txt(o.id));
    const p = conv ? ciudadOk.find((x) => x.convenios.has(conv)) : undefined;
    if (!p) continue;
    const cambio = db.prepare("UPDATE orders SET prov_logistica = ?, prov_estado = 'nuevo', prov_at = datetime('now') WHERE id = ? AND prov_logistica = ''").run(p.id, txt(o.id));
    if (!cambio.changes) continue;
    n++;
    trazar(txt(o.store_id), txt(o.id), { etapa: 'despacho', nivel: 'info', titulo: `Lo entrega ${p.nombre} (logística propia en ${txt(o.ciudad) || p.ciudadTexto})`, detalle: 'No se envía a Effi: el proveedor lo lleva con sus mensajeros y actualiza el estado.' });
    const items = (db.prepare('SELECT qty FROM order_items WHERE order_id = ?').all(txt(o.id)) as { qty: number }[]).reduce((s, i) => s + (Number(i.qty) || 1), 0);
    const { enviarPush } = await import('./push.js');
    void enviarPush(`prov:${p.id}`, 'pedidos', `🛵 Nuevo pedido en ${txt(o.ciudad) || 'Bogotá'} · DF-${txt(o.numero)}`,
      `${txt(o.cliente)} · ${items} producto${items === 1 ? '' : 's'} · cobrar ${pesos(Number(o.total))}${txt(o.direccion) ? ` · ${txt(o.direccion).slice(0, 60)}` : ''}`,
      { url: `/proveedores?entrega=${encodeURIComponent(txt(o.id))}` }).catch(() => {});
  }
  return n;
}

// ── Lo que ve y hace el proveedor en «Entregas» ──────────────────────────────

export type EstadoEntrega = 'nuevo' | 'en_ruta' | 'entregado' | 'novedad' | 'cancelado';
const ESTADO_TIENDA: Record<'en_ruta' | 'entregado' | 'novedad', string> = { en_ruta: 'En reparto', entregado: 'Entregado', novedad: 'Novedad' };

export function entregasDe(provId: string) {
  // Las abiertas siempre; las cerradas, de los últimos 30 días.
  const filas = db.prepare(`SELECT o.id, o.numero, o.cliente, o.tel, o.ciudad, o.barrio, o.direccion, o.nota, o.total, o.estado, o.prov_estado, o.prov_nota, o.prov_at, o.created_at, s.nombre AS tienda
    FROM orders o JOIN stores s ON s.id = o.store_id
    WHERE o.prov_logistica = ? AND (o.prov_estado IN ('nuevo','en_ruta','novedad') OR o.prov_at > datetime('now','-30 days'))
    ORDER BY o.prov_at DESC LIMIT 1500`).all(provId) as Fila[];
  const items = db.prepare('SELECT qty, nombre FROM order_items WHERE order_id = ?');
  return filas.map((o) => ({
    id: txt(o.id), numero: Number(o.numero) || 0, tienda: txt(o.tienda), cliente: txt(o.cliente), tel: txt(o.tel), ciudad: txt(o.ciudad), barrio: txt(o.barrio), direccion: txt(o.direccion),
    indicaciones: txt(o.nota).slice(0, 300), // la nota del pedido (indicaciones para la entrega)
    total: Number(o.total) || 0,
    estado: (txt(o.estado) === 'Cancelado' ? 'cancelado' : txt(o.prov_estado) || 'nuevo') as EstadoEntrega,
    novedad: txt(o.prov_nota), desde: txt(o.prov_at).replace(' ', 'T') + 'Z', creado: txt(o.created_at).replace(' ', 'T') + 'Z',
    items: items.all(txt(o.id)) as { qty: number; nombre: string }[],
  }));
}

/** El proveedor cambia el estado de una entrega. La tienda y el cliente se enteran solos. */
export function cambiarEntrega(provId: string, provNombre: string, orderId: string, estado: string, motivo: string): { ok: true } | { error: string } {
  if (!['en_ruta', 'entregado', 'novedad'].includes(estado)) return { error: 'Estado no válido.' };
  const o = db.prepare('SELECT id, store_id, numero, estado, prov_estado FROM orders WHERE id = ? AND prov_logistica = ?').get(orderId, provId) as Fila | undefined;
  if (!o) return { error: 'No encontramos ese pedido.' };
  if (txt(o.estado) === 'Cancelado') return { error: 'La tienda canceló este pedido: no lo entregues.' };
  const m = txt(motivo).replace(/\s+/g, ' ').slice(0, 160);
  if (estado === 'novedad' && m.length < 3) return { error: 'Escribe qué pasó (por ejemplo: no contestó, dirección errada, no tenía el dinero).' };
  const e = estado as keyof typeof ESTADO_TIENDA;
  const tienda = ESTADO_TIENDA[e];
  db.transaction(() => {
    db.prepare("UPDATE orders SET prov_estado = ?, prov_nota = ?, prov_at = datetime('now') WHERE id = ?").run(e, e === 'novedad' ? m : '', orderId);
    // estado_woo lleva el motivo de la novedad: el aviso al cliente lo incluye («no se pudo entregar (no contestó)»).
    if (e === 'novedad') db.prepare('UPDATE orders SET estado_woo = ? WHERE id = ?').run(`Novedad: ${m}`, orderId);
    // El trigger de avisos le escribe al cliente («va en camino», «entregado», «no se pudo entregar»).
    if (txt(o.estado) !== tienda) db.prepare('UPDATE orders SET estado = ? WHERE id = ?').run(tienda, orderId);
  })();
  trazar(txt(o.store_id), orderId, {
    etapa: 'despacho', nivel: e === 'novedad' ? 'warn' : e === 'entregado' ? 'ok' : 'info',
    titulo: `${provNombre}: ${e === 'en_ruta' ? 'salió a entregarlo' : e === 'entregado' ? 'lo entregó' : `novedad — ${m}`}`,
    detalle: `Estado: ${txt(o.estado)} → ${tienda}`,
  });
  return { ok: true };
}

/** Revisión periódica: asigna los pedidos nuevos y avisa al proveedor. */
let revisando = false;
const t = setInterval(() => {
  if (revisando) return;
  revisando = true;
  revisarPedidosNuevos().catch((e) => console.error('[logística propia]', e)).finally(() => { revisando = false; });
}, 30_000);
t.unref?.();
