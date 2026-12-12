import { etiquetaEstado } from '../lib/style';
import { OrigenBadge } from './OrigenPedido';
import { Icono, IcoTexto, type NombreIcono } from './Icono';
import { NovedadCard } from './Novedades';
import { DevolucionEffi, RastreoGuia } from './EnvioEffi';
import { useState, useEffect, useRef } from 'react';
import type { DealFlowState, DecoratedOrder } from '../hooks/useDealFlowState';
import { Dropdown } from './Dropdown';
import { OrdenarDireccion } from './DireccionPedido';
import { HistorialClienteCard, useHistorialCliente, confirmarSiDevolvio, AvisoDevolucionPropia } from './HistorialCliente';
import { confirmar, pedirTexto, notificar } from './dialogs';
import { enProceso, ProcesoPedido } from './Proceso';
import { apiRegistroPedido, apiDatosRemitente, apiCambioResuelto, apiComanda, type EventoPedido } from '../lib/api';
import { imprimirComanda } from '../lib/comanda';

/** Imprime la comanda de un pedido del restaurante (con los datos frescos del servidor). */
async function imprimirComandaDe(id: string) {
  const r = await apiComanda(id);
  if (!r.data) { notificar(r.error || 'No pudimos preparar la comanda.', 'error'); return; }
  void imprimirComanda(r.data.pedido, r.data.tienda);
}
import { servicioMasLiviano } from '../lib/servicioLiviano';
import { apiEffiAnular, apiShopifyReenviarConfirmacion, apiGuiaManual, apiEffiConveniosConocidos, apiVariantesFaltantes, apiCorregirVariante, type VarianteFaltante } from '../lib/api';
import { apiEffiCotizar, type OpcionCotizadaEffi } from '../lib/api';
import { apiDropiCotizar, apiDropiCrear, apiEffiPreview, apiEffiDespachar, apiEffiOpcionesGuia, apiEffiGuia, apiGuiaDocumento, apiGuiaEnviar, type DropiTransportadora, type EffiPreview, type OpcionesGuia, type DatosGuia, type RemitenteSugerido } from '../lib/api';

import { apiSkydropxCotizar, apiSkydropxCrear, apiSkydropxCancelar, apiSkydropxMunicipio, type TarifaSkydropx, type ElegirMunicipioSkydropx } from '../lib/api';
import { useSkydropx, LogoSkydropx } from './SkydropxCard';
import { useEnviosDF, EnviosDFDespacho, LogoDealFlow } from './EnviosDF';
import { useBodegas } from './BodegasProveedores';
import { apiBodegaPedido, apiGuiaProveedorReenviar } from '../lib/api';
import { fmtCO } from '../lib/fechaCO';
import { LogoMarca } from './LogoMarca';
const pesos = (n: number) => '$' + Number(n || 0).toLocaleString('es-CO');

/**
 * Despacho por la API directa de Dropi: cotiza las transportadoras para el
 * destino del pedido, el operador elige una (o deja que Dropi decida) y se crea
 * la orden en Dropi con la elegida.
 */
export function DropiDespacho({ df, sel, onHecho }: { df: DealFlowState; sel: DecoratedOrder; onHecho?: () => void }) {
  const hist = useHistorialCliente(sel.rowId, sel.tel);
  const [paso, setPaso] = useState<'idle' | 'cargando' | 'elegir' | 'creando' | 'solo'>('idle');
  const [ciudad, setCiudad] = useState('');
  const [disponibles, setDisponibles] = useState<DropiTransportadora[]>([]);
  const [noDisp, setNoDisp] = useState<{ nombre: string; motivo: string }[]>([]);
  const [elegida, setElegida] = useState<DropiTransportadora | null>(null);
  const [auto, setAuto] = useState(false);
  const [msg, setMsg] = useState('');
  const [recaudo, setRecaudo] = useState<'con' | 'sin'>('con');

  const cotizar = () => {
    if (!sel.rowId) return;
    setPaso('cargando'); setMsg('');
    void enProceso('Cotizando transportadoras en Dropi…', () => apiDropiCotizar(sel.rowId!, recaudo), 'pedido').then((r) => {
      if (r.error || !r.data) { setPaso('idle'); setMsg(r.error || 'No pudimos cotizar.'); return; }
      setCiudad(r.data.ciudad); setDisponibles(r.data.disponibles); setNoDisp(r.data.noDisponibles);
      setElegida(r.data.disponibles[0] || null); setAuto(false);
      setPaso('elegir'); setMsg('');
    });
  };
  const crear = async () => {
    if (!sel.rowId) return;
    if (!(await confirmarSiDevolvio(hist))) return;
    setPaso('creando'); setMsg('');
    void enProceso('Creando la orden en Dropi…', () => apiDropiCrear(sel.rowId!, auto ? undefined : (elegida || undefined), false, recaudo), 'pedido').then((r) => {
      if (r.error || !r.data) { setPaso('elegir'); setMsg(r.error || 'No pudimos crear la orden.'); return; }
      df.marcarDropiCreado(sel.id, r.data.dropiId, r.data.transportadora || (auto ? '' : elegida?.nombre || ''));
      setMsg(''); onHecho?.();
    });
  };

  // Solo el pedido (sin guía): queda "Pendiente confirmación" en Dropi para revisar la huella allá.
  const soloPedido = async () => {
    if (!sel.rowId) return;
    if (!(await confirmarSiDevolvio(hist))) return;
    if (!(await confirmar({ titulo: 'Enviar solo el pedido a Dropi', mensaje: 'Se crea en Dropi como "Pendiente confirmación", sin transportadora ni guía. Allá revisas la huella del cliente, confirmas y generas la guía; cuando la generes, llega aquí sola y se le avisa al cliente.', aceptar: 'Enviar pedido' }))) return;
    setPaso('solo'); setMsg('');
    void enProceso('Enviando el pedido a Dropi…', () => apiDropiCrear(sel.rowId!, undefined, false, recaudo, true), 'pedido').then((r) => {
      if (r.error || !r.data) { setPaso('idle'); setMsg(r.error || 'No pudimos enviar el pedido.'); return; }
      df.marcarDropiCreado(sel.id, r.data.dropiId, '');
      notificar(r.data.aviso || '✓ Pedido enviado a Dropi.');
      setMsg(''); onHecho?.();
    });
  };

  const btnP: React.CSSProperties = { background: 'var(--df-brand)', border: 'none', borderRadius: 9, padding: '0 12px', minHeight: 44, fontFamily: 'inherit', fontWeight: 700, fontSize: 13, color: '#fff', cursor: 'pointer' };
  const [verTodas, setVerTodas] = useState(false);

  if (paso === 'idle' || paso === 'cargando' || paso === 'solo') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* Recaudo: contra entrega (Dropi cobra al entregar) vs prepagado (ya pagó). */}
        <InterruptorCobro cod={recaudo === 'con'} onCambio={(c) => setRecaudo(c ? 'con' : 'sin')} color="var(--df-brand)" total={sel.total && sel.total > 0 ? sel.total : sel.items.reduce((a, it) => a + it.qty * it.precio, 0) + (sel.envio || 0)} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={cotizar} disabled={paso !== 'idle'} style={{ ...btnP, flex: '1 1 170px', opacity: paso !== 'idle' ? 0.7 : 1 }}>
            {paso === 'cargando' ? 'Cotizando…' : <><IcoTexto n="paquete" />Cotizar y generar guía</>}
          </button>
          <button onClick={() => void soloPedido()} disabled={paso !== 'idle'} title="Crea el pedido en Dropi sin transportadora ni guía, para revisar la huella del cliente y generar la guía allá"
            style={{ ...btnP, flex: '1 1 150px', background: 'var(--df-surface)', color: 'var(--df-brand-dark)', border: '1.5px solid var(--df-brand)', textShadow: 'none', opacity: paso !== 'idle' ? 0.7 : 1 }}>
            {paso === 'solo' ? 'Enviando…' : <><IcoTexto n="nota" />Solo enviar el pedido</>}
          </button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--df-text-muted)', lineHeight: 1.45 }}>«Solo enviar»: queda en Dropi como Pendiente confirmación; revisas la huella del cliente y haces la guía allá. Llega sola a DealFlow.</div>
        {msg && <div style={{ fontSize: 12.5, color: msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}
        {/talla\/color|no tiene la variante|No pudimos emparejar/.test(msg) && <CorregirVariantes key={msg} df={df} sel={sel} onListo={() => { setMsg(''); notificar('✓ Variantes corregidas. Ahora elige: generar con guía o solo enviar el pedido.'); }} />}
      </div>
    );
  }
  const VISIBLES = 4;
  const masBarata = disponibles.reduce<DropiTransportadora | null>((a, t) => (!a || t.precio < a.precio ? t : a), null);
  const esElegida = (t: DropiTransportadora) => !auto && elegida?.id === t.id && elegida?.service === t.service;
  const lista = verTodas ? disponibles : disponibles.filter((t, i) => i < VISIBLES || esElegida(t));
  const fila = (on: boolean): React.CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 8, width: '100%', boxSizing: 'border-box', textAlign: 'left', background: on ? 'var(--df-brand-subtle)' : 'var(--df-surface)', border: `1px solid ${on ? 'var(--df-brand)' : 'var(--df-border)'}`, borderRadius: 8, padding: '0 10px', minHeight: 40, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--df-text)' });
  const punto = (on: boolean): React.CSSProperties => ({ width: 14, height: 14, borderRadius: '50%', boxSizing: 'border-box', border: `2px solid ${on ? 'var(--df-brand)' : 'var(--df-border-strong)'}`, background: on ? 'var(--df-brand)' : 'transparent', boxShadow: on ? 'inset 0 0 0 2px var(--df-surface)' : 'none', flexShrink: 0 });
  const precioRedondo = (n: number) => pesos(Math.round(n));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Transportadoras para <span style={{ color: 'var(--df-brand-dark)' }}>{ciudad || 'el destino'}</span></span>
        <span style={{ fontSize: 11, color: 'var(--df-text-muted)' }}>{disponibles.length} opciones · {recaudo === 'con' ? 'con recaudo' : 'sin recaudo'}</span>
      </div>
      <div role="radiogroup" aria-label="Transportadora de Dropi" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {lista.map((t) => {
          const on = esElegida(t);
          return (
            <button key={`${t.id}-${t.service}`} role="radio" aria-checked={on} onClick={() => { setElegida(t); setAuto(false); }} style={fila(on)}>
              <span style={punto(on)} />
              <LogoTransp nombre={t.nombre} px={24} />
              <span style={{ fontWeight: 700, fontSize: 12.5, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.nombre}{t.service && t.service !== 'normal' ? ` · ${t.service}` : ''}</span>
              {masBarata === t && disponibles.length > 1 && <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 999, background: 'rgba(16,185,129,.15)', color: 'var(--df-brand-dark)', whiteSpace: 'nowrap' }}>Más barata</span>}
              <span style={{ fontWeight: 700, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{precioRedondo(t.precio)}</span>
            </button>
          );
        })}
        <button role="radio" aria-checked={auto} onClick={() => setAuto(true)} style={fila(auto)}>
          <span style={punto(auto)} />
          <span style={{ fontWeight: 700, fontSize: 12.5, flex: 1 }}>Que Dropi elija (automático)</span>
        </button>
      </div>
      {disponibles.length > VISIBLES && (
        <button onClick={() => setVerTodas((v) => !v)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, minHeight: 28, color: 'var(--df-brand-dark)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          {verTodas ? 'Ver menos' : `Ver ${disponibles.length - VISIBLES} más`}
        </button>
      )}
      {!!noDisp.length && <div style={{ fontSize: 11, color: 'var(--df-text-faint)' }}>Sin cobertura: {noDisp.map((n) => n.nombre).join(', ')}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
        <button onClick={crear} disabled={paso === 'creando' || (!auto && !elegida)} style={{ ...btnP, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: paso === 'creando' || (!auto && !elegida) ? 0.6 : 1 }}>
          {paso === 'creando' ? 'Creando…' : auto ? 'Crear en Dropi · automático' : elegida ? `Crear en Dropi · ${elegida.nombre} ${precioRedondo(elegida.precio)}` : 'Crear en Dropi'}
        </button>
        <button onClick={() => { setPaso('idle'); setMsg(''); }} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '0 14px', minHeight: 44, fontFamily: 'inherit', fontWeight: 600, fontSize: 13, color: 'var(--df-text-muted)', cursor: 'pointer' }}>Cancelar</button>
      </div>
      {msg && <div style={{ marginTop: 4, fontSize: 12.5, color: msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}
    </div>
  );
}

/** Interruptor «Contra entrega / Pagado» (compacto). */
function InterruptorCobro({ cod, onCambio, color, total }: { cod: boolean; onCambio: (cod: boolean) => void; color: string; total?: number }) {
  const pill = (on: boolean): React.CSSProperties => ({ border: 'none', borderRadius: 999, padding: '0 11px', minHeight: 30, fontFamily: 'inherit', fontSize: 12, fontWeight: 700, cursor: 'pointer', background: on ? 'var(--df-surface)' : 'transparent', color: on ? color : 'var(--df-text-secondary)', boxShadow: on ? '0 1px 2px rgba(15,23,42,.14)' : 'none' });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)' }}>Cobro:</span>
      <div role="group" aria-label="Forma de pago del pedido" style={{ display: 'inline-flex', background: 'var(--df-surface-2)', borderRadius: 999, padding: 3, gap: 2 }}>
        <button type="button" aria-pressed={cod} onClick={() => onCambio(true)} style={pill(cod)}>Contra entrega</button>
        <button type="button" aria-pressed={!cod} onClick={() => onCambio(false)} style={pill(!cod)}>Pagado</button>
      </div>
      {total != null && <span style={{ fontSize: 12, color: 'var(--df-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{cod ? `recauda ${pesos(total)}` : 'sin recaudo'}</span>}
    </div>
  );
}

// ── Cotizador de Effi: cobertura real + fletes de las guías anteriores de la tienda ──
// Logo de la transportadora (app/public/logos/transportadoras) o, si aún no hay, iniciales con su color.
const COLOR_T: [RegExp, string, string, string?][] = [
  [/inter\s*-?\s*rapid/i, '#0646A5', 'IR', 'interrapidisimo'], [/envia/i, '#E50916', 'E', 'envia'], [/coordinadora/i, '#0750A5', 'C', 'coordinadora'], [/servientrega/i, '#078B43', 'S', 'servientrega'],
  [/veloces/i, '#FF0A78', 'V', 'veloces'], [/^tcc/i, '#E51B23', 'TCC', 'tcc'], [/domina/i, '#0B2A6B', 'D', 'domina'], [/99\s*minutos|^99/i, '#5B21B6', '99', '99minutos'], [/derocha/i, '#1E3A8A', 'DX', 'derocha'],
  [/jamv/i, '#111827', 'JD', 'jamv'], [/wilog/i, '#1E3A8A', 'WL', 'wilog'], [/deprisa/i, '#9F1239', 'DP'], [/mensajeros/i, '#1D4ED8', 'MU'],
];
function logoTransp(nombre: string, px = 28): { estilo: React.CSSProperties; ini: string; img?: string } {
  const c = COLOR_T.find(([re]) => re.test(nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  const ini = c ? c[2] : nombre.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
  const img = c?.[3] ? `/logos/transportadoras/${c[3]}.webp` : undefined;
  return { ini, img, estilo: { width: px, height: px, borderRadius: Math.round(px * 0.24), overflow: 'hidden', background: img ? '#fff' : c ? c[1] : '#475569', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: ini.length > 2 ? 9.5 : 12, flexShrink: 0, boxShadow: img ? 'inset 0 0 0 1px var(--df-border)' : 'none' } };
}
/** Logo de la transportadora (imagen o iniciales). */
function LogoTransp({ nombre, px = 28 }: { nombre: string; px?: number }) {
  const lg = logoTransp(nombre, px);
  // La imagen es el mosaico redondeado de la marca: se agranda un poco para recortar el borde blanco.
  return <span aria-hidden="true" style={lg.estilo}>{lg.img ? <img src={lg.img} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scale(1.1)' }} /> : lg.ini}</span>;
}
const sirveEffi = (o: OpcionCotizadaEffi) => o.llega !== false && o.recaudo !== false && !!o.id;

/**
 * Despacho por Skydropx: cotiza con todas las transportadoras de la cuenta para el destino
 * del pedido, el operador elige una y Skydropx genera la guía (número + PDF).
 */
function SkydropxDespacho({ df, sel, onHecho }: { df: DealFlowState; sel: DecoratedOrder; onHecho?: () => void }) {
  const hist = useHistorialCliente(sel.rowId, sel.tel);
  const [paso, setPaso] = useState<'idle' | 'cargando' | 'elegir' | 'creando'>('idle');
  const [ciudad, setCiudad] = useState('');
  const [tarifas, setTarifas] = useState<TarifaSkydropx[]>([]);
  const [noDisp, setNoDisp] = useState<{ nombre: string; motivo: string }[]>([]);
  const [elegida, setElegida] = useState<TarifaSkydropx | null>(null);
  const [verTodas, setVerTodas] = useState(false);
  const [msg, setMsg] = useState('');
  const [recaudo, setRecaudo] = useState<'con' | 'sin'>('con');
  const total = sel.total && sel.total > 0 ? sel.total : sel.items.reduce((a, it) => a + it.qty * it.precio, 0) + (sel.envio || 0);
  // Dropshipping: desde qué bodega sale (la sugiere el proveedor de los productos del pedido).
  const sky = useSkydropx();
  const bodegas = useBodegas();
  const [bodega, setBodega] = useState('');
  const [mixto, setMixto] = useState(false);
  useEffect(() => {
    if (!sel.rowId) return;
    let vivo = true;
    void apiBodegaPedido(sel.rowId).then((r) => { if (vivo && r.data) { setBodega(r.data.sugerido); setMixto(r.data.mixto); } });
    return () => { vivo = false; };
  }, [sel.rowId]);
  const bodegaSel = bodegas.find((b) => b.id === bodega);
  const desdeTxt = bodegaSel ? `bodega de ${bodegaSel.nombre} (${bodegaSel.ciudad})` : `tu dirección${sky?.origen.ciudad ? ` (${sky.origen.ciudad})` : ''}`;

  // Ciudad que no es municipio (vereda, corregimiento): se escoge a cuál pertenece y se recuerda.
  const [mpio, setMpio] = useState<ElegirMunicipioSkydropx | null>(null);
  const [mpioCod, setMpioCod] = useState('');
  const otros = [df.effiApi.listo && 'Effi', df.dropiConectado && 'Dropi'].filter(Boolean).join(' o ');
  const cotizar = () => {
    if (!sel.rowId) return;
    setPaso('cargando'); setMsg(''); setMpio(null);
    void enProceso('Cotizando transportadoras en Skydropx…', () => apiSkydropxCotizar(sel.rowId!, recaudo, bodegaSel ? bodega : ''), 'pedido').then((r) => {
      if (r.error || !r.data) { setPaso('idle'); setMsg(r.error || 'No pudimos cotizar.'); return; }
      if (r.data.elegirMunicipio) {
        const e = r.data.elegirMunicipio;
        setPaso('idle'); setMpio(e); setMpioCod(e.opciones.find((o) => o.sugerido)?.codigo || ''); return;
      }
      setCiudad(r.data.ciudad); setTarifas(r.data.disponibles); setNoDisp(r.data.noDisponibles);
      setElegida(r.data.disponibles[0] || null);
      if (!r.data.disponibles.length) { setPaso('idle'); setMsg(`Ninguna transportadora de Skydropx llega a ${r.data.ciudad}${recaudo === 'con' ? ' con contra entrega' : ''}.${r.data.noDisponibles.length ? ' ' + r.data.noDisponibles.slice(0, 3).map((n) => `${n.nombre}: ${n.motivo}`).join(' · ') : ''}${otros ? ` Prueba despacharlo por ${otros}: tienen su propia cobertura.` : ''}`); return; }
      setPaso('elegir');
    });
  };
  const usarMunicipio = async () => {
    if (!mpio || !mpioCod) return;
    const r = await apiSkydropxMunicipio(mpio.departamento, mpio.ciudad, mpioCod);
    if (r.error) { setMsg(r.error); return; }
    notificar(`✓ Listo: "${mpio.ciudad}" queda como ${r.data!.ciudad}. DealFlow lo recuerda para los próximos pedidos.`, 'ok', 6000);
    cotizar();
  };
  const crear = async () => {
    if (!sel.rowId || !elegida) return;
    if (!(await confirmarSiDevolvio(hist))) return;
    setPaso('creando'); setMsg('');
    void enProceso('Generando la guía en Skydropx…', () => apiSkydropxCrear(sel.rowId!, elegida, bodegaSel ? bodega : ''), 'pedido').then(async (r) => {
      if (r.error || !r.data) { setPaso('elegir'); setMsg(r.error || 'No pudimos generar la guía.'); return; }
      notificar((r.data.guia ? `✓ Guía ${r.data.guia} generada en Skydropx. Se le avisa al cliente por WhatsApp.` : '✓ Envío creado en Skydropx. La guía llega en unos minutos y se le avisa al cliente.') + (bodegaSel?.avisar ? ` A ${bodegaSel.nombre} le llega la guía con el PDF.` : ''), 'ok', 6000);
      await df.recargarPedidos();
      onHecho?.();
    });
  };

  const btnP: React.CSSProperties = { background: 'var(--df-brand)', border: 'none', borderRadius: 9, padding: '0 12px', minHeight: 44, fontFamily: 'inherit', fontWeight: 700, fontSize: 13, color: '#fff', cursor: 'pointer' };
  if (paso === 'idle' || paso === 'cargando') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {bodegas.length > 0 && (
          <div>
            <div style={{ color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600, marginBottom: 4 }}><IcoTexto n="bodega" />Sale desde</div>
            <Dropdown ariaLabel="Bodega desde la que sale el envío" value={bodegaSel ? bodega : ''} onChange={setBodega}
              options={[{ value: '', label: `Tu dirección${sky?.origen.ciudad ? ` (${sky.origen.ciudad})` : ''}` }, ...bodegas.map((b) => ({ value: b.id, label: `Bodega de ${b.nombre} (${b.ciudad})` }))]} />
            {mixto && <div style={{ fontSize: 11.5, color: 'var(--df-warning)', marginTop: 4 }}><IcoTexto n="alerta" tam={13} />Este pedido tiene productos de bodegas distintas. Una guía sale de un solo lugar: elige desde dónde, o divide el pedido.</div>}
          </div>
        )}
        <InterruptorCobro cod={recaudo === 'con'} onCambio={(c) => setRecaudo(c ? 'con' : 'sin')} color="var(--df-brand)" total={total} />
        <button onClick={cotizar} disabled={paso !== 'idle'} style={{ ...btnP, opacity: paso !== 'idle' ? 0.7 : 1 }}>
          {paso === 'cargando' ? 'Cotizando…' : <><IcoTexto n="paquete" />Cotizar y generar guía</>}
        </button>
        {msg && <div style={{ fontSize: 12.5, color: 'var(--df-danger-dark)' }}>{msg}</div>}
        {mpio && (
          <div style={{ border: '1px solid var(--df-warning)', background: 'var(--df-warning-subtle)', borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12.5, color: 'var(--df-text)', lineHeight: 1.45 }}><IcoTexto n="ubicacion" />{mpio.mensaje}</div>
            <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', lineHeight: 1.45 }}>Skydropx solo trabaja con municipios. {otros ? `${otros} tiene${otros.includes(' o ') ? 'n' : ''} su propia lista de ciudades, por eso allá sí puede aparecer. ` : ''}La dirección y «{mpio.ciudad}» siguen yendo en la guía para el mensajero.</div>
            <Dropdown ariaLabel={`Municipio al que pertenece ${mpio.ciudad}`} buscar placeholder="Escoge el municipio…" value={mpioCod} onChange={setMpioCod}
              options={mpio.opciones.map((o) => ({ value: o.codigo, label: `${o.sugerido ? '★ ' : ''}${o.nombre}${o.depto && !mpio.departamento ? ` (${o.depto})` : ''}` }))} />
            <button onClick={() => void usarMunicipio()} disabled={!mpioCod} style={{ ...btnP, opacity: mpioCod ? 1 : 0.6 }}>Usar este municipio y cotizar</button>
          </div>
        )}
      </div>
    );
  }
  const VISIBLES = 4;
  const igual = (t: TarifaSkydropx) => elegida?.id === t.id;
  const lista = verTodas ? tarifas : tarifas.filter((t, i) => i < VISIBLES || igual(t));
  const fila = (on: boolean): React.CSSProperties => ({ display: 'flex', alignItems: 'center', gap: 8, width: '100%', boxSizing: 'border-box', textAlign: 'left', background: on ? 'var(--df-brand-subtle)' : 'var(--df-surface)', border: `1px solid ${on ? 'var(--df-brand)' : 'var(--df-border)'}`, borderRadius: 8, padding: '0 10px', minHeight: 44, cursor: 'pointer', fontFamily: 'inherit', color: 'var(--df-text)' });
  const punto = (on: boolean): React.CSSProperties => ({ width: 14, height: 14, borderRadius: '50%', boxSizing: 'border-box', border: `2px solid ${on ? 'var(--df-brand)' : 'var(--df-border-strong)'}`, background: on ? 'var(--df-brand)' : 'transparent', boxShadow: on ? 'inset 0 0 0 2px var(--df-surface)' : 'none', flexShrink: 0 });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Transportadoras para <span style={{ color: 'var(--df-brand-dark)' }}>{ciudad}</span></span>
        <span style={{ fontSize: 11, color: 'var(--df-text-muted)' }}>{tarifas.length} opciones · {recaudo === 'con' ? 'contra entrega' : 'ya pagó'} · sale desde {desdeTxt}</span>
      </div>
      <div role="radiogroup" aria-label="Transportadora de Skydropx" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {lista.map((t, i) => {
          const on = igual(t);
          return (
            <button key={t.id} role="radio" aria-checked={on} onClick={() => setElegida(t)} style={fila(on)}>
              <span style={punto(on)} />
              <LogoTransp nombre={t.transportadora} px={24} />
              <span style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                <span style={{ fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.transportadora}</span>
                <span style={{ fontSize: 11, color: 'var(--df-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[t.servicio, t.dias != null ? `${t.dias} día${t.dias === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}</span>
              </span>
              {i === 0 && tarifas.length > 1 && <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 999, background: 'rgba(16,185,129,.15)', color: 'var(--df-brand-dark)', whiteSpace: 'nowrap' }}>Más barata</span>}
              <span style={{ fontWeight: 700, fontSize: 12.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{pesos(Math.round(t.precio))}</span>
            </button>
          );
        })}
      </div>
      {tarifas.length > VISIBLES && (
        <button onClick={() => setVerTodas((v) => !v)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, minHeight: 28, color: 'var(--df-brand-dark)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          {verTodas ? 'Ver menos' : `Ver ${tarifas.length - VISIBLES} más`}
        </button>
      )}
      {!!noDisp.length && <div style={{ fontSize: 11, color: 'var(--df-text-faint)' }}>Sin cobertura: {noDisp.map((n) => n.nombre).join(', ')}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
        <button onClick={() => void crear()} disabled={paso === 'creando' || !elegida} style={{ ...btnP, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: paso === 'creando' || !elegida ? 0.6 : 1 }}>
          {paso === 'creando' ? 'Generando guía…' : elegida ? `Generar guía · ${elegida.transportadora} ${pesos(Math.round(elegida.precio))}` : 'Generar guía'}
        </button>
        <button onClick={() => { setPaso('idle'); setMsg(''); }} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '0 14px', minHeight: 44, fontFamily: 'inherit', fontWeight: 600, fontSize: 13, color: 'var(--df-text-muted)', cursor: 'pointer' }}>Cancelar</button>
      </div>
      {msg && <div style={{ marginTop: 4, fontSize: 12.5, color: 'var(--df-danger-dark)' }}>{msg}</div>}
    </div>
  );
}

/** Dropshipping: ¿le llegó la guía al proveedor por WhatsApp? Con botón para mandarla otra vez. */
function GuiaAlProveedor({ df, sel }: { df: DealFlowState; sel: DecoratedOrder }) {
  const bodegas = useBodegas();
  const b = bodegas.find((x) => x.id === sel.bodegaId);
  const e = sel.guiaProveedor;
  const [enviando, setEnviando] = useState(false);
  const quien = b ? b.nombre : 'el proveedor';
  const reenviar = async () => {
    if (!sel.rowId) return;
    setEnviando(true);
    const r = await apiGuiaProveedorReenviar(sel.rowId);
    setEnviando(false);
    if (r.error) return notificar(r.error, 'error', 9000);
    notificar(r.data?.estado === 'enviada' ? `✓ Guía enviada a ${quien} por WhatsApp.` : (r.data?.detalle || 'Listo.'), 'ok', 7000);
    await df.recargarPedidos();
  };
  const [icono, texto, color] = !e
    ? ['pendiente', sel.hasGuia ? `Preparando la guía para ${quien}…` : `Cuando llegue la guía se le manda a ${quien}.`, 'var(--df-text-muted)']
    : e.estado === 'enviada' ? ['ok', `Guía enviada a ${quien} por WhatsApp.`, 'var(--df-brand-dark)']
      : e.estado === 'pendiente' ? ['pendiente', `Esperando que ${quien} responda en WhatsApp para mandarle la guía.`, 'var(--df-text-muted)']
        : e.estado === 'apagado' ? ['silenciado', `${quien} tiene apagado el aviso por WhatsApp.`, 'var(--df-text-muted)']
          : ['alerta', `No se pudo mandar la guía a ${quien}.`, 'var(--df-danger-dark)'];
  return (
    <div style={{ marginTop: 10, display: 'flex', alignItems: 'flex-start', gap: 8, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '8px 10px' }}>
      <Icono nombre={icono as NombreIcono} tam={17} color={color} style={{ marginTop: 1 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color }}>{texto}</div>
        {e?.detalle && e.estado !== 'enviada' && <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', marginTop: 2 }}>{e.detalle}</div>}
      </div>
      {sel.hasGuia && df.puede('despachar') && (
        <button onClick={() => void reenviar()} disabled={enviando} style={{ background: 'transparent', border: 'none', color: 'var(--df-brand-dark)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', whiteSpace: 'nowrap', opacity: enviando ? 0.6 : 1 }}>
          {enviando ? 'Enviando…' : e?.estado === 'enviada' ? 'Reenviar' : 'Enviar ahora'}
        </button>
      )}
    </div>
  );
}

/**
 * Transportadoras con flete estimado para la guía de Effi. `compacto`: solo la elegida, con «Cambiar»
 * (en la revisión del envío). Se vuelve a cotizar cuando cambian la bodega de origen o el valor declarado.
 */
function CotizadorEffi({ rowId, valor, onElegir, onCargado, remitente = '', declarado = 0, compacto = false, onCambiar }: {
  rowId: string; valor: string; onElegir: (o: OpcionCotizadaEffi) => void; onCargado?: (ok: boolean) => void;
  remitente?: string; declarado?: number; compacto?: boolean; onCambiar?: () => void;
}) {
  const [cot, setCot] = useState<{ ciudad: string; cobertura: boolean; origen: string; opciones: OpcionCotizadaEffi[] } | null>(null);
  const [error, setError] = useState('');
  const [verTodas, setVerTodas] = useState(false);
  const valorRef = useRef(valor);
  valorRef.current = valor;
  const primera = useRef(true);
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(() => void apiEffiCotizar(rowId, remitente, declarado).then((r) => {
      if (!vivo) return;
      if (r.error || !r.data) { setError(r.error || 'No se pudo cotizar.'); onCargado?.(false); return; }
      setError(''); setCot(r.data); onCargado?.(true);
      // Queda elegida la que ya estaba (o la configurada para las guías) o, si no, la que la tienda MÁS USA.
      // Nunca una con la que la tienda no ha enviado (su flete es un estimado ajeno) ni una «sin recaudo».
      const elegible = (o: OpcionCotizadaEffi) => !!o.id && !o.sinRecaudo;
      const actual = r.data.opciones.find((o) => o.id && o.id === (valorRef.current || (primera.current ? r.data!.predeterminada : '')));
      if (actual && (!primera.current || elegible(actual))) onElegir(actual);
      else if (!valorRef.current || primera.current) {
        const m = r.data.opciones.filter((o) => elegible(o) && o.usos > 0).sort((a, b) => b.usos - a.usos)[0];
        if (m) onElegir(m);
      }
      primera.current = false;
    }), primera.current ? 0 : 450);
    return () => { vivo = false; clearTimeout(t); };
  }, [rowId, remitente, declarado]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>No se pudo cotizar ({error}). Elige la transportadora abajo.</div>;
  if (!cot) return <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Cotizando transportadoras de Effi…</div>;
  if (!cot.opciones.length) return null;
  const ocultas = cot.opciones.filter((o) => !sirveEffi(o) && o.id !== valor);
  const lista = verTodas ? cot.opciones : cot.opciones.filter((o) => sirveEffi(o) || (o.id && o.id === valor));
  const sel = cot.opciones.find((o) => o.id && o.id === valor);
  const desde = cot.origen ? ` desde ${cot.origen}` : '';
  const detalle = sel && sel.flete ? (
    sel.alcance === 'promedio' ? <>{sel.nombre}: aún no hay guías con esta transportadora; ≈ {pesos(sel.flete)} es el promedio de las demás para este pedido. </> : (
    <>
      {sel.nombre}: envío {pesos(sel.base)}{sel.seguro ? <> + seguro {pesos(sel.seguro)}</> : null}{sel.comision ? <> + recaudo {String(sel.pct).replace('.', ',')} % {pesos(sel.comision)}</> : null} = <b>{pesos(sel.flete)}</b>.{' '}
      {sel.metodo === 'igual' ? <>Igual a tu guía más reciente a {cot.ciudad}{desde}.</>
        : sel.alcance === 'ciudad' ? <>Tarifa actual a {cot.ciudad}{desde}, según tus guías.</>
        : sel.alcance === 'ciudad_otra_bodega' ? <>Según tus guías a {cot.ciudad} desde otra bodega: puede variar.</>
        : sel.alcance === 'departamento' ? <>Aún no has enviado a {cot.ciudad}{desde}: es la tarifa más común en el departamento.</>
        : sel.alcance === 'nacional' ? <>Aún no has enviado a este departamento: es su tarifa más común{desde}.</>
        : <>Aún no has enviado con {sel.nombre}: estimado con las guías de otras tiendas de DealFlow.</>}{' '}
    </>)
  ) : sel ? <>Sin guías anteriores con {sel.nombre}. </> : null;
  const pie = <div style={{ fontSize: 11, color: 'var(--df-text-faint)', lineHeight: 1.45 }}>{detalle}El valor exacto lo pone Effi al crear la guía.</div>;
  if (compacto) {
    if (!sel) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1.5px solid var(--df-purple)', background: 'var(--df-purple-subtle)', borderRadius: 10, padding: '8px 10px' }}>
          <LogoTransp nombre={sel.nombre} px={30} />
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}><b style={{ fontSize: 13 }}>{sel.nombre}</b><span style={{ fontSize: 11, color: 'var(--df-text-muted)' }}>Con recaudo{sel.dias ? ` · ${sel.dias} días` : ''}</span></span>
          {sel.flete > 0 && <b style={{ fontSize: 13.5, whiteSpace: 'nowrap' }}><span style={{ fontSize: 11, fontWeight: 600, color: 'var(--df-text-muted)' }}>aprox. </span>{pesos(sel.flete)}</b>}
          {onCambiar && <button type="button" onClick={onCambiar} style={{ background: 'none', border: 'none', padding: '0 2px', minHeight: 32, color: 'var(--df-purple)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Cambiar</button>}
        </div>
        {pie}
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Transportadora para <span style={{ color: 'var(--df-purple)' }}>{cot.ciudad || 'el destino'}</span></span>
        <span style={{ fontSize: 11, color: 'var(--df-text-muted)' }}>Precios aproximados, según tus guías{desde}</span>
      </div>
      <div role="radiogroup" aria-label="Transportadora de Effi" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {lista.map((o) => {
          const on = !!o.id && o.id === valor;
          const sirve = sirveEffi(o);
          return (
            <button key={o.nombre} role="radio" aria-checked={on} disabled={!o.id} onClick={() => o.id && onElegir(o)} title={!o.id ? 'Esta transportadora no está habilitada en tu cuenta de Effi' : undefined}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', boxSizing: 'border-box', textAlign: 'left', padding: '7px 10px', minHeight: 50, borderRadius: 10, cursor: o.id ? 'pointer' : 'not-allowed', fontFamily: 'inherit', color: 'var(--df-text)', border: `1.5px solid ${on ? 'var(--df-purple)' : 'var(--df-border)'}`, background: on ? 'var(--df-purple-subtle)' : 'var(--df-surface)', opacity: sirve || on ? 1 : 0.6 }}>
              <LogoTransp nombre={o.nombre} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                <span style={{ display: 'flex', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' }}><b style={{ fontSize: 13 }}>{o.nombre}</b></span>
                {(o.alcance === 'otras_tiendas' || o.alcance === 'promedio') && <span style={{ fontSize: 11, color: 'var(--df-text-muted)' }}>Aún no has enviado con ella</span>}
                {o.sinRecaudo && <span style={{ fontSize: 11, color: 'var(--df-danger-dark)' }}>Sin recaudo: el cliente no paga al recibir</span>}
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1, flexShrink: 0 }}>
                <b style={{ fontSize: o.flete ? 14 : 11.5, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: o.flete ? 'var(--df-text)' : 'var(--df-text-muted)' }}>{o.flete ? <><span style={{ fontSize: 11, fontWeight: 600, color: 'var(--df-text-muted)' }}>aprox. </span>{pesos(o.flete)}</> : 'Effi lo calcula'}</b>
              </span>
            </button>
          );
        })}
      </div>
      {(ocultas.length > 0 || verTodas) && (
        <button onClick={() => setVerTodas((v) => !v)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, minHeight: 28, color: 'var(--df-brand-dark)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          {verTodas ? 'Ocultar las que no sirven' : `Ver ${ocultas.length} más (no llegan o no cobran contra entrega)`}
        </button>
      )}
      {pie}
    </div>
  );
}

const tarjetaProv = (activo: boolean, disponible: boolean): React.CSSProperties => ({
  width: '100%', minWidth: 0, boxSizing: 'border-box', textAlign: 'left', cursor: disponible ? 'pointer' : 'default', fontFamily: 'inherit',
  border: '1.5px solid ' + (activo ? 'var(--df-purple)' : 'var(--df-border)'), borderRadius: 10, padding: '8px 10px', minHeight: 48,
  background: activo ? 'var(--df-purple-subtle)' : 'var(--df-surface)', opacity: disponible ? 1 : 0.55,
  boxShadow: activo ? '0 6px 18px -10px rgba(124,58,237,.6)' : 'none', transition: 'border-color .15s, background .15s',
  display: 'flex', alignItems: 'center', gap: 8,
});
const chip = (bg: string, fg: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 5, background: bg, color: fg, borderRadius: 999, padding: '4px 10px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' });
const btnP: React.CSSProperties = { width: '100%', background: 'var(--df-brand)', border: 'none', borderRadius: 10, padding: '12px 16px', fontFamily: 'inherit', fontWeight: 800, fontSize: 13.5, color: '#fff', cursor: 'pointer' };
const btnS: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 13px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, color: 'var(--df-text-body)', cursor: 'pointer', whiteSpace: 'nowrap' };

/** Effi por API: revisar lo que se va a enviar y crear la remisión (+ guía). */
function EffiApiDespacho({ df, sel, reintentar, onHecho }: { df: DealFlowState; sel: DecoratedOrder; reintentar: boolean; onHecho: () => void }) {
  const hist = useHistorialCliente(sel.rowId, sel.tel);
  const [paso, setPaso] = useState<'idle' | 'revisando' | 'listo' | 'enviando'>('idle');
  const [prev, setPrev] = useState<EffiPreview | null>(null);
  const [msg, setMsg] = useState('');
  const guiaAuto = !!df.effiApi.guia?.activa;
  // Guía en el MISMO paso: se elige la transportadora aquí y, al confirmar, se crea
  // la remisión y enseguida la guía (si la guía automática está apagada).
  const g = useGuiaEffi(sel.rowId ? String(sel.rowId) : undefined);
  const [conGuia, setConGuia] = useState(true);
  // Transportadora elegida en el cotizador (flete estimado con las guías anteriores).
  const [cot, setCot] = useState<OpcionCotizadaEffi | null>(null);
  const [cotOk, setCotOk] = useState(false);
  useEffect(() => { if (!guiaAuto) void g.cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Convenio para ESTE envío: '' = automático, 'propio' = sin convenio, o un código.
  const [convenio, setConvenio] = useState('');
  const [convenios, setConvenios] = useState<{ id: string; nombre: string }[]>([]);
  useEffect(() => { void apiEffiConveniosConocidos().then((r) => r.data && setConvenios(r.data.convenios)); }, []);
  const revisar = async (conv = convenio) => {
    if (!sel.rowId) return;
    void apiEffiConveniosConocidos().then((r) => r.data && setConvenios(r.data.convenios)); // por si agregaste uno nuevo
    setPaso('revisando'); setMsg('');
    void g.cargar();
    const r = await enProceso('Preparando el envío a Effi…', () => apiEffiPreview(sel.rowId!, conv), 'pedido');
    if (r.error || !r.data) { setPaso('idle'); setMsg(r.error || 'No pudimos preparar el envío.'); return; }
    setPrev(r.data); setPaso('listo');
    void g.sugerir(r.data.convenio || 'propio'); // remitente del proveedor del convenio con que sale (sin convenio = mercancía propia)
  };
  const hacerGuia = !guiaAuto && conGuia;
  const enviar = async () => {
    if (!sel.rowId) return;
    if (!(await confirmarSiDevolvio(hist))) return;
    if ((hacerGuia || guiaAuto) && !g.exigirRemitente()) return;
    if (hacerGuia && !g.listo) { setMsg('Elige transportadora, servicio y pago del flete (o desmarca "Crear también la guía").'); return; }
    setPaso('enviando'); setMsg('');
    // Todo el despacho en la ventana de "procesando": nadie puede tocar nada a mitad.
    const ok = await enProceso('Creando la remisión en Effi…', async (paso) => {
      const r = await apiEffiDespachar(sel.rowId!, reintentar, convenio, guiaAuto ? g.d.remitente : '', guiaAuto && !!g.d.recordar);
      if (r.error || !r.data) { setPaso('listo'); setMsg(r.error || 'Effi no creó la remisión.'); return false; }
      let texto = `✓ Remisión ${r.data.remision} creada en Effi${r.data.guia ? ` · guía ${r.data.guia}` : ''}.${r.data.avisos?.length ? ' ' + r.data.avisos.join(' ') : ''}`;
      // Si la guía ya quedó creada en Effi (aunque sin número todavía), NO se pide otra: saldrían dos.
      if (hacerGuia && !r.data.guia && !r.data.guiaCreada) {
        paso('Generando la guía de transporte…');
        const rg = await apiEffiGuia(sel.rowId!, g.d);
        texto += rg.error || !rg.data
          ? ` ⚠ La guía no se pudo crear: ${rg.error || 'Effi no respondió'}. Puedes intentarlo de nuevo abajo con "Generar guía en Effi".`
          : ` ✓ Guía ${rg.data.guia || rg.data.idTransaccion} creada${rg.data.transportadora ? ` con ${rg.data.transportadora}` : ''}.`;
      }
      setMsg(texto);
      paso('Actualizando el pedido…');
      await df.refrescarPedidos();
      return true;
    }, 'pedido');
    if (ok) onHecho();
  };
  const selectorConvenio = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)' }}>Convenio:</span>
      <div style={{ flex: 1, minWidth: 200 }}>
        <Dropdown
          ariaLabel="Convenio para este envío"
          value={convenio}
          onChange={(v) => { setConvenio(v); if (paso === 'listo' || msg) void revisar(v); }}
          options={[
            { value: '', label: 'Automático (el de cada producto)' },
            { value: 'propio', label: 'Mercancía propia (sin convenio)' },
            ...convenios.map((c) => ({ value: c.id, label: `${c.nombre} · ${c.id}` })),
          ]}
        />
      </div>
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {selectorConvenio}
      {(paso === 'idle' || paso === 'revisando') && !guiaAuto && sel.rowId && (
        <CotizadorEffi rowId={String(sel.rowId)} valor={g.d.transportadora} remitente={g.d.remitente || g.sugerido?.remitente || ''} onElegir={(o) => { setCot(o); g.elegirTransportadora(o.id); }} onCargado={setCotOk} />
      )}
      {paso === 'idle' || paso === 'revisando' ? (
        <button onClick={() => void revisar()} disabled={paso === 'revisando'} style={{ ...btnP, opacity: paso === 'revisando' ? 0.7 : 1 }}>
          {paso === 'revisando' ? 'Preparando…' : reintentar ? 'Revisar y crear otra remisión' : 'Revisar envío a Effi →'}
        </button>
      ) : prev && (
        <div className="df-expand" style={{ border: '1px solid var(--df-purple-border)', borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ padding: '10px 12px', background: 'var(--df-purple-subtle)', fontSize: 12, fontWeight: 700, color: 'var(--df-purple)', display: 'flex', gap: 8 }}>
            <span><IcoTexto n="ubicacion" />{prev.ubicacion}</span><span style={{ marginLeft: 'auto' }}>{pesos(prev.total)}</span>
          </div>
          {prev.lineas.map((l, i) => (
            <div key={i} style={{ padding: '9px 12px', borderTop: '1px solid var(--df-border)', fontSize: 12.5 }}>
              <div style={{ fontWeight: 700 }}>{l.item}</div>
              <div style={{ color: 'var(--df-text-muted)', fontSize: 11.5, marginTop: 2 }}>→ {l.articulo}</div>
            </div>
          ))}
          {prev.avisos.map((a, i) => <div key={i} style={{ padding: '8px 12px', borderTop: '1px solid var(--df-border)', fontSize: 12, color: 'var(--df-warning)', background: 'var(--df-warning-subtle-2)' }}><IcoTexto n="alerta" tam={13} />{a}</div>)}
          {guiaAuto && (
            <div style={{ padding: 12, borderTop: '1px solid var(--df-border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}><IcoTexto n="despachar" />La guía se crea sola con la transportadora configurada. Revisa desde qué bodega sale:</div>
              <CampoRemitente g={g} />
            </div>
          )}
          {!guiaAuto && (
            <div style={{ padding: 12, borderTop: '1px solid var(--df-border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                <input type="checkbox" checked={conGuia} onChange={(e) => setConGuia(e.target.checked)} /> <IcoTexto n="despachar" />Crear también la guía de transporte
              </label>
              {conGuia && cotOk && sel.rowId && <CotizadorEffi compacto rowId={String(sel.rowId)} valor={g.d.transportadora} remitente={g.d.remitente} declarado={g.d.valorDeclarado} onElegir={(o) => setCot(o)} onCambiar={() => { setPaso('idle'); setPrev(null); }} />}
              {conGuia && <CamposGuia g={g} items={sel.items} sinTransportadora={!!cot && cotOk && cot.id === g.d.transportadora} />}
            </div>
          )}
          <div style={{ padding: 12, borderTop: '1px solid var(--df-border)', display: 'flex', gap: 8 }}>
            <button onClick={() => { setPaso('idle'); setPrev(null); }} style={btnS}>Atrás</button>
            <button onClick={enviar} disabled={paso === 'enviando' || (hacerGuia && !g.casiListo)} style={{ ...btnP, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', opacity: paso === 'enviando' || (hacerGuia && !g.casiListo) ? 0.6 : 1 }}>
              {paso === 'enviando' ? 'Enviando…' : hacerGuia && !g.casiListo ? `Falta: ${[!g.d.transportadora && 'transportadora', !g.d.servicio && 'servicio', !g.d.formaPagoFlete && 'pago del flete'].filter(Boolean).join(', ')}` : guiaAuto || hacerGuia ? 'Crear remisión y guía' : 'Crear solo la remisión'}
            </button>
          </div>
        </div>
      )}
      <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', lineHeight: 1.45 }}>
        Cliente en Effi: cédula = celular {sel.tel ? <b>{String(sel.tel).replace(/\D/g, '').slice(-10)}</b> : ''}. {guiaAuto ? 'La guía se crea sola con la transportadora configurada.' : 'La guía la eliges y creas aquí mismo, al revisar el envío.'}
      </div>
      {msg && <div style={{ fontSize: 12.5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-purple)' : msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}
      {/no tiene la variante|No pudimos emparejar/.test(msg) && <CorregirVariantes key={msg} df={df} sel={sel} onListo={() => void revisar()} />}
    </div>
  );
}

/** Pasos del envío para el pedido ya despachado. */
/**
 * El pedido trae una talla/color que el producto no tiene (p. ej. "Naranja"): un selector
 * por cada ítem para elegir la variante correcta ahí mismo, sin entrar a Editar.
 */
function CorregirVariantes({ df, sel, onListo }: { df: DealFlowState; sel: DecoratedOrder; onListo: () => void }) {
  const [faltan, setFaltan] = useState<VarianteFaltante[] | null>(null);
  const [elegida, setElegida] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (sel.rowId) void apiVariantesFaltantes(String(sel.rowId)).then((r) => r.data && setFaltan(r.data.faltan)); }, [sel.rowId]);
  if (!faltan || !faltan.length) return null;
  const listos = faltan.filter((f) => elegida[f.itemId]).length;
  const guardar = async () => {
    setGuardando(true); setMsg('');
    await enProceso('Corrigiendo las variantes del pedido…', async () => {
    for (const f of faltan) {
      if (!elegida[f.itemId]) continue;
      const r = await apiCorregirVariante(String(sel.rowId), f.itemId, elegida[f.itemId]);
      if (r.error) { setGuardando(false); setMsg(r.error); return; }
    }
    setGuardando(false);
    await df.refrescarPedidos();
    const r = await apiVariantesFaltantes(String(sel.rowId));
    setFaltan(r.data?.faltan || []); setElegida({});
    if (!(r.data?.faltan || []).length) onListo();
    }, 'pedido');
  };
  return (
    <div style={{ border: '1px solid var(--df-warning-border, var(--df-border))', background: 'var(--df-warning-subtle)', borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 12.5, lineHeight: 1.45 }}><b><IcoTexto n="variante" />Corrige la talla o el color</b> — estos productos del pedido piden una variante que no existe. Elige la correcta (pregúntale al cliente si hace falta):</div>
      {faltan.map((f) => (
        <div key={f.itemId} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, minWidth: 160, flex: '1 1 160px' }}>{f.qty}× <s style={{ color: 'var(--df-text-muted)' }}>{f.nombre}</s></span>
          <div style={{ flex: '1 1 200px', minWidth: 180 }}>
            {f.opciones.length
              ? <Dropdown ariaLabel={`Variante correcta de ${f.nombre}`} placeholder="Elige la variante…" buscar value={elegida[f.itemId] || ''} onChange={(v) => setElegida((m) => ({ ...m, [f.itemId]: v }))} options={f.opciones.map((o) => ({ value: o.variantId, label: o.label }))} />
              : <span style={{ fontSize: 12, color: 'var(--df-danger)' }}>No encontramos el producto: corrígelo con <b>Editar</b>.</span>}
          </div>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={() => void guardar()} disabled={guardando || !listos} style={{ ...btnP, opacity: guardando || !listos ? 0.6 : 1 }}>{guardando ? 'Guardando…' : `Guardar ${listos ? `(${listos})` : ''} y volver a revisar`}</button>
        {msg && <span style={{ fontSize: 12, color: 'var(--df-danger)' }}>{msg}</span>}
      </div>
    </div>
  );
}

/** Plan B: pegar a mano el número de guía (p.ej. Dropi la generó pero no la devolvió por la API). */
function GuiaManual({ df, sel, destacar, proveedor = 'Dropi' }: { df: DealFlowState; sel: DecoratedOrder; destacar: boolean; proveedor?: string }) {
  const [abierto, setAbierto] = useState(destacar);
  const [guia, setGuia] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState('');
  const guardar = async () => {
    if (!sel.rowId || !guia.trim()) return;
    setEnviando(true); setMsg('');
    const r = await apiGuiaManual(String(sel.rowId), guia.trim());
    setEnviando(false);
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo guardar.'); return; }
    setMsg(`✓ Guía ${r.data.guia} guardada. ${r.data.aviso}`);
    await df.refrescarPedidos();
  };
  if (!abierto) return <button onClick={() => setAbierto(true)} style={{ marginTop: 10, background: 'none', border: 'none', padding: 0, color: 'var(--df-text-muted)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>¿Ya tienes el número de guía? Ponlo a mano</button>;
  return (
    <div style={{ marginTop: 12, background: destacar ? 'var(--df-warning-subtle)' : 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 12.5, lineHeight: 1.45, marginBottom: 8 }}>{destacar ? <><b>{proveedor} dice que la guía ya está generada</b>, pero no nos llegó el número. Cópialo de {proveedor} y pégalo aquí: se guarda y se le envía al cliente por WhatsApp.</> : `Pega el número de guía que te dio ${proveedor}: se guarda y se le envía al cliente por WhatsApp.`}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input value={guia} onChange={(e) => setGuia(e.target.value)} placeholder="Número de guía" style={{ flex: 1, minWidth: 160, border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 11px', fontFamily: 'inherit', fontSize: 13, background: 'var(--df-surface)', color: 'var(--df-text)' }} />
        <button onClick={() => void guardar()} disabled={enviando || !guia.trim()} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', opacity: enviando || !guia.trim() ? 0.6 : 1 }}>{enviando ? 'Guardando…' : 'Guardar y enviar al cliente'}</button>
      </div>
      {msg && <div style={{ marginTop: 7, fontSize: 12, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger)' }}>{msg}</div>}
    </div>
  );
}

function PasosEnvio({ sel }: { sel: DecoratedOrder }) {
  const hecho = [true, !!sel.hasGuia, ['En tránsito', 'En reparto', 'En oficina', 'Novedad', 'Entregado'].includes(sel.estado) && !!sel.hasGuia, sel.estado === 'Entregado'];
  const nombres = [sel.despachoProveedor === 'dropi' ? 'Orden creada' : 'Remisión creada', 'Guía generada', 'En camino', 'Entregado'];
  const cancelado = sel.estado === 'Cancelado';
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', marginTop: 12 }}>
      {nombres.map((n, i) => (
        <div key={n} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}>
          {i > 0 && <span style={{ position: 'absolute', top: 9, right: '50%', width: '100%', height: 2, background: hecho[i] ? 'var(--df-purple)' : 'var(--df-border)' }} />}
          <span style={{ position: 'relative', width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800, background: cancelado && i > 0 && !hecho[i] ? 'var(--df-danger-subtle)' : hecho[i] ? 'var(--df-purple)' : 'var(--df-surface-2)', color: hecho[i] ? '#fff' : 'var(--df-text-faint)', border: hecho[i] ? 'none' : '1px solid var(--df-border)' }}>{hecho[i] ? '✓' : i + 1}</span>
          <span style={{ fontSize: 10.5, fontWeight: 600, color: hecho[i] ? 'var(--df-text-strong)' : 'var(--df-text-faint)', marginTop: 5, textAlign: 'center', lineHeight: 1.2 }}>{n}</span>
        </div>
      ))}
    </div>
  );
}

/** Carga las transportadoras/remitentes de Effi y los valores por defecto de la tienda. */
function useGuiaEffi(orderId?: string) {
  const [ops, setOps] = useState<OpcionesGuia | null>(null);
  const [d, setD] = useState<DatosGuia>({ transportadora: '', servicio: '', formaPagoFlete: '', remitente: '', cantPaquetes: 1, peso: 1, volumen: 1, alto: 10, ancho: 10, largo: 10, contenido: '', valorDeclarado: 0, nota: '', recibeSabado: true });
  const [cargaMsg, setCargaMsg] = useState('');
  // El remitente nunca se preselecciona "porque sí": solo se pone solo cuando se sabe cuál es
  // (la bodega del proveedor del convenio del pedido). Si no, lo elige la persona.
  const [avisoRemitente, setAvisoRemitente] = useState(false);
  const [sugerido, setSugerido] = useState<RemitenteSugerido | null>(null);
  const manual = useRef(false);
  // Transportadora elegida en el cotizador antes de que carguen las opciones de Effi.
  const pendiente = useRef('');
  /**
   * Pone la transportadora con su servicio MÁS LIVIANO (el de menos kg) para no pagar flete de
   * más; si los servicios no dicen su peso, el que ya estaba o el único. Igual con la forma de pago.
   */
  const conTransp = (o: OpcionesGuia, id: string, x: DatosGuia): DatosGuia => {
    const t = o.transportadoras.find((y) => y.id === id);
    if (!t) return x;
    return { ...x, transportadora: id,
      // Si Effi no mandó la lista de servicios / formas de pago, se deja el de la configuración de guías.
      servicio: !t.servicios.length ? x.servicio : servicioMasLiviano(t.servicios) || (t.servicios.some((v) => v.id === x.servicio) ? x.servicio : t.servicios.length === 1 ? t.servicios[0].id : ''),
      formaPagoFlete: !t.formasPago.length ? x.formaPagoFlete : t.formasPago.some((v) => v.id === x.formaPagoFlete) ? x.formaPagoFlete : t.formasPago.length === 1 ? t.formasPago[0].id : '' };
  };
  const elegirTransportadora = (id: string) => {
    if (!ops) { pendiente.current = id; setD((x) => ({ ...x, transportadora: id })); return; }
    setD((x) => conTransp(ops, id, x));
  };
  const aplicarSugerido = (s?: RemitenteSugerido | null) => {
    setSugerido(s || null);
    // Proveedor sin bodega conocida: lo que se elija queda como su bodega (se puede desmarcar).
    if (!manual.current) setD((x) => ({ ...x, remitente: s?.remitente || '', recordar: !!s?.pendiente }));
  };
  const cargar = async (convenio?: string) => {
    if (ops) return;
    setCargaMsg('Cargando transportadoras de Effi…');
    const r = await apiEffiOpcionesGuia(orderId, convenio);
    if (r.error || !r.data) { setCargaMsg(r.error || 'No se pudieron cargar las transportadoras.'); return; }
    setCargaMsg('');
    setOps(r.data);
    const g = r.data.defaults;
    setD((x) => {
      const base = { ...x, transportadora: g.transportadora || '', servicio: g.servicio || '', formaPagoFlete: g.formaPagoFlete || '', remitente: '', peso: g.peso || 1, volumen: g.volumen || 1, alto: g.alto || 10, ancho: g.ancho || 10, largo: g.largo || 10 };
      // También con la transportadora por defecto: el servicio guardado (6 o 20 kg) cede al más liviano.
      const id = pendiente.current || base.transportadora;
      return id ? conTransp(r.data!, id, base) : base;
    });
    aplicarSugerido(r.data.sugerido);
  };
  /** Vuelve a buscar el remitente cuando ya se sabe el convenio del envío (p. ej. tras revisar la remisión). */
  const sugerir = async (convenio: string) => {
    const r = await apiEffiOpcionesGuia(orderId, convenio);
    if (r.data) aplicarSugerido(r.data.sugerido);
  };
  const elegirRemitente = (v: string) => { manual.current = true; setD((x) => ({ ...x, remitente: v, recordar: !!sugerido?.pendiente || (!!x.recordar && v !== sugerido?.remitente) })); setAvisoRemitente(false); };
  /** Apodo para reconocer la bodega (Effi les pone a todas el nombre de la tienda). */
  const nombrarRemitente = async (codigo: string) => {
    const actual = ops?.remitentes.find((x) => x.id === codigo) as { alias?: string; proveedores?: string[] } | undefined;
    const alias = await pedirTexto({ titulo: 'Nombre de esta bodega', mensaje: 'Así la vas a reconocer en la lista. Solo se ve en DealFlow.', placeholder: 'Ej. Bodega Medellín', valor: actual?.alias || '', aceptar: 'Siguiente' });
    if (alias === null) return;
    const proveedor = await pedirTexto({ titulo: 'Proveedor de esta bodega', mensaje: 'De quién es esta bodega (déjalo vacío si es tuya).', placeholder: 'Ej. Fares', valor: actual?.proveedores?.[0] || '', aceptar: 'Guardar' });
    if (proveedor === null) return;
    const r = await apiDatosRemitente(codigo, { alias, proveedor });
    if (r.error) return notificar(r.error, 'error');
    const n = await apiEffiOpcionesGuia(orderId);
    if (n.data) setOps((o) => (o ? { ...o, remitentes: n.data!.remitentes } : o));
    notificar('✓ Nombre guardado.');
  };
  const listo = !!(d.transportadora && d.servicio && d.formaPagoFlete && d.remitente);
  const casiListo = !!(d.transportadora && d.servicio && d.formaPagoFlete);
  /** Antes de crear la guía: sin remitente, aviso grande y no sigue. */
  const exigirRemitente = () => {
    if (d.remitente) return true;
    setAvisoRemitente(true);
    setTimeout(() => document.getElementById('df-campo-remitente')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    return false;
  };
  return { ops, d, setD, cargar, sugerir, sugerido, elegirTransportadora, elegirRemitente, nombrarRemitente, cargaMsg, listo, casiListo, exigirRemitente, avisoRemitente, setAvisoRemitente };
}

/**
 * Contenido abreviado del paquete a partir de los productos del pedido, para la guía:
 * "2 Blusa Verona, 1 Jogger Jaspeado" (sin tallas ni colores, sumando las variantes).
 */
/** Productos del pedido agrupados: nombre, variante (talla, color…) y cantidad. */
function lineasDeItems(items: { qty: number; nombre: string }[]): { q: number; base: string; variante: string }[] {
  const m = new Map<string, { q: number; base: string; variante: string }>();
  for (const it of items) {
    const n = String(it.nombre || '').replace(/\s+/g, ' ').trim();
    const par = n.match(/\(([^()]*)\)\s*$/);
    const base = (par ? n.slice(0, par.index) : n).replace(/\s+-\s+.*$/, '').trim() || n;
    const variante = par ? par[1].split(/\s*[·,/|]\s*/).filter((x) => x && !/^(única|unica|unico|único|default|n\/a)$/i.test(x)).join(' · ') : '';
    const k = `${base.toLowerCase()}|${variante.toLowerCase()}`;
    const a = m.get(k) || { q: 0, base, variante };
    a.q += Number(it.qty) || 1;
    m.set(k, a);
  }
  return [...m.values()];
}
const palabras = (t: string, n: number) => t.split(' ').slice(0, n).join(' ');

/**
 * «Contenido» de la guía (Effi deja 80 caracteres): cantidad, producto y variante, lo que ve
 * el proveedor al empacar. Si no cabe, acorta primero los nombres y deja tallas y colores.
 */
function contenidoDeItems(items: { qty: number; nombre: string }[]): string {
  const ls = lineasDeItems(items);
  const armar = (nombre: (b: string) => string, sepVar: string) =>
    ls.map((l) => `${l.q} ${nombre(l.base)}${l.variante ? (sepVar === '()' ? ` (${l.variante})` : ` ${l.variante.replace(/ · /g, ' ')}`) : ''}`).join(', ');
  for (const t of [armar((b) => b, '()'), armar((b) => palabras(b, 3), '()'), armar((b) => palabras(b, 2), '()'), armar((b) => palabras(b, 1), '()'), armar((b) => palabras(b, 1), ' ')]) {
    if (t.length <= 80) return t;
  }
  return armar((b) => palabras(b, 1), ' ').slice(0, 80);
}

/** «Nota en la guía» (hasta 255 caracteres): el detalle completo de productos para el proveedor. */
function notaDeItems(items: { qty: number; nombre: string }[]): string {
  const ls = lineasDeItems(items);
  const total = ls.reduce((a, l) => a + l.q, 0);
  const completo = `${total} ${total === 1 ? 'unidad' : 'unidades'}: ` + ls.map((l) => `${l.q}× ${l.base}${l.variante ? ` (${l.variante})` : ''}`).join('; ');
  return completo.length <= 255 ? completo : `${total} unidades: ${contenidoDeItems(items)}`.slice(0, 255);
}

/** Remitente (bodega de origen) de la guía: se ve SIEMPRE antes de crearla, aunque se ponga solo. */
function CampoRemitente({ g }: { g: ReturnType<typeof useGuiaEffi> }) {
  const { ops, d } = g;
  if (!ops) return g.cargaMsg ? <div style={{ fontSize: 12.5, color: g.cargaMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{g.cargaMsg}</div> : null;
  const lb: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--df-text-muted)', marginBottom: 4 };
  const ojo = !!g.sugerido && d.remitente === g.sugerido.remitente && g.sugerido.motivo.includes('OJO');
  return (
      <div id="df-campo-remitente" style={{ border: `2px solid ${g.avisoRemitente && !d.remitente ? '#DC2626' : d.remitente ? 'var(--df-brand-border, #A7F3D0)' : 'var(--df-warning, #F59E0B)'}`, borderRadius: 10, padding: 10, background: g.avisoRemitente && !d.remitente ? 'rgba(220, 38, 38, .08)' : 'transparent' }}>
        <label style={{ ...lb, fontSize: 12, color: 'var(--df-text)' }}>Remitente (bodega de origen) · obligatorio</label>
        <Dropdown ariaLabel="Remitente" placeholder="Elige desde qué bodega sale el paquete…" value={d.remitente} onChange={(v) => g.elegirRemitente(v)} options={ops.remitentes.map((x) => ({ value: x.id, label: x.nombre }))} />
        {d.remitente && <button type="button" onClick={() => void g.nombrarRemitente(d.remitente)} style={{ marginTop: 6, background: 'none', border: 'none', padding: 0, color: 'var(--df-purple)', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}><IcoTexto n="editar" tam={12} />Nombre de la bodega y proveedor</button>}
        {g.sugerido && d.remitente && d.remitente === g.sugerido.remitente && <div style={{ fontSize: 11.5, color: ojo ? 'var(--df-warning, #B45309)' : 'var(--df-brand-dark)', marginTop: 5, fontWeight: 600 }}><IcoTexto n={ojo ? 'alerta' : 'listo'} tam={13} />Se puso solo: {g.sugerido.motivo}. Revísalo antes de crear la guía.</div>}
        {g.sugerido?.pendiente && (
          <div style={{ marginTop: 6, background: 'rgba(245, 158, 11, .12)', border: '1px solid var(--df-warning, #F59E0B)', borderRadius: 8, padding: '8px 10px', fontSize: 12, lineHeight: 1.45, color: 'var(--df-text)' }}>
            <b><IcoTexto n="paquete" />Este pedido es de {g.sugerido.proveedor}.</b> Elige SU bodega: el remitente es a donde la transportadora devuelve el paquete. Si eliges la bodega de otro proveedor, la devolución le llega a él.
          </div>
        )}
        {g.sugerido?.convenio && d.remitente && (g.sugerido.pendiente || d.remitente !== g.sugerido.remitente) && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 7, marginTop: 7, fontSize: 12, fontWeight: 600, cursor: 'pointer', lineHeight: 1.4 }}>
            <input type="checkbox" checked={!!d.recordar} onChange={(e) => g.setD((x) => ({ ...x, recordar: e.target.checked }))} style={{ marginTop: 2 }} />
            <span>Recordar esta bodega para {g.sugerido.proveedor}: sus próximos pedidos saldrán solos desde aquí.</span>
          </label>
        )}
        {g.avisoRemitente && !d.remitente ? (
          <div role="alert" style={{ marginTop: 8, background: '#DC2626', color: '#fff', borderRadius: 8, padding: '12px 14px', fontSize: 15, fontWeight: 800, lineHeight: 1.35 }}>
            <IcoTexto n="alerta" tam={13} />Tienes que seleccionar el remitente
            <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 3, opacity: 0.95 }}>Elige la bodega desde donde sale el paquete (revisa la ciudad y la dirección) y vuelve a crear la guía.</div>
          </div>
        ) : !d.remitente && <div style={{ fontSize: 11.5, color: 'var(--df-warning, #B45309)', marginTop: 5, fontWeight: 600 }}>Revisa la ciudad y la dirección: varios remitentes pueden tener el mismo nombre.</div>}
      </div>
  );
}

/**
 * Effi no mandó la lista (servicios o formas de pago) de esta transportadora: en vez de una lista
 * vacía, se usa el código de la configuración de guías y se puede escribir otro a mano.
 */
function SinListaEffi({ valor, que, onCambio }: { valor: string; que: string; onCambio: (v: string) => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <input value={valor} onChange={(e) => onCambio(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder={`Código de ${que} en Effi`} aria-label={`Código de ${que} en Effi`}
        style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 9px', fontFamily: 'inherit', fontSize: 12.5, background: 'var(--df-surface)', color: 'var(--df-text)' }} />
      <span style={{ fontSize: 11, color: 'var(--df-text-muted)', lineHeight: 1.4 }}>Effi no mandó la lista de {que} de esta transportadora. {valor ? 'Se usa el de tu configuración de guías.' : 'Escribe el código que usas en Effi.'}</span>
    </div>
  );
}

/** Campos de la guía (transportadora, servicio, paquete…). */
function CamposGuia({ g, items = [], sinTransportadora = false }: { g: ReturnType<typeof useGuiaEffi>; items?: { qty: number; nombre: string }[]; sinTransportadora?: boolean }) {
  const { ops, d, setD } = g;
  if (!ops) return g.cargaMsg ? <div style={{ fontSize: 12.5, color: g.cargaMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{g.cargaMsg}</div> : null;
  const set = (p: Partial<DatosGuia>) => setD((x) => ({ ...x, ...p }));
  const t = ops.transportadoras.find((x) => x.id === d.transportadora);
  const sel_: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 9px', fontFamily: 'inherit', fontSize: 12.5, background: 'var(--df-surface)', color: 'var(--df-text)' };
  const lb: React.CSSProperties = { display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--df-text-muted)', marginBottom: 4 };
  return (
    <>
      {/* Una debajo de la otra: los nombres de servicio y pago son largos y en dos columnas se cortaban. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
        {!sinTransportadora && <div><label style={lb}>Transportadora</label>
          <Dropdown ariaLabel="Transportadora" placeholder="Elige…" value={d.transportadora} onChange={(v) => set({ transportadora: v, servicio: '', formaPagoFlete: '' })} options={ops.transportadoras.map((x) => ({ value: x.id, label: x.effi ? `${x.nombre} (Effi)` : x.nombre }))} /></div>}
        <div><label style={lb}>Servicio</label>
          {/* Pocos servicios: botones (se ve todo de una); muchos: lista. */}
          {t && t.servicios.length > 0 && t.servicios.length <= 4 ? (
            <div role="radiogroup" aria-label="Servicio" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {t.servicios.map((x) => {
                const on = d.servicio === x.id;
                return <button key={x.id} type="button" role="radio" aria-checked={on} onClick={() => set({ servicio: x.id })}
                  style={{ border: `1px solid ${on ? 'var(--df-purple)' : 'var(--df-border-strong)'}`, background: on ? 'var(--df-purple-subtle)' : 'var(--df-surface)', color: on ? 'var(--df-purple)' : 'var(--df-text-body)', borderRadius: 999, padding: '0 11px', minHeight: 34, fontFamily: 'inherit', fontSize: 12, fontWeight: 700, cursor: 'pointer', textAlign: 'left' }}>{x.nombre}</button>;
              })}
            </div>
          ) : t && !t.servicios.length ? <SinListaEffi valor={d.servicio} que="servicio" onCambio={(v) => set({ servicio: v })} />
          : <Dropdown ariaLabel="Servicio" placeholder="Elige…" value={d.servicio} onChange={(v) => set({ servicio: v })} options={(t?.servicios || []).map((x) => ({ value: x.id, label: x.nombre }))} />}
        </div>
        <div><label style={lb}>Pago del flete</label>
          {t && !t.formasPago.length ? <SinListaEffi valor={d.formaPagoFlete} que="pago del flete" onCambio={(v) => set({ formaPagoFlete: v })} />
            : <Dropdown ariaLabel="Pago del flete" placeholder="Elige…" value={d.formaPagoFlete} onChange={(v) => set({ formaPagoFlete: v })} options={(t?.formasPago || []).map((x) => ({ value: x.id, label: x.nombre }))} />}</div>
      </div>
      <CampoRemitente g={g} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        <div><label style={lb}>Paquetes</label><input type="number" min={1} value={d.cantPaquetes} onChange={(e) => set({ cantPaquetes: Number(e.target.value) })} style={sel_} /></div>
        <div><label style={lb}>Peso (kg)</label><input type="number" min={0.1} step={0.1} value={d.peso} onChange={(e) => set({ peso: Number(e.target.value) })} style={sel_} /></div>
        <div><label style={lb}>Peso vol. (kg)</label><input type="number" min={0.1} step={0.1} value={d.volumen} onChange={(e) => set({ volumen: Number(e.target.value) })} style={sel_} /></div>
        <div><label style={lb}>Alto (cm)</label><input type="number" min={1} value={d.alto} onChange={(e) => set({ alto: Number(e.target.value) })} style={sel_} /></div>
        <div><label style={lb}>Ancho (cm)</label><input type="number" min={1} value={d.ancho} onChange={(e) => set({ ancho: Number(e.target.value) })} style={sel_} /></div>
        <div><label style={lb}>Largo (cm)</label><input type="number" min={1} value={d.largo} onChange={(e) => set({ largo: Number(e.target.value) })} style={sel_} /></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div><label style={lb}>Contenido (opcional)</label><input value={d.contenido} onChange={(e) => set({ contenido: e.target.value })} placeholder="Se copia de la remisión" style={sel_} />
          {items.length > 0 && <button type="button" onClick={() => set({ contenido: contenidoDeItems(items) })} title={contenidoDeItems(items)}
            style={{ marginTop: 5, background: 'none', border: '1px dashed var(--df-purple-border, var(--df-border))', borderRadius: 7, padding: '4px 8px', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 600, color: 'var(--df-purple)', cursor: 'pointer' }}><IcoTexto n="copiar" tam={12} />Copiar de los artículos (con variantes)</button>}
        </div>
        <div><label style={lb}>Valor declarado (opcional)</label><input type="number" min={0} value={d.valorDeclarado || ''} onChange={(e) => set({ valorDeclarado: Number(e.target.value) })} placeholder="Del total de la remisión" style={sel_} /></div>
        <div style={{ gridColumn: '1 / -1' }}><label style={lb}>Nota en la guía (opcional)</label><input value={d.nota} onChange={(e) => set({ nota: e.target.value })} placeholder="Ej: llamar antes de entregar" style={sel_} />
          {items.length > 0 && <button type="button" onClick={() => { const det = notaDeItems(items); set({ nota: d.nota && !d.nota.includes(det) ? `${d.nota} · ${det}`.slice(0, 255) : det }); }} title={notaDeItems(items)}
            style={{ marginTop: 5, background: 'none', border: '1px dashed var(--df-purple-border, var(--df-border))', borderRadius: 7, padding: '4px 8px', fontFamily: 'inherit', fontSize: 11.5, fontWeight: 600, color: 'var(--df-purple)', cursor: 'pointer' }}><IcoTexto n="copiar" tam={12} />Copiar productos con tallas y cantidades</button>}
        </div>
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
        <input type="checkbox" checked={d.recibeSabado} onChange={(e) => set({ recibeSabado: e.target.checked })} /> Recibe los sábados
      </label>
      <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)' }}>El recaudo contra entrega se toma del saldo de la remisión. La dirección es la del pedido.</div>
    </>
  );
}

/** Formulario para generar la guía en Effi desde DealFlow (sobre la remisión del pedido ya creada). */
function GuiaEffiForm({ df, sel }: { df: DealFlowState; sel: DecoratedOrder }) {
  const [abierto, setAbierto] = useState(false);
  const g = useGuiaEffi(sel.rowId ? String(sel.rowId) : undefined);
  const [msg, setMsg] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [cotOk, setCotOk] = useState(false);
  const abrir = () => { setAbierto(true); void g.cargar(); };
  const crear = async () => {
    if (!sel.rowId || !g.exigirRemitente() || !g.listo) return;
    setEnviando(true); setMsg('');
    const r = await enProceso('Generando la guía de transporte…', () => apiEffiGuia(sel.rowId!, g.d), 'pedido');
    setEnviando(false);
    if (r.error || !r.data) { setMsg(r.error || 'Effi no creó la guía.'); return; }
    setMsg(`✓ Guía ${r.data.guia || r.data.idTransaccion} creada${r.data.transportadora ? ` con ${r.data.transportadora}` : ''}.`);
    await df.refrescarPedidos();
  };
  if (!abierto) return <button onClick={abrir} style={{ ...btnP, marginTop: 12 }}><IcoTexto n="despachar" />Generar guía en Effi</button>;
  return (
    <div className="df-expand" style={{ marginTop: 12, border: '1px solid var(--df-purple-border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <b style={{ fontSize: 13.5, flex: 1 }}>Guía de transporte</b>
        <button onClick={() => setAbierto(false)} style={{ ...btnS, padding: '5px 10px' }}>Cerrar</button>
      </div>
      {sel.rowId && <CotizadorEffi rowId={String(sel.rowId)} valor={g.d.transportadora} remitente={g.d.remitente} declarado={g.d.valorDeclarado} onElegir={(o) => g.elegirTransportadora(o.id)} onCargado={setCotOk} />}
      <CamposGuia g={g} items={sel.items} sinTransportadora={cotOk} />
      {g.ops && <button onClick={crear} disabled={!g.casiListo || enviando} style={{ ...btnP, opacity: !g.casiListo || enviando ? 0.6 : 1 }}>{enviando ? 'Creando…' : 'Crear guía en Effi'}</button>}
      {msg && <div style={{ fontSize: 12.5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-purple)' : msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}
    </div>
  );
}

/** Guía generada: copiar, descargar el documento, subirlo y enviarlo al cliente por WhatsApp. */
function GuiaAcciones({ df, sel }: { df: DealFlowState; sel: DecoratedOrder }) {
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const subir = (file: File | undefined) => {
    if (!file || !sel.rowId) return;
    if (file.size > 15 * 1024 * 1024) { setMsg('El archivo pesa más de 15 MB.'); return; }
    const fr = new FileReader();
    fr.onload = async () => {
      setOcupado(true); setMsg('');
      const r = await enProceso('Subiendo la guía…', () => apiGuiaDocumento(sel.rowId!, String(fr.result)), 'pedido');
      setOcupado(false);
      if (r.error || !r.data) { setMsg(r.error || 'No se pudo subir.'); return; }
      setMsg(r.data.convertida ? '✓ Guía guardada. Ya puedes enviarla al cliente.' : '✓ PDF guardado (no se pudo convertir a imagen: se enviará como PDF).');
      await df.refrescarPedidos();
    };
    fr.readAsDataURL(file);
  };
  const enviar = async () => {
    if (!sel.rowId) return;
    setOcupado(true); setMsg('');
    const r = await enProceso('Enviándole la guía al cliente por WhatsApp…', () => apiGuiaEnviar(sel.rowId!), 'pedido');
    setOcupado(false);
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo enviar.'); return; }
    const d = r.data;
    const partes = [
      d.chat === 'enviado' ? `al chat${d.con === 'image' ? ' con la imagen' : d.con === 'document' ? ' con el PDF' : ''}` : d.chat === 'plantilla' ? 'al chat (con plantilla, la ventana de 24 h estaba cerrada)' : '',
      d.contacto === 'plantilla' ? 'al celular de contacto con la plantilla aprobada' : '',
    ].filter(Boolean);
    setMsg(`✓ Guía enviada ${partes.join(' y ')}.${d.detalle.length ? ' ⚠ ' + d.detalle.join(' ') : ''}`);
    await df.refrescarPedidos();
  };
  const av = sel.guiaAviso;
  const fallo = !!av && !av.ok;
  // ¿WhatsApp confirmó la entrega? (Meta acepta el envío y después dice si llegó o falló.)
  const entregada = !!av && [av.entrega, av.entregaC].some((x) => x === 'entregado' || x === 'visto');
  const vista = !!av && [av.entrega, av.entregaC].includes('visto');
  const conEstado = !!av && av.modo !== 'qr' && !!(av.entrega || av.entregaC);
  const horas = av?.at ? (Date.now() - new Date(av.at).getTime()) / 3600e3 : 0;
  const sinConfirmar = !!av && av.ok && conEstado && !entregada && horas > 0.5;
  const archivo = sel.guiaUrl || sel.guiaImg;
  return (
    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 140, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 12px', fontFamily: "'JetBrains Mono',monospace", fontSize: 12.5, color: 'var(--df-text-strong)' }}>Guía {sel.guia}</div>
        <button onClick={() => df.copyGuia(sel.guia!)} className="df-copy-btn" style={btnS}>{df.guiaBtnLabel}</button>
        {archivo && <a href={archivo} download={`Guia-${sel.id}`} target="_blank" rel="noreferrer" style={{ ...btnS, color: 'var(--df-brand-dark)', borderColor: 'var(--df-brand)', textDecoration: 'none' }}><IcoTexto n="descargar" />Descargar</a>}
      </div>
      {sel.guiaImg && <a href={sel.guiaImg} target="_blank" rel="noreferrer"><img src={sel.guiaImg} alt={`Guía ${sel.guia}`} style={{ width: '100%', maxHeight: 380, objectFit: 'contain', borderRadius: 8, border: '1px solid var(--df-border)', background: '#fff' }} /></a>}
      {/* La guía se le envía sola al cliente: subir/enviar a mano solo aparece si ese envío falló. */}
      {(fallo || !entregada) && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ ...btnS, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: ocupado ? 'progress' : 'pointer' }}>
          <IcoTexto n="adjunto" />{archivo ? 'Cambiar documento' : 'Subir guía (PDF o imagen)'}
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden onChange={(e) => { subir(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <button onClick={enviar} disabled={ocupado} style={{ ...btnS, background: '#25D366', borderColor: '#25D366', color: '#05301a', fontWeight: 700 }}><IcoTexto n="chat" />{fallo ? 'Volver a enviar la guía al cliente' : 'Reenviar la guía'}</button>
      </div>}
      {av && (
        <div style={{ fontSize: 12, lineHeight: 1.45, borderRadius: 8, padding: '8px 10px', background: av.ok ? 'rgba(37,211,102,.1)' : 'var(--df-warning-subtle)', color: av.ok ? '#047857' : 'var(--df-text-body)' }}>
          {av.ok && (entregada || !conEstado)
            ? <><IcoTexto n="ok" /><b>{entregada ? (vista ? 'El cliente ya vio la guía' : 'La guía le llegó al cliente') : 'Guía enviada al cliente'}</b>{av.chat === 'plantilla' ? ' (con plantilla, la ventana de 24 h estaba cerrada)' : av.con === 'image' ? ' (con la imagen de la guía)' : av.con === 'document' ? ' (con el PDF)' : ''}.{av.reintento ? ' Se reenvió porque el primer mensaje no llegó.' : ''}</>
            : av.ok
            ? <><IcoTexto n="enviar" /><b>Guía enviada, WhatsApp todavía no confirma que le llegó.</b> {sinConfirmar ? 'Puede tener el celular apagado o sin datos. Si el cliente no la tiene, reenvíala.' : 'Se actualiza sola.'}</>
            : <><IcoTexto n="alerta" /><b>{av.falloChat || av.falloContacto ? 'WhatsApp no le entregó la guía al cliente.' : 'No se le pudo enviar la guía al cliente.'}</b> {av.detalle || av.falloChat || av.falloContacto || 'Revisa el registro del pedido.'} {/plantilla/i.test(av.detalle) && 'Publica y espera la aprobación de la plantilla «guia_envio_pedido» en WhatsApp → Plantillas.'} DealFlow lo vuelve a intentar solo cada 2 horas.</>}
        </div>
      )}
      {!av && sel.hasGuia && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}><IcoTexto n="enviar" />La guía se le está enviando sola al cliente por WhatsApp.</div>}
      {msg && <div style={{ fontSize: 12.5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-purple)' : msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</div>}
    </div>
  );
}

/** Bloque de despacho del pedido: elegir proveedor (Effi / Dropi) o ver el envío ya hecho. */
export function DespachoPedido({ df, sel }: { df: DealFlowState; sel: DecoratedOrder }) {
  const [redespachar, setRedespachar] = useState(false);
  const histDespacho = useHistorialCliente(sel.despachado ? undefined : sel.rowId, sel.tel);
  const effiApiListo = !!df.effiApi.listo;
  const effiOk = effiApiListo;
  const dropiOk = !!df.dropiConectado;
  const sky = useSkydropx();
  const skyOk = !!sky?.conectado;
  const [env] = useEnviosDF();
  const dfOk = !!env?.activo;
  const [prov, setProv] = useState<'effi' | 'dropi' | 'skydropx' | 'dealflow' | ''>('');
  // Por defecto, por quién se despacha el producto del pedido (si está conectado); si no, el primero conectado.
  const provProductos = new Set((sel.items || []).map((i) => df.products.find((p) => String(p.id) === String(i.productId))?.despachoProveedor || '').filter(Boolean));
  const provProducto = provProductos.has('skydropx') && skyOk ? 'skydropx' : provProductos.has('dropi') && dropiOk ? 'dropi' : provProductos.has('effi') && effiOk ? 'effi' : '';
  const elegido = prov || provProducto || (effiOk ? 'effi' : dropiOk ? 'dropi' : skyOk ? 'skydropx' : dfOk ? 'dealflow' : '');
  const dropiCreado = sel.despachoProveedor === 'dropi';
  // Envíos DealFlow (DealShop o productos propios): se muestra como DealFlow, nunca como Skydropx ni Effi.
  const dfCreado = sel.despachoProveedor === 'bodega_df';
  const skyCreado = sel.despachoProveedor === 'skydropx' || dfCreado;

  // Cancela el envío en Skydropx; el pedido queda listo para corregirlo y volver a despacharlo.
  const cancelarSky = async () => {
    if (!sel.rowId) return;
    const marca = dfCreado ? 'DealFlow' : 'Skydropx';
    const motivo = await pedirTexto({ titulo: `¿Cancelar ${dfCreado ? 'con DealFlow' : 'en Skydropx'} el envío de ${sel.id}?`, mensaje: `Se cancela la guía y el pedido queda listo para corregirlo y volver a despacharlo.${dfCreado ? ' Te devolvemos a la billetera lo que se descontó.' : ''} Si la transportadora ya recogió el paquete, ${marca} no deja cancelar.`, placeholder: 'Motivo (ej. corregir dirección)', valor: 'Corregir datos del pedido', aceptar: 'Cancelar envío' });
    if (motivo === null) return;
    const r = await enProceso(`Cancelando en ${marca}…`, () => apiSkydropxCancelar(sel.rowId!, motivo), 'pedido');
    if (r.error) return notificar(r.error, 'error', 9000);
    notificar(`✓ Envío cancelado${dfCreado ? '' : ' en Skydropx'}. Corrige el pedido y vuelve a despacharlo.`, 'ok', 7000);
    await df.recargarPedidos();
  };

  // Anula en Effi la guía y la remisión; el pedido queda listo para corregirlo y volver a enviarlo.
  const anularEffi = async () => {
    if (!sel.rowId) return;
    const motivo = await pedirTexto({ titulo: `¿Anular en Effi la remisión${sel.hasGuia || sel.effiGuiaCreada ? ' y la guía' : ''} de ${sel.id}?`, mensaje: 'Se anulan en Effi y el pedido queda listo para corregirlo (cliente, dirección, productos) y volver a despacharlo con una remisión nueva. Si la transportadora ya recogió el paquete, Effi no deja anular.', placeholder: 'Motivo (ej. corregir nombre del cliente)', valor: 'Corregir datos del pedido', aceptar: 'Anular en Effi' });
    if (motivo === null) return;
    const r = await enProceso('Anulando en Effi…', () => apiEffiAnular(sel.rowId!, motivo), 'pedido');
    if (r.error) return notificar(r.error, 'error', 9000);
    notificar(`✓ Anulada en Effi: ${[r.data!.remision, ...r.data!.guias].join(' + ')}. Corrige el pedido y vuelve a despacharlo.`, 'ok', 7000);
    await df.recargarPedidos();
  };

  if (sel.despachado && !redespachar) {
    const remision = sel.effiRemision || (sel.despachoProveedor === 'effi' ? sel.wooId : '');
    return (
      <div style={{ border: '1px solid var(--df-border)', borderRadius: 12, padding: '14px', marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {dfCreado ? <LogoDealFlow px={30} /> : skyCreado ? <LogoSkydropx px={30} /> : dropiCreado
            ? <img src="/logos/dropi.jpg" alt="Dropi" style={{ width: 30, height: 30, borderRadius: 8, objectFit: 'cover' }} />
            : <span style={{ width: 30, height: 30, borderRadius: 8, background: '#fff', border: '1px solid var(--df-border)', display: 'grid', placeItems: 'center', padding: 3, boxSizing: 'border-box' }}><img src="/logos/effi.png" alt="Effi" style={{ maxWidth: '100%', maxHeight: '100%' }} /></span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 14 }}>{dfCreado ? 'Enviado con DealFlow' : `Enviado a ${skyCreado ? 'Skydropx' : dropiCreado ? 'Dropi' : 'Effi'}`}</div>
            <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Estado: <b style={{ color: 'var(--df-text-strong)' }}>{sel.estadoWoo || (sel.hasGuia ? 'guía generada' : 'esperando guía…')}</b></div>
          </div>
          <button onClick={sel.sincronizarEffi} style={{ ...btnS, color: 'var(--df-brand-dark)', borderColor: 'var(--df-brand)' }}>↻ Actualizar</button>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          {remision && <span style={chip('var(--df-purple-subtle)', 'var(--df-purple)')}><IcoTexto n="guia" tam={13} />{remision}</span>}
          {sel.transportadora && !(sel.transportadora === 'Dropi' && !dropiCreado) && <span style={chip('var(--df-warning-subtle)', 'var(--df-warning)')}><IcoTexto n="despachar" tam={13} />{sel.transportadora}</span>}
        </div>
        <PasosEnvio sel={sel} />
        {sel.novedad && <div style={{ marginTop: 12 }}><NovedadCard df={df} sel={sel} /></div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          <RastreoGuia sel={sel} />
          <DevolucionEffi df={df} sel={sel} />
        </div>
        {!dropiCreado && !!sel.effiRemision && !sel.hasGuia && df.effiApi.conectado && !sel.effiGuiaCreada && <GuiaEffiForm df={df} sel={sel} />}
        {!sel.hasGuia && sel.effiGuiaCreada && (
          <div style={{ marginTop: 12, fontSize: 12.5, color: 'var(--df-text-muted)', background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div><IcoTexto n="despachar" />Guía creada en Effi{sel.effiGuiaTx ? <> (<b style={{ color: 'var(--df-text-strong)' }}>{sel.effiGuiaTx}</b>)</> : ''} · esperando que la transportadora asigne el número. Llega solo; apenas llegue se le envía al cliente.</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {(sel.guiaUrl || sel.guiaImg) && <a href={sel.guiaImg || sel.guiaUrl} target="_blank" rel="noreferrer" style={{ ...btnS, color: 'var(--df-brand-dark)', borderColor: 'var(--df-brand)', textDecoration: 'none' }}><IcoTexto n="documento" />Ver la guía</a>}
              <button onClick={sel.sincronizarEffi} style={{ ...btnS, color: 'var(--df-brand-dark)', borderColor: 'var(--df-brand)' }}>↻ Buscar el número ahora</button>
            </div>
          </div>
        )}
        {sel.hasGuia && <GuiaAcciones df={df} sel={sel} />}
        {!sel.hasGuia && (dropiCreado || sel.effiGuiaCreada || !!sel.effiRemision) && <GuiaManual df={df} sel={sel} proveedor={dropiCreado ? 'Dropi' : 'Effi'} destacar={/guia|generad/i.test(sel.estadoWoo || '')} />}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--df-border)' }}>
          <span style={{ fontSize: 11.5, color: 'var(--df-text-faint)', flex: 1 }}>Se actualiza solo. Cuando salga la guía, se la avisamos al cliente por WhatsApp.</span>
          {df.puede('despachar') && !dropiCreado && !!sel.effiRemision && df.effiApi.conectado && (
            <button onClick={() => void anularEffi()} title="Anula en Effi la guía y la remisión para corregir el pedido y volver a despacharlo"
              style={{ background: 'transparent', border: 'none', color: 'var(--df-danger)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', whiteSpace: 'nowrap' }}>Anular en Effi</button>
          )}
          {df.puede('despachar') && skyCreado && (
            <button onClick={() => void cancelarSky()} title="Cancela la guía para corregir el pedido y volver a despacharlo"
              style={{ background: 'transparent', border: 'none', color: 'var(--df-danger)', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', whiteSpace: 'nowrap' }}>{dfCreado ? 'Cancelar envío' : 'Cancelar en Skydropx'}</button>
          )}
          {df.puede('despachar') && !skyCreado && <button onClick={() => setRedespachar(true)} style={{ background: 'transparent', border: 'none', color: 'var(--df-text-muted)', fontFamily: 'inherit', fontWeight: 600, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', whiteSpace: 'nowrap' }}>Volver a despachar</button>}
        </div>
        {df.effiMsg && <div style={{ marginTop: 8, fontSize: 12.5, color: df.effiMsg.startsWith('✓') || df.effiMsg.startsWith('Estado') ? 'var(--df-purple)' : df.effiMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{df.effiMsg}</div>}
        {skyCreado && !dfCreado && !!sel.bodegaId && <GuiaAlProveedor df={df} sel={sel} />}
      </div>
    );
  }

  if (!df.puede('despachar')) {
    return (
      <div style={{ border: '1px dashed var(--df-border-strong)', borderRadius: 12, padding: 14, marginBottom: 18, textAlign: 'center', color: 'var(--df-text-muted)', fontSize: 12.5 }}>
        <IcoTexto n="candado" />Tu rol no tiene permiso para despachar. Lo despacha alguien del equipo con ese permiso.
      </div>
    );
  }

  if (!effiOk && !dropiOk && !skyOk && !dfOk) {
    return (
      <div style={{ border: '1px dashed var(--df-border-strong)', borderRadius: 12, padding: 16, marginBottom: 18, textAlign: 'center', color: 'var(--df-text-muted)', fontSize: 13 }}>
        Activa <b>Envíos DealFlow</b> o conecta <b>Effi</b>, <b>Dropi</b> o <b>Skydropx</b> en <b>Integraciones</b> para despachar este pedido con un toque.
      </div>
    );
  }

  return (
    <div style={{ border: '1px solid var(--df-border)', borderRadius: 12, padding: 12, marginBottom: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <AvisoDevolucionPropia h={histDespacho} />
      {redespachar && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--df-warning-subtle-2)', border: '1px solid var(--df-warning-border)', borderRadius: 9, padding: '8px 10px' }}>
          <span style={{ fontSize: 12.5, color: 'var(--df-warning)', fontWeight: 600, flex: 1 }}>Vas a despachar otra vez este pedido.</span>
          <button onClick={() => setRedespachar(false)} style={btnS}>Cancelar</button>
        </div>
      )}
      <div role="radiogroup" aria-label="Con quién despachar" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        {dfOk && (
          <button role="radio" aria-checked={elegido === 'dealflow'} onClick={() => setProv('dealflow')} style={tarjetaProv(elegido === 'dealflow', true)}>
            <LogoDealFlow px={24} />
            <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
              <b style={{ fontSize: 13.5, color: 'var(--df-text-strong)' }}>DealFlow</b>
              <span style={{ fontSize: 11, color: 'var(--df-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Envíos DealFlow · recauda por ti</span>
            </span>
          </button>
        )}
        <button role="radio" aria-checked={elegido === 'effi'} onClick={() => effiOk && setProv('effi')} style={tarjetaProv(elegido === 'effi', effiOk)}>
          <span style={{ width: 24, height: 24, borderRadius: 7, background: '#fff', border: '1px solid var(--df-border)', display: 'grid', placeItems: 'center', padding: 3, boxSizing: 'border-box', flexShrink: 0 }}><img src="/logos/effi.png" alt="" style={{ maxWidth: '100%', maxHeight: '100%' }} /></span>
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <b style={{ fontSize: 13.5, color: 'var(--df-text-strong)' }}>Effi</b>
            <span style={{ fontSize: 11, color: 'var(--df-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{effiOk ? 'Remisión + guía' : 'Conéctalo en Integraciones'}</span>
          </span>
        </button>
        <button role="radio" aria-checked={elegido === 'dropi'} onClick={() => dropiOk && setProv('dropi')} style={tarjetaProv(elegido === 'dropi', dropiOk)}>
          <img src="/logos/dropi.jpg" alt="" style={{ width: 24, height: 24, borderRadius: 7, objectFit: 'cover', flexShrink: 0 }} />
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <b style={{ fontSize: 13.5, color: 'var(--df-text-strong)' }}>Dropi</b>
            <span style={{ fontSize: 11, color: 'var(--df-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{dropiOk ? 'Cotiza y elige transportadora' : 'Conéctalo en Integraciones'}</span>
          </span>
        </button>
        {skyOk && (
          <button role="radio" aria-checked={elegido === 'skydropx'} onClick={() => setProv('skydropx')} style={tarjetaProv(elegido === 'skydropx', true)}>
            <LogoSkydropx px={24} />
            <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
              <b style={{ fontSize: 13.5, color: 'var(--df-text-strong)' }}>Skydropx</b>
              <span style={{ fontSize: 11, color: 'var(--df-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sky?.ambiente === 'sandbox' ? 'Modo pruebas' : 'Varias transportadoras'}</span>
            </span>
          </button>
        )}
      </div>

      {elegido === 'effi' && effiApiListo && <EffiApiDespacho df={df} sel={sel} reintentar={redespachar} onHecho={() => setRedespachar(false)} />}
      {elegido === 'dropi' && <DropiDespacho df={df} sel={sel} onHecho={() => setRedespachar(false)} />}
      {elegido === 'skydropx' && skyOk && <SkydropxDespacho df={df} sel={sel} onHecho={() => setRedespachar(false)} />}
      {elegido === 'dealflow' && dfOk && sel.rowId && <EnviosDFDespacho rowId={sel.rowId} onHecho={() => { setRedespachar(false); void df.recargarPedidos(); }} />}
    </div>
  );
}

/** El cliente pidió modificar el pedido (el asistente no creó otro): qué pidió y qué hacer. */
function CambioCliente({ sel, onListo }: { sel: DecoratedOrder; onListo: () => void }) {
  const c = sel.cambioCliente!;
  const [ocupado, setOcupado] = useState(false);
  const cuando = (() => { const d = new Date(c.at); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); })();
  return (
    <div role="alert" style={{ border: '1.5px solid #F59E0B', background: 'rgba(245,158,11,.1)', borderRadius: 10, padding: '11px 13px', marginBottom: 16, display: 'grid', gap: 6 }}>
      <div style={{ fontWeight: 800, fontSize: 13.5, color: '#92400E' }}><IcoTexto n="editar" tam={15} />El cliente pidió modificar este pedido{cuando ? ` · ${cuando}` : ''}</div>
      <div style={{ fontSize: 13, color: 'var(--df-text-body)' }}>{c.detalle}</div>
      <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>{c.anular ? (sel.despachoProveedor === 'dropi' ? 'Cancela la orden en Dropi y corrige el pedido.' : 'Anula la guía/remisión en Effi (más abajo, «Anular en Effi»), corrige el pedido y vuelve a despacharlo.') : 'Corrige el pedido con lo que pidió.'} Así no queda un pedido duplicado.</div>
      <button disabled={ocupado} onClick={() => { setOcupado(true); void apiCambioResuelto(sel.rowId!).then(() => { setOcupado(false); onListo(); }); }}
        style={{ justifySelf: 'start', border: 0, borderRadius: 8, padding: '7px 12px', background: '#92400E', color: '#fff', fontFamily: 'inherit', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>{ocupado ? 'Guardando…' : '✓ Ya lo resolví'}</button>
    </div>
  );
}

export function OrderDetailPanel({ df }: { df: DealFlowState }) {
  useEffect(() => { void df.cargarEffiApi?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!df.hasSelectedOrder || !df.sel) return null;
  const sel = df.sel;
  const dropiCreado = sel.despachoProveedor === 'dropi'; // Dropi se despacha por API directa

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 40, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={df.closeOrder} style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,.45)' }} />
      <div style={{ position: 'relative', width: 430, maxWidth: '92%', background: 'var(--df-surface)', height: '100%', boxShadow: '-12px 0 40px rgba(15,23,42,.18)', display: 'flex', flexDirection: 'column' }}>
        <ProcesoPedido />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', borderBottom: '1px solid var(--df-border)' }}>
          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 14, fontWeight: 600 }}>{sel.id}</span>
          <span style={sel.pillStyle}>{sel.estadoLabel}</span>
          <div style={{ flex: 1 }} />
          <button onClick={() => df.abrirChatDePedido({ leadId: sel.leadId, tel: sel.tel })} title="Abrir el chat de este cliente" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'inherit' }}><OrigenBadge origen={sel.origen || (sel.leadId ? 'whatsapp' : '')} texto /><span style={{ fontSize: 11, fontWeight: 700, color: 'var(--df-brand)' }}>Abrir chat ↗</span></button>
          <span onClick={df.closeOrder} className="df-close-hover" style={{ color: 'var(--df-text-muted)', cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: 4 }}>
            ✕
          </span>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--df-text-muted)', fontSize: 12.5, marginBottom: 14 }}>
            <Icono nombre="calendario" tam={15} />
            <span>
              Pedido el <b style={{ color: 'var(--df-text-strong)' }}>{sel.fecha || 'hoy'}</b> a las <b style={{ color: 'var(--df-text-strong)' }}>{sel.hora}</b>
            </span>
          </div>

          {sel.cambioCliente && <CambioCliente sel={sel} onListo={() => void df.recargarPedidos()} />}
          {!!sel.tel && (!!sel.confirmacion || sel.estado === 'Nuevo') && <ConfirmacionShopify sel={sel} tiendas={df.shopifyTiendas} />}

          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 8 }}>Datos de envío</div>
          <div style={{ background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 10, padding: 14, marginBottom: 18, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {[
              { icono: 'usuario' as NombreIcono, k: 'Nombre', v: sel.cliente },
              { icono: 'llamar' as NombreIcono, k: 'Contacto', v: sel.tel, mono: true },
              { icono: 'departamento' as NombreIcono, k: 'Departamento', v: sel.departamento || '' },
              { icono: 'ciudad' as NombreIcono, k: 'Ciudad', v: sel.ciudad },
              { icono: 'casa' as NombreIcono, k: 'Dirección', v: sel.direccion },
              { icono: 'pago' as NombreIcono, k: 'Método de pago', v: 'Contraentrega' },
            ].filter((f) => f.v).map((f) => (
              <div key={f.k} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13.5, lineHeight: 1.5, flexWrap: f.k === 'Dirección' ? 'wrap' : undefined }}>
                <Icono nombre={f.icono} tam={16} degradado style={{ marginTop: 3 }} />
                <span style={{ color: 'var(--df-text-muted)', fontWeight: 600, minWidth: 118, flexShrink: 0 }}>{f.k}:</span>
                <span style={{ fontWeight: f.k === 'Nombre' ? 700 : 500, fontFamily: f.mono ? "'JetBrains Mono',monospace" : undefined, fontSize: f.mono ? 12.5 : undefined, flex: f.k === 'Dirección' ? '1 1 0' : undefined, minWidth: 0 }}>{f.v}</span>
                {f.k === 'Dirección' && <OrdenarDireccion rowId={sel.rowId} direccion={sel.direccion} ciudad={sel.ciudad} departamento={sel.departamento || ''} onCambio={() => void df.recargarPedidos()} />}
              </div>
            ))}
          </div>

          <HistorialClienteCard rowId={sel.rowId} tel={sel.tel} />

          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 8 }}>Qué pidió</div>
          <div style={{ border: '1px solid var(--df-border)', borderRadius: 10, overflow: 'hidden', marginBottom: 18 }}>
            {sel.itemsDecorated.map((it, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', borderBottom: '1px solid var(--df-border)' }}>
                <span style={{ background: 'var(--df-surface-2)', borderRadius: 6, fontSize: 12, fontWeight: 700, padding: '3px 8px', color: 'var(--df-text-secondary)' }}>{it.qty}×</span>
                <span style={{ fontSize: 13.5, flex: 1 }}>{it.nombre}</span>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{it.precioFmt}</span>
              </div>
            ))}
            <div style={{ display: 'flex', padding: '11px 14px', background: 'var(--df-bg)', fontSize: 13, color: 'var(--df-text-muted)' }}>
              <span>Envío{sel.transportadora && !(sel.transportadora === 'Dropi' && sel.despachoProveedor !== 'dropi') ? ` (${sel.transportadora})` : ''}</span>
              <div style={{ flex: 1 }} />
              <span>{sel.envioFmt}</span>
            </div>
            <div style={{ display: 'flex', padding: '12px 14px', borderTop: '1px solid var(--df-border)', fontWeight: 800, fontSize: 15 }}>
              <span>Total</span>
              <div style={{ flex: 1 }} />
              <span>{sel.totalFmt}</span>
            </div>
          </div>

          {sel.hasNota && (
            <div style={{ background: 'var(--df-warning-subtle-2)', border: '1px solid var(--df-warning-border)', borderRadius: 10, padding: '12px 14px', fontSize: 13, color: '#92400E', marginBottom: 18 }}>
              <IcoTexto n="nota" />{sel.nota}
            </div>
          )}

          {sel.restaurante ? (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 8 }}>Entrega</div>
              <div style={{ background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 10, padding: 12, marginBottom: 16, fontSize: 13, lineHeight: 1.6 }}>
                <div><b>{sel.entrega === 'mesa' ? `🍽️ ${sel.barrio || 'Mesa'}` : sel.entrega === 'recoger' ? 'Recoge en el local' : 'Domicilio'}</b>{sel.entrega === 'domicilio' || !sel.entrega ? `${sel.barrio ? ` · ${sel.barrio}` : ''} · ${sel.domicilio ? '$' + sel.domicilio.toLocaleString('es-CO') : 'gratis'}` : ''}</div>
                {sel.pago && <div>Pago: <b>{sel.pago}</b></div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                  {sel.pasoRest && df.puede('pedidos_editar') && (
                    <button onClick={() => sel.setEstado(sel.pasoRest!.estado)} style={{ border: 'none', borderRadius: 8, padding: '8px 16px', fontFamily: 'inherit', fontSize: 13, fontWeight: 800, cursor: 'pointer', background: 'var(--df-brand)', color: '#fff' }}>{sel.pasoRest.label}</button>
                  )}
                  <button onClick={() => void imprimirComandaDe(String(sel.id))} style={{ border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 14px', fontFamily: 'inherit', fontSize: 13, fontWeight: 700, cursor: 'pointer', background: 'var(--df-surface)', color: 'var(--df-text)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icono nombre="imprimir" tam={14} />Imprimir comanda</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 8 }}>Despacho</div>
              <DespachoPedido df={df} sel={sel} />
            </>
          )}

          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', letterSpacing: '0.05em', textTransform: 'uppercase', marginBottom: 10 }}>Avance</div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {sel.timeline.map((t, i) => (
              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '5px 0' }}>
                <span style={t.dotStyle} />
                <span style={t.labelStyle}>{t.estado}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Estado del pedido: se actualiza SOLO desde Dropi/Effi, pero también lo
            puedes cambiar a mano aquí (o eliminar el pedido del panel). */}
        <div style={{ padding: '14px 20px', borderTop: '1px solid var(--df-border)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)' }}>Estado del pedido</span>
            <div style={{ flex: 1 }} />
            {sel.despachado && <span style={{ color: 'var(--df-text-faint)', fontSize: 11 }}>se actualiza solo desde {dropiCreado ? 'Dropi' : 'Effi'}</span>}
          </div>
          {df.puede('pedidos_editar') ? <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ flex: 1 }}>
              <Dropdown
                ariaLabel="Cambiar estado del pedido"
                value={sel.estado}
                onChange={(v) => sel.setEstado(v as typeof sel.estado)}
                options={sel.estadosDisponibles.map((e) => ({ value: e, label: etiquetaEstado(e, sel.restaurante, sel.entrega || '') }))}
              />
            </div>
            <button
              onClick={() => df.abrirEditarPedido(sel)}
              title="Editar pedido"
              style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, color: 'var(--df-text-strong)', cursor: 'pointer', whiteSpace: 'nowrap' }}
            ><IcoTexto n="editar" />Editar</button>
            <button
              onClick={async () => { if (await confirmar({ titulo: `Eliminar ${sel.id}`, mensaje: 'Esto solo lo quita del panel; no cancela nada en Dropi/Effi.', aceptar: 'Eliminar', peligro: true })) sel.eliminar(); }}
              title="Eliminar pedido"
              style={{ background: 'var(--df-surface)', border: '1px solid var(--df-danger-border, var(--df-border))', borderRadius: 8, padding: '9px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, color: 'var(--df-danger-dark)', cursor: 'pointer', whiteSpace: 'nowrap' }}
            ><IcoTexto n="eliminar" />Eliminar</button>
          </div> : <div style={{ fontSize: 13, fontWeight: 700 }}>{sel.estadoLabel} <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--df-text-faint)' }}>· <IcoTexto n="candado" tam={12} />tu rol no puede editar pedidos</span></div>}
        </div>
        {sel.rowId && <RegistroPedido key={String(sel.rowId)} rowId={String(sel.rowId)} />}
      </div>
    </div>
  );
}

/**
 * Registro del pedido: todo lo que pasó con él (creación, confirmación, cotización y
 * creación en Dropi/Effi, guía, errores de las integraciones) en orden, para saber
 * por qué algo no salió sin pedirle a soporte.
 */
function RegistroPedido({ rowId }: { rowId: string }) {
  const [abierto, setAbierto] = useState(false);
  const [eventos, setEventos] = useState<EventoPedido[] | null>(null);
  const [verDatos, setVerDatos] = useState<number | null>(null);
  const cargar = () => void apiRegistroPedido(rowId).then((r) => setEventos(r.data?.eventos || []));
  useEffect(() => { if (abierto) cargar(); }, [abierto]);
  const color = (n: string) => (n === 'error' ? 'var(--df-danger)' : n === 'warn' ? 'var(--df-warning)' : n === 'ok' ? 'var(--df-brand)' : 'var(--df-border-strong)');
  const hora = (s: string) => fmtCO('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(s.replace(' ', 'T') + 'Z'));
  const errores = (eventos || []).filter((e) => e.nivel === 'error').length;
  return (
    <div style={{ padding: '12px 20px 16px', borderTop: '1px solid var(--df-border)' }}>
      <button onClick={() => setAbierto((a) => !a)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
        <span style={{ fontSize: 11, color: 'var(--df-text-faint)', transform: abierto ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }}>▸</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)', flex: 1 }}><IcoTexto n="guia" />Registro del pedido</span>
        {abierto && eventos && <span style={{ fontSize: 11, color: errores ? 'var(--df-danger)' : 'var(--df-text-faint)' }}>{eventos.length} eventos{errores ? ` · ${errores} con error` : ''}</span>}
      </button>
      {abierto && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 0 }}>
          {eventos === null ? <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Cargando…</div>
            : !eventos.length ? <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Este pedido todavía no tiene eventos registrados (los pedidos antiguos no tienen registro).</div>
            : eventos.map((e) => (
              <div key={e.id} style={{ display: 'flex', gap: 10, paddingBottom: 10 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: color(e.nivel), marginTop: 5, flexShrink: 0 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: e.nivel === 'error' ? 'var(--df-danger-dark)' : 'var(--df-text-strong)', wordBreak: 'break-word' }}>{e.titulo}</div>
                  {e.detalle && <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', wordBreak: 'break-word' }}>{e.detalle}</div>}
                  <div style={{ fontSize: 10.5, color: 'var(--df-text-faint)', marginTop: 1 }}>
                    {hora(e.created_at)} · {e.etapa}
                    {e.datos != null && <> · <button onClick={() => setVerDatos(verDatos === e.id ? null : e.id)} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--df-text-muted)', textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit', fontSize: 10.5 }}>{verDatos === e.id ? 'ocultar respuesta' : 'ver respuesta'}</button></>}
                  </div>
                  {verDatos === e.id && <pre style={{ fontSize: 10.5, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 7, padding: 8, marginTop: 4, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{typeof e.datos === 'string' ? e.datos : JSON.stringify(e.datos, null, 1)}</pre>}
                </div>
              </div>
            ))}
          {eventos && <button onClick={cargar} style={{ ...btnS, alignSelf: 'flex-start', padding: '5px 10px', fontSize: 11.5 }}>↻ Actualizar</button>}
        </div>
      )}
    </div>
  );
}

/** Estado de la confirmación del pedido por WhatsApp (resumen + Sí / No) y reenvío. */
function ConfirmacionShopify({ sel, tiendas }: { sel: DecoratedOrder; tiendas: { shop: string; nombre: string }[] }) {
  const [msg, setMsg] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviada, setEnviada] = useState(false);
  const c = enviada && sel.confirmacion !== 'si' && sel.confirmacion !== 'no' ? 'esperando' : sel.confirmacion || '';
  const info: Record<string, [NombreIcono, string, string]> = {
    esperando: ['pendiente', 'Esperando que el cliente confirme por WhatsApp', 'var(--df-warning)'],
    si: ['ok', 'El cliente confirmó el pedido por WhatsApp', 'var(--df-success)'],
    no: ['error', 'El cliente respondió que NO: escríbele desde el Inbox', 'var(--df-danger)'],
    fallo: ['alerta', 'No le llegó el resumen al cliente (se reintenta solo)', 'var(--df-danger)'],
    '': ['chat', 'Al cliente no le ha llegado el resumen para confirmar', 'var(--df-warning)'],
  };
  const [ico, texto, color] = info[c] || info[''];
  const reenviar = async () => {
    if (!sel.rowId) return;
    setEnviando(true); setMsg('');
    const r = await apiShopifyReenviarConfirmacion(sel.rowId);
    setEnviando(false);
    setMsg(r.error ? r.error : '✓ Confirmación enviada.');
    if (!r.error) setEnviada(true);
  };
  return (
    <div style={{ border: '1px solid var(--df-border)', borderRadius: 12, padding: '11px 13px', marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Icono nombre={ico} tam={17} color={color} />
        <span style={{ fontSize: 13, fontWeight: 700, color, flex: 1, minWidth: 180 }}>{texto}</span>
        {c !== 'si' && <button onClick={() => void reenviar()} disabled={enviando} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '6px 11px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12, cursor: 'pointer', color: 'var(--df-text-body)', opacity: enviando ? 0.6 : 1 }}>{enviando ? 'Enviando…' : c ? 'Reenviar confirmación' : 'Pedir confirmación'}</button>}
      </div>
      {c === 'fallo' && sel.confirmacionError && !msg && <div style={{ fontSize: 12, color: 'var(--df-text-muted)', lineHeight: 1.45 }}>{sel.confirmacionError}</div>}
      {sel.shopifyShop && tiendas.length > 1 && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}><LogoMarca marca="shopify" size={14} style={{ marginRight: 5, verticalAlign: '-0.18em' }} />Pedido de la tienda Shopify <b>{tiendas.find((t) => t.shop === sel.shopifyShop)?.nombre || sel.shopifyShop.replace('.myshopify.com', '')}</b>.</div>}
      {sel.shopifyEnviado && <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}><LogoMarca marca="shopify" size={14} style={{ marginRight: 5, verticalAlign: '-0.18em' }} />Marcado como enviado en Shopify con su guía.</div>}
      {msg && <div style={{ fontSize: 12, color: msg.startsWith('✓') ? 'var(--df-success)' : 'var(--df-danger)' }}>{msg}</div>}
    </div>
  );
}
