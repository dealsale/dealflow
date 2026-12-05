import { useState } from 'react';
import { IcoTexto } from '../../components/Icono';
import { PlantillasPropiasEncendidas } from '../../components/PlantillasPropiasEncendidas';
import { ConsumoIA } from '../../components/ConsumoIA';
import type { DealFlowState } from '../../hooks/useDealFlowState';
import { fmt } from '../../lib/format';
import { Dropdown } from '../../components/Dropdown';
import { BibliotecaLandingsAdmin } from '../../components/BibliotecaLandings';

/** Panel del superadmin: todas las tiendas, la biblioteca de landings y el alta de asistentes. */
export function Superadmin({ df }: { df: DealFlowState }) {
  const [tab, setTab] = useState<'tiendas' | 'biblioteca-landings' | 'onboarding'>('tiendas');
  const TABS: { id: typeof tab; label: string }[] = [
    { id: 'tiendas', label: 'Todas las tiendas' },
    { id: 'biblioteca-landings', label: 'Biblioteca de landings' },
    { id: 'onboarding', label: 'Onboarding de asistente' },
  ];
  return (
    <section data-screen-label="Todas las tiendas">
      <div style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>Todas las tiendas</h1>
        <p style={{ color: 'var(--df-text-muted)', fontSize: 14, margin: '4px 0 0' }}>Gestiona todas las tiendas, la biblioteca de landings y el alta de asistentes.</p>
      </div>
      <div style={{ display: 'inline-flex', border: '1px solid var(--df-border)', borderRadius: 9, overflow: 'hidden', marginBottom: 18, flexWrap: 'wrap' }}>
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            style={{ background: tab === t.id ? '#0F172A' : 'var(--df-surface)', color: tab === t.id ? '#fff' : 'var(--df-text-body)', border: 'none', padding: '8px 16px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'tiendas' && <Tiendas df={df} />}
      {tab === 'biblioteca-landings' && <BibliotecaLandingsAdmin df={df} />}
      {tab === 'onboarding' && <OnboardingAsistente df={df} />}
    </section>
  );
}

/** Alta de un cliente: configura el asistente (nombre, tono, instrucciones, reglas) y crea sus productos. */
function OnboardingAsistente({ df }: { df: DealFlowState }) {
  const [tienda, setTienda] = useState('');
  const [nombre, setNombre] = useState('');
  const [trato, setTrato] = useState<'tu' | 'usted'>('usted');
  const [emojis, setEmojis] = useState(true);
  const [largo, setLargo] = useState<'corto' | 'detallado'>('corto');
  const [instrucciones, setInstrucciones] = useState('');
  const [reglasTxt, setReglasTxt] = useState('');
  const [productosTxt, setProductosTxt] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const aplicar = () => {
    if (!tienda) { setMsg('Elige una tienda primero.'); return; }
    setBusy(true); setMsg('Aplicando…');
    const reglas = reglasTxt.split('\n').map((r) => r.trim()).filter(Boolean);
    const productos = productosTxt.split('\n').map((p) => p.trim()).filter(Boolean);
    void df.onboardingAsistente(tienda, { nombre: nombre.trim(), estilo: { trato, emojis, largo }, instrucciones, reglas, productos }).then((r) => {
      setBusy(false);
      if (r.error || !r.data) { setMsg(r.error || 'No se pudo aplicar.'); return; }
      setMsg(`✓ Asistente configurado. ${r.data.productosCreados} producto(s) creado(s).`);
    });
  };

  const lblO: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600, marginBottom: 5 };
  const ta: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 12px', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.5, resize: 'vertical' };
  const seg = (val: string, on: boolean, onClick: () => void) => (
    <button onClick={onClick} style={{ background: on ? 'var(--df-brand)' : 'var(--df-surface)', color: on ? '#fff' : 'var(--df-text-body)', border: 'none', padding: '8px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>{val}</button>
  );

  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: 20, maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ color: 'var(--df-text-muted)', fontSize: 13 }}>Da de alta un cliente desde su cuestionario: elige la tienda, pega la configuración y aplícala. Los productos se crean por nombre (sin duplicar los que ya existan). No borra lo que dejes vacío.</div>
      <div style={{ maxWidth: 380 }}>
        <div style={lblO}>Tienda</div>
        <Dropdown value={tienda} onChange={setTienda} placeholder="Elige la tienda…"
          options={[{ value: '', label: 'Elige la tienda…' }, ...df.superStores.map((s) => ({ value: s.id, label: `${s.tienda} · ${s.correo}` }))]} />
      </div>
      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, maxWidth: 560 }}>
        <div>
          <div style={lblO}>Nombre del asistente</div>
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej: Alexander" style={{ ...ta, resize: 'none' }} />
        </div>
        <div>
          <div style={lblO}>Tono</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', border: '1px solid var(--df-border)', borderRadius: 8, overflow: 'hidden' }}>{seg('Tú', trato === 'tu', () => setTrato('tu'))}{seg('Usted', trato === 'usted', () => setTrato('usted'))}</div>
            <div style={{ display: 'inline-flex', border: '1px solid var(--df-border)', borderRadius: 8, overflow: 'hidden' }}>{seg('Emojis', emojis, () => setEmojis(true))}{seg('Sin', !emojis, () => setEmojis(false))}</div>
            <div style={{ display: 'inline-flex', border: '1px solid var(--df-border)', borderRadius: 8, overflow: 'hidden' }}>{seg('Cortas', largo === 'corto', () => setLargo('corto'))}{seg('Detalladas', largo === 'detallado', () => setLargo('detallado'))}</div>
          </div>
        </div>
      </div>
      <div>
        <div style={lblO}>Instrucciones (cómo debe vender)</div>
        <textarea value={instrucciones} onChange={(e) => setInstrucciones(e.target.value)} rows={8} style={ta} placeholder="Pega aquí las instrucciones del asistente…" />
      </div>
      <div>
        <div style={lblO}>Reglas (una por línea)</div>
        <textarea value={reglasTxt} onChange={(e) => setReglasTxt(e.target.value)} rows={6} style={ta} placeholder="Una regla por línea…" />
      </div>
      <div>
        <div style={lblO}>Productos (uno por línea, solo el nombre)</div>
        <textarea value={productosTxt} onChange={(e) => setProductosTxt(e.target.value)} rows={6} style={ta} placeholder="Un producto por línea…" />
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button onClick={aplicar} disabled={busy} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '11px 20px', fontFamily: 'inherit', fontWeight: 700, fontSize: 14, cursor: 'pointer', opacity: busy ? 0.7 : 1 }}>Aplicar configuración</button>
        {msg && <span style={{ fontSize: 13, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : msg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{msg}</span>}
      </div>
    </div>
  );
}

function Tiendas({ df }: { df: DealFlowState }) {
  const visibles = df.superStores.filter((s) => !s.oculta).length;
  const ocultas = df.superStores.length - visibles;
  return (
    <>
      <ConsumoIA />
      <PlantillasPropiasEncendidas />
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 16px' }}>
          <div style={{ color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600 }}>Total</div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{df.superStores.length}</div>
        </div>
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 16px' }}>
          <div style={{ color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600 }}>Visibles para el admin</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--df-brand-dark)' }}>{visibles}</div>
        </div>
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 16px' }}>
          <div style={{ color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600 }}>Fantasma (ocultas)</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--df-purple)' }}>{ocultas}</div>
        </div>
      </div>
      {df.superStores.length === 0 ? (
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: '40px 24px', textAlign: 'center', color: 'var(--df-text-muted)', fontSize: 14 }}>No hay tiendas todavía.</div>
      ) : (
        <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 2px rgba(15,23,42,.04)', minWidth: 720 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 130px 120px 160px', gap: 14, padding: '11px 18px', borderBottom: '1px solid var(--df-border)', color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
            <span>Tienda</span><span>Plan</span><span>Ventas del mes</span><span>Estado</span><span>Visibilidad</span>
          </div>
          {df.superStores.map((s) => (
            <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 130px 120px 160px', gap: 14, alignItems: 'center', padding: '13px 18px', borderBottom: '1px solid var(--df-border)', background: s.oculta ? 'var(--df-purple-subtle)' : 'var(--df-surface)' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.tienda}</div>
                <div style={{ color: 'var(--df-text-faint)', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.correo}</div>
              </div>
              <span style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>Plan {s.plan}</span>
              <span style={{ fontWeight: 700, fontSize: 14 }}>{s.ventas > 0 ? fmt(s.ventas) : '—'}</span>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: s.activa ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)', background: s.activa ? 'var(--df-brand-subtle)' : 'var(--df-danger-subtle-2)', borderRadius: 6, padding: '3px 9px', justifySelf: 'start' }}>{s.activa ? 'Activa' : 'Inactiva'}</span>
              <button onClick={() => df.toggleHideStore(s.id, s.oculta)}
                style={{ border: '1px solid ' + (s.oculta ? 'var(--df-purple)' : 'var(--df-border)'), background: s.oculta ? 'var(--df-purple)' : 'var(--df-surface)', color: s.oculta ? '#fff' : 'var(--df-text-body)', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {s.oculta ? <><IcoTexto n="oculto" tam={12} />Oculta · Mostrar</> : 'Ocultar del admin'}
              </button>
            </div>
          ))}
        </div>
        </div>
      )}
    </>
  );
}
