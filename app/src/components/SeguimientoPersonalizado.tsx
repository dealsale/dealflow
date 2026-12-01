import { useState } from 'react';
import { IcoTexto } from './Icono';
import { apiUpload, type ConfigSeguimiento, type PasoSeguimiento } from '../lib/api';

/**
 * Mensajes de actividad PERSONALIZADOS (Asistente → Cómo vende). Por defecto el asistente
 * escribe a los 5 min, 30 min y 1 h; aquí la tienda arma sus propios mensajes: cuándo
 * (tiempo sin responder, si no contestó el primer mensaje o después de algo que hizo el bot),
 * qué dice (lo redacta la IA o un texto fijo) y si lleva foto, video, audio o PDF.
 */

const nuevoId = () => Math.random().toString(36).slice(2, 10);

/** Los mismos tres de siempre, para arrancar desde lo que ya funciona. */
const PASOS_BASE = (): PasoSeguimiento[] => [
  { id: nuevoId(), cuando: 'silencio', espera: 5, unidad: 'min', contenido: 'ia' },
  { id: nuevoId(), cuando: 'silencio', espera: 30, unidad: 'min', contenido: 'ia' },
  { id: nuevoId(), cuando: 'silencio', espera: 1, unidad: 'h', contenido: 'ia' },
];

const MAX_PASOS = 10;
const MAX_MB = 15;

const selSt: React.CSSProperties = { border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, color: 'var(--df-text-strong)', background: 'var(--df-surface)' };
const inputSt: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '9px 11px', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.5, color: 'var(--df-text-strong)', background: 'var(--df-surface)', resize: 'vertical' };
const etiqueta: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 12, fontWeight: 600, marginBottom: 5 };

function Chips<T extends string>({ value, opciones, onPick }: { value: T; opciones: { v: T; t: string }[]; onPick: (v: T) => void }) {
  return (
    <div style={{ display: 'inline-flex', flexWrap: 'wrap', border: '1px solid var(--df-border)', borderRadius: 9, overflow: 'hidden' }}>
      {opciones.map((o) => (
        <button key={o.v} type="button" onClick={() => onPick(o.v)}
          style={{ background: value === o.v ? 'var(--df-brand)' : 'var(--df-surface)', color: value === o.v ? '#fff' : 'var(--df-text-body)', border: 'none', padding: '7px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
          {o.t}
        </button>
      ))}
    </div>
  );
}

/** Frase corta de cuándo sale el mensaje, para el encabezado de cada tarjeta. */
function resumen(p: PasoSeguimiento): string {
  const t = `${p.espera || 0} ${p.unidad === 'h' ? (Number(p.espera) === 1 ? 'hora' : 'horas') : 'min'}`;
  if (p.cuando === 'inicio') return `A los ${t} si no contestó el primer mensaje`;
  if (p.cuando === 'accion') return `${t} después de que el bot ${p.accion === 'precio' ? 'dio el precio' : p.accion === 'datos' ? 'pidió los datos de envío' : 'envió fotos o video'}, si no responde`;
  return `A los ${t} sin respuesta`;
}

function Adjunto({ media, onChange }: { media: PasoSeguimiento['media']; onChange: (m: PasoSeguimiento['media']) => void }) {
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState('');
  function elegir(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) { setError(`El archivo pesa más de ${MAX_MB} MB.`); return; }
    setError('');
    setSubiendo(true);
    const fr = new FileReader();
    fr.onload = () => void apiUpload(String(fr.result), f.name).then((r) => {
      setSubiendo(false);
      if (r.data?.url) onChange({ url: r.data.url, mime: f.type || 'application/octet-stream', nombre: f.name });
      else setError(r.error || 'No se pudo subir el archivo.');
    });
    fr.onerror = () => { setSubiendo(false); setError('No se pudo leer el archivo.'); };
    fr.readAsDataURL(f);
  }
  if (media?.url) {
    const tipo = media.mime.startsWith('image/') ? 'imagen' : media.mime.startsWith('video/') ? 'video' : media.mime.startsWith('audio/') ? 'audio' : 'documento';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 8, padding: 8 }}>
        {tipo === 'imagen' && <img src={media.url} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6 }} />}
        {tipo === 'video' && <video src={media.url} style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 6 }} muted />}
        {tipo === 'audio' && <audio src={media.url} controls style={{ height: 32, maxWidth: 220 }} />}
        <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--df-text-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {tipo !== 'imagen' && tipo !== 'audio' && <IcoTexto n={tipo === 'video' ? 'video' : 'documento'} tam={14} />}{media.nombre || 'Archivo'}
        </div>
        <span onClick={() => onChange(null)} className="df-danger-hover" title="Quitar archivo" style={{ color: 'var(--df-text-faint)', cursor: 'pointer', fontSize: 14, padding: 4 }}>✕</span>
      </div>
    );
  }
  return (
    <div>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px dashed var(--df-border-strong)', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, fontWeight: 600, color: 'var(--df-text-body)', cursor: subiendo ? 'wait' : 'pointer', background: 'var(--df-surface)' }}>
        <IcoTexto n="imagen" tam={14} />{subiendo ? 'Subiendo…' : 'Adjuntar foto, video, audio o PDF (opcional)'}
        <input type="file" accept="image/*,video/*,audio/*,application/pdf" disabled={subiendo} style={{ display: 'none' }}
          onChange={(ev) => { elegir(ev.target.files?.[0]); ev.target.value = ''; }} />
      </label>
      {error && <div style={{ color: 'var(--df-danger, #dc2626)', fontSize: 12, marginTop: 4 }}>{error}</div>}
    </div>
  );
}

function TarjetaPaso({ p, n, onChange, onQuitar }: { p: PasoSeguimiento; n: number; onChange: (patch: Partial<PasoSeguimiento>) => void; onQuitar?: () => void }) {
  return (
    <div style={{ background: 'var(--df-surface-2, var(--df-bg))', border: '1px solid var(--df-border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ background: 'var(--df-brand)', color: '#fff', borderRadius: 999, width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, flexShrink: 0 }}>{n}</span>
        <div style={{ flex: 1, fontWeight: 700, fontSize: 13 }}>{resumen(p)}</div>
        {onQuitar && <span onClick={onQuitar} className="df-danger-hover" title="Quitar este mensaje" style={{ color: 'var(--df-text-faint)', cursor: 'pointer', fontSize: 14, padding: 4 }}>✕</span>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={etiqueta}>¿Cuándo?</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <select value={p.cuando} onChange={(ev) => onChange({ cuando: ev.target.value as PasoSeguimiento['cuando'], accion: ev.target.value === 'accion' ? (p.accion || 'fotos') : undefined })} style={selSt}>
              <option value="silencio">Si deja de responder</option>
              <option value="inicio">Si no contestó el primer mensaje</option>
              <option value="accion">Después de que el bot…</option>
            </select>
            {p.cuando === 'accion' && (
              <select value={p.accion || 'fotos'} onChange={(ev) => onChange({ accion: ev.target.value as PasoSeguimiento['accion'] })} style={selSt}>
                <option value="fotos">envió fotos o video</option>
                <option value="precio">dio el precio</option>
                <option value="datos">pidió los datos de envío</option>
              </select>
            )}
          </div>
        </div>
        <div>
          <div style={etiqueta}>Esperar</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type="number" min={1} max={p.unidad === 'h' ? 23 : 1380} value={p.espera || ''} onChange={(ev) => onChange({ espera: Math.max(0, Number(ev.target.value) || 0) })} style={{ ...selSt, width: 76 }} />
            <select value={p.unidad} onChange={(ev) => onChange({ unidad: ev.target.value as 'min' | 'h' })} style={selSt}>
              <option value="min">minutos</option>
              <option value="h">horas</option>
            </select>
          </div>
        </div>
      </div>

      <div>
        <div style={etiqueta}>¿Qué le dice?</div>
        <Chips value={p.contenido} onPick={(v) => onChange({ contenido: v })} opciones={[{ v: 'ia', t: 'Lo escribe la IA según el chat' }, { v: 'texto', t: 'Mi propio mensaje' }]} />
        <div style={{ marginTop: 8 }}>
          {p.contenido === 'ia'
            ? <input className="df-input" value={p.guia || ''} onChange={(ev) => onChange({ guia: ev.target.value })} placeholder="Indicación para la IA (opcional). Ej: recuérdale que el envío es gratis hoy" style={inputSt} />
            : <textarea className="df-input" rows={2} value={p.texto || ''} onChange={(ev) => onChange({ texto: ev.target.value })} placeholder="Ej: ¡Hola {nombre}! Te dejo esta foto para que lo veas mejor 😊 ¿Te lo separo?" style={inputSt} />}
          {p.contenido === 'texto' && <div style={{ fontSize: 11.5, color: 'var(--df-text-faint)', marginTop: 3 }}>Escribe {'{nombre}'} y se cambia por el nombre del cliente.</div>}
        </div>
      </div>

      <Adjunto media={p.media} onChange={(m) => onChange({ media: m })} />
    </div>
  );
}

export function SeguimientoPersonalizado({ value, onChange }: { value: ConfigSeguimiento | undefined; onChange: (v: ConfigSeguimiento) => void }) {
  const personalizado = !!value?.personalizado;
  const pasos = value?.pasos || [];
  const set = (nuevos: PasoSeguimiento[]) => onChange({ ...value, personalizado: true, pasos: nuevos });

  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--df-border)', paddingTop: 12 }}>
      <Chips value={personalizado ? 'si' : 'no'} onPick={(v) => onChange(v === 'si' ? { ...value, personalizado: true, pasos: pasos.length ? pasos : PASOS_BASE() } : { ...value, personalizado: false })}
        opciones={[{ v: 'no', t: 'Automático (5 min, 30 min y 1 h)' }, { v: 'si', t: 'Personalizar' }]} />

      {personalizado && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--df-text-muted)', lineHeight: 1.5 }}>
            Cada mensaje sale una sola vez cada vez que el cliente deja de responder, y todos se detienen apenas él escribe. Por cuidar tu número: máximo 2 mensajes por cliente al día y solo dentro de las 24 h desde que el cliente escribió.
          </div>
          {pasos.map((p, i) => (
            <TarjetaPaso key={p.id} p={p} n={i + 1}
              onChange={(patch) => set(pasos.map((x) => (x.id === p.id ? { ...x, ...patch } : x)))}
              onQuitar={pasos.length > 1 ? () => set(pasos.filter((x) => x.id !== p.id)) : undefined} />
          ))}
          {pasos.length < MAX_PASOS && (
            <button type="button" onClick={() => set([...pasos, { id: nuevoId(), cuando: 'silencio', espera: 2, unidad: 'h', contenido: 'ia' }])} className="df-btn-outline-green"
              style={{ alignSelf: 'flex-start', background: 'var(--df-surface)', color: 'var(--df-brand)', border: '1px solid var(--df-brand)', borderRadius: 8, padding: '8px 14px', fontFamily: 'inherit', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
              + Agregar mensaje
            </button>
          )}
        </div>
      )}
    </div>
  );
}
