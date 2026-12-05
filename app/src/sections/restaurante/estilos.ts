import type React from 'react';

/** Estilos compartidos de las pantallas del restaurante. */
export const card: React.CSSProperties = { background: 'var(--df-surface)', border: '1px solid var(--df-border)', borderRadius: 14, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 };
export const titulo: React.CSSProperties = { fontWeight: 800, fontSize: 15.5, color: 'var(--df-text-strong)' };
export const ayuda: React.CSSProperties = { fontSize: 12.5, color: 'var(--df-text-muted)', lineHeight: 1.5 };
export const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--df-border)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13.5, background: 'var(--df-surface)', color: 'var(--df-text)' };
export const btnS: React.CSSProperties = { background: 'var(--df-surface)', color: 'var(--df-text-strong)', border: '1px solid var(--df-border)', borderRadius: 8, padding: '7px 12px', fontFamily: 'inherit', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6 };
export const btnP: React.CSSProperties = { background: 'var(--df-brand)', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 18px', fontFamily: 'inherit', fontWeight: 800, fontSize: 14, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' };
export const etiqueta: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, color: 'var(--df-text-body)', marginBottom: 5, display: 'block' };
export const h1: React.CSSProperties = { fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 4px' };
export const sub: React.CSSProperties = { color: 'var(--df-text-muted)', fontSize: 14, margin: 0 };
export const pesos = (n: number) => '$' + Math.round(n || 0).toLocaleString('es-CO');
export const numero = (v: string) => Math.max(0, Number(String(v).replace(/\D/g, '')) || 0);
export const miles = (n: number) => (n ? n.toLocaleString('es-CO') : '');

/** Achica una foto antes de subirla (máx. 1200 px, JPEG): sube rápido y pesa poco. */
export function fotoLiviana(file: File, max = 1200): Promise<string> {
  return new Promise((ok, mal) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) return mal(new Error('Sube una foto JPG, PNG o WEBP.'));
    const lector = new FileReader();
    lector.onerror = () => mal(new Error('No se pudo leer la foto.'));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => mal(new Error('No se pudo leer la foto.'));
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d');
        if (!ctx) return ok(String(lector.result));
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(lector.result);
    };
    lector.readAsDataURL(file);
  });
}

/** Ventana encima de la pantalla (editor de plato, etc.). */
export const velo: React.CSSProperties = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 120, padding: 16 };
export const ventana: React.CSSProperties = { background: 'var(--df-surface)', borderRadius: 16, width: 620, maxWidth: '100%', maxHeight: '92vh', overflowY: 'auto', boxShadow: '0 30px 80px -20px rgba(0,0,0,.5)' };
