/**
 * Reporte de cada mañana: a las 7 a. m. (hora Colombia) la tienda que lo activó recibe en su correo
 * y como notificación en el celular del dueño cómo le fue ayer y qué tiene pendiente hoy.
 * Se activa en Integraciones → Conectar con Claude, o pidiéndoselo a Claude o a SKY.
 *
 * No va por WhatsApp a propósito: escribirle al dueño desde el número de la tienda contaría como
 * mensaje proactivo (con plantilla) y gastaría calidad del número que atiende a los clientes.
 */
import { db } from './db.js';

try { db.exec('ALTER TABLE stores ADD COLUMN reporte_diario INTEGER NOT NULL DEFAULT 0'); } catch { /* ya existe */ }
try { db.exec("ALTER TABLE stores ADD COLUMN reporte_diario_at TEXT NOT NULL DEFAULT ''"); } catch { /* ya existe */ }

const VAL = "(CASE WHEN o.total > 0 THEN o.total ELSE COALESCE((SELECT SUM(qty*precio) FROM order_items WHERE order_id = o.id),0) + o.envio END)";
const FECHA_O = "date(o.created_at, '-5 hours')";
const pesos = (n: number) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');
const diaCO = (offset = 0) => new Date(Date.now() - 5 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10);
const horaCO = () => new Date(Date.now() - 5 * 3600e3).getUTCHours();

export interface Reporte { tienda: string; ayer: { pedidos: number; ventas: string; chats: number }; semana: { pedidos: number; ventas: string }; porDespachar: number; sinConfirmar: number; novedades: number; enOficina: number; chatsEsperando: number; top: string[]; lineas: string[] }

/** Arma el reporte de una tienda (lo usa el correo de las 7 a. m. y la herramienta de Claude/SKY). */
export function armarReporte(storeId: string): Reporte {
  const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(storeId, ...p) as { n: number }).n;
  const tienda = (db.prepare('SELECT nombre FROM stores WHERE id = ?').get(storeId) as { nombre: string } | undefined)?.nombre || '';
  const ayer = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(${VAL}),0) t FROM orders o WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} = ?`).get(storeId, diaCO(1)) as { n: number; t: number };
  const semana = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(${VAL}),0) t FROM orders o WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} BETWEEN ? AND ?`).get(storeId, diaCO(7), diaCO(1)) as { n: number; t: number };
  const chats = n("SELECT COUNT(*) n FROM leads WHERE store_id = ? AND date(created_at,'-5 hours') = ?", diaCO(1));
  const top = (db.prepare(`SELECT trim(CASE WHEN instr(i.nombre,'(') > 0 THEN substr(i.nombre,1,instr(i.nombre,'(')-1) ELSE i.nombre END) prod, SUM(i.qty) u
    FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.store_id = ? AND o.estado != 'Cancelado' AND ${FECHA_O} BETWEEN ? AND ? GROUP BY prod ORDER BY u DESC LIMIT 3`).all(storeId, diaCO(7), diaCO(1)) as { prod: string; u: number }[]).map((p) => `${p.prod} (${p.u})`);
  const r: Reporte = {
    tienda,
    ayer: { pedidos: ayer.n, ventas: pesos(ayer.t), chats },
    semana: { pedidos: semana.n, ventas: pesos(semana.t) },
    porDespachar: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Confirmado' AND COALESCE(guia,'') = ''"),
    sinConfirmar: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Nuevo' AND created_at > datetime('now','-7 days')"),
    novedades: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'Novedad'"),
    enOficina: n("SELECT COUNT(*) n FROM orders WHERE store_id = ? AND estado = 'En oficina'"),
    chatsEsperando: n("SELECT COUNT(*) n FROM leads WHERE store_id = ? AND ult_de = 'cliente' AND ult_at > datetime('now','-1 day')"),
    top, lineas: [],
  };
  const pend: string[] = [];
  if (r.porDespachar) pend.push(`${r.porDespachar} pedido(s) confirmado(s) sin despachar`);
  if (r.sinConfirmar) pend.push(`${r.sinConfirmar} pedido(s) esperando el «sí» del cliente`);
  if (r.novedades) pend.push(`${r.novedades} envío(s) con novedad`);
  if (r.enOficina) pend.push(`${r.enOficina} pedido(s) en oficina de la transportadora`);
  if (r.chatsEsperando) pend.push(`${r.chatsEsperando} chat(s) esperando respuesta`);
  r.lineas = [
    `Ayer: ${r.ayer.pedidos} pedido(s) por ${r.ayer.ventas} y ${r.ayer.chats} chat(s) nuevo(s).`,
    `Últimos 7 días: ${r.semana.pedidos} pedido(s) por ${r.semana.ventas}.`,
    ...(r.top.length ? [`Lo que más se vendió: ${r.top.join(', ')}.`] : []),
    pend.length ? `Para hoy: ${pend.join('; ')}.` : 'Para hoy: nada pendiente. ¡Buen trabajo!',
  ];
  return r;
}

export function reporteActivo(storeId: string): boolean {
  return !!(db.prepare('SELECT reporte_diario FROM stores WHERE id = ?').get(storeId) as { reporte_diario: number } | undefined)?.reporte_diario;
}
export function activarReporte(storeId: string, on: boolean): void {
  db.prepare('UPDATE stores SET reporte_diario = ? WHERE id = ?').run(on ? 1 : 0, storeId);
}

/** Envía el reporte de hoy a una tienda (correo + notificación). Devuelve si salió algo. */
export async function enviarReporte(storeId: string): Promise<boolean> {
  const s = db.prepare('SELECT nombre, correo FROM stores WHERE id = ?').get(storeId) as { nombre: string; correo: string } | undefined;
  if (!s) return false;
  const r = armarReporte(storeId);
  let salio = false;
  try {
    const c = await import('./correo.js');
    const base = process.env.PUBLIC_URL || 'https://app.dealflow.sbs';
    const res = await c.enviarCorreo({
      para: s.correo, storeId, tipo: 'reporte_diario', asunto: `☀️ Tu día en ${s.nombre}: ${r.ayer.pedidos} pedido(s) ayer`,
      html: c.plantillaCorreo(`Buenos días, ${s.nombre}`, r.lineas, { texto: 'Abrir DealFlow', url: base }, 'Este reporte te llega cada mañana porque lo activaste en DealFlow. Lo apagas en Integraciones → Conectar con Claude.'),
    });
    salio = res.ok;
  } catch { /* sin correo */ }
  try {
    const p = await import('./push.js');
    await p.enviarPush(storeId, 'dueno', `☀️ Ayer: ${r.ayer.pedidos} pedido(s) por ${r.ayer.ventas}`, r.lineas[r.lineas.length - 1], { url: '/' });
    salio = true;
  } catch { /* sin notificaciones */ }
  return salio;
}

let corriendo = false;
async function ciclo(): Promise<void> {
  if (corriendo || horaCO() !== 7) return;
  corriendo = true;
  try {
    const hoy = diaCO(0);
    const tiendas = db.prepare("SELECT id FROM stores WHERE reporte_diario = 1 AND activa = 1 AND COALESCE(reporte_diario_at,'') != ?").all(hoy) as { id: string }[];
    for (const t of tiendas) {
      db.prepare('UPDATE stores SET reporte_diario_at = ? WHERE id = ?').run(hoy, t.id); // una vez al día, aunque falle
      await enviarReporte(t.id).catch(() => false);
      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally { corriendo = false; }
}

export function iniciarReporteDiario(): void {
  setInterval(() => { void ciclo().catch((e) => console.error('[reporte-diario]', e)); }, 5 * 60_000).unref?.();
  console.log('[reporte-diario] reporte de las 7 a. m. para las tiendas que lo activaron');
}
