import { useId } from 'react';
import logo from '../assets/logo.png';

/**
 * Decoración de Navidad (solo diseño, no cambia ninguna función): gorro en el logo,
 * guirnalda de luces sobre la barra de arriba y unos copos de nieve suaves.
 * Se enciende sola del 1 de diciembre al 6 de enero y se apaga sola el resto del año.
 */
export function esNavidad(hoy = new Date()): boolean {
  const mes = hoy.getMonth(), dia = hoy.getDate();
  return mes === 11 || (mes === 0 && dia <= 6);
}
export const NAVIDAD = esNavidad();

/** Gorro de Navidad dibujado a mano (rojo con sombra, borde y pompón de peluche). */
function Gorro() {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 104 92"
      style={{ position: 'absolute', left: '50%', top: '-27%', width: '60%', overflow: 'visible', transform: 'rotate(27deg)', transformOrigin: '45% 72%', pointerEvents: 'none', filter: 'drop-shadow(0 1px 1.5px rgba(2,6,23,.45))' }}
    >
      <defs>
        <linearGradient id={`${id}r`} x1="0.15" y1="0.1" x2="0.85" y2="1">
          <stop offset="0" stopColor="#F87171" />
          <stop offset="0.45" stopColor="#DC2626" />
          <stop offset="1" stopColor="#991B1B" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#DCE3EC" />
        </linearGradient>
      </defs>
      {/* Cuerpo: sube desde el borde y la punta cae hacia la derecha. */}
      <path d="M14 62 C16 36 34 12 56 10 C73 9 85 21 91 41 C83 33 75 31 69 35 C76 45 79 54 80 62 Z" fill={`url(#${id}r)`} stroke="#7F1D1D" strokeWidth="2.5" strokeLinejoin="round" />
      {/* Pliegue donde dobla la punta. */}
      <path d="M69 35 C63 30 55 29 48 32" fill="none" stroke="#7F1D1D" strokeOpacity=".55" strokeWidth="2.5" strokeLinecap="round" />
      {/* Brillo. */}
      <path d="M27 44 C32 30 42 20 54 17" fill="none" stroke="#FECACA" strokeOpacity=".7" strokeWidth="3.5" strokeLinecap="round" />
      {/* Borde de peluche. */}
      <rect x="5" y="53" width="84" height="24" rx="12" fill={`url(#${id}b)`} stroke="#94A3B8" strokeWidth="1.6" />
      {/* Pompón. */}
      <circle cx="92" cy="45" r="10.5" fill={`url(#${id}b)`} stroke="#94A3B8" strokeWidth="1.6" />
    </svg>
  );
}

/** Logo de DealFlow; en temporada de Navidad lleva gorro. Mismo tamaño que el <img> que reemplaza. */
export function LogoDF({ ancho, alto, alt = 'DealFlow', style }: { ancho: number; alto: number; alt?: string; style?: React.CSSProperties }) {
  return (
    <span style={{ position: 'relative', display: 'inline-flex', width: ancho, height: alto, flexShrink: 0 }}>
      <img src={logo} alt={alt} style={{ width: '100%', height: '100%', objectFit: 'contain', ...style }} />
      {NAVIDAD && <Gorro />}
    </span>
  );
}

const COLORES_LUZ = ['#EF4444', '#F59E0B', '#10B981', '#3B82F6'];
const TRAMO = 46; // ancho de cada tramo de cable con su bombillo
const TRAMOS = Array.from({ length: 64 }, (_, i) => i);

/** Guirnalda de luces: un cable que cuelga en ondas con un bombillo en cada onda. */
export function LucesNavidad({ fondo = 'var(--df-surface)', alto = 26 }: { fondo?: string; alto?: number }) {
  if (!NAVIDAD) return null;
  return (
    <div aria-hidden="true" className="df-luces" style={{ height: alto, background: fondo }}>
      {TRAMOS.map((i) => {
        const c = COLORES_LUZ[i % COLORES_LUZ.length];
        return (
          <svg key={i} width={TRAMO} height="26" viewBox="0 0 46 26" style={{ flexShrink: 0, overflow: 'visible' }}>
            <path d="M0 1.5 Q23 13 46 1.5" fill="none" stroke="#475569" strokeWidth="1.6" />
            <rect x="20.4" y="6.4" width="5.2" height="4.2" rx="1" fill="#334155" />
            <g className="df-luz" style={{ animationDelay: `${-((i * 7) % 12) / 4}s` }}>
              <circle cx="23" cy="16" r="9" fill={c} opacity=".22" />
              <path d="M23 10 C27.2 10 28.4 14.6 27.4 18 C26.6 20.8 24.8 22.6 23 22.6 C21.2 22.6 19.4 20.8 18.6 18 C17.6 14.6 18.8 10 23 10 Z" fill={c} />
              <path d="M21 13.2 C20.2 14.4 20 16 20.4 17.4" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="1.1" strokeLinecap="round" />
            </g>
          </svg>
        );
      })}
    </div>
  );
}

// Copos fijos (no al azar) para que la nevada se vea igual en cada carga: posición, tamaño, duración, desfase, opacidad.
const COPOS: [number, number, number, number, number][] = [
  [5, 6.5, 14, 8.7, 0.9], [76, 8, 19, 6.5, 0.6], [22, 3.6, 17, 15.3, 0.6], [1.5, 6.5, 18, 8.9, 0.7], [34, 4.1, 16, 11.6, 0.6],
  [66, 4.9, 18, 2.2, 0.6], [14, 8.5, 11, 13.8, 0.7], [58, 5.6, 12, 0, 0.6], [49, 3.7, 20, 6.3, 0.6], [41, 3.9, 14, 10.3, 0.7],
  [71, 8.5, 12, 5.7, 0.8], [88, 7.8, 13, 14.5, 0.8], [94, 7.5, 15, 4.4, 0.6], [83, 4.6, 18, 10.8, 0.8],
];

/** Nevada suave por encima de la pantalla; no estorba los clics. */
export function NieveNavidad() {
  if (!NAVIDAD) return null;
  return (
    <div aria-hidden="true" className="df-nieve">
      {COPOS.map(([x, t, dur, des, op], i) => (
        <span key={i} style={{ left: `${x}%`, width: t, height: t, opacity: op, animationDuration: `${dur}s`, animationDelay: `-${des}s` }} />
      ))}
    </div>
  );
}
