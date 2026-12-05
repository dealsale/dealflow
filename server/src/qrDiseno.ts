import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { DATA_DIR } from './db.js';
import type { DisenoQR } from './restaurante.js';

/**
 * QR con el diseño del restaurante: color, fondo, forma de los puntos y su logo al centro.
 * Se dibuja como SVG y se pasa a PNG (para descargar e imprimir).
 * Si los colores no se leen bien (poco contraste o puntos más claros que el fondo),
 * se usan negro sobre blanco: un QR bonito que no escanea no sirve.
 */

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** ¿Se puede escanear con estos colores? (puntos oscuros sobre fondo claro, con contraste). */
export function coloresLegibles(color: string, fondo: string): boolean {
  const a = lum(color), b = lum(fondo);
  return a < b && (b + 0.05) / (a + 0.05) >= 3.5;
}

// Logos ya preparados (PNG pequeño en base64), para no leerlos y achicarlos en cada QR.
const logos = new Map<string, string>();
async function logoBase64(src: string): Promise<string> {
  if (!src) return '';
  if (logos.has(src)) return logos.get(src)!;
  let buf: Buffer | null = null;
  try {
    const m = /^\/l\/media\/([^/]+)\/([^/?#]+)/.exec(src);
    if (m) {
      const p = path.resolve(DATA_DIR, 'landings-media', m[1].replace(/[^a-zA-Z0-9_-]/g, ''), path.basename(decodeURIComponent(m[2])));
      if (existsSync(p)) buf = readFileSync(p);
    } else if (/^https:\/\//i.test(src)) {
      const r = await fetch(src, { signal: AbortSignal.timeout(4000) });
      if (r.ok && Number(r.headers.get('content-length') || 0) < 4_000_000) buf = Buffer.from(await r.arrayBuffer());
    }
  } catch { buf = null; }
  let b64 = '';
  if (buf) {
    try { b64 = (await sharp(buf).resize(220, 220, { fit: 'cover' }).png().toBuffer()).toString('base64'); } catch { b64 = ''; }
  }
  if (logos.size > 300) logos.clear();
  logos.set(src, b64);
  return b64;
}

/** El QR como SVG. */
export async function qrSvg(texto: string, d: DisenoQR, logoSrc = ''): Promise<{ svg: string; ajustado: boolean }> {
  const legible = coloresLegibles(d.color, d.fondo);
  const color = legible ? d.color : '#111111';
  const fondo = legible ? d.fondo : '#ffffff';
  const logo = d.logo ? await logoBase64(logoSrc) : '';
  const qr = QRCode.create(texto, { errorCorrectionLevel: logo ? 'H' : 'M' });
  const n = qr.modules.size;
  const M = 3; // margen (zona en blanco alrededor)
  const tot = n + M * 2;
  const enOjo = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  // Hueco del logo: ~22 % del lado, centrado (con corrección alta el QR se sigue leyendo).
  let L = logo ? Math.round(n * 0.22) : 0;
  if (L && L % 2 !== n % 2) L += 1;
  const ini = (n - L) / 2;
  const enLogo = (r: number, c: number) => L > 0 && r >= ini - 1 && r < ini + L + 1 && c >= ini - 1 && c < ini + L + 1;

  const partes: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.modules.get(r, c) || enOjo(r, c) || enLogo(r, c)) continue;
      const x = c + M, y = r + M;
      if (d.estilo === 'puntos') partes.push(`<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.44"/>`);
      else if (d.estilo === 'redondo') partes.push(`<rect x="${x + 0.04}" y="${y + 0.04}" width="0.92" height="0.92" rx="0.32"/>`);
      else partes.push(`<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`);
    }
  }
  // Los 3 «ojos» de las esquinas.
  const radios = d.estilo === 'puntos' ? [3.5, 2.5, 1.5] : d.estilo === 'redondo' ? [2, 1.4, 1] : [0, 0, 0];
  const ojo = (r: number, c: number) => {
    const x = c + M, y = r + M;
    return `<rect x="${x}" y="${y}" width="7" height="7" rx="${radios[0]}" fill="${color}"/>`
      + `<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="${radios[1]}" fill="${fondo}"/>`
      + `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="${radios[2]}" fill="${color}"/>`;
  };
  const ojos = ojo(0, 0) + ojo(0, n - 7) + ojo(n - 7, 0);
  let centro = '';
  if (logo) {
    const x = ini + M, y = ini + M;
    centro = `<rect x="${x - 0.6}" y="${y - 0.6}" width="${L + 1.2}" height="${L + 1.2}" rx="${(L + 1.2) * 0.22}" fill="${fondo}"/>`
      + `<clipPath id="cl"><rect x="${x}" y="${y}" width="${L}" height="${L}" rx="${L * 0.2}"/></clipPath>`
      + `<image href="data:image/png;base64,${logo}" x="${x}" y="${y}" width="${L}" height="${L}" preserveAspectRatio="xMidYMid slice" clip-path="url(#cl)"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tot} ${tot}" shape-rendering="geometricPrecision">`
    + `<rect width="${tot}" height="${tot}" fill="${fondo}"/><g fill="${color}">${partes.join('')}</g>${ojos}${centro}</svg>`;
  return { svg, ajustado: !legible };
}

// QR ya dibujados: se piden seguido (pantalla de mesas, imprimir) y casi nunca cambian.
const hechos = new Map<string, string>();
/** El QR como imagen PNG (data URL), lista para mostrar, descargar o imprimir. */
export async function qrPng(texto: string, d: DisenoQR, logoSrc = '', ancho = 720): Promise<string> {
  const clave = JSON.stringify([texto, d, logoSrc, ancho]);
  const ya = hechos.get(clave);
  if (ya) return ya;
  const { svg } = await qrSvg(texto, d, logoSrc);
  const png = await sharp(Buffer.from(svg), { density: 300 }).resize(ancho, ancho).png().toBuffer();
  const url = `data:image/png;base64,${png.toString('base64')}`;
  if (hechos.size > 400) hechos.clear();
  hechos.set(clave, url);
  return url;
}
