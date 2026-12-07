import type { CSSProperties } from 'react';
import type { DealFlowState } from '../../hooks/useDealFlowState';
import type { AdminSection, VendedorSection } from '../../types';
import logo from '../../assets/logo.png';
import type { ReactNode } from 'react';
import {
  IconAsistente, IconBiblioteca, IconComentarios, IconCRM, IconCuentas, IconDealShop, IconEquipo, IconEstadisticas, IconIntegraciones,
  IconLandings, IconLeads, IconLogistica, IconMarketing, IconPedidos, IconPlanes, IconProductos, IconResumen, IconToggleMode, IconVentas, IconWhatsApp,
} from '../icons';
import { Icono } from '../Icono';
import { iconoColor } from '../Sidebar';
import { MENU_RESTAURANTE } from '../menuRestaurante';

// Los mismos íconos de colores del menú lateral de escritorio.
const ICONOS: Record<string, () => ReactNode> = {
  resumen: () => <IconResumen />, estadisticas: () => <IconEstadisticas />, productos: () => <IconProductos />, landings: () => <IconLandings />,
  asistente: () => <IconAsistente />, whatsapp: () => <IconWhatsApp />, logistica: () => <IconLogistica />, pedidos: () => <IconPedidos />,
  crm: () => <IconCRM />, comentarios: () => <IconComentarios />, leads: () => <IconLeads />, marketing: () => <IconMarketing />,
  anuncios: () => <IconEstadisticas />, biblioteca: () => <IconBiblioteca />, dealshop: () => <IconDealShop />, equipo: () => <IconEquipo />,
  integraciones: () => <IconIntegraciones />, contabilidad: () => <IconVentas />, guias: () => <Icono nombre="guia" tam={17} grosor={1.8} />, planes: () => <IconPlanes />, cuentas: () => <IconCuentas />,
  cupones: () => <Icono nombre="cupon" tam={17} grosor={1.8} />, superadmin: () => <Icono nombre="web" tam={17} grosor={1.8} />,
  plantillas: () => <Icono nombre="plantillas" tam={17} grosor={1.8} />, equipoDF: () => <Icono nombre="equipoDF" tam={17} grosor={1.8} />,
  soporte: () => <Icono nombre="soporte" tam={17} grosor={1.8} />, trazabilidad: () => <Icono nombre="ruta" tam={17} grosor={1.8} />,
  drive: () => <Icono nombre="nube" tam={17} grosor={1.8} />, proveedores: () => <Icono nombre="aliado" tam={17} grosor={1.8} />,
  estudio: () => <Icono nombre="estudio" tam={17} grosor={1.8} />, tiendas: () => <Icono nombre="tienda" tam={17} grosor={1.8} />,
};
/** Ícono de color de la sección (`clave` elige el ícono si difiere del id que da el color). */
const icono = (id: string, clave = id) => (ICONOS[clave] ? iconoColor(id, ICONOS[clave]()) : null);

const VENDOR_ITEMS: { id: VendedorSection; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'estadisticas', label: 'Estadísticas' },
  { id: 'productos', label: 'Productos' },
  { id: 'landings', label: 'Tienda en línea' },
  { id: 'asistente', label: 'Asistente' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'logistica', label: 'Logística Effi' },
  { id: 'pedidos', label: 'Pedidos' },
  { id: 'crm', label: 'Inbox' },
  { id: 'comentarios', label: 'Comentarios' },
  { id: 'leads', label: 'Leads' },
  { id: 'marketing', label: 'Marketing IA' },
  { id: 'anuncios', label: 'Anuncios' },
  { id: 'biblioteca', label: 'Biblioteca' },
  { id: 'dealshop', label: 'DealShop' },
  { id: 'equipo', label: 'Equipo' },
  { id: 'integraciones', label: 'Integraciones' },
];

const ADMIN_ITEMS: { id: AdminSection; label: string }[] = [
  { id: 'contabilidad', label: 'Contabilidad' },
  { id: 'guias', label: 'Guías generadas' },
  { id: 'planes', label: 'Planes' },
  { id: 'cuentas', label: 'Cuentas' },
  { id: 'cupones', label: 'Cupones' },
  { id: 'tiendas', label: 'Tiendas y productos' },
];

function itemStyle(active: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '13px 12px',
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 14.5,
    fontWeight: active ? 600 : 500,
    color: active ? '#fff' : 'var(--df-text-faint)',
    background: active ? 'rgba(5,150,105,.32)' : 'transparent',
  };
}

export function MobileDrawer({ df }: { df: DealFlowState }) {
  if (!df.menuOpen) return null;

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 50, display: 'flex' }}>
      <div
        style={{
          width: 260,
          background: '#0F172A',
          height: '100%',
          padding: '18px 12px',
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 18px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          boxShadow: '12px 0 40px rgba(15,23,42,.3)',
          boxSizing: 'border-box',
          overflowY: 'auto',
        }}
      >
        <a href="/inicio" title="Ir a la página de inicio de DealFlow" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 8px 18px', textDecoration: 'none' }}>
          <img src={logo} alt="DealFlow" style={{ width: 30, height: 27, objectFit: 'contain' }} />
          <span style={{ color: '#fff', fontWeight: 800, fontSize: 16 }}>DealFlow</span>
        </a>

        {df.isVendedor &&
          (df.esRestaurante ? MENU_RESTAURANTE : VENDOR_ITEMS).filter((m) => df.puedeVerSeccion(m.id)).map((m) => (
            <div key={m.id} onClick={() => df.go(m.id)} style={itemStyle(df.section === m.id)}>
              {'icono' in m && typeof m.icono === 'function' ? iconoColor(m.id, (m.icono as () => ReactNode)()) : icono(m.id)}
              <span>{m.label}</span>
              {m.id === 'pedidos' && df.hasNewOrders && (
                <span style={{ marginLeft: 'auto', background: 'var(--df-warning-mid)', color: '#fff', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '1px 7px' }}>
                  {df.newOrdersCount}
                </span>
              )}
              {m.id === 'crm' && df.liveCount > 0 && (
                <span style={{ marginLeft: 'auto', width: 7, height: 7, borderRadius: '50%', background: 'var(--df-brand-mid)', animation: 'dfpulse 1.8s infinite' }} />
              )}
            </div>
          ))}

        {df.isAdmin && (
          <>
            <div style={{ color: 'var(--df-text-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', padding: '2px 10px 8px' }}>
              {df.isSoporte ? 'Soporte' : 'Administración'}
            </div>
            {/* El superadmin ve TODO lo del admin y, además, "Todas las tiendas". */}
            {df.isSuperadmin && (
              <div onClick={() => df.goAdmin('superadmin')} style={itemStyle(df.adminSection === 'superadmin')}>
                {icono('superadmin')}
                <span>Todas las tiendas</span>
              </div>
            )}
            {df.isSuperadmin && (
              <div onClick={() => df.goAdmin('plantillas')} style={itemStyle(df.adminSection === 'plantillas')}>
                {icono('plantillas')}
                <span>Plantillas WA</span>
              </div>
            )}
            {df.isSuperadmin && (
              <div onClick={() => df.goAdmin('equipo')} style={itemStyle(df.adminSection === 'equipo')}>
                {icono('equipo', 'equipoDF')}
                <span>Equipo DealFlow</span>
              </div>
            )}
            <div onClick={() => df.goAdmin('soporte')} style={itemStyle(df.adminSection === 'soporte')}>
              {icono('soporte')}
              <span>Soporte en vivo</span>
            </div>
            <div onClick={() => df.goAdmin('trazabilidad')} style={itemStyle(df.adminSection === 'trazabilidad')}>
              {icono('trazabilidad')}
              <span>Trazabilidad</span>
            </div>
            <a href={'/drive'} target="_blank" rel="noopener" style={{ ...itemStyle(false), textDecoration: 'none' }}>
              {icono('drive')}
              <span>Drive del equipo</span>
            </a>
            {!df.isSoporte && <div onClick={() => df.goAdmin('proveedores')} style={itemStyle(df.adminSection === 'proveedores')}>
              {icono('proveedores')}
              <span>Proveedores</span>
            </div>}
            {!df.isSoporte && <div onClick={() => df.goAdmin('estudio')} style={itemStyle(df.adminSection === 'estudio')}>
              {icono('estudio')}
              <span>Estudio IA</span>
            </div>}
            {!df.isSoporte && ADMIN_ITEMS.filter((m) => (m.id !== 'contabilidad' && m.id !== 'guias') || df.isSuperadmin).map((m) => (
              <div key={m.id} onClick={() => df.goAdmin(m.id)} style={itemStyle(df.adminSection === m.id)}>
                {icono(m.id)}
                <span>{m.label}</span>
              </div>
            ))}
          </>
        )}

        <div style={{ flex: 1 }} />
        {df.canAdmin && !df.apiMode && (
          <div
            onClick={df.toggleMode}
            className="df-toggle-mode"
            style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '12px', borderRadius: 8, cursor: 'pointer', color: 'var(--df-text-faint)', fontSize: 13, fontWeight: 600, border: '1px solid var(--df-text-strong)' }}
          >
            <IconToggleMode />
            <span>{df.modeBtnLabel}</span>
          </div>
        )}
        {!df.apiMode && (
        <div
          onClick={df.resetDemo}
          className="df-toggle-mode"
          style={{ textAlign: 'center', padding: '11px 12px', borderRadius: 8, cursor: 'pointer', color: 'var(--df-text-muted)', fontSize: 12.5, fontWeight: 600 }}
        >
          ↺ Restablecer demo
        </div>
        )}
      </div>
      <div onClick={df.closeMenu} style={{ flex: 1, background: 'rgba(15,23,42,.5)' }} />
    </div>
  );
}
