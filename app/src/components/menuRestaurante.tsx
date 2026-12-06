import type { ReactNode } from 'react';
import type { VendedorSection } from '../types';
import { Icono } from './Icono';
import { IconAsistente, IconCRM, IconComentarios, IconEquipo, IconEstadisticas, IconIntegraciones, IconLandings, IconPedidos, IconResumen, IconWhatsApp } from './icons';

/**
 * Menú del restaurante: es otro programa, con sus propias pantallas (Cocina, Mesas, Carta…)
 * y sin lo de la tienda online (despachos, embudo de leads, biblioteca, DealShop…). En «leads» el
 * restaurante ve solo el Remarketing (promos a quien ya pidió).
 * Lo usan el menú lateral, el menú flotante y el menú del celular.
 */
export const MENU_RESTAURANTE: { id: VendedorSection; label: string; icono: () => ReactNode }[] = [
  { id: 'resumen', label: 'Hoy', icono: () => <IconResumen /> },
  { id: 'cocina', label: 'Cocina', icono: () => <Icono nombre="fuego" tam={17} grosor={1.8} /> },
  { id: 'pedidos', label: 'Pedidos', icono: () => <IconPedidos /> },
  { id: 'crm', label: 'Chats', icono: () => <IconCRM /> },
  { id: 'mesas', label: 'Mesas y QR', icono: () => <Icono nombre="cafe" tam={17} grosor={1.8} /> },
  { id: 'productos', label: 'Carta', icono: () => <Icono nombre="libro" tam={17} grosor={1.8} /> },
  { id: 'landings', label: 'Restaurante en línea', icono: () => <IconLandings /> },
  { id: 'restaurante', label: 'Mi restaurante', icono: () => <Icono nombre="moto" tam={17} grosor={1.8} /> },
  { id: 'asistente', label: 'Asistente', icono: () => <IconAsistente /> },
  { id: 'whatsapp', label: 'WhatsApp', icono: () => <IconWhatsApp /> },
  { id: 'comentarios', label: 'Comentarios', icono: () => <IconComentarios /> },
  { id: 'anuncios', label: 'Anuncios', icono: () => <IconEstadisticas /> },
  { id: 'leads', label: 'Remarketing', icono: () => <Icono nombre="campana" tam={17} grosor={1.8} /> },
  { id: 'equipo', label: 'Equipo', icono: () => <IconEquipo /> },
  { id: 'integraciones', label: 'Integraciones', icono: () => <IconIntegraciones /> },
];

/** Secciones que existen en el restaurante (las demás son de la tienda online). */
export const SECCIONES_RESTAURANTE: VendedorSection[] = [...MENU_RESTAURANTE.map((m) => m.id), 'billetera'];
/** Secciones que solo existen en el restaurante. */
export const SOLO_RESTAURANTE: VendedorSection[] = ['restaurante', 'cocina', 'mesas'];
