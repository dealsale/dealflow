import type { PedidoCocina } from './api';

/**
 * Comandas impresas del restaurante (impresora térmica de 80 mm o 58 mm).
 * Se imprime desde un marco oculto, así no se abre otra ventana. El ancho del rollo y si se
 * imprimen solas se guardan en este computador: cada equipo tiene su propia impresora.
 */

export type AnchoRollo = '80' | '58';
const K_ANCHO = 'df-comanda-ancho';
const K_AUTO = 'df-comanda-auto';
const K_IMPRESAS = 'df-comanda-impresas';

const leer = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const escribir = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* modo privado */ } };

export const anchoRollo = (): AnchoRollo => (leer(K_ANCHO) === '58' ? '58' : '80');
export const guardarAnchoRollo = (a: AnchoRollo) => escribir(K_ANCHO, a);
export const comandaAutomatica = () => leer(K_AUTO) === '1';
export function guardarComandaAutomatica(v: boolean) {
  escribir(K_AUTO, v ? '1' : '0');
  window.dispatchEvent(new Event('df-comanda-auto'));
}

/** Pedidos que ya se imprimieron en este computador (para no repetirlos al recargar). */
export function yaImpresas(): Set<string> {
  try { return new Set(JSON.parse(leer(K_IMPRESAS) || '[]') as string[]); } catch { return new Set(); }
}
export function marcarImpresas(ids: string[]) {
  const s = yaImpresas();
  for (const id of ids) { s.delete(id); s.add(id); }
  escribir(K_IMPRESAS, JSON.stringify([...s].slice(-300)));
}

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const pesos = (n: number) => '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');
const celular = (t: string) => { const d = String(t || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : t; };
/** Quita los emojis: muchas impresoras térmicas los imprimen como cuadritos. */
const sinEmoji = (s: string) => String(s || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();

/** Las partes de la nota del pedido: «💵 Efectivo (paga con…)» y «📝 indicaciones». */
function partesNota(nota: string) {
  const partes = String(nota || '').split('|').map((x) => x.trim());
  const pago = partes.find((x) => x.startsWith('💵'));
  return {
    pago: pago ? sinEmoji(pago) : '',
    notas: partes.filter((x) => x.startsWith('📝')).map((x) => sinEmoji(x)).join(' · '),
  };
}

export function htmlComanda(p: PedidoCocina, tienda: string, ancho: AnchoRollo): string {
  const fecha = new Date(p.creado);
  const cuando = isNaN(fecha.getTime()) ? '' : fecha.toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const origen = p.entrega === 'mesa' ? 'QR de la mesa' : p.origen === 'web' ? 'Carta en línea' : p.origen === 'manual' ? 'Pedido manual' : 'WhatsApp';
  const tipo = p.entrega === 'mesa' ? sinEmoji(p.mesa || 'Mesa') : p.entrega === 'recoger' ? 'Para recoger' : 'Domicilio';
  const { pago, notas } = partesNota(p.nota);
  const subtotal = p.items.reduce((s, it) => s + it.qty * (it.precio || 0), 0);
  const fila = (a: string, b: string, cls = '') => `<div class="f ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const w = ancho === '58' ? 48 : 72;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Comanda DF-${p.numero}</title><style>
@page{size:${ancho}mm auto;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;padding:3mm ${ancho === '58' ? 2 : 4}mm 6mm;width:${w + (ancho === '58' ? 4 : 8)}mm;font-family:Arial,Helvetica,sans-serif;color:#000;font-size:${ancho === '58' ? 11 : 12.5}px;line-height:1.3}
.c{text-align:center}.tienda{font-weight:800;font-size:1.25em;text-transform:uppercase}
.num{font-size:2.6em;font-weight:900;letter-spacing:.5px;margin:2px 0}
.tipo{display:inline-block;background:#000;color:#fff;font-weight:800;font-size:1.25em;padding:3px 10px;border-radius:4px;margin:2px 0 4px}
.l{border-top:1px dashed #000;margin:6px 0}
.it{display:flex;gap:6px;margin:4px 0;font-size:1.15em}.it b{min-width:2.2em}.it span:nth-child(2){flex:1;font-weight:700}.it span:last-child{white-space:nowrap}
.nota{border:2px solid #000;padding:5px 7px;font-weight:800;font-size:1.1em;margin:6px 0}
.f{display:flex;justify-content:space-between;gap:8px}.tot{font-weight:900;font-size:1.3em;margin-top:2px}
.d{margin:2px 0}.d b{font-weight:800}
</style></head><body>
<div class="c"><div class="tienda">${esc(sinEmoji(tienda))}</div><div>COMANDA</div><div class="num">DF-${p.numero}</div><div class="tipo">${esc(tipo)}</div><div>${esc(cuando)} · ${esc(origen)}</div></div>
<div class="l"></div>
${p.items.map((it) => `<div class="it"><b>${it.qty}x</b><span>${esc(sinEmoji(it.nombre))}</span>${it.precio ? `<span>${pesos(it.qty * it.precio)}</span>` : ''}</div>`).join('')}
${notas ? `<div class="nota">NOTA: ${esc(notas)}</div>` : ''}
<div class="l"></div>
${p.entrega !== 'mesa' ? `${p.cliente ? `<div class="d"><b>Cliente:</b> ${esc(sinEmoji(p.cliente))}</div>` : ''}${p.tel ? `<div class="d"><b>Cel:</b> ${esc(celular(p.tel))}</div>` : ''}${p.entrega === 'domicilio' && (p.direccion || p.barrio) ? `<div class="d"><b>Dirección:</b> ${esc(p.direccion)}${p.barrio ? `<br><b>Barrio:</b> ${esc(p.barrio)}` : ''}</div>` : ''}<div class="l"></div>` : p.cliente ? `<div class="d"><b>Nombre:</b> ${esc(sinEmoji(p.cliente))}</div><div class="l"></div>` : ''}
${p.entrega === 'domicilio' ? fila('Subtotal', pesos(subtotal)) + fila('Domicilio', p.domicilio ? pesos(p.domicilio) : 'Gratis') : ''}
${fila('TOTAL', pesos(p.total), 'tot')}
${pago ? `<div class="d" style="margin-top:4px"><b>Pago:</b> ${esc(pago)}</div>` : p.pago ? `<div class="d" style="margin-top:4px"><b>Pago:</b> ${esc(p.pago)}</div>` : ''}
<div class="l"></div><div class="c" style="font-size:.9em">Impreso ${esc(new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' }))}</div>
</body></html>`;
}

// Una comanda a la vez: si entran varios pedidos juntos, salen uno detrás de otro.
let cola: Promise<void> = Promise.resolve();

export function imprimirComanda(p: PedidoCocina, tienda: string): Promise<void> {
  const html = htmlComanda(p, tienda, anchoRollo());
  cola = cola.then(() => new Promise<void>((listo) => {
    const marco = document.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    let hecho = false;
    const terminar = () => { if (hecho) return; hecho = true; setTimeout(() => { marco.remove(); listo(); }, 800); };
    marco.onload = () => {
      const w = marco.contentWindow;
      if (!w) return terminar();
      w.onafterprint = terminar;
      setTimeout(() => { try { w.focus(); w.print(); } catch { /* sin impresión */ } terminar(); }, 150);
    };
    marco.srcdoc = html;
    document.body.appendChild(marco);
    setTimeout(terminar, 60000); // por si el navegador nunca avisa
  }));
  marcarImpresas([p.id]);
  return cola;
}
