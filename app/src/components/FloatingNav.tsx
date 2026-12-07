import { useState } from 'react';
import { Icono } from './Icono';
import type { DealFlowState } from '../hooks/useDealFlowState';
import logo from '../assets/logo.png';
import {
  IconAsistente,
  IconCRM,
  IconCuentas,
  IconEquipo,
  IconDealShop,
  IconBiblioteca,
  IconLandings,
  IconIntegraciones,
  IconLeads,
  IconPedidos,
  IconLogistica,
  IconPlanes,
  IconProductos,
  IconResumen,
  IconVentas,
  IconWhatsApp,
} from './icons';
import type { AdminSection, VendedorSection } from '../types';
import { EnlaceApp } from './EnlaceApp';
import { MENU_RESTAURANTE } from './menuRestaurante';
import { urlDe } from '../lib/rutas';

/**
 * Botón flotante de menú (opcional, se activa/desactiva desde el header).
 * En reposo es solo el logo redondo de DealFlow, semitransparente (~33%); al
 * tocarlo despliega las mismas opciones del menú, flotando sobre el contenido.
 */
export function FloatingNav({ df }: { df: DealFlowState }) {
  const [open, setOpen] = useState(false);
  const vSection = df.isVendedor ? df.section : null;
  const aSection = df.isAdmin ? df.adminSection : null;

  const fila = (active: boolean, onClick: () => void, icon: React.ReactNode, label: string, extra?: React.ReactNode, href = '#') => (
    <EnlaceApp
      key={label}
      href={href}
      onAbrir={onClick}
      className="df-floatnav-item"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '9px 11px', borderRadius: 8, cursor: 'pointer',
        fontSize: 13.5, fontWeight: active ? 600 : 500,
        color: active ? '#fff' : 'var(--df-text-faint)', background: active ? 'rgba(5,150,105,.32)' : 'transparent',
      }}
    >
      {icon}
      <span style={{ flex: 1 }}>{label}</span>
      {extra}
    </EnlaceApp>
  );

  const goV = (id: VendedorSection) => { df.go(id); setOpen(false); };
  const goA = (id: AdminSection) => { df.goAdmin(id); setOpen(false); };
  const item = (id: VendedorSection, icon: React.ReactNode, label: string, extra?: React.ReactNode) =>
    df.puedeVerSeccion(id) ? fila(vSection === id, () => goV(id), icon, label, extra, urlDe({ mode: 'vendedor', section: id })) : null;

  return (
    <div style={{ position: 'absolute', left: 20, bottom: 20, zIndex: 45 }}>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 44 }} />
          <div
            style={{
              position: 'absolute', left: 0, bottom: 66, zIndex: 45, width: 224, maxHeight: '72vh', overflowY: 'auto',
              background: '#0F172A', border: '1px solid var(--df-text-strong)', borderRadius: 14, padding: 8,
              boxShadow: '0 26px 60px -18px rgba(0,0,0,.65)', display: 'flex', flexDirection: 'column', gap: 2,
            }}
          >
            {df.isVendedor && df.esRestaurante && MENU_RESTAURANTE.map((m) => item(m.id, m.icono(), m.label, m.id === 'pedidos' && df.hasNewOrders ? (
              <span style={{ background: 'var(--df-warning-mid)', color: '#fff', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '1px 7px' }}>{df.newOrdersCount}</span>
            ) : undefined))}
            {df.isVendedor && !df.esRestaurante && (
              <>
                {item('resumen', <IconResumen />, 'Resumen')}
                {item('productos', <IconProductos />, 'Productos')}
                {item('landings', <IconLandings />, 'Tienda en línea')}
                {item('asistente', <IconAsistente />, 'Asistente')}
                {item('whatsapp', <IconWhatsApp />, 'WhatsApp', df.waConnected && <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--df-brand-mid)' }} />)}
                {df.effiApi?.conectado && item('logistica', <IconLogistica />, 'Logística Effi')}
                {item('pedidos', <IconPedidos />, 'Pedidos', df.hasNewOrders && (
                  <span style={{ background: 'var(--df-warning-mid)', color: '#fff', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '1px 7px' }}>{df.newOrdersCount}</span>
                ))}
                {item('leads', <IconLeads />, 'Leads')}
                {item('crm', <IconCRM />, 'Inbox', <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--df-brand-mid)', animation: 'dfpulse 1.8s infinite' }} />)}
                {item('biblioteca', <IconBiblioteca />, 'Biblioteca')}
                {item('dealshop', <IconDealShop />, 'DealShop')}
                {item('equipo', <IconEquipo />, 'Equipo')}
                {item('integraciones', <IconIntegraciones />, 'Integraciones')}
              </>
            )}
            {df.isAdmin && (
              <>
                <div style={{ color: 'var(--df-text-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', padding: '2px 10px 6px' }}>
                  {df.isSoporte ? 'Soporte' : 'Administración'}
                </div>
                {fila(false, () => { window.open('/drive', '_blank', 'noopener'); }, <Icono nombre="nube" tam={17} grosor={1.8} />, 'Drive del equipo', undefined, '/drive')}
                {df.isSuperadmin ? (
                  <>
                    {fila(aSection === 'superadmin', () => goA('superadmin'), <IconCuentas />, 'Todas las tiendas', undefined, urlDe({ mode: 'admin', adminSection: 'superadmin' }))}
                    {fila(aSection === 'plantillas', () => goA('plantillas'), <Icono nombre="plantillas" tam={17} grosor={1.8} />, 'Plantillas WA', undefined, urlDe({ mode: 'admin', adminSection: 'plantillas' }))}
                    {fila(aSection === 'contabilidad', () => goA('contabilidad'), <IconVentas />, 'Contabilidad', undefined, urlDe({ mode: 'admin', adminSection: 'contabilidad' }))}
                    {fila(aSection === 'guias', () => goA('guias'), <Icono nombre="guia" tam={17} grosor={1.8} />, 'Guías generadas', undefined, urlDe({ mode: 'admin', adminSection: 'guias' }))}
                    {fila(aSection === 'referidos', () => goA('referidos'), <Icono nombre="regalo" tam={17} grosor={1.8} />, 'Referidos', undefined, urlDe({ mode: 'admin', adminSection: 'referidos' }))}
                    {fila(aSection === 'claude', () => goA('claude'), <Icono nombre="ia" tam={17} grosor={1.8} />, 'Claude y SKY', undefined, urlDe({ mode: 'admin', adminSection: 'claude' }))}
                    {fila(aSection === 'equipo', () => goA('equipo'), <Icono nombre="equipoDF" tam={17} grosor={1.8} />, 'Equipo DealFlow', undefined, urlDe({ mode: 'admin', adminSection: 'equipo' }))}
                    {fila(aSection === 'soporte', () => goA('soporte'), <Icono nombre="soporte" tam={17} grosor={1.8} />, 'Soporte en vivo', undefined, urlDe({ mode: 'admin', adminSection: 'soporte' }))}
                    {fila(aSection === 'proveedores', () => goA('proveedores'), <Icono nombre="aliado" tam={17} grosor={1.8} />, 'Proveedores', undefined, urlDe({ mode: 'admin', adminSection: 'proveedores' }))}
                  </>
                ) : (
                  <>
                    {fila(aSection === 'soporte', () => goA('soporte'), <Icono nombre="soporte" tam={17} grosor={1.8} />, 'Soporte en vivo', undefined, urlDe({ mode: 'admin', adminSection: 'soporte' }))}
                    {fila(aSection === 'trazabilidad', () => goA('trazabilidad'), <Icono nombre="ruta" tam={17} grosor={1.8} />, 'Trazabilidad', undefined, urlDe({ mode: 'admin', adminSection: 'trazabilidad' }))}
                    {!df.isSoporte && <>
                    {fila(aSection === 'proveedores', () => goA('proveedores'), <Icono nombre="aliado" tam={17} grosor={1.8} />, 'Proveedores', undefined, urlDe({ mode: 'admin', adminSection: 'proveedores' }))}
                    {fila(aSection === 'planes', () => goA('planes'), <IconPlanes />, 'Planes', undefined, urlDe({ mode: 'admin', adminSection: 'planes' }))}
                    {fila(aSection === 'cuentas', () => goA('cuentas'), <IconCuentas />, 'Cuentas', undefined, urlDe({ mode: 'admin', adminSection: 'cuentas' }))}
                    {fila(aSection === 'cupones', () => goA('cupones'), <Icono nombre="cupon" tam={17} grosor={1.8} />, 'Cupones', undefined, urlDe({ mode: 'admin', adminSection: 'cupones' }))}
                    {fila(aSection === 'tiendas', () => goA('tiendas'), <Icono nombre="tienda" tam={17} grosor={1.8} />, 'Tiendas y productos', undefined, urlDe({ mode: 'admin', adminSection: 'tiendas' }))}
                    </>}
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
      <button
        onClick={() => setOpen((o) => !o)}
        title="Menú"
        className={`df-floatnav${open ? ' df-floatnav-open' : ''}`}
        style={{
          width: 56, height: 56, borderRadius: '50%', border: 'none', cursor: 'pointer', background: '#0F172A',
          display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 12px 30px -8px rgba(0,0,0,.55)', padding: 0,
        }}
      >
        <img src={logo} alt="Menú" style={{ width: 34, height: 30, objectFit: 'contain' }} />
      </button>
    </div>
  );
}
