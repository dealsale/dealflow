import { createHash } from 'node:crypto';
import { db, uid, tipoPlanDe, tipoDePlan, tipoDeTienda } from './db.js';
import { PAQUETES, abonar } from './creditos.js';
import { getLibraryProduct, importarLibraryEnTienda } from './biblioteca.js';
import { getLibraryLanding, importarLandingEnTienda } from './bibliotecaLandings.js';
import { boldListo, crearLinkBold } from './bold.js';

/**
 * Suscripción de las tiendas a DealFlow. Modelo de dos fases:
 *   1) VALOR INICIAL / INSTALACIÓN (una sola vez): activa la cuenta. Plan único $1.000.000.
 *   2) RENTA MENSUAL recurrente ($250.000): mantiene la cuenta al día mes a mes.
 * Los planes (nombre, instalación, mensualidad y si incluyen la Tienda en línea) se editan en
 * Admin → Planes. Se cobra con Bold (link de pagos, ver bold.ts) si está configurado; si no,
 * con Wompi (Web Checkout). Las llaves son de DealFlow (una sola cuenta
 * que recibe todos los pagos) y van en variables de entorno:
 *   WOMPI_PUBLIC_KEY, WOMPI_INTEGRITY (integrity secret), WOMPI_EVENTS_SECRET
 *   WOMPI_CHECKOUT_URL (opcional, por defecto el checkout web de Wompi)
 */
const CHECKOUT = process.env.WOMPI_CHECKOUT_URL || 'https://checkout.wompi.co/p/';
const DIAS_PERIODO = 30;

/**
 * Historial de la fecha de vencimiento del plan de cada tienda: cada ajuste a mano (quién, rol,
 * antes → después y por qué) y cada pago que la movió. El superadmin lo ve completo.
 */
db.exec(`CREATE TABLE IF NOT EXISTS plan_ajustes (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'manual',   -- manual | pago
  antes TEXT NOT NULL DEFAULT '',
  despues TEXT NOT NULL DEFAULT '',
  dias INTEGER NOT NULL DEFAULT 0,
  motivo TEXT NOT NULL DEFAULT '',
  quien TEXT NOT NULL DEFAULT '',
  rol TEXT NOT NULL DEFAULT '',
  referencia TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_plan_ajustes_store ON plan_ajustes(store_id, created_at)');
// Respuesta de la pasarela al confirmar el pago (soporte para la contabilidad).
try { db.exec("ALTER TABLE pagos ADD COLUMN detalle TEXT NOT NULL DEFAULT ''"); } catch { /* ya existe */ }
try { db.exec("ALTER TABLE pagos ADD COLUMN aprobado_at TEXT"); } catch { /* ya existe */ }

const hoyCO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const difDias = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
function anotarAjuste(a: { storeId: string; tipo: 'manual' | 'pago'; antes: string; despues: string; motivo: string; quien: string; rol: string; referencia?: string }): void {
  db.prepare('INSERT INTO plan_ajustes (id, store_id, tipo, antes, despues, dias, motivo, quien, rol, referencia) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(uid(), a.storeId, a.tipo, a.antes, a.despues, difDias(a.antes && a.antes > hoyCO() ? a.antes : hoyCO(), a.despues), a.motivo.slice(0, 300), a.quien, a.rol, a.referencia || '');
}

/**
 * Ajuste a mano de la mensualidad desde Admin → Cuentas (admin o superadmin): suma/resta días
 * o fija la fecha de vencimiento. Siempre con motivo; queda en el historial.
 */
export function ajustarDiasPlan(storeId: string, o: { dias?: number; vence?: string }, quien: string, rol: string, motivo: string): { antes: string; despues: string; diasRestantes: number } | { error: string } {
  const s = db.prepare('SELECT plan, plan_vence, inicial_pagado FROM stores WHERE id = ?').get(storeId) as { plan: string; plan_vence: string | null; inicial_pagado: number } | undefined;
  if (!s) return { error: 'Cuenta no encontrada.' };
  if (!motivo.trim() || motivo.trim().length < 4) return { error: 'Escribe el motivo del ajuste (queda en el historial).' };
  const hoy = hoyCO();
  const antes = (s.plan_vence || '').slice(0, 10);
  let despues: string;
  if (o.vence) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.vence) || Number.isNaN(Date.parse(o.vence))) return { error: 'La fecha no es válida.' };
    despues = o.vence;
  } else {
    const dias = Math.round(Number(o.dias));
    if (!Number.isFinite(dias) || dias === 0 || Math.abs(dias) > 3660) return { error: 'Indica cuántos días sumar o restar.' };
    // Sumar: desde el vencimiento si aún no vence (si no, desde hoy). Restar: desde el vencimiento actual.
    const base = dias > 0 ? (antes && antes > hoy ? antes : hoy) : (antes || hoy);
    const d = new Date(base + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dias);
    despues = d.toISOString().slice(0, 10);
  }
  // Si la tienda no tenía un plan real, se le asigna el primero (para que la renta no quede en $0).
  const tienePlan = !!s.plan && !!db.prepare('SELECT 1 FROM plans WHERE nombre = ?').get(s.plan);
  const plan = tienePlan ? s.plan : (db.prepare('SELECT nombre FROM plans ORDER BY orden, precio LIMIT 1').get() as { nombre: string } | undefined)?.nombre || s.plan || '';
  const vigente = despues >= hoy;
  // Dar días a una tienda que nunca pagó la instalación la activa (igual que antes).
  db.prepare(`UPDATE stores SET plan = ?, plan_vence = ?, plan_estado = ?, inicial_pagado = CASE WHEN ? THEN 1 ELSE inicial_pagado END WHERE id = ?`)
    .run(plan, despues, vigente ? 'activa' : 'vencida', vigente ? 1 : 0, storeId);
  anotarAjuste({ storeId, tipo: 'manual', antes, despues, motivo: motivo.trim(), quien, rol });
  return { antes, despues, diasRestantes: difDias(hoy, despues) };
}

/** Historial de ajustes (de una tienda o de todas), lo más reciente primero. */
export function historialAjustes(storeId?: string, limite = 300): Record<string, unknown>[] {
  return db.prepare(`SELECT a.*, s.nombre tienda FROM plan_ajustes a LEFT JOIN stores s ON s.id = a.store_id
    ${storeId ? 'WHERE a.store_id = ?' : ''} ORDER BY a.created_at DESC LIMIT ?`).all(...(storeId ? [storeId, limite] : [limite])) as Record<string, unknown>[];
}

export interface PlanInfo {
  nombre: string;
  precio: number; // valor inicial (una vez)
  mensual: number; // renta mensual
  features: string[];
  /** El plan incluye la Tienda en línea (no se paga aparte). */
  incluyeTienda: boolean;
  /** Para qué negocio es: tienda online o restaurante. */
  tipo: 'ecommerce' | 'restaurante';
}

export interface EstadoSuscripcion {
  plan: string;
  precioInicial: number;
  mensual: number;
  estado: 'sin_plan' | 'activa' | 'vencida';
  inicialPagado: boolean;
  vence: string | null;
  diasRestantes: number | null;
  /** true si la tienda NO puede usar la plataforma (falta pagar el inicial o venció la renta). */
  bloqueado: boolean;
  /** true si la tienda nunca ha tenido un pago aprobado (es nueva, no "vencida" de verdad). */
  primeraVez: boolean;
}

function planInfo(nombrePlan: string): { precio: number; mensual: number; incluyeTienda: boolean } {
  const p = db.prepare('SELECT precio, mensual, incluye_tienda FROM plans WHERE nombre = ?').get(nombrePlan) as { precio: number; mensual: number; incluye_tienda: number } | undefined;
  return { precio: p?.precio || 0, mensual: p?.mensual || 0, incluyeTienda: !!p?.incluye_tienda };
}

/** Planes visibles; con `tipo`, solo los de ese negocio (cada tienda ve los suyos). */
export function listarPlanes(tipo?: 'ecommerce' | 'restaurante'): PlanInfo[] {
  // Solo los planes visibles (los ocultos siguen sirviendo a las tiendas que ya los tienen).
  const rows = db.prepare("SELECT nombre, precio, mensual, features, incluye_tienda, COALESCE(tipo,'ecommerce') tipo FROM plans WHERE COALESCE(visible,1) = 1 ORDER BY orden, mensual, precio").all() as { nombre: string; precio: number; mensual: number; features: string; incluye_tienda: number; tipo: string }[];
  return rows.map((r) => {
    let features: string[] = [];
    try { features = JSON.parse(r.features); } catch { features = []; }
    return { nombre: r.nombre, precio: r.precio, mensual: r.mensual, features, incluyeTienda: !!r.incluye_tienda, tipo: tipoPlanDe(r.tipo) };
  }).filter((p) => !tipo || p.tipo === tipo);
}

/** Estado actual de la suscripción de una tienda (recalcula "vencida" por fecha). */
export function estadoSuscripcion(storeId: string): EstadoSuscripcion | null {
  const s = db.prepare('SELECT plan, plan_estado, plan_vence, inicial_pagado FROM stores WHERE id = ?').get(storeId) as
    | { plan: string; plan_estado: string; plan_vence: string | null; inicial_pagado: number }
    | undefined;
  if (!s) return null;
  const { precio, mensual } = planInfo(s.plan);
  const inicialPagado = !!s.inicial_pagado;
  let estado: EstadoSuscripcion['estado'] = inicialPagado ? 'activa' : 'sin_plan';
  let diasRestantes: number | null = null;
  if (inicialPagado && s.plan_vence) {
    const ms = new Date(s.plan_vence + 'T23:59:59Z').getTime() - Date.now();
    diasRestantes = Math.ceil(ms / 86400000);
    if (diasRestantes < 0) estado = 'vencida';
  }
  const bloqueado = !inicialPagado || estado === 'vencida';
  const pagos = (db.prepare("SELECT COUNT(*) n FROM pagos WHERE store_id = ? AND estado = 'aprobado'").get(storeId) as { n: number }).n;
  const primeraVez = pagos === 0;
  return { plan: s.plan, precioInicial: precio, mensual, estado, inicialPagado, vence: s.plan_vence, diasRestantes, bloqueado, primeraVez };
}

/** Firma de integridad que exige el checkout de Wompi: SHA256(referencia+monto+moneda+secreto). */
function firmaIntegridad(referencia: string, montoCents: number, secret: string): string {
  return createHash('sha256').update(`${referencia}${montoCents}COP${secret}`).digest('hex');
}

/**
 * Crea un pago pendiente y devuelve la URL del checkout de Wompi.
 * - Si la tienda aún no ha pagado el valor inicial: cobra el INICIAL del plan elegido
 *   (hay que pasar `planElegido`). Al aprobarse, activa la cuenta.
 * - Si ya pagó el inicial: cobra la RENTA mensual del plan actual (renovación).
 */
export interface CuponValido {
  valido: boolean;
  descuento: number; // % 0-100 (0 si el cupón es de precio fijo)
  montoFijo: number | null; // si no es null, el pago cuesta este valor exacto
  mensaje: string;
  codigo?: string;
  /** 'instalacion' (solo el valor inicial) o 'total' (instalación y mensualidad; los crea el superadmin). */
  alcance?: 'instalacion' | 'total';
}

const cop = (n: number) => '$' + n.toLocaleString('es-CO');

/** Valida un cupón por código: existe, activo, no vencido y con usos disponibles. */
export function validarCupon(codigoRaw: string, cobro?: 'inicial' | 'renta'): CuponValido {
  const codigo = (codigoRaw || '').trim().toUpperCase();
  const fail = (mensaje: string): CuponValido => ({ valido: false, descuento: 0, montoFijo: null, mensaje });
  if (!codigo) return fail('Escribe un código de cupón.');
  const c = db.prepare('SELECT codigo, descuento, monto_fijo, activo, vence, max_usos, usos, alcance FROM cupones WHERE codigo = ?').get(codigo) as
    | { codigo: string; descuento: number; monto_fijo: number | null; activo: number; vence: string | null; max_usos: number | null; usos: number; alcance: string }
    | undefined;
  if (!c || !c.activo) return fail('Ese cupón no existe o está inactivo.');
  if (c.vence && new Date(c.vence + 'T23:59:59Z').getTime() < Date.now()) return fail('Ese cupón ya venció.');
  if (c.max_usos != null && c.usos >= c.max_usos) return fail('Ese cupón ya alcanzó su límite de usos.');
  const alcance = c.alcance === 'total' ? 'total' : 'instalacion';
  // Los cupones normales solo cubren la instalación; la mensualidad solo con un cupón general (del superadmin).
  if (cobro === 'renta' && alcance !== 'total') return fail('Ese cupón solo aplica a la instalación, no a la mensualidad.');
  const donde = alcance === 'total' ? '' : ' en la instalación';
  if (c.monto_fijo != null) {
    return { valido: true, descuento: 0, montoFijo: c.monto_fijo, codigo: c.codigo, alcance, mensaje: c.monto_fijo <= 0 ? `Cupón aplicado: ¡gratis${donde}!` : `Cupón aplicado: precio especial de ${cop(c.monto_fijo)}${donde}.` };
  }
  return { valido: true, descuento: c.descuento, montoFijo: null, codigo: c.codigo, alcance, mensaje: `Cupón aplicado: ${c.descuento}% de descuento${donde}.` };
}

function incrementarUsoCupon(codigo: string): void {
  if (codigo) db.prepare('UPDATE cupones SET usos = usos + 1 WHERE codigo = ?').run(codigo);
}

/**
 * Crea el pago y devuelve la URL del checkout de Wompi (o { gratis } si un cupón
 * del 100% deja el monto en 0: en ese caso se activa la cuenta sin cobrar).
 */
export function crearCheckout(
  storeId: string,
  correo: string,
  redirectBase: string,
  planElegido?: string,
  cuponRaw?: string,
): Resultado & { gratis?: boolean } {
  const sus = estadoSuscripcion(storeId);
  if (!sus) return { error: 'Tienda no encontrada.' };

  let tipo: 'inicial' | 'renta';
  let plan: string;
  let base: number;
  if (!sus.inicialPagado) {
    // Fase 1: activación. Debe elegir un plan.
    plan = (planElegido || '').trim();
    const info = plan ? planInfo(plan) : null;
    if (!plan || !info || info.precio <= 0) return { error: 'Elige un plan válido para activar tu cuenta.' };
    if (tipoDePlan(plan) !== tipoDeTienda(storeId)) return { error: tipoDeTienda(storeId) === 'restaurante' ? 'Ese plan es para tiendas online. Elige el plan de restaurante.' : 'Ese plan es para restaurantes. Elige un plan de tienda online.' };
    tipo = 'inicial';
    base = info.precio;
  } else {
    // Fase 2: renovación de la renta mensual.
    plan = sus.plan;
    tipo = 'renta';
    base = sus.mensual;
    if (base <= 0) return { error: 'Tu plan no tiene renta mensual configurada. Contacta al equipo DealFlow.' };
  }

  // Cupón (opcional): los normales solo cubren la instalación; los generales (superadmin), todo.
  // Puede ser por porcentaje o de precio fijo (paga solo $X).
  let cupon = '';
  let monto = base;
  if (cuponRaw && cuponRaw.trim()) {
    const v = validarCupon(cuponRaw, tipo);
    if (!v.valido) return { error: v.mensaje };
    cupon = v.codigo || '';
    monto = v.montoFijo != null ? Math.max(0, Math.round(v.montoFijo)) : Math.max(0, Math.round(base * (100 - v.descuento) / 100));
  }

  const referencia = `DF-${tipo === 'inicial' ? 'INI' : 'REN'}-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo, cupon) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, plan, monto, referencia, 'pendiente', 'wompi', tipo, cupon);

  // Cupón de regalo del 100% (o monto 0): activa sin pasar por la pasarela.
  if (monto <= 0) {
    aplicarPagoAprobado(referencia, 'CUPON-GRATIS');
    return { gratis: true };
  }

  if (!pasarelaLista()) return { error: SIN_PASARELA };
  const vuelta = `${redirectBase}/?pago=ok`;
  return { url: wompiUrl(referencia, monto, correo, vuelta), referencia, monto, vuelta, descripcion: `DealFlow · ${tipo === 'inicial' ? 'Instalación' : 'Mensualidad'} plan ${plan}` };
}

/**
 * Crea un pago de RECARGA de créditos del Marketing IA y devuelve la URL de Wompi.
 * Al aprobarse, se suman los créditos del paquete al saldo de la tienda.
 */
export function crearRecargaCheckout(storeId: string, correo: string, redirectBase: string, paqueteId: string, pasarela: Pasarela = 'wompi'): Resultado {
  const s = db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as { id: string } | undefined;
  if (!s) return { error: 'Tienda no encontrada.' };
  const paq = PAQUETES.find((p) => p.id === paqueteId);
  if (!paq) return { error: 'Elige un paquete de recarga válido.' };
  if (pasarela === 'wompi' && !pasarelaLista()) return { error: SIN_PASARELA };

  const referencia = `DF-CRE-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo, creditos) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, paq.id, paq.precio, referencia, 'pendiente', pasarela, 'creditos', paq.creditos);
  if (pasarela === 'shopify') return { referencia, monto: paq.precio };

  const vuelta = `${redirectBase}/?pago=ok`;
  return { url: wompiUrl(referencia, paq.precio, correo, vuelta), referencia, monto: paq.precio, vuelta, descripcion: 'DealFlow · Recarga de créditos IA' };
}

/**
 * Crea el pago de un producto de la Biblioteca (pago único) y devuelve la URL de
 * Wompi. El id del producto de biblioteca se guarda en `plan`; al aprobarse el
 * pago, `aplicarPagoAprobado` lo importa a la tienda.
 */
export function crearCheckoutBiblioteca(storeId: string, correo: string, redirectBase: string, libId: string, pasarela: Pasarela = 'wompi'): Resultado {
  const s = db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as { id: string } | undefined;
  if (!s) return { error: 'Tienda no encontrada.' };
  const lib = getLibraryProduct(libId);
  if (!lib || !lib.activo) return { error: 'Producto de biblioteca no disponible.' };
  if (lib.gratis) return { error: 'Este producto es gratis: puedes importarlo sin pagar.' };
  const monto = Math.max(0, Math.round(lib.precio_importacion || 0));
  if (monto <= 0) return { error: 'Este producto no tiene precio de importación configurado.' };
  if (pasarela === 'wompi' && !pasarelaLista()) return { error: SIN_PASARELA };

  const referencia = `DF-BIB-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, libId, monto, referencia, 'pendiente', pasarela, 'biblioteca');
  if (pasarela === 'shopify') return { referencia, monto: monto };

  const vuelta = `${redirectBase}/?pago=ok`;
  return { url: wompiUrl(referencia, monto, correo, vuelta), referencia, monto: monto, vuelta, descripcion: 'DealFlow · Producto de la Biblioteca' };
}

/**
 * Recarga de la billetera de la Bodega DealFlow (pesos). Al aprobarse, el monto se suma al saldo
 * de la tienda. No es un ingreso de DealFlow: es dinero de la tienda en custodia.
 */
export function crearCheckoutBilletera(storeId: string, correo: string, redirectBase: string, monto: number, minimo: number, pasarela: Pasarela = 'wompi'): Resultado {
  const s = db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as { id: string } | undefined;
  if (!s) return { error: 'Tienda no encontrada.' };
  const m = Math.round(Number(monto) || 0);
  if (m < minimo) return { error: `La recarga mínima es $${minimo.toLocaleString('es-CO')}.` };
  if (m > 10_000_000) return { error: 'La recarga máxima es $10.000.000 por pago.' };
  if (pasarela === 'wompi' && !pasarelaLista()) return { error: SIN_PASARELA };
  const referencia = `DF-BIL-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, 'billetera', m, referencia, 'pendiente', pasarela, 'billetera');
  if (pasarela === 'shopify') return { referencia, monto: m };
  const vuelta = `${redirectBase}/biblioteca?pago=ok`;
  return { url: wompiUrl(referencia, m, correo, vuelta), referencia, monto: m, vuelta, descripcion: 'DealFlow · Recarga de billetera (Bodega DealFlow)' };
}

/** Pago único de una landing de la Biblioteca de landings (el id viaja en `plan`, tipo 'biblioteca_landing'). */
export function crearCheckoutBibliotecaLanding(storeId: string, correo: string, redirectBase: string, libId: string, pasarela: Pasarela = 'wompi'): Resultado {
  const lib = getLibraryLanding(libId);
  if (!lib || !lib.activo) return { error: 'Landing de biblioteca no disponible.' };
  if (lib.gratis) return { error: 'Esta landing es gratis: puedes importarla sin pagar.' };
  const monto = Math.max(0, Math.round(lib.precio_importacion || 0));
  if (monto <= 0) return { error: 'Esta landing no tiene precio de importación configurado.' };
  if (pasarela === 'wompi' && !pasarelaLista()) return { error: SIN_PASARELA };
  const referencia = `DF-BIBL-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, libId, monto, referencia, 'pendiente', pasarela, 'biblioteca_landing');
  if (pasarela === 'shopify') return { referencia, monto: monto };
  const vuelta = `${redirectBase}/?pago=ok`;
  return { url: wompiUrl(referencia, monto, correo, vuelta), referencia, monto: monto, vuelta, descripcion: 'DealFlow · Landing de la Biblioteca' };
}

/**
 * Pago único para desbloquear una landing del Creador de landings. El id de la landing
 * viaja en `plan`; al aprobarse, la landing queda desbloqueada para siempre y publicada.
 */
export function crearCheckoutLanding(storeId: string, correo: string, redirectBase: string, landingId: string, monto: number): Resultado {
  if (monto <= 0) return { error: 'Esta landing no tiene costo.' };
  if (!pasarelaLista()) return { error: SIN_PASARELA };
  const referencia = `DF-LND-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, landingId, Math.round(monto), referencia, 'pendiente', 'wompi', 'landing');
  const vuelta = `${redirectBase}/landings?landing=${encodeURIComponent(landingId)}&pago=ok`;
  return { url: wompiUrl(referencia, Math.round(monto), correo, vuelta), referencia, monto: Math.round(monto), vuelta, descripcion: 'DealFlow · Landing' };
}

/** Mensualidad de la Tienda en línea (landings): al aprobarse suma 30 días. */
export function crearCheckoutTiendaOnline(storeId: string, correo: string, redirectBase: string, monto: number, pasarela: Pasarela = 'wompi'): Resultado {
  if (monto <= 0) return { error: 'La Tienda en línea no tiene costo por ahora.' };
  if (tiendaIncluidaEnPlan(storeId)) return { error: 'Tu plan de DealFlow ya incluye la Tienda en línea: no tienes que pagarla aparte.' };
  if (pasarela === 'wompi' && !pasarelaLista()) return { error: SIN_PASARELA };
  const referencia = `DF-TOL-${storeId.slice(0, 8)}-${Date.now()}`;
  db.prepare('INSERT INTO pagos (id, store_id, plan, monto, referencia, estado, gateway, tipo) VALUES (?,?,?,?,?,?,?,?)')
    .run(uid(), storeId, 'tienda_online', Math.round(monto), referencia, 'pendiente', pasarela, 'tienda_online');
  if (pasarela === 'shopify') return { referencia, monto: Math.round(monto) };
  const vuelta = `${redirectBase}/tienda-en-linea?pago=ok`;
  return { url: wompiUrl(referencia, Math.round(monto), correo, vuelta), referencia, monto: Math.round(monto), vuelta, descripcion: 'DealFlow · Tienda en línea (30 días)' };
}

/** Wompi (pago en línea en Colombia) o Shopify (tiendas que usan la app de Shopify: cobro con su facturación). */
export type Pasarela = 'wompi' | 'shopify';
export interface Resultado { url?: string; error?: string; referencia?: string; monto?: number; vuelta?: string; descripcion?: string }

/** ¿Hay con qué cobrar? (Bold o Wompi) */
export const pasarelaLista = () => boldListo() || !!(process.env.WOMPI_PUBLIC_KEY && process.env.WOMPI_INTEGRITY);
const SIN_PASARELA = 'La pasarela de pagos no está configurada todavía. (Faltan las llaves de Bold o de Wompi en el servidor.)';

/** URL del checkout de Wompi ('' si Wompi no está configurado). */
function wompiUrl(referencia: string, monto: number, correo: string, vuelta: string): string {
  const pub = process.env.WOMPI_PUBLIC_KEY, integrity = process.env.WOMPI_INTEGRITY;
  if (!pub || !integrity) return '';
  const montoCents = Math.round(monto) * 100;
  const params = new URLSearchParams({
    'public-key': pub, currency: 'COP', 'amount-in-cents': String(montoCents), reference: referencia,
    'redirect-url': vuelta, 'signature:integrity': firmaIntegridad(referencia, montoCents, integrity),
  });
  if (correo) params.set('customer-data:email', correo);
  return `${CHECKOUT}?${params.toString()}`;
}

/**
 * Último paso de todo cobro: con Bold configurado crea el link de pago de Bold (y el pago queda
 * con gateway 'bold'); si no, deja la URL de Wompi. Los cobros por Shopify o gratis no pasan por aquí.
 */
export async function enlaceDePago<T extends Resultado>(r: T, correo: string): Promise<T> {
  if (r.error || !r.referencia || !r.monto || r.monto <= 0) return r;
  if (boldListo()) {
    const b = await crearLinkBold({ referencia: r.referencia, monto: r.monto, descripcion: r.descripcion || 'DealFlow', correo, vuelta: r.vuelta || '' });
    return 'error' in b ? { ...r, url: undefined, error: b.error } : { ...r, url: b.url };
  }
  return r.url ? r : { ...r, error: SIN_PASARELA };
}

/** ¿El plan activo de la tienda incluye la Tienda en línea? */
export function tiendaIncluidaEnPlan(storeId: string): boolean {
  const s = estadoSuscripcion(storeId);
  return !!s && !s.bloqueado && planInfo(s.plan).incluyeTienda;
}

/** Marca un pago como aprobado: activa la cuenta / extiende la renta / suma créditos. */
export function aplicarPagoAprobado(referencia: string, transaccion?: string, detalle?: unknown): boolean {
  const pago = db.prepare('SELECT id, store_id, estado, tipo, plan, cupon, creditos, gateway FROM pagos WHERE referencia = ?').get(referencia) as
    | { id: string; store_id: string; estado: string; tipo: string; plan: string; cupon: string; creditos: number; gateway: string }
    | undefined;
  if (!pago) return false;
  if (pago.estado === 'aprobado') return true; // idempotente (la pasarela puede reintentar el webhook)
  db.prepare("UPDATE pagos SET estado = ?, transaccion = ?, detalle = ?, aprobado_at = datetime('now') WHERE id = ?")
    .run('aprobado', transaccion || null, detalle ? JSON.stringify(detalle).slice(0, 20000) : '', pago.id);
  if (pago.cupon) incrementarUsoCupon(pago.cupon);
  // Contabilidad: el ingreso queda registrado al instante, con su comprobante (ver contabilidad.ts).
  setImmediate(() => { void import('./contabilidad.js').then((c) => c.registrarPagoEnContabilidad(referencia)).catch((e) => console.error('[contabilidad] pago', referencia, e)); });

  // Recarga de créditos del Marketing IA: suma al saldo y no toca el plan.
  if (pago.tipo === 'creditos') {
    abonar(pago.store_id, pago.creditos, 'Recarga de créditos', referencia);
    console.log(`[creditos] recarga aprobada ${referencia} → tienda ${pago.store_id} +${pago.creditos} créditos`);
    return true;
  }

  // Recarga de la billetera de la Bodega DealFlow: suma al saldo (idempotente por la referencia).
  if (pago.tipo === 'billetera') {
    void import('./bodegaDF.js').then((b) => {
      b.moverBilletera(pago.store_id, 'recarga', Number((db.prepare('SELECT monto FROM pagos WHERE id = ?').get(pago.id) as { monto: number }).monto) || 0,
        { detalle: `Recarga con ${pago.gateway === 'bold' ? 'Bold' : pago.gateway === 'shopify' ? 'Shopify' : 'Wompi'}`, quien: 'Pasarela', referencia: `recarga:${referencia}` });
      console.log(`[billetera] recarga aprobada ${referencia} → tienda ${pago.store_id}`);
    }).catch((e) => console.error('[billetera] recarga', referencia, e));
    return true;
  }

  // Mensualidad de la Tienda en línea: 30 días más (desde el vencimiento si aún no vence).
  if (pago.tipo === 'tienda_online') {
    void import('./landings.js').then((L) => { const v = L.extenderMembresia(pago.store_id, 30); console.log(`[tienda-online] pago aprobado ${referencia} → tienda ${pago.store_id} hasta ${v}`); });
    return true;
  }

  // Landing del Creador de landings: queda desbloqueada para siempre y se publica.
  if (pago.tipo === 'landing') {
    db.prepare("UPDATE landings SET desbloqueada = 1, modo = 'pago', estado = 'publicada', publicada_at = COALESCE(publicada_at, datetime('now')), updated_at = datetime('now') WHERE id = ? AND store_id = ?").run(pago.plan, pago.store_id);
    console.log(`[landings] pago aprobado ${referencia} → landing ${pago.plan} publicada`);
    return true;
  }

  // Compra de un producto de la Biblioteca: lo importa a la tienda (el id del
  // producto de biblioteca viaja en la columna `plan`). No toca el plan/renta.
  if (pago.tipo === 'biblioteca') {
    const r = importarLibraryEnTienda(pago.plan, pago.store_id, true);
    if ('error' in r) console.error(`[biblioteca] pago aprobado ${referencia} pero no se pudo importar:`, r.error);
    else console.log(`[biblioteca] compra aprobada ${referencia} → tienda ${pago.store_id} importó ${pago.plan}`);
    return true;
  }

  // Compra de una landing de la Biblioteca de landings: queda como borrador en la tienda.
  if (pago.tipo === 'biblioteca_landing') {
    const r = importarLandingEnTienda(pago.plan, pago.store_id, true);
    if ('error' in r) console.error(`[biblioteca-landings] pago aprobado ${referencia} pero no se pudo importar:`, r.error);
    else console.log(`[biblioteca-landings] compra aprobada ${referencia} → tienda ${pago.store_id} importó ${pago.plan}`);
    return true;
  }

  const s = db.prepare('SELECT plan_vence FROM stores WHERE id = ?').get(pago.store_id) as { plan_vence: string | null } | undefined;
  const venceAntes = (s?.plan_vence || '').slice(0, 10);
  // Extiende desde hoy o desde el vencimiento futuro (si aún no vence, acumula).
  const base = s?.plan_vence && new Date(s.plan_vence).getTime() > Date.now() ? new Date(s.plan_vence) : new Date();
  base.setDate(base.getDate() + DIAS_PERIODO);
  const nuevaFecha = base.toISOString().slice(0, 10);

  if (pago.tipo === 'inicial') {
    // Activación: fija el plan elegido, marca inicial pagado y arranca la renta.
    db.prepare("UPDATE stores SET plan = ?, inicial_pagado = 1, plan_estado = 'activa', plan_vence = ?, activa = 1 WHERE id = ?")
      .run(pago.plan, nuevaFecha, pago.store_id);
    console.log(`[suscripcion] INICIAL aprobado ${referencia} → tienda ${pago.store_id} activada (plan ${pago.plan}) hasta ${nuevaFecha}`);
  } else {
    db.prepare("UPDATE stores SET plan_estado = 'activa', plan_vence = ?, activa = 1 WHERE id = ?").run(nuevaFecha, pago.store_id);
    console.log(`[suscripcion] RENTA aprobada ${referencia} → tienda ${pago.store_id} al día hasta ${nuevaFecha}`);
  }
  // Referidos: si esta cuenta está en la red de otra, a esa le abonamos su parte (activación o mensualidad).
  setImmediate(() => { void import('./referidos.js').then((r) => r.abonarPorPago(pago.store_id, referencia, pago.tipo)).catch((e) => console.error('[referidos] pago', referencia, e)); });
  const pasarela = pago.gateway === 'bold' ? 'Bold' : pago.gateway === 'shopify' ? 'Shopify' : transaccion === 'CUPON-GRATIS' ? 'Cupón' : 'Wompi';
  anotarAjuste({ storeId: pago.store_id, tipo: 'pago', antes: venceAntes, despues: nuevaFecha, motivo: `${pago.tipo === 'inicial' ? 'Instalación' : 'Mensualidad'} pagada (${pasarela})${pago.cupon ? ` · cupón ${pago.cupon}` : ''}`, quien: pasarela, rol: 'pago', referencia });
  {
    const plan = (db.prepare('SELECT plan FROM stores WHERE id = ?').get(pago.store_id) as { plan: string } | undefined)?.plan || pago.plan || '';
    void import('./correo.js').then((c) => c.correoPagoPlan(pago.store_id, plan, nuevaFecha)).catch(() => {});
  }
  return true;
}

/** Base de la API de Wompi según el tipo de llave (prod vs sandbox). */
function wompiApiBase(): string {
  if (process.env.WOMPI_API_URL) return process.env.WOMPI_API_URL.replace(/\/$/, '');
  const pub = process.env.WOMPI_PUBLIC_KEY || '';
  return pub.startsWith('pub_prod') ? 'https://production.wompi.co/v1' : 'https://sandbox.wompi.co/v1';
}

/**
 * Verifica una transacción directamente con Wompi (por el id que Wompi agrega a
 * la URL de retorno) y activa la cuenta si fue APROBADA. Es la red de seguridad
 * para que la activación NO dependa solo del webhook.
 */
export async function verificarTransaccion(storeId: string, txId: string): Promise<{ activado: boolean; estado?: string }> {
  // Bold: se revisan los links pendientes de la tienda (Bold no siempre agrega un id a la URL de vuelta).
  if (boldListo()) {
    const { verificarPendientesBold } = await import('./bold.js');
    if (await verificarPendientesBold(storeId)) return { activado: true, estado: 'APPROVED' };
  }
  if (!txId) return { activado: false };
  try {
    const r = await fetch(`${wompiApiBase()}/transactions/${encodeURIComponent(txId)}`);
    if (!r.ok) { console.warn(`[wompi] verificar tx ${txId}: HTTP ${r.status}`); return { activado: false }; }
    const body = (await r.json()) as { data?: { status?: string; reference?: string } };
    const tx = body.data;
    if (!tx?.reference) return { activado: false, estado: tx?.status };
    if (tx.status === 'APPROVED') {
      // Seguridad: la referencia debe pertenecer a la tienda que consulta.
      const pago = db.prepare('SELECT store_id FROM pagos WHERE referencia = ?').get(tx.reference) as { store_id: string } | undefined;
      if (pago && pago.store_id === storeId) {
        aplicarPagoAprobado(tx.reference, txId, tx);
        return { activado: true, estado: tx.status };
      }
    }
    return { activado: false, estado: tx.status };
  } catch (e) {
    console.error('[wompi] verificarTransaccion error', e);
    return { activado: false };
  }
}

/** Extiende manualmente la renta (admin), sin pasar por la pasarela. Marca la cuenta activa. */
export function extenderManual(storeId: string, dias: number, quien = 'superadmin', rol = 'SUPERADMIN', motivo = 'Ajuste del superadmin'): void {
  ajustarDiasPlan(storeId, { dias }, quien, rol, motivo);
}
