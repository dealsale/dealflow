import type { CSSProperties } from 'react';
import type { EstadoPedido, Etapa } from '../types';

export interface PillColor {
  color: string;
  bg: string;
}

export function pill(cfg: PillColor): CSSProperties {
  return {
    display: 'inline-block',
    background: cfg.bg,
    color: cfg.color,
    borderRadius: '999px',
    padding: '3px 10px',
    fontSize: '12px',
    fontWeight: 700,
    whiteSpace: 'nowrap',
  };
}

export interface EstadoCfg extends PillColor {
  next: string | null;
  nextEstado: EstadoPedido | null;
}

// Estados = los del envío real (Effi / Dropi / transportadora). Con guía se
// sincronizan solos; a mano solo se cambian desde el detalle del pedido.
export const ESTADOS: Record<EstadoPedido, EstadoCfg> = {
  Nuevo: { color: 'var(--df-info)', bg: 'var(--df-info-subtle)', next: 'Confirmar', nextEstado: 'Confirmado' },
  Confirmado: { color: 'var(--df-purple)', bg: 'var(--df-purple-subtle)', next: null, nextEstado: null },
  'Guía generada': { color: 'var(--df-warning)', bg: 'var(--df-warning-subtle)', next: null, nextEstado: null },
  'En tránsito': { color: 'var(--df-st-transito)', bg: 'var(--df-st-transito-bg)', next: null, nextEstado: null },
  'En reparto': { color: 'var(--df-st-reparto)', bg: 'var(--df-st-reparto-bg)', next: null, nextEstado: null },
  'En oficina': { color: 'var(--df-st-oficina)', bg: 'var(--df-st-oficina-bg)', next: null, nextEstado: null },
  Novedad: { color: 'var(--df-st-novedad)', bg: 'var(--df-st-novedad-bg)', next: null, nextEstado: null },
  Entregado: { color: 'var(--df-brand-dark)', bg: 'var(--df-brand-subtle)', next: null, nextEstado: null },
  Devuelto: { color: 'var(--df-st-devuelto)', bg: 'var(--df-st-devuelto-bg)', next: null, nextEstado: null },
  Cancelado: { color: 'var(--df-danger-dark)', bg: 'var(--df-danger-subtle-2)', next: null, nextEstado: null },
};

// Progresión "normal" (para la línea de tiempo). Novedad, Devuelto y Cancelado van aparte.
export const ESTADO_ORDER: EstadoPedido[] = ['Nuevo', 'Confirmado', 'Guía generada', 'En tránsito', 'En reparto', 'Entregado'];
// Todos los estados (filtros y el selector del detalle del pedido).
export const ESTADOS_TODOS: EstadoPedido[] = ['Nuevo', 'Confirmado', 'Guía generada', 'En tránsito', 'En reparto', 'En oficina', 'Novedad', 'Entregado', 'Devuelto', 'Cancelado'];

// Restaurante: los mismos estados con nombre de cocina (así filtros y estadísticas siguen igual).
export const ETIQUETA_RESTAURANTE: Partial<Record<EstadoPedido, string>> = { Nuevo: 'Recibido', Confirmado: 'En preparación', 'En reparto': 'En camino' };
export const ESTADOS_RESTAURANTE: EstadoPedido[] = ['Nuevo', 'Confirmado', 'En reparto', 'Entregado', 'Cancelado'];
/** Siguiente paso del pedido de restaurante (el botón de la lista). */
export function pasoRestaurante(estado: EstadoPedido, entrega: boolean | string): { label: string; estado: EstadoPedido } | null {
  const tipo = entrega === true ? 'recoger' : String(entrega || 'domicilio');
  if (estado === 'Nuevo') return { label: 'Preparar', estado: 'Confirmado' };
  if (estado === 'Confirmado') return { label: tipo === 'mesa' ? 'Listo para servir' : tipo === 'recoger' ? 'Listo para recoger' : 'Enviar', estado: 'En reparto' };
  if (estado === 'En reparto') return { label: tipo === 'mesa' ? 'Servido' : 'Entregado', estado: 'Entregado' };
  return null;
}
export const etiquetaEstado = (estado: string, restaurante: boolean, entrega = '') => (restaurante && entrega && entrega !== 'domicilio' && estado === 'En reparto' ? 'Listo' : restaurante && entrega === 'mesa' && estado === 'Entregado' ? 'Servido' : '') || (restaurante && ETIQUETA_RESTAURANTE[estado as EstadoPedido]) || estado;

export function swatch(label: string, fallback: string): string {
  const l = label.toLowerCase();
  if (l.includes('verde')) return 'var(--df-brand-light)';
  if (l.includes('negr')) return 'var(--df-text-body)';
  if (l.includes('blanco')) return 'var(--df-border)';
  if (l.includes('azul claro')) return '#93C5FD';
  if (l.includes('azul')) return 'var(--df-info)';
  if (l.includes('camel')) return '#D6A45C';
  if (l.includes('beige')) return '#E7D8BF';
  if (l.includes('dorado')) return 'var(--df-warning-light)';
  return fallback;
}

export function stockPillCfg(st: number): PillColor {
  if (st === 0) return { color: 'var(--df-danger-dark)', bg: 'var(--df-danger-subtle-2)' };
  if (st <= 5) return { color: 'var(--df-warning)', bg: 'var(--df-warning-subtle)' };
  return { color: 'var(--df-brand-dark)', bg: 'var(--df-brand-subtle)' };
}

export const ETAPA_CFG: Record<Etapa, PillColor> = {
  Explorando: { color: 'var(--df-text-secondary)', bg: 'var(--df-surface-2)' },
  Cotizando: { color: 'var(--df-info)', bg: 'var(--df-info-subtle)' },
  'Listo para comprar': { color: 'var(--df-brand-dark)', bg: 'var(--df-brand-subtle)' },
  Postventa: { color: '#0E7490', bg: '#CFFAFE' },
};

export const AVATAR_COLORS: [string, string][] = [
  ['var(--df-indigo-subtle)', 'var(--df-indigo)'],
  ['#FCE7F3', '#BE185D'],
  ['var(--df-green-subtle)', 'var(--df-green-700)'],
  ['var(--df-warning-subtle)', 'var(--df-warning)'],
  ['#CFFAFE', '#0E7490'],
];

export function initials(nombre: string): string {
  return nombre.split(' ').map((w) => w[0]).slice(0, 2).join('');
}
