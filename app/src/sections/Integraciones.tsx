import { apiGuardarSkyClaude, apiGuardarSkyClavePropia, apiSkyClavePropia, apiShopifyPedidosCfg, apiShopifyPedidosGuardar, apiShopifyTraerPedidos, apiAdsCuentasDisponibles, type CfgPedidosShopify, type CuentaAdsExtra } from '../lib/api';
import { ConectorClaude } from '../components/ConectorClaude';
import { Icono, IcoTexto } from '../components/Icono';
import { useEffect, useRef, useState } from 'react';
import { EffiApiCard } from '../components/EffiApiCard';
import { SkydropxCard } from '../components/SkydropxCard';
import { EnviosDFCard } from '../components/EnviosDF';
import type { DealFlowState } from '../hooks/useDealFlowState';
import { Dropdown } from '../components/Dropdown';
import { IntegracionFila, LogoInteg } from '../components/IntegracionFila';
import { DiagnosticoMessenger, CapiCard, AnunciosProductos } from '../components/MetaExtras';
import { ExtensionDescarga, ExtensionShopify } from '../components/ExtensionShopify';
import { LogoMarca, type Marca } from '../components/LogoMarca';
import { confirmar } from '../components/dialogs';

// Integraciones que muestran el logo real de la marca.
const MARCA_INTEG: Record<string, Marca> = { deepseek: 'deepseek', claude: 'claude', openai: 'openai', grok: 'grok', wa: 'whatsapp' };

const inputStyle: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 11px', fontFamily: 'inherit', fontSize: 13 };

const GRUPOS: { id: string; titulo: string; sub: string }[] = [
  { id: 'ia', titulo: 'Inteligencia artificial', sub: 'El cerebro de tu asistente. Cada tienda pone sus llaves y paga solo lo que consume.' },
  { id: 'canales', titulo: 'Canales', sub: 'Por dónde atiende y vende tu asistente.' },
  { id: 'envios', titulo: 'Envíos y tiendas', sub: 'Despacha tus pedidos, genera guías y sigue su estado.' },
  { id: 'publicidad', titulo: 'Publicidad', sub: 'Gasto y resultados de tus anuncios, cruzados con tus chats y ventas.' },
];

/** Conexión de Dropi por su API directa (token de integración + URL). Con esto
 *  DealFlow cotiza transportadoras y crea el pedido en Dropi. */
/** Qué hace DealFlow con cada pedido que llega de Shopify. */
function PedidosShopifyCfg({ alTraer }: { alTraer?: () => void }) {
  const [cfg, setCfg] = useState<CfgPedidosShopify | null>(null);
  const [trayendo, setTrayendo] = useState(false);
  const [msg, setMsg] = useState('');
  const traer = () => {
    setTrayendo(true); setMsg('');
    void apiShopifyTraerPedidos().then((r) => {
      setTrayendo(false);
      if (r.error || !r.data) { setMsg(r.error || 'No se pudo consultar Shopify.'); return; }
      const d = r.data;
      setMsg((d.nuevos ? `✓ ${d.nuevos} pedido(s) nuevo(s) traído(s).` : `Sin pedidos nuevos (revisados ${d.revisados} de la última semana).`) + (d.aviso ? ` ⚠️ ${d.aviso}` : ''));
      if (d.nuevos) alTraer?.();
    });
  };
  useEffect(() => { void apiShopifyPedidosCfg().then((r) => r.data && setCfg(r.data)); }, []);
  if (!cfg) return null;
  const cambiar = (k: keyof CfgPedidosShopify) => { const n = { ...cfg, [k]: !cfg[k] }; setCfg(n); void apiShopifyPedidosGuardar({ [k]: n[k] }); };
  const fila = (k: keyof CfgPedidosShopify, titulo: string, ayuda: string) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', padding: '7px 0', borderTop: '1px dashed var(--df-border)' }}>
      <input type="checkbox" checked={cfg[k]} onChange={() => cambiar(k)} style={{ marginTop: 2, accentColor: '#5E8E3E' }} />
      <span><b style={{ fontSize: 12.5 }}>{titulo}</b><br /><span style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>{ayuda}</span></span>
    </label>
  );
  return (
    <div style={{ marginTop: 6 }}>
      {fila('confirmar', 'Confirmar cada pedido por WhatsApp', 'Al comprador le llega la plantilla "confirmacion_pedido_tienda" con botones Sí / No. Si dice No, el chat pasa a tu equipo.')}
      {fila('autoDespacho', 'Despachar solo cuando el cliente confirma', 'Con Effi: se crea la remisión (y la guía si la tienes activa). Al salir la guía, el pedido se marca enviado en Shopify con el número de guía.')}
      {fila('modoPrueba', 'Modo prueba (no crea envíos reales)', 'Para probar o para la revisión de Shopify: simula el despacho con una guía de prueba.')}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingTop: 8, borderTop: '1px dashed var(--df-border)' }}>
        <button onClick={traer} disabled={trayendo} style={{ background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: trayendo ? 0.6 : 1 }}>{trayendo ? 'Revisando Shopify…' : '↻ Traer pedidos de Shopify'}</button>
        <span style={{ fontSize: 11.5, color: 'var(--df-text-muted)' }}>También se revisa solo cada 5 minutos.</span>
      </div>
      {msg && <div style={{ fontSize: 12, marginTop: 6, lineHeight: 1.45 }}>{msg}</div>}
    </div>
  );
}

/** Resultado de la última revisión automática de pedidos (cada 5 min): así se ve por qué no llegan. */
function RevisionPedidosShopify({ df }: { df: DealFlowState }) {
  const r = df.shopifyRevision;
  if (!df.shopifyConectado) return null;
  const hace = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`; };
  const caja: React.CSSProperties = { fontSize: 12, lineHeight: 1.5, borderRadius: 8, padding: '8px 10px', marginTop: 8 };
  if (!r) return <div style={{ ...caja, background: 'var(--df-bg)', color: 'var(--df-text-muted)' }}><IcoTexto n="pendiente" />La revisión automática de pedidos aún no ha corrido (se hace cada 5 minutos). Puedes usar «Traer pedidos de Shopify».</div>;
  if (!r.ok) return <div style={{ ...caja, background: '#FDECEC', color: '#9B1C1C' }}><b><IcoTexto n="alerta" />No están llegando los pedidos.</b> Última revisión {hace(r.at)}: {r.error}</div>;
  return (
    <div style={{ ...caja, background: r.aviso ? '#FFF6E0' : '#EAF5E4', color: r.aviso ? '#7A4B00' : '#2F5B1C' }}>
      ✓ Última revisión de pedidos {hace(r.at)}: {r.revisados} pedido(s) en Shopify desde la conexión{r.nuevos ? `, ${r.nuevos} nuevo(s) traído(s)` : ', todos ya están en DealFlow'}.
      {r.aviso && <><br /><IcoTexto n="alerta" tam={13} />{r.aviso}</>}
    </div>
  );
}

function ShopifyCard({ df }: { df: DealFlowState }) {
  const [abierto, setAbierto] = useState(false);
  const [metodo, setMetodo] = useState<'token' | 'cc'>('cc'); // 'cc' = Client ID + Secret (Dev Dashboard)
  const [shop, setShop] = useState('');
  const [token, setToken] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [codigo, setCodigo] = useState('');
  const [manual, setManual] = useState(false);
  useEffect(() => { void df.cargarShopify?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const conectada = df.shopifyConectado;
  const listo = metodo === 'token' ? !!(shop.trim() && token.trim()) : !!(shop.trim() && clientId.trim() && clientSecret.trim());
  const guardar = () => {
    if (!listo) return;
    setGuardando(true);
    const creds = metodo === 'token' ? { token: token.trim() } : { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
    df.conectarShopify(shop.trim(), creds, (ok) => { setGuardando(false); if (ok) { setAbierto(false); setToken(''); setClientId(''); setClientSecret(''); setShop(''); } });
  };
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 12px', fontFamily: 'inherit', fontSize: 13, marginTop: 6 };
  const tab = (m: 'token' | 'cc'): React.CSSProperties => ({
    flex: 1, textAlign: 'center', background: metodo === m ? '#5E8E3E' : 'var(--df-bg)', color: metodo === m ? '#fff' : 'var(--df-text-secondary)',
    border: `1px solid ${metodo === m ? '#5E8E3E' : 'var(--df-border)'}`, borderRadius: 8, padding: '7px 10px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer',
  });
  return (
    <IntegracionFila
      logo={<LogoInteg><LogoMarca marca="shopify" size={26} /></LogoInteg>}
      nombre="Shopify"
      desc={conectada ? <>Conectada a <b>{df.shopifyNombre}</b> ({df.shopifyShop}). Trae productos por SKU y crea pedidos.</> : 'Trae tus productos (por SKU) y crea los pedidos en tu tienda Shopify.'}
      estado={conectada ? 'on' : 'off'}
      abierta={abierto}
      onToggle={() => setAbierto((v) => !v)}
    >
      {df.shopifyAppDisponible && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          {conectada ? (
            <>
              <div style={{ fontSize: 12.5, color: 'var(--df-text-body)', lineHeight: 1.5 }}>✓ Conectada{df.shopifyVia === 'app' ? <> con la <b>app DealFlow</b> instalada en tu tienda</> : df.shopifyMetodo === 'cc' ? <> a mano con <b>Client ID + Secret</b></> : df.shopifyMetodo === 'token' ? <> a mano con <b>Admin API token</b></> : ''}. Los pedidos nuevos de Shopify llegan a DealFlow{df.shopifyVia === 'app' ? '' : ' (se revisan cada 5 minutos)'}.</div>
              <RevisionPedidosShopify df={df} />
              <PedidosShopifyCfg alTraer={() => void df.recargarPedidos?.()} />
              {/* Varias tiendas Shopify en esta misma tienda de DealFlow: los pedidos de todas llegan aquí. */}
              <div style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Tus tiendas de Shopify ({df.shopifyTiendas.length})</div>
                {df.shopifyTiendas.map((t) => (
                  <div key={t.shop} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
                    <LogoMarca marca="shopify" size={15} />
                    <span style={{ fontWeight: 600 }}>{t.nombre || t.shop.replace('.myshopify.com', '')}</span>
                    <span style={{ color: 'var(--df-text-faint)' }}>{t.shop}</span>
                    {t.principal && <span title="De esta tienda salen los productos y el pago del plan" style={{ fontSize: 10.5, fontWeight: 700, background: 'var(--df-brand-subtle-3)', color: 'var(--df-brand)', borderRadius: 5, padding: '1px 6px' }}>principal</span>}
                    {df.shopifyTiendas.length > 1 && <button onClick={async () => { if (await confirmar({ titulo: `Quitar ${t.nombre || t.shop}`, mensaje: t.principal ? 'Sus pedidos nuevos dejan de llegar a DealFlow y la siguiente tienda pasa a ser la principal. Los pedidos que ya llegaron se quedan.' : 'Sus pedidos nuevos dejan de llegar a DealFlow. Los que ya llegaron se quedan.', aceptar: 'Quitar', peligro: true })) df.quitarShopify(t.shop); }} style={{ marginLeft: 'auto', background: 'none', border: 'none', padding: 0, color: 'var(--df-danger)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Quitar</button>}
                  </div>
                ))}
                <div style={{ fontSize: 12, color: 'var(--df-text-muted)', lineHeight: 1.5 }}>
                  <b>¿Tienes otra tienda en Shopify?</b> Instala allá la app DealFlow, ábrela y pega aquí el código de 6 caracteres que te muestra. Sus pedidos llegan a esta misma tienda de DealFlow; los productos y el plan siguen saliendo de la principal.
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} placeholder="Código de 6 caracteres" maxLength={6} style={{ ...inp, marginTop: 0, width: 240, letterSpacing: '.08em', fontWeight: 700 }} />
                  <button onClick={() => { if (codigo.trim()) df.vincularShopifyCodigo(codigo.trim(), (ok) => ok && setCodigo('')); }} disabled={codigo.trim().length !== 6} style={{ ...btnPrimary, opacity: codigo.trim().length !== 6 ? 0.6 : 1 }}>Agregar tienda</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', lineHeight: 1.6 }}>
                <b style={{ color: 'var(--df-text-strong)' }}>Instala DealFlow desde Shopify</b> (sin crear apps ni copiar tokens):
                <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  <li>En tu administrador de Shopify entra a <b>Apps</b>, busca <b>DealFlow</b> en la Shopify App Store e instálala.</li>
                  <li>Al abrirla, la app te muestra un botón para vincular tu cuenta (o un código de 6 caracteres para pegar aquí abajo).</li>
                </ol>
              </div>
              <div style={{ fontSize: 12, color: 'var(--df-text-faint)' }}>¿Ya la instalaste? Pega el código que te muestra la app:</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase())} placeholder="Código de 6 caracteres" maxLength={6} style={{ ...inp, marginTop: 0, width: 240, letterSpacing: '.08em', fontWeight: 700 }} />
                <button onClick={() => { if (codigo.trim()) df.vincularShopifyCodigo(codigo.trim(), (ok) => ok && setCodigo('')); }} disabled={codigo.trim().length !== 6} style={{ ...btnPrimary, opacity: codigo.trim().length !== 6 ? 0.6 : 1 }}>Vincular</button>
              </div>
            </>
          )}
          {/* La tienda conectada con la app (como la del revisor de Shopify) nunca ve campos de dominio. */}
          {!(conectada && df.shopifyVia === 'app') && <button onClick={() => setManual((v) => !v)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, color: 'var(--df-text-muted)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
            {manual ? 'Ocultar conexión manual' : 'Conexión manual (avanzado: token o Client ID + Secret)'}
          </button>}
        </div>
      )}
      {!df.shopifyAppDisponible && conectada && <><RevisionPedidosShopify df={df} /><PedidosShopifyCfg alTraer={() => void df.recargarPedidos?.()} /></>}
      {(manual || !df.shopifyAppDisponible) && (<>
      <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5, lineHeight: 1.5, marginBottom: 10 }}>
          <b>Mientras Shopify aprueba la app de DealFlow</b>, el comercio puede conectarse así: en <b>dev.shopify.com</b> (Dev Dashboard) crea una app, dale los permisos <b>read_products, read_orders, write_orders, read_merchant_managed_fulfillment_orders y write_merchant_managed_fulfillment_orders</b>, instálala en su tienda y pega aquí el <b>Client ID y el Secret</b>. Los pedidos se traen solos cada 5 min. Hay dos formas de conectar según cómo te dé Shopify las llaves.
        </div>
        <input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="mitienda.myshopify.com" style={inp} />
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <button onClick={() => setMetodo('cc')} style={tab('cc')}>Client ID + Secret</button>
          <button onClick={() => setMetodo('token')} style={tab('token')}>Admin API token</button>
        </div>
        {metodo === 'cc' ? (
          <>
            <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 8 }}>Para apps del <b>Dev Dashboard</b> / tiendas de desarrollo. Copia el <b>ID de cliente</b> y el <b>Secreto del cliente</b> de la pestaña Credenciales de tu app.</div>
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID (ID de cliente)" style={inp} />
            <input value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="Client Secret (shpss_…)" style={inp} />
          </>
        ) : (
          <>
            <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 8 }}>Para apps personalizadas instaladas. Pega el <b>Admin API access token</b> que sale al instalar la app (empieza por <b>shpat_</b>).</div>
            <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Admin API access token (shpat_…)" style={inp} />
          </>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button onClick={guardar} disabled={guardando || !listo} style={{ ...btnPrimary, opacity: (guardando || !listo) ? 0.6 : 1 }}>{guardando ? 'Conectando…' : conectada ? 'Cambiar credenciales' : 'Conectar'}</button>
          {conectada && <button onClick={df.desconectarShopify} style={btnGhostRed}>Desconectar</button>}
        </div>
        </>)}
      {conectada && df.shopifyAppDisponible && !manual && <div style={{ marginTop: 4 }}><button onClick={df.desconectarShopify} style={btnGhostRed}>Desconectar</button></div>}
      {/* Con la app instalada los pedidos llegan solos: la extensión no hace falta. */}
      {!(conectada && df.shopifyVia === 'app') && <ExtensionShopify />}
    </IntegracionFila>
  );
}

function DropiApiCard({ df }: { df: DealFlowState }) {
  const [abierto, setAbierto] = useState(false);
  const [token, setToken] = useState('');
  const [url, setUrl] = useState('');
  const [guardando, setGuardando] = useState(false);
  // Sin URL guardada, se propone la URL propia de la tienda en DealFlow (no hace falta tener página web).
  useEffect(() => { setUrl(df.dropiIntegrationUrl || df.dropiUrlSugerida || ''); }, [df.dropiIntegrationUrl, df.dropiUrlSugerida]);
  const [copiada, setCopiada] = useState(false);
  const copiar = () => { const u = df.dropiUrlSugerida; if (!u) return; void navigator.clipboard?.writeText(u).then(() => { setCopiada(true); setTimeout(() => setCopiada(false), 1800); }).catch(() => {}); };
  const conectada = df.dropiConectado;
  const guardar = () => {
    if (!token.trim() || !url.trim()) return;
    setGuardando(true);
    df.conectarDropi(token.trim(), url.trim(), (ok) => { setGuardando(false); if (ok) { setAbierto(false); setToken(''); } });
  };
  const pref = df.dropiPreferencia === 'operador' ? 'la elige el operador' : df.dropiPreferencia === 'cheapest' ? 'la más barata' : df.dropiPreferencia === 'auto' ? 'Dropi decide' : 'una fija';
  return (
    <IntegracionFila
      logo={<LogoInteg src="/logos/dropi.jpg" alt="Dropi" />}
      nombre="Dropi"
      desc={conectada ? <>Conectada · {df.dropiIntegrationUrl} · transportadora: <b>{pref}</b></> : 'Cotiza transportadoras, crea el pedido en Dropi y trae la guía.'}
      estado={conectada ? 'on' : 'off'}
      abierta={abierto}
      onToggle={() => { setAbierto((v) => !v); setToken(''); }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5, lineHeight: 1.5 }}>
          El token se genera en <b>Dropi → Mis Integraciones</b> (tipo WooCommerce). Cuando Dropi te pida la <b>URL de la tienda</b>, pega esta (es la página de tu tienda en DealFlow; no necesitas WordPress ni Dropify):
        </div>
        {df.dropiUrlSugerida && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', border: '1px dashed var(--df-purple-border)', background: 'var(--df-purple-subtle)', borderRadius: 10, padding: '8px 10px' }}>
            <code style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 700, color: 'var(--df-purple)', overflowWrap: 'anywhere' }}>{df.dropiUrlSugerida}</code>
            <button onClick={copiar} style={{ ...btnPrimary, padding: '6px 12px', fontSize: 12 }}>{copiada ? '✓ Copiada' : 'Copiar'}</button>
            <a href={df.dropiUrlSugerida} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 600, color: 'var(--df-purple)' }}>Ver</a>
          </div>
        )}
        <div>
          <div style={lbl}>Token de integración</div>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder={conectada ? 'Pega un token nuevo solo si quieres cambiarlo' : 'Pega aquí el token (JWT)'} style={inputStyle} />
        </div>
        <div>
          <div style={lbl}>URL de integración (idéntica a la que pegaste en Dropi)</div>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mitienda.com" style={inputStyle} />
        </div>
        <div>
          <div style={lbl}>Transportadora por defecto</div>
          <Dropdown ariaLabel="Preferencia de transportadora" value={df.dropiPreferencia} onChange={df.guardarDropiPreferencia}
            options={[
              { value: 'operador', label: 'La elige el operador (al enviar)' },
              { value: 'cheapest', label: 'La más barata' },
              { value: 'auto', label: 'Que Dropi decida' },
              { value: 'fixed', label: 'Una fija' },
            ]} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={guardar} disabled={guardando || !token.trim() || !url.trim()} style={{ ...btnPrimary, opacity: guardando || !token.trim() || !url.trim() ? 0.6 : 1 }}>{guardando ? 'Conectando…' : 'Guardar y probar'}</button>
        </div>
      </div>
    </IntegracionFila>
  );
}

/** Tarjeta especial: Administrador de anuncios de Meta (se conecta con el popup de Facebook). */
function MetaAdsCard({ df }: { df: DealFlowState }) {
  const ads = df.adsCuenta;
  const ops = df.adsOpciones;
  const [cuenta, setCuenta] = useState('');
  const [pagina, setPagina] = useState('');
  const conectada = !!ads?.conectada;
  // Cuentas publicitarias adicionales (misma cuenta de Meta).
  const [otras, setOtras] = useState<string[]>([]);
  const [disponibles, setDisponibles] = useState<CuentaAdsExtra[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [errExtra, setErrExtra] = useState('');
  const extras = ads?.extras || [];
  const alternarOtra = (id: string) => setOtras((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const abrirAgregar = async () => {
    setCargando(true); setErrExtra('');
    const r = await apiAdsCuentasDisponibles();
    setCargando(false);
    if (r.error || !r.data) { setErrExtra(r.error || 'No pudimos leer tus cuentas publicitarias.'); return; }
    const sinAct = (x: string) => x.replace(/^act_/, '');
    setDisponibles(r.data.cuentas.filter((c) => sinAct(c.id) !== sinAct(ads?.adAccountId || '')));
    setOtras(extras.map((x) => x.id));
  };
  const guardarOtras = async () => {
    const lista = (disponibles || []).filter((c) => otras.includes(c.id));
    if (await df.guardarExtrasAds(lista)) setDisponibles(null);
  };

  const [abierta, setAbierta] = useState(false);
  return (
    <IntegracionFila
      logo={<LogoInteg fondo="#1877F2"><Icono nombre="campana" tam={18} color="#fff" /></LogoInteg>}
      nombre="Meta Ads (Administrador de anuncios)"
      desc={conectada ? `✓ ${ads!.adAccountNombre}${extras.length ? ` + ${extras.length} cuenta(s) más` : ''}${ads!.pageNombre ? ` · página ${ads!.pageNombre}` : ''}` : 'Trae el gasto, las impresiones y los clics de cada anuncio para ver en Estadísticas el costo por chat, por pedido y el ROAS.'}
      estado={conectada ? 'on' : 'off'}
      abierta={abierta}
      onToggle={() => setAbierta((v) => !v)}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {!conectada && ops && (
          <>
            <div>
              <div style={lbl}>Cuenta publicitaria</div>
              <Dropdown value={cuenta} onChange={setCuenta} placeholder="Elige una…"
                options={[{ value: '', label: 'Elige una…' }, ...ops.cuentas.map((a) => ({ value: a.id, label: `${a.nombre} (${a.moneda})` }))]} />
            </div>
            <div>
              <div style={lbl}>Página de Facebook</div>
              <Dropdown value={pagina} onChange={setPagina} placeholder="Elige una…"
                options={[{ value: '', label: 'Elige una…' }, ...ops.paginas.map((p) => ({ value: p.id, label: p.nombre }))]} />
            </div>
            {cuenta && ops.cuentas.length > 1 && (
              <div>
                <div style={lbl}>Otras cuentas publicitarias (opcional)</div>
                <div style={{ fontSize: 12, color: 'var(--df-text-muted)', lineHeight: 1.5, marginBottom: 6 }}>Marca las demás cuentas donde también pautas: su gasto y resultados entran a tus Estadísticas. Las campañas nuevas se crean en la cuenta de arriba (la principal).</div>
                {ops.cuentas.filter((a) => a.id !== cuenta).map((a) => (
                  <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', padding: '2px 0' }}>
                    <input type="checkbox" checked={otras.includes(a.id)} onChange={() => alternarOtra(a.id)} />
                    <span>{a.nombre} ({a.moneda})</span>
                  </label>
                ))}
              </div>
            )}
            <button
              onClick={() => {
                const a = ops.cuentas.find((x) => x.id === cuenta);
                const p = ops.paginas.find((x) => x.id === pagina);
                df.elegirCuentaAds({ adAccountId: cuenta, adAccountNombre: a?.nombre || '', moneda: a?.moneda || '', pageId: pagina, pageNombre: p?.nombre || '', extras: ops.cuentas.filter((x) => x.id !== cuenta && otras.includes(x.id)) });
              }}
              disabled={!cuenta}
              style={{ ...btnPrimary, opacity: cuenta ? 1 : 0.6, alignSelf: 'flex-start' }}
            >Guardar conexión</button>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button onClick={() => void df.cambiarCuentaAds()} disabled={df.mkLoading} style={btnGhost}>¿No es tu cuenta? Usar otra cuenta de Facebook</button>
              <button onClick={df.desconectarAds} style={btnGhostRed}>Cancelar</button>
            </div>
          </>
        )}
        {df.mkError && !conectada && <div style={{ color: 'var(--df-danger-dark)', fontSize: 12.5 }}>{df.mkError}</div>}
        {!conectada && !ops && <div style={{ fontSize: 12, color: 'var(--df-text-faint)' }}>Si Facebook entra solo con la cuenta equivocada, cierra sesión en facebook.com o abre DealFlow en una ventana de incógnito.</div>}
        {conectada && <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', lineHeight: 1.5 }}>Se actualiza sola cada 30 minutos. Mira los resultados en <b>Estadísticas → Conversión por anuncio</b>.</div>}
        {conectada && (
          <div style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Tus cuentas publicitarias ({1 + extras.length})</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600 }}>{ads!.adAccountNombre}</span>
              <span title="Aquí se crean y administran las campañas" style={{ fontSize: 10.5, fontWeight: 700, background: 'var(--df-brand-subtle-3)', color: 'var(--df-brand)', borderRadius: 5, padding: '1px 6px' }}>principal</span>
            </div>
            {extras.map((x) => (
              <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600 }}>{x.nombre}</span>
                <span style={{ color: 'var(--df-text-faint)' }}>{x.moneda}</span>
                <button onClick={() => void df.principalAds(x.id)} style={{ marginLeft: 'auto', background: 'none', border: 'none', padding: 0, color: 'var(--df-brand)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Usar como principal</button>
                <button onClick={() => void df.guardarExtrasAds(extras.filter((y) => y.id !== x.id))} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--df-danger)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Quitar</button>
              </div>
            ))}
            <div style={{ fontSize: 12, color: 'var(--df-text-muted)', lineHeight: 1.5 }}>De todas se trae el gasto y los resultados para tus Estadísticas. Las campañas nuevas, las alertas y el administrador de anuncios trabajan con la <b>principal</b>.</div>
            {disponibles ? (
              <>
                {disponibles.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Tu cuenta de Meta no tiene más cuentas publicitarias.</div>}
                {disponibles.map((a) => (
                  <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                    <input type="checkbox" checked={otras.includes(a.id)} onChange={() => alternarOtra(a.id)} />
                    <span>{a.nombre} ({a.moneda})</span>
                  </label>
                ))}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {disponibles.length > 0 && <button onClick={() => void guardarOtras()} style={btnPrimary}>Guardar cuentas</button>}
                  <button onClick={() => setDisponibles(null)} style={btnGhost}>Cancelar</button>
                </div>
              </>
            ) : (
              <button onClick={() => void abrirAgregar()} disabled={cargando} style={{ ...btnGhost, alignSelf: 'flex-start', opacity: cargando ? 0.7 : 1 }}>{cargando ? 'Buscando tus cuentas…' : 'Agregar o quitar cuentas publicitarias'}</button>
            )}
            {(errExtra || df.mkError) && <div style={{ color: 'var(--df-danger-dark)', fontSize: 12.5 }}>{errExtra || df.mkError}</div>}
          </div>
        )}
        {conectada && <AnunciosProductos productos={df.products.filter((p) => (p.tipo || 'producto') === 'producto').map((p) => ({ id: String(p.id), nombre: p.nombre }))} />}
        {conectada ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={() => void df.cambiarCuentaAds()} disabled={df.mkLoading} style={btnGhost}>Cambiar de cuenta de Facebook</button>
            <button onClick={df.desconectarAds} style={btnGhostRed}>Desconectar</button>
          </div>
        ) : !ops && (
          <button onClick={df.conectarAds} disabled={df.mkLoading} style={{ ...btnFacebook, opacity: df.mkLoading ? 0.7 : 1, alignSelf: 'flex-start' }}>
            {df.mkLoading ? 'Conectando…' : 'Conectar con Facebook'}
          </button>
        )}
      </div>
    </IntegracionFila>
  );
}

/** Extensión para traer productos de LucidSales (Lucid Bot) a la tienda con fotos, combos y mensajes. */
function ImportarLucidCard() {
  const [abierta, setAbierta] = useState(false);
  return (
    <IntegracionFila
      logo={<LogoInteg fondo="linear-gradient(135deg,#7C3AED,#2563EB)">⇪</LogoInteg>}
      nombre="Importar productos (LucidSales)"
      desc="Extensión para Chrome, Chromium y Firefox: lee todos tus productos de Lucid Bot, eliges cuáles y llegan con fotos, videos, combos, variantes, reglas y mensaje inicial."
      estado="off"
      estadoTexto="Extensión"
      boton="Ver cómo"
      botonPrimario={false}
      abierta={abierta}
      onToggle={() => setAbierta((v) => !v)}
    >
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Video tutorial (1 minuto)</div>
        <video
          src="/videos/tutorial-importar-lucidsales.mp4"
          poster="/videos/tutorial-importar-lucidsales.jpg"
          controls
          preload="none"
          playsInline
          style={{ width: '100%', maxWidth: 720, borderRadius: 12, display: 'block', background: '#050713' }}
        />
      </div>
      <ExtensionDescarga
        titulo="Extensión DealFlow · Importar productos"
        desc={<>Un botón <b>Importar a DealFlow</b> en <code>panel.lucidsales.co</code> que te muestra todos tus productos para elegir cuáles traer.</>}
        zip="/descargas/dealflow-importar-productos.zip"
        pasos={[
          <>Descarga el archivo y <b>descomprímelo</b> (si ya tenías una versión anterior, bórrala de <code>chrome://extensions</code> primero) (te queda la carpeta <code>dealflow-importar-productos</code>).</>,
          <><b>Chrome / Chromium / Edge / Brave:</b> abre <code>chrome://extensions</code>, enciende <b>Modo de desarrollador</b> y dale <b>Cargar descomprimida</b> → elige esa carpeta.</>,
          <><b>Firefox:</b> abre <code>about:debugging#/runtime/this-firefox</code> → <b>Cargar complemento temporal…</b> → elige el archivo <code>manifest.json</code> de la carpeta (Firefox lo quita al cerrarse; repítelo cuando lo necesites).</>,
          <>Genera abajo un <b>código de conexión</b>, haz clic en el ícono de la extensión, pégalo y dale <b>Guardar y probar</b>.</>,
          <>Entra a LucidSales y toca <b>Importar a DealFlow</b> (abajo a la derecha). Marca los productos que quieres (los que ya trajiste salen como <b>Ya importado</b>) y dale <b>Importar</b>. Cada uno llega con su precio, combos, variantes, fotos, videos, testimonios, reglas, preguntas y mensaje inicial; revísalo antes de vender.</>,
        ]}
      />
    </IntegracionFila>
  );
}

/** Tarjeta de canales de Meta: Messenger + Instagram DM (conexión en un clic). */
function MetaCanalesCard({ df }: { df: DealFlowState }) {
  const e = df.metaEstado;
  const on = e.messenger || e.instagram;
  const [abierta, setAbierta] = useState(false);
  const candidatas = e.candidatas || [];
  const detalle = e.detalle || [];
  // Páginas marcadas para conectar: de entrada, las que ya estaban conectadas.
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const firma = candidatas.map((c) => c.pageId + (c.conectada ? '1' : '0')).join(',');
  useEffect(() => { setMarcadas(candidatas.filter((c) => c.conectada).map((c) => c.pageId)); if (candidatas.length) setAbierta(true); }, [firma]); // eslint-disable-line react-hooks/exhaustive-deps
  const alternar = (id: string) => setMarcadas((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  return (
    <IntegracionFila
      logo={<LogoInteg><span style={{ display: 'flex', alignItems: 'center', gap: 2 }}><LogoMarca marca="messenger" size={18} /><LogoMarca marca="instagram" size={18} /></span></LogoInteg>}
      nombre="Messenger e Instagram"
      desc={on ? `✓ ${e.paginas.join(', ')} · Messenger${e.instagram ? ' + Instagram' : ''}` : 'Responde los mensajes directos de Facebook e Instagram desde el mismo Inbox, con tu asistente.'}
      estado={on ? 'on' : 'off'}
      abierta={abierta}
      onToggle={() => setAbierta((v) => !v)}
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button onClick={df.conectarMeta} disabled={df.metaLoading} style={{ ...btnFacebook, opacity: df.metaLoading ? 0.7 : 1 }}>{df.metaLoading ? 'Conectando…' : on ? 'Reconectar' : 'Conectar con Facebook'}</button>
        {on && <button onClick={() => void df.cambiarCuentaMeta()} disabled={df.metaLoading} style={btnGhost}>Cambiar de cuenta de Facebook</button>}
        {on && <button onClick={df.desconectarMeta} style={btnGhostRed}>Desconectar</button>}
      </div>
      {df.metaMsg && <div style={{ fontSize: 12.5, marginTop: 8, color: df.metaMsg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}>{df.metaMsg}</div>}
      {/* Tu cuenta de Facebook tiene varias páginas: marca cuáles atiende ESTA tienda. */}
      {candidatas.length > 0 && (
        <div style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Elige las páginas de esta tienda</div>
          <div style={{ fontSize: 12, color: 'var(--df-text-muted)', lineHeight: 1.5 }}>Solo las que marques quedan conectadas: sus mensajes de Messenger e Instagram llegan a este Inbox. Las demás no se tocan.</div>
          {candidatas.map((c) => (
            <label key={c.pageId} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: 'pointer', lineHeight: 1.4 }}>
              <input type="checkbox" checked={marcadas.includes(c.pageId)} onChange={() => alternar(c.pageId)} style={{ marginTop: 2 }} />
              <span>
                <b>{c.nombre}</b>{c.conIg ? ' · con Instagram' : ''}{c.conectada ? ' · ya conectada aquí' : ''}
                {c.enOtraTienda && <span style={{ display: 'block', fontSize: 11.5, color: 'var(--df-warning)' }}>Ya está conectada en otra tienda de DealFlow. Si la marcas, se pasa a esta y deja de atender en la otra.</span>}
              </span>
            </label>
          ))}
          <div>
            <button onClick={() => void df.elegirPaginasMeta(marcadas)} disabled={df.metaLoading || !marcadas.length} style={{ ...btnPrimary, opacity: df.metaLoading || !marcadas.length ? 0.6 : 1 }}>{df.metaLoading ? 'Conectando…' : `Conectar ${marcadas.length || ''} página(s)`}</button>
          </div>
        </div>
      )}
      {on && !candidatas.length && detalle.length > 0 && (
        <div style={{ border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-strong)' }}>Páginas conectadas ({detalle.length})</div>
          {detalle.map((p) => (
            <div key={p.pageId} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, flexWrap: 'wrap' }}>
              <LogoMarca marca="messenger" size={15} />
              <span style={{ fontWeight: 600 }}>{p.nombre}</span>
              {p.conIg && <LogoMarca marca="instagram" size={14} />}
              <button onClick={async () => { if (await confirmar({ titulo: `Quitar ${p.nombre}`, mensaje: 'Sus mensajes nuevos dejan de llegar a este Inbox. Los chats que ya tienes se quedan.', aceptar: 'Quitar', peligro: true })) void df.quitarPaginaMeta(p.pageId); }} style={{ marginLeft: 'auto', background: 'none', border: 'none', padding: 0, color: 'var(--df-danger)', fontFamily: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Quitar</button>
            </div>
          ))}
          <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Para agregar o cambiar páginas de la misma cuenta de Facebook, dale <b>Reconectar</b> y marca las que quieras.</div>
        </div>
      )}
      {on && <DiagnosticoMessenger />}
    </IntegracionFila>
  );
}

const lbl: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 11.5, fontWeight: 600, marginBottom: 4 };
const btnPrimary: React.CSSProperties = { background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const btnFacebook: React.CSSProperties = { background: '#1877F2', color: '#fff', border: 'none', borderRadius: 8, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const btnGhost: React.CSSProperties = { background: 'var(--df-surface)', color: 'var(--df-text-body)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer', alignSelf: 'flex-start' };
const btnGhostRed: React.CSSProperties = { background: 'var(--df-surface)', color: 'var(--df-danger-dark)', border: '1px solid var(--df-danger-border)', borderRadius: 8, padding: '9px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer', alignSelf: 'flex-start' };

/** Interruptor: SKY (el asistente de soporte del panel) también usa la clave DeepSeek de la tienda. */
function SkyClavePropia() {
  const [activo, setActivo] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { void apiSkyClavePropia().then((r) => setActivo(r.data?.activo ?? false)); }, []);
  if (activo === null) return null;
  const cambiar = async (v: boolean) => {
    setActivo(v); setMsg('');
    const r = await apiGuardarSkyClavePropia(v);
    if (r.data) setMsg(v ? '✓ SKY ahora usa tu clave de DeepSeek.' : '✓ SKY vuelve a usar la clave de DealFlow.');
    else { setActivo(!v); setMsg(r.error || 'No se pudo guardar.'); }
  };
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 4, padding: '11px 12px', borderRadius: 10, border: '1px solid var(--df-border)', background: 'var(--df-bg)' }}>
      <img src="/sky.webp" alt="" width={34} height={34} style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--df-text)', cursor: 'pointer' }}>
          <input type="checkbox" checked={activo} onChange={(e) => void cambiar(e.target.checked)} />
          Usar mi clave de DeepSeek también para SKY
        </label>
        <div style={{ fontSize: 12, color: 'var(--df-text-muted)', marginTop: 3, lineHeight: 1.5 }}>
          SKY es el asistente de soporte del panel. Si lo activas, las preguntas que tu equipo le haga se cobran a tu cuenta de DeepSeek. Apagado, las paga DealFlow.
        </div>
        {msg && <div style={{ fontSize: 12, marginTop: 5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}>{msg}</div>}
      </div>
    </div>
  );
}

/** Interruptor: SKY corre con el Claude de la tienda (encendido por defecto) y usa sus herramientas. */
function SkyConClaude() {
  const [activo, setActivo] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { void apiSkyClavePropia().then((r) => setActivo(r.data?.claude ?? true)); }, []);
  if (activo === null) return null;
  const cambiar = async (v: boolean) => {
    setActivo(v); setMsg('');
    const r = await apiGuardarSkyClaude(v);
    if (r.data) setMsg(v ? '✓ SKY ahora trabaja con tu Claude.' : '✓ SKY vuelve a su IA normal (la paga DealFlow).');
    else { setActivo(!v); setMsg(r.error || 'No se pudo guardar.'); }
  };
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 4, padding: '11px 12px', borderRadius: 10, border: '1px solid var(--df-border)', background: 'var(--df-bg)' }}>
      <img src="/sky.webp" alt="" width={34} height={34} style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, color: 'var(--df-text)', cursor: 'pointer' }}>
          <input type="checkbox" checked={activo} onChange={(e) => void cambiar(e.target.checked)} />
          SKY trabaja con mi Claude
        </label>
        <div style={{ fontSize: 12, color: 'var(--df-text-muted)', marginTop: 3, lineHeight: 1.5 }}>
          SKY, el asistente del panel, responde con tu Claude y puede consultar y hacer cambios en tu tienda (pedidos, chats, ventas, productos), con las mismas herramientas del conector de Claude. Lo que le pregunte tu equipo se cobra a tu cuenta de Claude.
        </div>
        {msg && <div style={{ fontSize: 12, marginTop: 5, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}>{msg}</div>}
      </div>
    </div>
  );
}

export function Integraciones({ df }: { df: DealFlowState }) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [predeterminada, setPredeterminada] = useState(false);

  // Al entrar cargamos el estado de la cuenta publicitaria (para la tarjeta de Meta Ads).
  const cargarAds = useRef(df.reloadCampanas);
  cargarAds.current = df.reloadCampanas;
  useEffect(() => { void cargarAds.current(); }, []);

  function abrir(id: string) {
    setAbierta(abierta === id ? null : id);
    setForm({});
    // Quien conecta Claude por primera vez lo quiere como agente: la casilla sale marcada.
    setPredeterminada(id === 'claude' && !df.integracionesCfg.claude);
  }

  return (
    <section data-screen-label="Integraciones">
      <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 4px' }}>Integraciones</h1>
      <p style={{ color: 'var(--df-text-muted)', fontSize: 14, margin: '0 0 8px' }}>
        Conecta DealFlow con las herramientas que ya usas. Cada tienda pone sus propias claves y paga solo lo que consume.
      </p>
      {/* Qué hace cada IA, en etiquetas cortas (el detalle sale al pasar el mouse). */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '0 0 18px' }}>
        <EtiquetaIA marca="deepseek" nombre="DeepSeek" texto="Escribe las respuestas · la más económica" detalle="Escribe los textos de tu asistente. Es la IA más económica." />
        <EtiquetaIA marca="openai" nombre="OpenAI" texto="Oye notas de voz y ve fotos" detalle="Transcribe las notas de voz y entiende las imágenes de tus clientes. Con DeepSeek y OpenAI tu asistente lee, oye y ve." />
        <EtiquetaIA marca="claude" nombre="Claude" texto="Escribe y ve fotos · tú eliges el modelo" detalle="Otra opción para escribir las respuestas: registra los pedidos con datos ordenados y ve las imágenes por sí mismo. Para las notas de voz sigue haciendo falta OpenAI." />
      </div>
      {/* Usar DealFlow desde Claude (conector MCP): solo el dueño o quien entra como equipo. */}
      {(df.esDueno || df.impersonando) && (
        <details style={{ marginBottom: 22 }}>
          <summary style={{ cursor: 'pointer', listStyle: 'none', display: 'flex', alignItems: 'center', gap: 10, background: 'linear-gradient(135deg, color-mix(in srgb, #D97757 12%, var(--df-surface)), var(--df-surface))', border: '1px solid color-mix(in srgb, #D97757 35%, var(--df-border))', borderRadius: 14, padding: '12px 16px' }}>
            <span style={{ width: 32, height: 32, borderRadius: 9, background: '#D97757', color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icono nombre="ia" tam={18} /></span>
            <span style={{ flex: 1 }}><b style={{ fontSize: 14.5 }}>Nuevo y gratis: usa DealFlow desde Claude</b><br /><span style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Pregúntale por tus ventas y pídele que despache, responda chats o cree landings.</span></span>
            <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--df-brand-dark, var(--df-brand))' }}>Conectar →</span>
          </summary>
          <div style={{ marginTop: 12 }}><ConectorClaude /></div>
        </details>
      )}
      {df.integracionMsg && (
        <div style={{ background: df.integracionMsg.startsWith('✓') ? 'var(--df-brand-subtle-2)' : 'var(--df-danger-subtle)', border: '1px solid ' + (df.integracionMsg.startsWith('✓') ? 'var(--df-brand-border)' : 'var(--df-danger-border)'), color: df.integracionMsg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)', borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 14 }}>
          {df.integracionMsg}
        </div>
      )}

      {GRUPOS.filter((g) => !(df.esRestaurante && g.id === 'envios')).map((g) => { // el restaurante no despacha con transportadoras
        const items = df.integrations.filter((i) => (i.grupo || 'canales') === g.id);
        const extras = g.id === 'envios' ? 5 : g.id === 'canales' || g.id === 'publicidad' ? 1 : 0;
        if (!items.length && !extras) return null;
        return (
          <div key={g.id} style={{ marginBottom: 26 }}>
            <div style={{ marginBottom: 10 }}>
              <h2 style={{ fontSize: 15, fontWeight: 800, margin: 0, letterSpacing: '-0.01em' }}>{g.titulo}</h2>
              <p style={{ color: 'var(--df-text-faint)', fontSize: 12.5, margin: '2px 0 0' }}>{g.sub}</p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {g.id === 'envios' && <EffiApiCard df={df} />}
              {g.id === 'envios' && <DropiApiCard df={df} />}
              {g.id === 'envios' && <EnviosDFCard irBilletera={() => df.go('billetera')} />}
              {g.id === 'envios' && <SkydropxCard />}
              {g.id === 'envios' && <ShopifyCard df={df} />}
              {g.id === 'envios' && <ImportarLucidCard />}
              {g.id === 'canales' && <MetaCanalesCard df={df} />}
              {g.id === 'publicidad' && <MetaAdsCard df={df} />}
              {g.id === 'publicidad' && <CapiCard />}
              {items.map((i) => {
                if (i.especial === 'meta-ads') return null; // se muestra en Publicidad
                const abiertaEsta = abierta === i.id;
                const configurada = !!df.integracionesCfg[i.id];
                const conectado = i.id === 'wa' ? df.waConnected : configurada;
                const esAgente = i.esIA && df.iaPredeterminada === i.id;
                return (
                  <IntegracionFila
                    key={i.id}
                    logo={MARCA_INTEG[i.id] ? <LogoInteg><LogoMarca marca={MARCA_INTEG[i.id]} size={26} /></LogoInteg> : <div style={{ ...i.logoStyle, width: 44, height: 44, borderRadius: 11, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i.logoText}</div>}
                    nombre={i.nombre}
                    desc={i.desc}
                    extra={esAgente ? <span title="Este es el agente que responde tus chats" style={{ fontSize: 11, fontWeight: 800, color: 'var(--df-brand-dark)', background: 'var(--df-brand-subtle)', borderRadius: 6, padding: '2px 7px' }}><IcoTexto n="bot" />Agente</span> : undefined}
                    estado={conectado ? 'on' : 'off'}
                    abierta={abiertaEsta}
                    onToggle={() => abrir(i.id)}
                    accion={i.campos ? undefined : { texto: i.id === 'wa' ? 'Ir a WhatsApp →' : conectado ? 'Configurar' : 'Conectar', onClick: () => i.action() }}
                  >
                    {i.campos ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 560 }}>
                        {configurada && (
                          <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>
                            Guardado: {Object.entries(df.integracionesCfg[i.id]).map(([k, v]) => `${k} ${v}`).join(' · ')}
                          </div>
                        )}
                        {i.campos.map((c) => (
                          <div key={c.key}>
                            <div style={lbl}>{c.label}</div>
                            <input
                              className="df-input"
                              type={c.secreto ? 'password' : 'text'}
                              value={form[c.key] || ''}
                              onChange={(e) => setForm((f) => ({ ...f, [c.key]: e.target.value }))}
                              placeholder={c.placeholder || ''}
                              style={inputStyle}
                            />
                          </div>
                        ))}
                        {i.id === 'claude' && df.claudeIA.modelos.length > 0 && (() => {
                          const elegido = form.modelo || df.claudeIA.modelo || df.claudeIA.modelos[0].id;
                          const m = df.claudeIA.modelos.find((x) => x.id === elegido) || df.claudeIA.modelos[0];
                          return (
                            <div>
                              <div style={lbl}>Modelo</div>
                              <Dropdown
                                value={m.id}
                                onChange={(v) => setForm((f) => ({ ...f, modelo: v }))}
                                options={df.claudeIA.modelos.map((x) => ({ value: x.id, label: x.nombre }))}
                                ariaLabel="Modelo de Claude"
                              />
                              <div style={{ fontSize: 12, color: 'var(--df-text-muted)', marginTop: 5, lineHeight: 1.5 }}>
                                {m.nota} Precio de Anthropic: US${m.entrada.toLocaleString('es-CO', { minimumFractionDigits: 2 })} por millón de tokens de entrada y US${m.salida.toLocaleString('es-CO', { minimumFractionDigits: 2 })} de salida.
                              </div>
                              {configurada && <div style={{ fontSize: 12, color: 'var(--df-text-faint)', marginTop: 3 }}>Para cambiar solo el modelo, elígelo y dale Guardar: no hace falta volver a pegar la clave.</div>}
                            </div>
                          );
                        })()}
                        {i.esIA && (
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--df-text-body)', cursor: 'pointer' }}>
                            <input type="checkbox" checked={predeterminada} onChange={(e) => setPredeterminada(e.target.checked)} />
                            Usar como agente predeterminado (responde los chats)
                          </label>
                        )}
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button onClick={() => { df.guardarIntegracion(i.id, form, predeterminada); setAbierta(null); }} style={btnPrimary}>Guardar</button>
                          {i.esIA && configurada && !esAgente && (
                            <button onClick={() => df.elegirIaPredeterminada(i.id)} style={{ background: 'var(--df-surface)', color: 'var(--df-brand-dark)', border: '1px solid var(--df-brand-border)', borderRadius: 8, padding: '8px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer' }}>Hacer agente</button>
                          )}
                          {configurada && (
                            <button onClick={() => { df.eliminarIntegracion(i.id); setAbierta(null); }} style={btnGhostRed}>Desconectar</button>
                          )}
                        </div>
                        {i.id === 'deepseek' && configurada && <SkyClavePropia />}
                        {i.id === 'claude' && configurada && <SkyConClaude />}
                      </div>
                    ) : undefined}
                  </IntegracionFila>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Etiqueta corta con el logo de la IA y lo que hace. */
function EtiquetaIA({ marca, nombre, texto, detalle }: { marca: Marca; nombre: string; texto: string; detalle: string }) {
  return (
    <span title={detalle} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '5px 12px 5px 6px', borderRadius: 999, border: '1px solid var(--df-border)', background: 'var(--df-surface)', fontSize: 12.5, lineHeight: 1.35, color: 'var(--df-text-secondary)', maxWidth: '100%', boxSizing: 'border-box', cursor: 'help' }}>
      <span style={{ width: 24, height: 24, borderRadius: '50%', background: '#fff', border: '1px solid var(--df-border)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><LogoMarca marca={marca} size={15} /></span>
      <b style={{ color: 'var(--df-text-strong)' }}>{nombre}</b>
      <span>{texto}</span>
    </span>
  );
}
