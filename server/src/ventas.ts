/**
 * UNA sola regla de «ventas» para todo DealFlow (panel, administración, Claude/SKY y reporte diario).
 * Antes cada pantalla sumaba distinto (unas con cancelados, otras con el mes en hora UTC) y los
 * números no cuadraban entre sí. La regla:
 *   - Valor de un pedido: el total que paga el cliente (ya trae combos/promos); si no hay total
 *     guardado, la suma de los ítems más el envío. NUNCA cantidad × precio de un combo.
 *   - Cuenta como venta todo pedido que no esté Cancelado.
 *   - Las fechas son las de Colombia (UTC−5), también el «mes».
 */
import { db } from './db.js';

/** Valor real de un pedido (alias de la tabla: `o`). */
export const VAL_PEDIDO = "(CASE WHEN o.total > 0 THEN o.total ELSE COALESCE((SELECT SUM(qty*precio) FROM order_items WHERE order_id = o.id),0) + o.envio END)";
/** Día del pedido en hora de Colombia (alias `o`). */
export const FECHA_CO = "date(o.created_at, '-5 hours')";
/** Qué pedidos cuentan como venta (alias `o`). */
export const ES_VENTA = "o.estado != 'Cancelado'";

/** Hoy en Colombia (AAAA-MM-DD). */
export const hoyCO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
/** Primer día del mes en curso, en Colombia. */
export const inicioMesCO = () => hoyCO().slice(0, 8) + '01';

/** Pedidos y valor vendidos por una tienda desde un día (incluido), en hora de Colombia. */
export function ventasDesde(storeId: string, desde: string): { pedidos: number; valor: number } {
  const r = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(${VAL_PEDIDO}),0) t FROM orders o WHERE o.store_id = ? AND ${ES_VENTA} AND ${FECHA_CO} >= ?`).get(storeId, desde) as { n: number; t: number };
  return { pedidos: r.n, valor: r.t };
}

/** Valor vendido en el mes en curso (Colombia). */
export const ventasDelMes = (storeId: string): number => ventasDesde(storeId, inicioMesCO()).valor;
