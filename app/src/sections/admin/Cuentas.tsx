import { useEffect, useState } from 'react';
import { Icono, IcoTexto, Punto } from '../../components/Icono';
import type { DealFlowState } from '../../hooks/useDealFlowState';
import { fmt } from '../../lib/format';
import { Dropdown } from '../../components/Dropdown';
import { confirmar } from '../../components/dialogs';
import { apiAdminTiendaOnline, apiAdminAjustarTiendaOnline, type MembresiaTienda, apiAdminSoporte, apiAdminGuardarSoporte, apiAdminProbarSoporte, type CfgSoporteAdmin, apiAdminPagos, apiAdminGuardarPagos, type CfgPagosAdmin, apiAdminAuditoriaRemitentes, type AuditoriaRemitentes } from '../../lib/api';
import { apiSeguridad, type PuntoSeguridad, type AccesoEquipo, apiAdminCorreo, apiAdminCorreoPrueba, type EstadoCorreo } from '../../lib/api';
import { apiCifrado, apiPapelera, apiPapeleraRestaurar, apiRespaldoEliminar, apiPapeleraEliminar, type EspacioDisco, apiRespaldoAhora, type TiendaPapelera, type Respaldo } from '../../lib/api';
import { apiAjustarMensualidad, apiPlanAjustes, type AjustePlan, apiRecordarVencimiento } from '../../lib/api';

/** Planes de un tipo de negocio (la tienda online y el restaurante tienen planes distintos). */
const planesDe = (df: DealFlowState, tipo: string) => df.plans.filter((p) => ((p as { tipo?: string }).tipo || 'ecommerce') === (tipo === 'restaurante' ? 'restaurante' : 'ecommerce')).map((p) => p.nombre);

const labelStyle: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600, marginBottom: 5 };
const inputStyle: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 12px', fontFamily: 'inherit', fontSize: 13 };
const linkBtn = (color: string): React.CSSProperties => ({ background: 'transparent', border: 'none', color, fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer', padding: '4px 6px' });

export function Cuentas({ df }: { df: DealFlowState }) {
  // Ajustes de créditos y días de renta: acciones puntuales dentro de Editar
  // (no son parte del formulario nombre/correo/plan que guarda "Guardar cambios").
  const [creditosDelta, setCreditosDelta] = useState('');
  const [ajusteMsg, setAjusteMsg] = useState('');
  useEffect(() => {
    setCreditosDelta('');
    setAjusteMsg('');
  }, [df.editStoreId]);

  return (
    <section data-screen-label="Admin Cuentas">
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>Cuentas</h1>
          <p style={{ color: 'var(--df-text-muted)', fontSize: 14, margin: '4px 0 0' }}>Crea tiendas, edítalas, entra a dar soporte o desactívalas.</p>
        </div>
        <div style={{ flex: 1 }} />
        <button
          onClick={df.toggleNewAccount}
          className="df-btn-primary"
          style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 18px', fontFamily: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}
        >
          + Nueva cuenta
        </button>
      </div>

      {df.newAccountOpen && (
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(15,23,42,.04)', marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 14 }}>Nueva cuenta de tienda</div>
          <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <div>
              <div style={labelStyle}>Nombre de la tienda</div>
              <input className="df-input" value={df.accForm.nombre} onChange={(e) => df.setAccForm({ nombre: e.target.value })} placeholder="Ej: Moda Urbana MDE" style={inputStyle} />
            </div>
            <div>
              <div style={labelStyle}>Correo (con este entra)</div>
              <input className="df-input" value={df.accForm.correo} onChange={(e) => df.setAccForm({ correo: e.target.value })} placeholder="hola@modaurbana.co" style={inputStyle} />
            </div>
          </div>
          <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
            <div>
              <div style={labelStyle}>Contraseña</div>
              <input className="df-input" type="password" value={df.accForm.password} onChange={(e) => df.setAccForm({ password: e.target.value })} placeholder="Mínimo 8 caracteres" style={inputStyle} />
            </div>
            <div>
              <div style={labelStyle}>Plan</div>
              <Dropdown value={planesDe(df, df.accForm.tipo).includes(df.accForm.plan) ? df.accForm.plan : planesDe(df, df.accForm.tipo)[0] || ''} onChange={(v) => df.setAccForm({ plan: v })} options={planesDe(df, df.accForm.tipo).map((p) => ({ value: p, label: p }))} />
            </div>
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={labelStyle}>Tipo de negocio (no se puede cambiar después)</div>
            <Dropdown value={df.accForm.tipo} onChange={(v) => df.setAccForm({ tipo: v, plan: planesDe(df, v)[0] || '' })} options={[{ value: 'ecommerce', label: 'Tienda online' }, { value: 'restaurante', label: 'Restaurante' }]} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button onClick={df.crearCuenta} disabled={df.accSaving} className="df-btn-primary" style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 18px', fontFamily: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer', opacity: df.accSaving ? 0.7 : 1 }}>
              {df.accSaving ? 'Creando…' : 'Crear cuenta'}
            </button>
            <button onClick={df.toggleNewAccount} style={{ background: 'var(--df-surface)', color: 'var(--df-text-muted)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
            {df.accError && <span style={{ color: 'var(--df-danger)', fontSize: 13 }}>{df.accError}</span>}
          </div>
        </div>
      )}

      {df.accCreated && (
        <div style={{ background: 'var(--df-brand-subtle-2)', border: '1px solid var(--df-brand-border)', color: 'var(--df-brand-dark)', borderRadius: 10, padding: '11px 14px', fontSize: 13, fontWeight: 600, marginBottom: 14 }}>✓ {df.accCreated}</div>
      )}

      {df.accounts.length > 0 && <RecordarVencimiento df={df} />}

      {/* El detalle y la edición de cada tienda se despliegan INLINE debajo de su fila. */}

      {df.accounts.length === 0 ? (
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: '40px 24px', textAlign: 'center', color: 'var(--df-text-muted)', fontSize: 14, boxShadow: '0 1px 2px rgba(15,23,42,.04)' }}>
          Aún no hay tiendas. Crea la primera con «+ Nueva cuenta».
        </div>
      ) : (
        <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
        <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 2px rgba(15,23,42,.04)', minWidth: 620 }}>
          {df.accounts.map((a) => {
            const id = String(a.id);
            const armed = df.armedDeleteStoreId === id;
            const editando = df.editStoreId === id;
            return (
              <div key={a.id} style={{ borderBottom: '1px solid var(--df-border)' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 0.9fr 90px auto 44px', gap: 14, alignItems: 'center', padding: '12px 18px', background: editando ? 'var(--df-purple-subtle)' : 'transparent' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.tienda}</span>
                    {a.oculta && <span title="Oculta para el admin normal; solo tú (superadmin) la ves" style={{ flexShrink: 0, fontSize: 10, fontWeight: 800, color: 'var(--df-purple)', background: 'var(--df-purple-subtle)', borderRadius: 6, padding: '1px 7px', letterSpacing: '.02em' }}><IcoTexto n="oculto" tam={11} />Oculta</span>}
                  </div>
                  <div style={{ color: 'var(--df-text-faint)', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {a.correo} · Plan {a.plan}
                    <span style={{ color: 'var(--df-purple)', fontWeight: 700 }}> · <IcoTexto n="paleta" tam={12} />{(a.creditos ?? 0).toLocaleString('es-CO')} créditos</span>
                  </div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: a.facturacionColor, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.facturacionFecha}</div>
                  {a.facturacionDias && <div style={{ fontSize: 11.5, color: a.facturacionColor, marginTop: 1 }}>{a.facturacionDias}</div>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                  <span style={a.estadoStyle}>{a.estadoLabel}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <button onClick={() => df.abrirDetalleStore(id)} style={linkBtn('var(--df-text-body)')}>Detalle</button>
                  <button onClick={() => (editando ? df.cerrarPanelStore() : df.abrirEditarStore(id))} style={linkBtn(editando ? 'var(--df-purple)' : 'var(--df-text-body)')}>{editando ? 'Cerrar' : 'Editar'}</button>
                  <button onClick={() => df.entrarATienda(id)} style={linkBtn('var(--df-indigo)')}>Entrar</button>
                  <button onClick={() => df.eliminarStore(id)} style={linkBtn(armed ? 'var(--df-danger)' : 'var(--df-danger-dark)')}>{armed ? '¿Seguro?' : 'Eliminar'}</button>
                </div>
                <div onClick={a.toggle} style={a.switchStyle}>
                  <div style={a.knobStyle} />
                </div>
              </div>
              {/* Edición INLINE: se despliega justo debajo de la tienda (no sube al header). */}
              {editando && (
                <div className="df-expand" style={{ background: 'var(--df-surface)', borderTop: '1px solid var(--df-purple-border)', padding: '16px 18px' }}>
                  <EditarTiendaInline df={df} a={a} creditosDelta={creditosDelta} setCreditosDelta={setCreditosDelta} ajusteMsg={ajusteMsg} setAjusteMsg={setAjusteMsg} />
                </div>
              )}
              {/* Detalle INLINE: se despliega debajo de la tienda, como los productos. */}
              {df.detalleStoreId === id && (
                <div className="df-expand" style={{ background: 'var(--df-bg)', borderTop: '1px solid var(--df-border)', padding: '16px 18px' }}>
                  <DetalleTiendaInline df={df} />
                </div>
              )}
              </div>
            );
          })}
        </div>
        </div>
      )}
      {df.isSuperadmin && <SeguridadEquipo />}
      {df.isSuperadmin && <CorreosServidor />}
      {df.isSuperadmin && <AuditoriaRemitentesEffi />}
      {df.isSuperadmin && <PagosAdmin />}
      {df.isSuperadmin && <HistorialMensualidades />}
      {df.isSuperadmin && <AsistenteSoporteAdmin />}
      {df.isSuperadmin && <PapeleraYCopias df={df} />}
    </section>
  );
}

// Detalle de una tienda, desplegado INLINE debajo de su fila (métricas, WhatsApp,
// acciones de soporte, auditoría y últimos pedidos).
function DetalleTiendaInline({ df }: { df: DealFlowState }) {
  if (df.detalleLoading || !df.detalleStore) {
    return <div style={{ color: 'var(--df-text-muted)', fontSize: 13 }}>Cargando detalle…</div>;
  }
  const d = df.detalleStore;
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{d.nombre}</div>
          <div style={{ color: 'var(--df-text-faint)', fontSize: 12 }}>{d.correo} · Plan {d.plan} · creada {d.creada}</div>
        </div>
        <div style={{ flex: 1 }} />
        <button onClick={df.cerrarPanelStore} style={linkBtn('var(--df-text-muted)')}>Cerrar ✕</button>
      </div>
      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 10, marginBottom: 14 }}>
        {[
          { k: 'Productos', v: d.productos },
          { k: 'Pedidos', v: d.pedidos },
          { k: 'Leads', v: d.leads },
          { k: 'Agentes', v: d.agentes },
          { k: 'Ventas del mes', v: fmt(d.ventasMes) },
        ].map((x) => (
          <div key={x.k} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 10, padding: 12 }}>
            <div style={{ color: 'var(--df-text-muted)', fontSize: 11.5, fontWeight: 600 }}>{x.k}</div>
            <div style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.02em' }}>{x.v}</div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: d.whatsapp.conectado ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)', background: d.whatsapp.conectado ? 'var(--df-brand-subtle)' : 'var(--df-danger-subtle-2)', borderRadius: 6, padding: '3px 9px' }}>
          WhatsApp {d.whatsapp.conectado ? 'conectado' : 'desconectado'}{d.whatsapp.numero ? ` · ${d.whatsapp.numero}` : ''}
        </span>
        <button onClick={() => df.sincronizarWhatsapp(d.id)} title="Consulta a Meta el número actual de esta WABA y actualiza el que usa DealFlow"
          style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-brand-dark)', borderRadius: 8, padding: '6px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          <IcoTexto n="actualizar" tam={13} />Sincronizar número con Meta
        </button>
        <button onClick={async () => { if (await confirmar({ titulo: 'Intervención humana', mensaje: `¿Poner TODOS los chats de "${d.nombre}" en intervención humana? El asistente dejará de responder en esta tienda y los chats quedarán atendidos por una persona.`, aceptar: 'Intervenir todo', peligro: true })) df.intervenirTodosLosChats(d.id); }}
          title="Marca todos los chats como atendidos por una persona (pausa el bot en esta tienda)"
          style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-body)', borderRadius: 8, padding: '6px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          <IcoTexto n="ayudaHumana" tam={13} />Intervenir todos los chats
        </button>
        <button onClick={() => df.auditarBaneoStore(d.id)} title="Revisa todos los chats y reporta posibles infracciones a la política de WhatsApp"
          style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-body)', borderRadius: 8, padding: '6px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
          <IcoTexto n="buscar" tam={13} />Auditoría anti-baneo
        </button>
        {d.porEstado.map((e) => (
          <span key={e.estado} style={{ fontSize: 12.5, color: 'var(--df-text-secondary)' }}>{e.estado}: <b>{e.n}</b></span>
        ))}
      </div>
      {df.waSyncStoreId === d.id && (df.waSyncMsg || df.waSyncNumeros.length > 0) && (
        <div style={{ background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 10, padding: '10px 12px', marginBottom: 14 }}>
          {df.waSyncMsg && <div style={{ fontSize: 12.5, fontWeight: 600, color: df.waSyncMsg.startsWith('✓') ? 'var(--df-brand-dark)' : df.waSyncMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-text-body)' }}>{df.waSyncMsg}</div>}
          {df.waSyncNumeros.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {df.waSyncNumeros.map((n) => (
                <button key={n.id} onClick={() => df.sincronizarWhatsapp(d.id, n.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 11px', fontFamily: 'inherit', fontSize: 12.5, cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ fontWeight: 700 }}>{n.numero || '(sin número visible)'}</span>
                  {n.nombre && <span style={{ color: 'var(--df-text-muted)' }}>· {n.nombre}</span>}
                  <span style={{ flex: 1 }} />
                  <span style={{ color: 'var(--df-brand-dark)', fontWeight: 700 }}>Usar este</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {df.intervenirMsg && (
        <div style={{ fontSize: 12.5, fontWeight: 600, color: df.intervenirMsg.startsWith('✓') ? 'var(--df-brand-dark)' : df.intervenirMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)', marginBottom: 14 }}>{df.intervenirMsg}</div>
      )}
      {df.auditBaneoStoreId === d.id && (df.auditBaneoMsg || df.reporteBaneo) && (
        <ReporteBaneoPanel df={df} />
      )}
      {d.recientes.length > 0 && (
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Últimos pedidos</div>
          {d.recientes.map((o) => (
            <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--df-border)', fontSize: 13 }}>
              <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 12, color: 'var(--df-text-muted)' }}>{o.id}</span>
              <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{o.cliente}</span>
              <span style={{ color: 'var(--df-text-muted)' }}>{o.estado}</span>
              <span style={{ fontWeight: 700 }}>{fmt(o.total)}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Formulario de edición de una tienda, desplegado INLINE debajo de su fila.
function EditarTiendaInline({ df, a, creditosDelta, setCreditosDelta, ajusteMsg, setAjusteMsg }: {
  df: DealFlowState;
  a: DealFlowState['accounts'][number];
  creditosDelta: string; setCreditosDelta: (v: string) => void;
  ajusteMsg: string; setAjusteMsg: (v: string) => void;
}) {
  const id = String(a.id);
  return (
    <>
      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <div style={labelStyle}>Nombre de la tienda</div>
          <input className="df-input" value={df.editStoreForm.nombre} onChange={(e) => df.setEditStoreForm({ nombre: e.target.value })} style={inputStyle} />
        </div>
        <div>
          <div style={labelStyle}>Correo (con este entra)</div>
          <input className="df-input" value={df.editStoreForm.correo} onChange={(e) => df.setEditStoreForm({ correo: e.target.value })} style={inputStyle} />
        </div>
      </div>
      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
        <div>
          <div style={labelStyle}>Plan</div>
          <Dropdown value={df.editStoreForm.plan} onChange={(v) => df.setEditStoreForm({ plan: v })} options={planesDe(df, String((a as { tipo?: string }).tipo || 'ecommerce')).map((p) => ({ value: p, label: p }))} />
        </div>
        <div>
          <div style={labelStyle}>Nueva contraseña (opcional)</div>
          <input className="df-input" type="password" value={df.editStoreForm.password} onChange={(e) => df.setEditStoreForm({ password: e.target.value })} placeholder="Déjalo vacío para no cambiarla" style={inputStyle} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
        <button onClick={df.guardarEditarStore} className="df-btn-primary" style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 18px', fontFamily: 'inherit', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>Guardar cambios</button>
        <button onClick={df.cerrarPanelStore} style={{ background: 'var(--df-surface)', color: 'var(--df-text-muted)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
        {df.editStoreMsg && <span style={{ color: df.editStoreMsg === 'Guardando…' ? 'var(--df-text-muted)' : 'var(--df-danger)', fontSize: 13 }}>{df.editStoreMsg}</span>}
      </div>
      {/* Créditos: solo el superadmin. */}
      {df.isSuperadmin && <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 16, marginBottom: 4 }}>
        <div style={labelStyle}>Créditos ({(a.creditos ?? 0).toLocaleString('es-CO')} actuales)</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="number" value={creditosDelta} onChange={(e) => setCreditosDelta(e.target.value)} placeholder="Ej: 500 o -200" style={{ ...inputStyle, width: 130 }} />
          <button onClick={() => { if (creditosDelta) { df.darCreditos(id, Number(creditosDelta)); setAjusteMsg('✓ Créditos ajustados'); setCreditosDelta(''); } }} disabled={!creditosDelta}
            style={{ background: 'var(--df-surface)', border: '1px solid var(--df-purple-border)', color: 'var(--df-purple)', borderRadius: 8, padding: '10px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: creditosDelta ? 'pointer' : 'default', opacity: creditosDelta ? 1 : 0.5, whiteSpace: 'nowrap' }}>Ajustar</button>
          {ajusteMsg && <span style={{ fontSize: 12.5, color: 'var(--df-brand-dark)', fontWeight: 600 }}>{ajusteMsg}</span>}
        </div>
      </div>}
      {/* Mensualidad: admin y superadmin. Cada cambio queda en el historial (lo ve el superadmin). */}
      <MensualidadAdmin df={df} a={a} />
      <TiendaOnlineAdmin storeId={id} />
    </>
  );
}

const fechaLarga = (f: string) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/**
 * Mensualidad de la tienda: días restantes y ajuste a mano (sumar/restar días o fijar la fecha),
 * siempre con motivo. El superadmin ve además el historial de cambios (a mano y por pagos).
 */
function MensualidadAdmin({ df, a }: { df: DealFlowState; a: DealFlowState['accounts'][number] }) {
  const id = String(a.id);
  const [modo, setModo] = useState<'dias' | 'fecha'>('dias');
  const [dias, setDias] = useState('');
  const [vence, setVence] = useState('');
  const [motivo, setMotivo] = useState('');
  const [msg, setMsg] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [historial, setHistorial] = useState<AjustePlan[] | null>(null);
  const verHistorial = () => void apiPlanAjustes(id).then((r) => setHistorial(r.data?.ajustes || []));
  useEffect(() => { if (df.isSuperadmin) verHistorial(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const restantes = a.diasRestantes;
  const estado = !a.planVence ? 'Sin fecha de vencimiento' : restantes == null ? `Vence el ${fechaLarga(a.planVence)}`
    : restantes >= 0 ? `Vence el ${fechaLarga(a.planVence)} · quedan ${restantes} día${restantes === 1 ? '' : 's'}` : `Venció el ${fechaLarga(a.planVence)} (hace ${-restantes} día${restantes === -1 ? '' : 's'})`;
  const listo = (modo === 'dias' ? !!Number(dias) : !!vence) && motivo.trim().length >= 4;
  const guardar = async () => {
    if (!listo) return;
    setGuardando(true);
    const r = await apiAjustarMensualidad(id, modo === 'dias' ? { dias: Number(dias), motivo } : { vence, motivo });
    setGuardando(false);
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo guardar.'); return; }
    setMsg(`✓ Ahora vence el ${fechaLarga(r.data.despues)} (${r.data.diasRestantes >= 0 ? `quedan ${r.data.diasRestantes} días` : 'vencida'}).`);
    setDias(''); setVence(''); setMotivo('');
    void df.reloadAdmin();
    if (df.isSuperadmin) verHistorial();
  };
  const chipBtn = (activo: boolean): React.CSSProperties => ({ background: activo ? 'var(--df-brand)' : 'var(--df-surface)', color: activo ? '#fff' : 'var(--df-text-body)', border: 'none', padding: '7px 13px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' });
  return (
    <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 16, marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <span style={{ fontWeight: 800, fontSize: 14 }}>Mensualidad</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: restantes != null && restantes < 0 ? 'var(--df-danger-dark)' : restantes != null && restantes <= 5 ? 'var(--df-warning)' : 'var(--df-brand-dark)' }}>{estado}</span>
      </div>
      <div style={{ display: 'inline-flex', border: '1px solid var(--df-border)', borderRadius: 9, overflow: 'hidden', marginBottom: 10 }}>
        <button onClick={() => setModo('dias')} style={chipBtn(modo === 'dias')}>Sumar / restar días</button>
        <button onClick={() => setModo('fecha')} style={chipBtn(modo === 'fecha')}>Fijar fecha</button>
      </div>
      <div className="df-collapse" style={{ display: 'grid', gridTemplateColumns: '160px 1fr auto', gap: 8, alignItems: 'center' }}>
        {modo === 'dias'
          ? <input type="number" value={dias} onChange={(e) => setDias(e.target.value)} placeholder="Ej: 30 o -5" style={inputStyle} />
          : <input type="date" value={vence} onChange={(e) => setVence(e.target.value)} style={inputStyle} />}
        <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (obligatorio): ej. pagó por transferencia, compensación por caída…" style={inputStyle} />
        <button onClick={() => void guardar()} disabled={!listo || guardando}
          style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: listo ? 'pointer' : 'default', opacity: listo && !guardando ? 1 : 0.5, whiteSpace: 'nowrap' }}>{guardando ? 'Guardando…' : 'Aplicar'}</button>
      </div>
      {msg && <div style={{ fontSize: 12.5, marginTop: 8, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-danger)' }}>{msg}</div>}
      {df.isSuperadmin && historial && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-muted)', marginBottom: 6 }}>Historial de la mensualidad (solo lo ves tú)</div>
          {historial.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--df-text-faint)' }}>Sin cambios registrados todavía.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflowY: 'auto' }}>
              {historial.map((h) => <FilaAjuste key={h.id} h={h} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FilaAjuste({ h, conTienda }: { h: AjustePlan; conTienda?: boolean }) {
  const cuando = new Date(h.created_at.replace(' ', 'T') + 'Z').toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 10, fontSize: 12.5, background: 'var(--df-bg)', borderRadius: 8, padding: '7px 10px' }}>
      <span style={{ color: 'var(--df-text-faint)' }}>{cuando}</span>
      <span>
        {conTienda && <b>{h.tienda || h.store_id} · </b>}
        <span style={{ fontWeight: 700, color: h.tipo === 'pago' ? 'var(--df-brand-dark)' : 'var(--df-text-strong)' }}><IcoTexto n={h.tipo === 'pago' ? 'pago' : 'editar'} tam={13} />{h.tipo === 'pago' ? 'Pago' : 'Ajuste'}</span>
        {' '}{h.antes ? fechaLarga(h.antes) : 'sin fecha'} → <b>{fechaLarga(h.despues)}</b>
        {h.dias ? <span style={{ color: h.dias > 0 ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}> ({h.dias > 0 ? '+' : ''}{h.dias} días)</span> : null}
        <span style={{ color: 'var(--df-text-muted)' }}> · {h.tipo === 'pago' ? h.motivo : `${h.quien} (${h.rol === 'SUPERADMIN' ? 'superadmin' : 'admin'}): ${h.motivo}`}</span>
      </span>
    </div>
  );
}

/** Historial completo de cambios de mensualidad de todas las tiendas (superadmin). */
function HistorialMensualidades() {
  const [lista, setLista] = useState<AjustePlan[] | null>(null);
  const [soloManual, setSoloManual] = useState(false);
  useEffect(() => { void apiPlanAjustes().then((r) => setLista(r.data?.ajustes || [])); }, []);
  const ver = (lista || []).filter((h) => !soloManual || h.tipo === 'manual');
  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <div style={{ fontWeight: 800, fontSize: 16, flex: 1 }}><IcoTexto n="calendario" tam={17} degradado />Historial de mensualidades</div>
        <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}><input type="checkbox" checked={soloManual} onChange={(e) => setSoloManual(e.target.checked)} /> Solo ajustes a mano</label>
      </div>
      <div style={{ fontSize: 13, color: 'var(--df-text-muted)', marginBottom: 12 }}>Quién cambió los días de cada tienda, cuándo, de qué fecha a cuál y por qué. También los pagos que la renovaron.</div>
      {!lista ? <div style={{ fontSize: 13, color: 'var(--df-text-muted)' }}>Cargando…</div> : ver.length === 0 ? <div style={{ fontSize: 13, color: 'var(--df-text-faint)' }}>Sin cambios registrados todavía.</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 420, overflowY: 'auto' }}>{ver.map((h) => <FilaAjuste key={h.id} h={h} conTienda />)}</div>
      )}
    </div>
  );
}

/** Membresía de Tienda en línea de la tienda: ver hasta cuándo va y activarla/extenderla a mano. */
function TiendaOnlineAdmin({ storeId }: { storeId: string }) {
  const [m, setM] = useState<MembresiaTienda | null>(null);
  const [dias, setDias] = useState('30');
  const [msg, setMsg] = useState('');
  useEffect(() => { void apiAdminTiendaOnline(storeId).then((r) => r.data && setM(r.data)); }, [storeId]);
  const ajustar = async (d: number, apagar = false) => {
    setMsg('Guardando…');
    const r = await apiAdminAjustarTiendaOnline(storeId, d, apagar);
    if (r.data) { setM(r.data); setMsg(apagar ? '✓ Tienda en línea desactivada' : '✓ Tienda en línea ajustada'); } else setMsg(r.error || 'No se pudo guardar.');
  };
  const fecha = (f: string) => new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
  const estado = !m ? 'Cargando…' : m.cortesia ? 'Gratis para todas (el precio está en $0 en Planes)' : m.activa ? `Activa hasta el ${fecha(m.vence)} (${m.diasRestantes} días)` : m.enGracia ? `Vencida el ${fecha(m.vence)} · en días de gracia` : m.vence ? `Vencida el ${fecha(m.vence)}` : 'Sin membresía';
  return (
    <div style={{ borderTop: '1px solid var(--df-border)', paddingTop: 16, marginTop: 16 }}>
      <div style={labelStyle}><IcoTexto n="bolsa" tam={13} />Tienda en línea · {estado}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="number" value={dias} onChange={(e) => setDias(e.target.value)} placeholder="Ej: 30 o -15" style={{ ...inputStyle, width: 110 }} />
        <button onClick={() => { const d = Number(dias); if (d) void ajustar(d); }} disabled={!Number(dias)}
          style={{ background: 'var(--df-surface)', border: '1px solid var(--df-brand-border)', color: 'var(--df-brand-dark)', borderRadius: 8, padding: '10px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: Number(dias) ? 'pointer' : 'default', opacity: Number(dias) ? 1 : 0.5, whiteSpace: 'nowrap' }}>
          {Number(dias) < 0 ? `Quitar ${Math.abs(Number(dias))} días` : `Activar / sumar ${Number(dias) || 0} días`}
        </button>
        {m && (m.activa || m.enGracia) && !m.cortesia && (
          <button onClick={() => void ajustar(0, true)} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-danger)', borderRadius: 8, padding: '10px 12px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12.5, cursor: 'pointer' }}>Desactivar</button>
        )}
        {msg && <span style={{ fontSize: 12.5, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : 'var(--df-text-muted)', fontWeight: 600 }}>{msg}</span>}
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 6 }}>Suma días desde hoy (o desde el vencimiento si aún está activa). Sirve para regalar meses o activarla sin pago.</div>
    </div>
  );
}

// Panel del reporte de auditoría anti-baneo.
function ReporteBaneoPanel({ df }: { df: DealFlowState }) {
  const r = df.reporteBaneo;
  const storeId = df.auditBaneoStoreId;
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const colorGrav = (g: string) => g === 'alta' ? 'var(--df-danger-dark)' : g === 'media' ? '#B45309' : g === 'baja' ? 'var(--df-text-muted)' : 'var(--df-brand-dark)';
  const bgGrav = (g: string) => g === 'alta' ? 'var(--df-danger-subtle-2)' : g === 'media' ? 'rgba(245,158,11,.12)' : g === 'baja' ? 'var(--df-surface-2)' : 'var(--df-brand-subtle)';
  const colorPunto = (g: string) => g === 'alta' ? '#DC2626' : g === 'media' ? '#F59E0B' : g === 'baja' ? '#CBD5E1' : '#10B981';
  // Presets rápidos (hora local del navegador → formato datetime-local).
  const fmtDT = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const preset = (horas: number) => { const ahora = new Date(); setHasta(fmtDT(ahora)); setDesde(fmtDT(new Date(ahora.getTime() - horas * 3600000))); df.auditarBaneoStore(storeId, fmtDT(new Date(ahora.getTime() - horas * 3600000)), fmtDT(ahora)); };
  const inputDT: React.CSSProperties = { border: '1px solid var(--df-border)', borderRadius: 7, padding: '5px 8px', fontFamily: 'inherit', fontSize: 12, background: 'var(--df-surface)', color: 'var(--df-text-body)' };
  return (
    <div style={{ background: 'var(--df-surface-2)', border: '1px solid var(--df-border)', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 800, fontSize: 14 }}><IcoTexto n="buscar" tam={15} degradado />Auditoría anti-baneo</span>
        {r && <span style={{ color: 'var(--df-text-muted)', fontSize: 12 }}>· {r.totales.chats} chats · {r.rango.desde || '—'} a {r.rango.hasta || '—'} ({r.rango.dias} días)</span>}
      </div>
      {/* Filtro por fecha y hora (barrido de un periodo concreto). */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12, background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '9px 11px' }}>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)' }}>Desde</span>
        <input type="datetime-local" value={desde} onChange={(e) => setDesde(e.target.value)} style={inputDT} />
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--df-text-muted)' }}>Hasta</span>
        <input type="datetime-local" value={hasta} onChange={(e) => setHasta(e.target.value)} style={inputDT} />
        <button onClick={() => df.auditarBaneoStore(storeId, desde || undefined, hasta || undefined)} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '6px 13px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>Analizar</button>
        <span style={{ width: 1, height: 20, background: 'var(--df-border)' }} />
        <button onClick={() => preset(24)} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-body)', borderRadius: 7, padding: '5px 10px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>Últimas 24 h</button>
        <button onClick={() => preset(72)} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-body)', borderRadius: 7, padding: '5px 10px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>Últimos 3 días</button>
        <button onClick={() => preset(168)} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', color: 'var(--df-text-body)', borderRadius: 7, padding: '5px 10px', fontFamily: 'inherit', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>7 días</button>
        <button onClick={() => { setDesde(''); setHasta(''); df.auditarBaneoStore(storeId); }} style={{ background: 'transparent', border: 'none', color: 'var(--df-text-muted)', fontFamily: 'inherit', fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>Todo</button>
      </div>
      {df.auditBaneoMsg && <div style={{ fontSize: 12.5, color: df.auditBaneoMsg.includes('…') ? 'var(--df-text-muted)' : 'var(--df-danger-dark)' }}>{df.auditBaneoMsg}</div>}
      {r && (
        <>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, fontSize: 12.5, color: 'var(--df-text-secondary)' }}>
            <span>Entrantes: <b>{r.totales.entrantes}</b></span>
            <span>Salientes: <b>{r.totales.salientes}</b></span>
            <span>Media enviada: <b>{r.totales.mediaSalientes}</b></span>
            <span>Fallidos: <b>{r.totales.fallidos}</b></span>
            <span>Resp. prom: <b>{r.senales.respuestaPromSeg}s</b></span>
            <span>Pico/min: <b>{r.senales.picoPorMinuto}</b></span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            {r.hallazgos.map((h, i) => (
              <div key={i} style={{ background: bgGrav(h.gravedad), border: `1px solid ${colorGrav(h.gravedad)}22`, borderRadius: 9, padding: '9px 11px' }}>
                <div style={{ fontWeight: 700, fontSize: 12.5, color: colorGrav(h.gravedad), marginBottom: 2 }}><Punto color={colorPunto(h.gravedad)} />{h.titulo}</div>
                <div style={{ fontSize: 12, color: 'var(--df-text-body)', lineHeight: 1.5 }}>{h.detalle}</div>
                {h.dato && <div style={{ fontSize: 11.5, color: 'var(--df-text-muted)', marginTop: 3, fontFamily: "'JetBrains Mono',monospace" }}>{h.dato}</div>}
              </div>
            ))}
          </div>
          <div style={{ background: 'var(--df-bg)', border: '1px solid var(--df-border)', borderRadius: 9, padding: '10px 12px', fontSize: 12.5 }}>
            <b>Veredicto:</b> {r.veredicto}
          </div>
        </>
      )}
    </div>
  );
}

const fechaCorta = (iso: string) => { try { return new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return iso; } };

/** Solo superadmin: tiendas eliminadas (se restauran durante 30 días) y copias diarias de la base. */
function PapeleraYCopias({ df }: { df: DealFlowState }) {
  const [tiendas, setTiendas] = useState<TiendaPapelera[]>([]);
  const [respaldos, setRespaldos] = useState<Respaldo[]>([]);
  const [dias, setDias] = useState(30);
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [cifrado, setCifrado] = useState<{ activo: boolean; llaveSugerida: string } | null>(null);
  const [verLlave, setVerLlave] = useState(false);
  const [espacio, setEspacio] = useState<EspacioDisco | null>(null);
  const cargar = () => void apiPapelera().then((r) => { if (r.data) { setTiendas(r.data.tiendas); setRespaldos(r.data.respaldos); setDias(r.data.dias); setEspacio(r.data.espacio || null); } });
  useEffect(() => { cargar(); void apiCifrado().then((r) => r.data && setCifrado(r.data)); }, []);
  const restaurar = async (t: TiendaPapelera) => {
    if (!(await confirmar({ titulo: `Restaurar ${t.nombre}`, mensaje: `Vuelve tal como estaba al eliminarla (${t.pedidos} pedidos, ${t.leads} leads, ${t.productos} productos), con sus usuarios. Sus integraciones y su WhatsApp quedan como estaban.`, aceptar: 'Restaurar' }))) return;
    setOcupado(t.archivo);
    const r = await apiPapeleraRestaurar(t.archivo);
    setOcupado('');
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo restaurar.'); return; }
    setMsg(`✓ ${r.data.nombre} restaurada.`);
    cargar();
    void df.reloadAdmin();
  };
  const copiarAhora = async () => {
    setOcupado('copia'); setMsgCopias('');
    const r = await apiRespaldoAhora();
    setOcupado('');
    if (r.error || !r.data) { setMsgCopias(r.error || 'No se pudo hacer la copia.'); cargar(); return; }
    setRespaldos(r.data.respaldos); setEspacio(r.data.espacio); setMsgCopias('✓ Copia manual lista.');
  };
  const eliminarCopia = async (x: Respaldo) => {
    if (!(await confirmar({ titulo: 'Eliminar copia', mensaje: `Se borra ${x.archivo} (${x.tamanoMb} MB). No se puede deshacer.`, aceptar: 'Eliminar', peligro: true }))) return;
    setOcupado(x.archivo);
    const r = await apiRespaldoEliminar(x.archivo);
    setOcupado('');
    if (r.error || !r.data) { setMsgCopias(r.error || 'No se pudo eliminar.'); return; }
    setRespaldos(r.data.respaldos); setEspacio(r.data.espacio); setMsgCopias(`✓ ${x.archivo} eliminada.`);
  };
  const eliminarTienda = async (t: TiendaPapelera) => {
    if (!(await confirmar({ titulo: `Eliminar ${t.nombre} para siempre`, mensaje: `Se borra de la papelera (${t.pedidos} pedidos, ${t.leads} leads, ${t.productos} productos). Ya NO se podrá restaurar.`, aceptar: 'Eliminar para siempre', peligro: true }))) return;
    setOcupado(t.archivo);
    const r = await apiPapeleraEliminar(t.archivo);
    setOcupado('');
    if (r.error || !r.data) { setMsg(r.error || 'No se pudo eliminar.'); return; }
    setTiendas(r.data.tiendas); setEspacio(r.data.espacio); setMsg(`✓ ${t.nombre} eliminada de la papelera.`);
  };
  const [msgCopias, setMsgCopias] = useState('');
  const pct = espacio && espacio.totalMb ? Math.round((1 - espacio.libreMb / espacio.totalMb) * 100) : 0;
  const card: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 18 };
  const fila: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--df-border)' };
  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}><IcoTexto n="eliminar" tam={17} degradado />Papelera de tiendas</h2>
          <span style={{ fontSize: 12.5, color: 'var(--df-text-muted)' }}>Las tiendas eliminadas se pueden restaurar durante {dias} días.</span>
        </div>
        {msg && <div style={{ fontSize: 12.5, marginTop: 8, color: msg.startsWith('✓') ? 'var(--df-success)' : 'var(--df-danger)' }}>{msg}</div>}
        {!tiendas.length && <div style={{ fontSize: 12.5, color: 'var(--df-text-faint)', marginTop: 10 }}>La papelera está vacía.</div>}
        {tiendas.map((t) => (
          <div key={t.archivo} style={fila}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>{t.nombre} <span style={{ fontWeight: 500, color: 'var(--df-text-faint)', fontSize: 12 }}>{t.correo}</span></div>
              <div style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>Eliminada {fechaCorta(t.eliminadaAt)}{t.eliminadaPor ? ` por ${t.eliminadaPor}` : ''} · {t.pedidos} pedidos · {t.leads} leads · {t.productos} productos · se borra del todo el {fechaCorta(t.venceAt)}</div>
            </div>
            <button onClick={() => void restaurar(t)} disabled={!!ocupado} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', opacity: ocupado ? 0.6 : 1 }}>{ocupado === t.archivo ? 'Restaurando…' : 'Restaurar'}</button>
            <button onClick={() => void eliminarTienda(t)} disabled={!!ocupado} style={{ ...linkBtn('var(--df-danger)'), border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 12px' }}>Eliminar para siempre</button>
          </div>
        ))}
      </div>
      <div style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}><IcoTexto n="respaldo" tam={17} degradado />Copias de seguridad de la base</h2>
          <span style={{ fontSize: 12.5, color: 'var(--df-text-muted)', flex: 1 }}>Una copia automática cada día a las 12 a. m. (hora Colombia); se guarda solo la última y la anterior se borra. Si haces una a mano, se reemplaza con la de la siguiente medianoche.</span>
          <button onClick={() => void copiarAhora()} disabled={!!ocupado} style={{ ...linkBtn('var(--df-brand)'), border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 12px' }}>{ocupado === 'copia' ? 'Copiando…' : '＋ Crear copia ahora'}</button>
        </div>
        {espacio && espacio.totalMb > 0 && (
          <div style={{ marginTop: 12, fontSize: 12.5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <b>Disco del servidor: {pct}% usado</b>
              <span style={{ color: espacio.libreMb < espacio.baseMb * 2.5 ? 'var(--df-danger)' : 'var(--df-text-muted)', fontWeight: 600 }}>{espacio.libreMb} MB libres de {espacio.totalMb} MB</span>
            </div>
            <div style={{ height: 8, borderRadius: 999, background: 'var(--df-border)', overflow: 'hidden' }}>
              <div style={{ width: `${pct}%`, height: '100%', background: pct > 90 ? 'var(--df-danger)' : pct > 75 ? 'var(--df-warning)' : 'var(--df-brand)' }} />
            </div>
            <div style={{ color: 'var(--df-text-muted)', marginTop: 5 }}>Base de datos {espacio.baseMb} MB · copias {espacio.copiasMb} MB · papelera {espacio.papeleraMb} MB · fotos y archivos {espacio.archivosMb} MB</div>
            {espacio.libreMb < espacio.baseMb * 2.5 && <div style={{ color: 'var(--df-danger)', marginTop: 5, fontWeight: 600 }}><IcoTexto n="alerta" tam={13} />Queda poco espacio: no alcanza para una copia nueva. Elimina copias viejas o tiendas de la papelera, o amplía el volumen en Railway.</div>}
          </div>
        )}
        {msgCopias && <div style={{ fontSize: 12.5, marginTop: 8, color: msgCopias.startsWith('✓') ? 'var(--df-success)' : 'var(--df-danger)' }}>{msgCopias}</div>}
        {cifrado && (cifrado.activo ? (
          <div style={{ fontSize: 12.5, color: 'var(--df-success)', marginTop: 10, fontWeight: 600 }}><IcoTexto n="candado" tam={13} />Cifrado propio activo (AES-256): copias, papelera y tokens de Shopify se guardan cifrados. Al descargar una copia se entrega descifrada.</div>
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--df-text-body)', marginTop: 10, lineHeight: 1.6, background: 'var(--df-warning-subtle)', border: '1px solid var(--df-warning-border)', borderRadius: 10, padding: '10px 12px' }}>
            <b><IcoTexto n="alerta" tam={13} />Falta activar el cifrado propio.</b> En Railway → tu servicio → <b>Variables</b>, crea <code>DATA_ENCRYPTION_KEY</code> con esta llave (se generó solo para ti y no se guarda en ningún lado). <b>Guárdala también en un lugar seguro:</b> sin ella no se pueden abrir las copias cifradas.
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              <code style={{ flex: 1, minWidth: 0, fontSize: 12, overflowWrap: 'anywhere', background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 6, padding: '6px 8px' }}>{verLlave ? cifrado.llaveSugerida : '•'.repeat(32)}</code>
              <button onClick={() => setVerLlave((v) => !v)} style={{ ...linkBtn('var(--df-brand)'), border: '1px solid var(--df-border)', borderRadius: 8 }}>{verLlave ? 'Ocultar' : 'Ver'}</button>
              <button onClick={() => { void navigator.clipboard?.writeText(cifrado.llaveSugerida).then(() => setMsg('✓ Llave copiada. Pégala en Railway como DATA_ENCRYPTION_KEY.')); }} style={{ ...linkBtn('var(--df-brand)'), border: '1px solid var(--df-border)', borderRadius: 8 }}>Copiar</button>
            </div>
          </div>
        ))}
        {!respaldos.length && <div style={{ fontSize: 12.5, color: 'var(--df-text-faint)', marginTop: 10 }}>Aún no hay copias (la primera se hace pocos minutos después de arrancar el servidor).</div>}
        {respaldos.map((r) => (
          <div key={r.archivo} style={fila}>
            <span style={{ flex: 1, fontSize: 13, fontFamily: "'JetBrains Mono', monospace", minWidth: 0, overflowWrap: 'anywhere' }}>{r.archivo} <span style={{ fontFamily: 'inherit', fontSize: 11, fontWeight: 700, color: r.manual ? 'var(--df-purple)' : 'var(--df-text-faint)' }}>{r.manual ? 'MANUAL' : 'AUTOMÁTICA'}</span></span>
            <span style={{ fontSize: 12, color: 'var(--df-text-muted)' }}>{r.cifrado && <IcoTexto n="candado" tam={12} />}{r.tamanoMb} MB · {fechaCorta(r.fecha)}</span>
            <a href={`/api/admin/respaldos/${encodeURIComponent(r.archivo)}`} style={{ ...linkBtn('var(--df-brand)'), textDecoration: 'none' }}>Descargar</a>
            <button onClick={() => void eliminarCopia(r)} disabled={!!ocupado} style={{ ...linkBtn('var(--df-danger)') }}>{ocupado === r.archivo ? 'Eliminando…' : 'Eliminar'}</button>
          </div>
        ))}
      </div>
    </>
  );
}

/** Solo superadmin: secretos del servidor y registro de accesos del equipo a datos de clientes. */
function SeguridadEquipo() {
  const [estado, setEstado] = useState<PuntoSeguridad[]>([]);
  const [accesos, setAccesos] = useState<AccesoEquipo[]>([]);
  const [verAccesos, setVerAccesos] = useState(false);
  useEffect(() => { void apiSeguridad().then((r) => { if (r.data) { setEstado(r.data.estado); setAccesos(r.data.accesos); } }); }, []);
  const malos = estado.filter((e) => !e.ok);
  const card: React.CSSProperties = { background: 'var(--df-surface)', border: `1px solid ${malos.length ? 'var(--df-danger-border, var(--df-border))' : 'var(--df-border)'}`, borderRadius: 14, padding: 18, marginTop: 18 };
  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}><IcoTexto n="escudo" tam={17} degradado />Seguridad</h2>
        <span style={{ fontSize: 12.5, color: malos.length ? 'var(--df-danger)' : 'var(--df-success)', fontWeight: 700 }}>{malos.length ? `${malos.length} punto(s) por corregir en Railway → Variables` : 'Todo en orden'}</span>
        <a href="/legal/seguridad.html" target="_blank" rel="noopener" style={{ ...linkBtn('var(--df-brand)'), marginLeft: 'auto', textDecoration: 'none' }}>Política de seguridad ↗</a>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
        {estado.map((e) => (
          <div key={e.punto} style={{ display: 'flex', gap: 8, fontSize: 12.5, alignItems: 'flex-start' }}>
            <Icono nombre={e.ok ? 'ok' : 'alerta'} tam={15} color={e.ok ? 'var(--df-success)' : '#B45309'} style={{ marginTop: 1 }} />
            <span><b style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12 }}>{e.punto}</b> <span style={{ color: 'var(--df-text-muted)' }}>— {e.detalle}</span></span>
          </div>
        ))}
      </div>
      <button onClick={() => setVerAccesos((v) => !v)} style={{ ...linkBtn('var(--df-brand)'), marginTop: 10, padding: 0 }}>{verAccesos ? 'Ocultar' : 'Ver'} registro de accesos del equipo ({accesos.length})</button>
      {verAccesos && (
        <div style={{ marginTop: 8, maxHeight: 320, overflowY: 'auto', border: '1px solid var(--df-border)', borderRadius: 10 }}>
          {!accesos.length && <div style={{ padding: 12, fontSize: 12.5, color: 'var(--df-text-faint)' }}>Aún no hay accesos registrados.</div>}
          {accesos.map((a, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, padding: '7px 10px', borderTop: i ? '1px solid var(--df-border)' : 'none' }}>
              <span style={{ color: 'var(--df-text-faint)', minWidth: 120 }}>{a.at}</span>
              <b style={{ minWidth: 160 }}>{a.usuario}</b>
              <span style={{ color: a.soporte ? 'var(--df-warning)' : 'var(--df-text-muted)' }}>{a.soporte ? 'soporte' : a.rol}</span>
              <span style={{ fontFamily: "'JetBrains Mono', monospace", flex: 1, minWidth: 180 }}>{a.metodo === 'ACCION' ? a.ruta : `${a.metodo} ${a.ruta}`}</span>
              {a.tienda && <span style={{ color: 'var(--df-text-muted)' }}>{a.tienda}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Recordatorio de vencimiento a mano: eliges a quiénes (vencen hoy, mañana, en 3 días o ya vencidas),
 * ves la lista y les llega el correo «Tu plan vence…», una notificación al celular del dueño y un aviso.
 */
const GRUPOS_VENCE: { id: string; label: string; desde: number; hasta: number }[] = [
  { id: 'hoy', label: 'Vencen hoy (0 días)', desde: 0, hasta: 0 },
  { id: 'manana', label: 'Vencen mañana', desde: 1, hasta: 1 },
  { id: 'tres', label: 'Vencen en 3 días o menos', desde: 0, hasta: 3 },
  { id: 'vencidas', label: 'Ya vencidas (últimos 7 días)', desde: -7, hasta: -1 },
];
function RecordarVencimiento({ df }: { df: DealFlowState }) {
  const [grupo, setGrupo] = useState('hoy');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const g = GRUPOS_VENCE.find((x) => x.id === grupo) || GRUPOS_VENCE[0];
  const cuentas = df.accounts.filter((a) => a.inicialPagado && a.diasRestantes != null && a.diasRestantes >= g.desde && a.diasRestantes <= g.hasta);
  const enviar = async () => {
    if (!cuentas.length) return;
    const nombres = cuentas.slice(0, 12).map((a) => a.tienda).join(', ') + (cuentas.length > 12 ? ` y ${cuentas.length - 12} más` : '');
    if (!(await confirmar({ titulo: `Recordar a ${cuentas.length} cuenta${cuentas.length === 1 ? '' : 's'}`, mensaje: `Les llega un correo diciendo que su plan vence (con el botón para renovar), una notificación al celular del dueño si la tiene activada y un aviso en su panel. Cuentas: ${nombres}.`, aceptar: 'Enviar recordatorio' }))) return;
    setEnviando(true); setMsg(null);
    const r = await apiRecordarVencimiento(cuentas.map((a) => String(a.id)));
    setEnviando(false);
    if (r.error || !r.data) { setMsg({ ok: false, texto: r.error || 'No se pudo enviar.' }); return; }
    const d = r.data;
    const partes = [`Recordatorio enviado a ${d.enviados} cuenta${d.enviados === 1 ? '' : 's'}`];
    if (d.correoListo) partes.push(`${d.correos} correo${d.correos === 1 ? '' : 's'} enviado${d.correos === 1 ? '' : 's'}`);
    else partes.push('ojo: el servidor no tiene servicio de correo configurado, así que solo salieron la notificación y el aviso en su panel');
    if (d.repetidas.length) partes.push(`a ${d.repetidas.length} no se les repitió porque ya se les recordó en las últimas 12 horas (${d.repetidas.slice(0, 5).join(', ')}${d.repetidas.length > 5 ? '…' : ''})`);
    setMsg({ ok: d.enviados > 0 || d.repetidas.length > 0, texto: partes.join(' · ') + '.' });
  };
  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 12, padding: '14px 16px', boxShadow: '0 1px 2px rgba(15,23,42,.04)', marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14.5 }}><IcoTexto n="notificacion" tam={15} />Recordar que el plan vence</div>
          <div style={{ color: 'var(--df-text-muted)', fontSize: 12.5, marginTop: 2 }}>
            {cuentas.length ? `${cuentas.length} cuenta${cuentas.length === 1 ? '' : 's'}: ${cuentas.slice(0, 4).map((a) => a.tienda).join(', ')}${cuentas.length > 4 ? '…' : ''}` : 'Ninguna cuenta en este grupo.'}
          </div>
        </div>
        <div style={{ width: 230 }}>
          <Dropdown value={grupo} onChange={(v) => { setGrupo(v); setMsg(null); }} options={GRUPOS_VENCE.map((x) => ({ value: x.id, label: x.label }))} />
        </div>
        <button onClick={() => void enviar()} disabled={!cuentas.length || enviando} className="df-btn-primary"
          style={{ background: cuentas.length ? 'var(--df-brand)' : 'var(--df-surface-2)', color: cuentas.length ? '#fff' : 'var(--df-text-muted)', border: 'none', borderRadius: 8, padding: '10px 16px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13.5, cursor: cuentas.length && !enviando ? 'pointer' : 'not-allowed', opacity: enviando ? 0.7 : 1 }}>
          {enviando ? 'Enviando…' : `Enviar recordatorio${cuentas.length ? ` (${cuentas.length})` : ''}`}
        </button>
      </div>
      {msg && <div style={{ marginTop: 10, fontSize: 13, color: msg.ok ? 'var(--df-brand-dark)' : 'var(--df-danger-dark)' }}>{msg.ok ? '✓ ' : ''}{msg.texto}</div>}
    </div>
  );
}

/** Solo superadmin: estado del envío de correos y los últimos enviados. */
function CorreosServidor() {
  const [e, setE] = useState<EstadoCorreo | null>(null);
  const [para, setPara] = useState('');
  const [msg, setMsg] = useState('');
  const cargar = () => void apiAdminCorreo().then((r) => r.data && setE(r.data));
  useEffect(cargar, []);
  const probar = async () => {
    setMsg('');
    const r = await apiAdminCorreoPrueba(para.trim());
    setMsg(r.error ? `⚠️ ${r.error}` : '✓ Enviado. Revisa la bandeja (y spam).');
    cargar();
  };
  if (!e) return null;
  const card: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 18 };
  return (
    <div style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}><IcoTexto n="correo" tam={17} degradado />Correos</h2>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: e.configurado ? 'var(--df-success)' : 'var(--df-danger)' }}>
          {e.configurado ? `Activo · ${e.proveedor === 'resend' ? 'Resend' : `SMTP ${e.host}`}` : 'Sin configurar'}
        </span>
        <span style={{ fontSize: 12, color: 'var(--df-text-muted)', marginLeft: 'auto' }}>Últimas 24 h: {e.ultimos24h} enviados{e.errores24h ? ` · ${e.errores24h} con error` : ''}</span>
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', marginTop: 8, lineHeight: 1.55 }}>
        Remitente: <b>{e.desde}</b>{e.responderA ? <> · responder a <b>{e.responderA}</b></> : ''}.
        {!e.configurado && <> En Railway → Variables agrega <code>RESEND_API_KEY</code>, o <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code> y <code>SMTP_PASS</code>. Opcional: <code>MAIL_FROM</code> y <code>MAIL_REPLY_TO</code>.</>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <input value={para} onChange={(ev) => setPara(ev.target.value)} placeholder="Correo de prueba (vacío = el tuyo)" style={{ flex: 1, minWidth: 200, border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 11px', fontFamily: 'inherit', fontSize: 13, background: 'var(--df-surface)', color: 'var(--df-text)' }} />
        <button onClick={() => void probar()} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>Enviar prueba</button>
      </div>
      {msg && <div style={{ fontSize: 12.5, marginTop: 6, color: msg.startsWith('✓') ? 'var(--df-success)' : 'var(--df-danger)' }}>{msg}</div>}
      {!!e.ultimos.length && (
        <div style={{ marginTop: 10, maxHeight: 260, overflowY: 'auto', border: '1px solid var(--df-border)', borderRadius: 10 }}>
          {e.ultimos.map((c, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, padding: '7px 10px', borderTop: i ? '1px solid var(--df-border)' : 'none' }}>
              <span style={{ color: 'var(--df-text-faint)', minWidth: 120 }}>{c.created_at}</span>
              <Icono nombre={c.estado === 'enviado' ? 'ok' : 'alerta'} tam={14} color={c.estado === 'enviado' ? 'var(--df-success)' : '#B45309'} />
              <b style={{ minWidth: 160 }}>{c.para}</b>
              <span style={{ flex: 1, minWidth: 160 }}>{c.asunto}{c.error ? <span style={{ color: 'var(--df-danger)' }}> — {c.error}</span> : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Auditoría: desde qué remitente (bodega) salieron las guías de Effi de cada tienda. */
function AuditoriaRemitentesEffi() {
  const [datos, setDatos] = useState<AuditoriaRemitentes[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const auditar = async () => {
    setCargando(true); setError('');
    const r = await apiAdminAuditoriaRemitentes();
    setCargando(false);
    if (r.data) setDatos(r.data.tiendas); else setError(r.error || 'No se pudo auditar.');
  };
  const csv = () => {
    const filas = [['Tienda', 'Código remitente', 'Remitente', 'Ciudad', 'Dirección', 'Configurado en DealFlow', 'Guías en Effi', 'Entregadas', 'Devoluciones', 'Con novedad', 'Guías creadas por DealFlow', 'Por recoger (pedidos)']];
    for (const t of datos || []) for (const r of t.remitentes) filas.push([t.tienda, r.codigo, r.nombre, r.ciudad, r.direccion, r.configurado ? 'Sí' : '', String(r.effi?.guias ?? ''), String(r.effi?.entregadas ?? ''), String(r.effi?.devoluciones ?? ''), String(r.effi?.conNovedad ?? ''), String(r.dealflow), r.porRecoger.map((p) => `${p.numero}${p.guia ? ` (${p.guia})` : ''}`).join(' ')]);
    const texto = filas.map((f) => f.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + texto], { type: 'text/csv;charset=utf-8' }));
    a.download = `auditoria-remitentes-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  const celda: React.CSSProperties = { padding: '6px 8px', borderTop: '1px solid var(--df-border)', fontSize: 12.5, verticalAlign: 'top' };
  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 20 }}>
      <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}><IcoTexto n="bodega" tam={17} degradado />Auditoría de remitentes (Effi)</div>
      <div style={{ fontSize: 13, color: 'var(--df-text-muted)', marginBottom: 12, lineHeight: 1.5 }}>
        Desde qué remitente (bodega de origen) salieron las guías de cada tienda: el total en Effi y las que creó DealFlow (últimos 120 días), con las que siguen por recoger. Tarda un poco: consulta a Effi tienda por tienda.
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={() => void auditar()} disabled={cargando} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 16px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13.5, cursor: 'pointer', opacity: cargando ? 0.6 : 1 }}>{cargando ? 'Consultando a Effi…' : 'Auditar todas las tiendas'}</button>
        {datos && <button onClick={csv} style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}><IcoTexto n="descargar" />Descargar Excel (CSV)</button>}
      </div>
      {error && <div style={{ color: 'var(--df-danger)', fontSize: 12.5, marginTop: 8 }}>{error}</div>}
      {datos?.map((t) => (
        <div key={t.storeId} style={{ marginTop: 16 }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>{t.tienda} <span style={{ fontWeight: 500, fontSize: 12, color: 'var(--df-text-muted)' }}>· guía automática {t.guiaAutomatica ? 'encendida' : 'apagada'} · remitente configurado {t.configurado ? `#${t.configurado}` : 'ninguno'}</span></div>
          {t.error ? <div style={{ color: 'var(--df-danger)', fontSize: 12.5 }}>{t.error}</div> : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 6 }}>
                <thead><tr style={{ textAlign: 'left', fontSize: 11.5, color: 'var(--df-text-muted)' }}><th style={celda}>Remitente</th><th style={celda}>Ciudad · dirección</th><th style={celda}>Guías en Effi</th><th style={celda}>Creadas por DealFlow</th><th style={celda}>Por recoger</th></tr></thead>
                <tbody>{t.remitentes.map((r) => (
                  <tr key={r.codigo} style={{ background: r.configurado ? 'var(--df-brand-subtle, #ECFDF5)' : undefined }}>
                    <td style={celda}><b>#{r.codigo}</b> {r.nombre}{r.configurado && ' ✓ configurado'}{!r.vigente && ' (anulado)'}</td>
                    <td style={celda}>{[r.ciudad, r.direccion].filter(Boolean).join(' · ') || '—'}</td>
                    <td style={celda}>{r.effi ? `${r.effi.guias} (${r.effi.entregadas} entregadas · ${r.effi.devoluciones} devueltas)` : '—'}</td>
                    <td style={celda}>{r.dealflow}</td>
                    <td style={celda}>{r.porRecoger.length ? r.porRecoger.slice(0, 30).map((p) => p.numero).join(', ') + (r.porRecoger.length > 30 ? ` y ${r.porRecoger.length - 30} más` : '') : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Pagos en línea (Wompi) encendidos o apagados; apagados, las tiendas ven "pago offline" con el WhatsApp. */
function PagosAdmin() {
  const [c, setC] = useState<CfgPagosAdmin | null>(null);
  const [wa, setWa] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { void apiAdminPagos().then((r) => { if (r.data) { setC(r.data); setWa(r.data.whatsapp); } }); }, []);
  const guardar = async (b: Partial<{ offline: boolean; whatsapp: string }>) => {
    setMsg('Guardando…');
    const r = await apiAdminGuardarPagos(b);
    if (r.data) { setC(r.data); setWa(r.data.whatsapp); setMsg('✓ Guardado.'); } else setMsg(r.error || 'No se pudo guardar.');
  };
  if (!c) return null;
  const numero = c.whatsapp || c.numeroLanding;
  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 20 }}>
      <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}><IcoTexto n="pago" tam={17} degradado />Pagos en línea ({c.boldListo ? 'Bold' : 'Wompi'})</div>
      <div style={{ fontSize: 13, color: 'var(--df-text-muted)', marginBottom: 14, lineHeight: 1.5 }}>
        {c.offline
          ? <>Apagados: cuando una tienda va a pagar (plan, renta, Tienda en línea, Biblioteca o créditos) ve que el pago es <b>offline</b> y un botón para escribir por WhatsApp. Lo gratis (cupones al 100 %, membresías en $0) sigue funcionando.</>
          : c.boldListo
            ? <>Encendidos: los pagos abren el link de pago de <b>Bold</b>.</>
            : <>Encendidos: los pagos abren Wompi.{!c.wompiListo && <b style={{ color: 'var(--df-danger)' }}> Faltan las llaves de Bold (BOLD_API_KEY) o de Wompi en el servidor.</b>}</>}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700, cursor: 'pointer' }}>
        <input type="checkbox" checked={!c.offline} onChange={(e) => void guardar({ offline: !e.target.checked })} /> Cobrar en línea ({c.boldListo ? 'Bold' : 'Wompi'})
      </label>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 14 }}>
        <div style={{ flex: '1 1 240px' }}>
          <div style={labelStyle}>WhatsApp para pagos offline</div>
          <input className="df-input" value={wa} onChange={(e) => setWa(e.target.value)} placeholder={c.numeroLanding ? `El de la landing: ${c.numeroLanding}` : '573001234567'} style={inputStyle} />
          <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 4 }}>{numero ? `Se usa el ${numero}${c.whatsapp ? '' : ' (el mismo de la landing)'}.` : 'No hay número: pon uno con indicativo (57…).'} Vacío = el de la landing.</div>
        </div>
        <button onClick={() => void guardar({ whatsapp: wa })} style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 16px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>Guardar</button>
      </div>
      {msg && <div style={{ fontSize: 12.5, marginTop: 8, fontWeight: 600, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : msg.endsWith('…') ? 'var(--df-text-muted)' : 'var(--df-danger)' }}>{msg}</div>}
    </div>
  );
}

/** Asistente de soporte flotante SKY: con qué IA responde (DeepSeek, Dify o webhook propio) y sus instrucciones. */
function AsistenteSoporteAdmin() {
  const [c, setC] = useState<CfgSoporteAdmin | null>(null);
  const [f, setF] = useState({ activo: false, modo: 'deepseek', url: '', token: '', nombre: '', bienvenida: '', instrucciones: '' });
  const [msg, setMsg] = useState('');
  useEffect(() => { void apiAdminSoporte().then((r) => { if (r.data) { setC(r.data); setF({ activo: r.data.activo, modo: r.data.modo, url: r.data.url, token: '', nombre: r.data.nombre, bienvenida: r.data.bienvenida, instrucciones: r.data.instrucciones }); } }); }, []);
  const guardar = async () => {
    setMsg('Guardando…');
    const r = await apiAdminGuardarSoporte(f);
    if (r.data) { setC(r.data); setF((x) => ({ ...x, token: '' })); setMsg('✓ Guardado. Recarga la página para ver el botón flotante.'); } else setMsg(r.error || 'No se pudo guardar.');
  };
  const probar = async () => {
    setMsg('Probando…');
    const r = await apiAdminProbarSoporte();
    setMsg(r.data ? `✓ Respondió: «${r.data.respuesta.slice(0, 160)}»` : r.error || 'No respondió.');
  };
  const campo = (label: string, el: React.ReactNode, ayuda?: string) => (
    <div><div style={labelStyle}>{label}</div>{el}{ayuda && <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 4 }}>{ayuda}</div>}</div>
  );
  return (
    <div style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 16, marginBottom: 4 }}><img src="/sky.webp" alt="" width={30} height={30} /> Asistente de soporte (web chat flotante)</div>
      <div style={{ fontSize: 13, color: 'var(--df-text-muted)', marginBottom: 14 }}>Botón flotante en el panel de todas las tiendas para dudas de DealFlow, Meta y marketing. Cada usuario lo puede ocultar y volver a mostrar desde su perfil. {c?.listo ? <b style={{ color: 'var(--df-brand-dark)' }}>Activo.</b> : <b>Inactivo.</b>}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {campo('IA que responde', <Dropdown value={f.modo} onChange={(v) => setF({ ...f, modo: v })} options={[{ value: 'deepseek', label: 'DeepSeek' }, { value: 'dify', label: 'Dify (API de chat)' }, { value: 'webhook', label: 'Webhook propio' }]} />,
          f.modo === 'deepseek' ? 'Responde con las instrucciones de abajo y recuerda la conversación.' : f.modo === 'dify' ? 'URL base de la API, ej. https://api.dify.ai/v1 (se llama a /chat-messages).' : 'Se le envía {mensaje, conversacion, usuario, tienda, seccion} y debe responder {respuesta, conversacion}.')}
        {f.modo !== 'deepseek' && campo(f.modo === 'dify' ? 'URL de la API' : 'URL del webhook', <input className="df-input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder={f.modo === 'dify' ? 'https://api.dify.ai/v1' : 'https://…'} style={inputStyle} />)}
        {campo(f.modo === 'deepseek' ? 'API key de DeepSeek' : 'Clave de la API (Bearer)', <input className="df-input" type="password" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder={c?.tokenPuesto ? '•••••• guardada (vacío = no cambiarla)' : f.modo === 'deepseek' ? (c?.claveServidor ? 'Opcional: usa la del servidor' : 'sk-…') : 'app-…'} style={inputStyle} />,
          f.modo === 'deepseek' && c?.claveServidor && !c.tokenPuesto ? 'Vacía = usa la clave DeepSeek que ya tiene el servidor. Se guarda cifrada.' : 'Se guarda cifrada; el navegador de las tiendas nunca la ve.')}
        {campo('Nombre del asistente', <input className="df-input" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} style={inputStyle} />)}
      </div>
      <div style={{ marginTop: 12 }}>{campo('Mensaje de bienvenida', <textarea className="df-input" value={f.bienvenida} onChange={(e) => setF({ ...f, bienvenida: e.target.value })} rows={2} style={{ ...inputStyle, resize: 'vertical' }} />)}</div>
      {f.modo === 'deepseek' && <div style={{ marginTop: 12 }}>{campo('Instrucciones de SKY (prompt)', <textarea className="df-input" value={f.instrucciones} onChange={(e) => setF({ ...f, instrucciones: e.target.value })} rows={10} style={{ ...inputStyle, resize: 'vertical', fontSize: 12.5, lineHeight: 1.5 }} />, 'Qué sabe SKY y cómo responde. Vacío = vuelve a las instrucciones por defecto. Cada mensaje lleva además el nombre del usuario, la tienda y la sección donde está.')}</div>}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
          <input type="checkbox" checked={f.activo} onChange={(e) => setF({ ...f, activo: e.target.checked })} /> Activo para las tiendas
        </label>
        <button onClick={() => void guardar()} className="df-btn-primary" style={{ background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 8, padding: '10px 16px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>Guardar</button>
        <button onClick={() => void probar()} disabled={!c?.conectado} title="Guarda primero los cambios" style={{ background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '10px 14px', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, cursor: c?.conectado ? 'pointer' : 'default', opacity: c?.conectado ? 1 : 0.5 }}>Probar conexión</button>
        {msg && <span style={{ fontSize: 12.5, color: msg.startsWith('✓') ? 'var(--df-brand-dark)' : msg.endsWith('…') ? 'var(--df-text-muted)' : 'var(--df-danger)', fontWeight: 600 }}>{msg}</span>}
      </div>
    </div>
  );
}
