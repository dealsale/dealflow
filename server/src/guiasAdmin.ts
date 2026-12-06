/**
 * Panel de guías generadas (solo superadmin): todas las guías de todas las tiendas, con filtros
 * por fechas, transportadora, departamento, ciudad, tienda y quién despachó. Sirve para ver el
 * volumen por ciudad y transportadora y negociar convenios con las transportadoras.
 */
import { db } from './db.js';

type Fila = Record<string, unknown>;
const txt = (v: unknown) => (v == null ? '' : String(v));
const norm = (s: string) => txt(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Clave para agrupar transportadoras escritas distinto («Inter Rapidísimo», «INTERRAPIDISIMO S.A.»). */
const claveTransp = (s: string) => norm(s).replace(/\b(s a s|s a|sas|sa|ltda|logistica|express)\b/g, '').replace(/\s+/g, '');
/** Clave para agrupar ciudades escritas distinto («Bogotá», «BOGOTA D.C.», «Bogotá, Distrito Capital»). */
const claveCiudad = (s: string) => norm(s).replace(/\b(d c|dc|distrito capital|distrito turistico y cultural|distrito especial)\b/g, '').replace(/\s+/g, ' ').trim() || 'sin ciudad';
// Nombres que no son una transportadora (la plataforma por la que salió, sin dato del transportista).
const SIN_DATO = new Set(['', 'dropi', 'effi', 'shopify', 'manual', 'woocommerce', 'skydropx', 'dealflow', 'dealshop', 'otra', 'otro']);

export interface FiltrosGuias { desde: string; hasta: string; transportadora: string; departamento: string; ciudad: string; tienda: string; despacho: string; estado: string; q: string }

const fechaValida = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(txt(v)) ? txt(v) : '');
const hoyCO = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);

export function leerFiltros(q: Fila): FiltrosGuias {
  const hasta = fechaValida(q.hasta) || hoyCO();
  const desde = fechaValida(q.desde) || new Date(new Date(`${hasta}T12:00:00Z`).getTime() - 29 * 86400e3).toISOString().slice(0, 10);
  const c = (k: string) => txt(q[k]).slice(0, 80);
  return { desde, hasta, transportadora: c('transportadora'), departamento: c('departamento'), ciudad: c('ciudad'), tienda: c('tienda'), despacho: c('despacho'), estado: c('estado'), q: c('q') };
}

/** En qué va la guía, en 4 grupos fáciles de leer. */
function grupoEstado(estado: string): 'entregada' | 'devuelta' | 'novedad' | 'encamino' {
  if (estado === 'Entregado') return 'entregada';
  if (estado === 'Devuelto') return 'devuelta';
  if (estado === 'Novedad') return 'novedad';
  return 'encamino';
}

const NOMBRE_DESPACHO: Record<string, string> = { dropi: 'Dropi', effi: 'Effi', skydropx: 'Skydropx', bodegadf: 'DealShop', dealshop: 'DealShop', manual: 'Manual' };

interface Guia {
  id: string; numero: number; tienda: string; tiendaId: string; cliente: string; ciudad: string; departamento: string; transportadora: string; claveT: string;
  claveC: string; guia: string; estado: string; grupo: ReturnType<typeof grupoEstado>; envio: number; total: number; despacho: string; fecha: string;
}

function guiasDelPeriodo(f: FiltrosGuias): Guia[] {
  // Fecha de la guía: cuando se generó (guia_at); las más viejas no la tienen y usan la del pedido.
  const desdeUtc = `${f.desde} 05:00:00`;
  const hastaUtc = new Date(new Date(`${f.hasta}T05:00:00Z`).getTime() + 86400e3).toISOString().replace('T', ' ').slice(0, 19);
  const filas = db.prepare(`SELECT o.id, o.numero, o.store_id, s.nombre AS tienda, o.cliente, o.ciudad, o.departamento, o.transportadora, o.despacho_proveedor,
      COALESCE(NULLIF(o.guia,''), NULLIF(o.guia_proveedor,'')) AS guia, o.estado, o.envio, o.total, COALESCE(NULLIF(o.guia_at,''), o.created_at) AS fecha
    FROM orders o JOIN stores s ON s.id = o.store_id
    WHERE (COALESCE(o.guia,'') != '' OR COALESCE(o.guia_proveedor,'') != '') AND o.estado != 'Cancelado'
      AND COALESCE(NULLIF(o.guia_at,''), o.created_at) >= ? AND COALESCE(NULLIF(o.guia_at,''), o.created_at) < ?
    ORDER BY fecha DESC LIMIT 100000`).all(desdeUtc, hastaUtc) as Fila[];
  return filas.map((o) => {
    const t = txt(o.transportadora).trim();
    const sinDato = SIN_DATO.has(norm(t));
    const ciudad = txt(o.ciudad).trim();
    return {
      id: txt(o.id), numero: Number(o.numero) || 0, tienda: txt(o.tienda), tiendaId: txt(o.store_id), cliente: txt(o.cliente), ciudad: ciudad || 'Sin ciudad',
      departamento: txt(o.departamento).trim() || 'Sin departamento', transportadora: sinDato ? 'Sin dato' : t, claveT: sinDato ? 'sindato' : claveTransp(t),
      claveC: claveCiudad(ciudad), guia: txt(o.guia), estado: txt(o.estado), grupo: grupoEstado(txt(o.estado)), envio: Number(o.envio) || 0, total: Number(o.total) || 0,
      despacho: NOMBRE_DESPACHO[norm(txt(o.despacho_proveedor)).replace(/\s/g, '')] || (txt(o.despacho_proveedor) || 'Manual u otro'), fecha: txt(o.fecha).replace(' ', 'T') + 'Z',
    };
  });
}

/** El nombre que más se repite para cada clave (así se muestra «Interrapidísimo» y no la variante rara). */
function nombresMasUsados(lista: Guia[], clave: (g: Guia) => string, nombre: (g: Guia) => string): Map<string, string> {
  const cuenta = new Map<string, Map<string, number>>();
  for (const g of lista) {
    const k = clave(g);
    const m = cuenta.get(k) || new Map<string, number>();
    m.set(nombre(g), (m.get(nombre(g)) || 0) + 1);
    cuenta.set(k, m);
  }
  const r = new Map<string, string>();
  for (const [k, m] of cuenta) r.set(k, [...m].sort((a, b) => b[1] - a[1])[0][0]);
  return r;
}

function filtrar(todas: Guia[], f: FiltrosGuias): Guia[] {
  const q = norm(f.q);
  const nd = norm(f.departamento);
  return todas.filter((g) => (!f.transportadora || g.claveT === f.transportadora)
    && (!f.ciudad || g.claveC === f.ciudad)
    && (!nd || norm(g.departamento) === nd)
    && (!f.tienda || g.tiendaId === f.tienda)
    && (!f.despacho || g.despacho === f.despacho)
    && (!f.estado || g.grupo === f.estado)
    && (!q || norm(`${g.guia} ${g.cliente} ${g.numero} ${g.tienda} ${g.ciudad}`).includes(q)));
}

interface Conteo { guias: number; entregadas: number; devueltas: number; novedades: number; enCamino: number; envio: number; conEnvio: number }
const nuevoConteo = (): Conteo => ({ guias: 0, entregadas: 0, devueltas: 0, novedades: 0, enCamino: 0, envio: 0, conEnvio: 0 });
function sumar(c: Conteo, g: Guia) {
  c.guias++;
  if (g.grupo === 'entregada') c.entregadas++; else if (g.grupo === 'devuelta') c.devueltas++; else if (g.grupo === 'novedad') c.novedades++; else c.enCamino++;
  if (g.envio > 0) { c.envio += g.envio; c.conEnvio++; }
}
/** Efectividad: de las guías que ya terminaron (entregadas o devueltas), cuántas se entregaron. */
const resumenConteo = (c: Conteo) => ({
  guias: c.guias, entregadas: c.entregadas, devueltas: c.devueltas, novedades: c.novedades, enCamino: c.enCamino,
  efectividad: c.entregadas + c.devueltas ? Math.round((c.entregadas / (c.entregadas + c.devueltas)) * 1000) / 10 : null,
  envioPromedio: c.conEnvio ? Math.round(c.envio / c.conEnvio) : 0,
});

export function panelGuias(f: FiltrosGuias) {
  const todas = guiasDelPeriodo(f);
  const nombreT = nombresMasUsados(todas, (g) => g.claveT, (g) => g.transportadora);
  const nombreC = nombresMasUsados(todas, (g) => g.claveC, (g) => g.ciudad);
  const lista = filtrar(todas, f);

  const total = nuevoConteo();
  const porT = new Map<string, Conteo>();
  const porC = new Map<string, { conteo: Conteo; departamento: string; porT: Map<string, number> }>();
  const porD = new Map<string, Conteo>();
  const porDia = new Map<string, number>();
  for (const g of lista) {
    sumar(total, g);
    const t = porT.get(g.claveT) || nuevoConteo(); sumar(t, g); porT.set(g.claveT, t);
    const c = porC.get(g.claveC) || { conteo: nuevoConteo(), departamento: g.departamento, porT: new Map<string, number>() };
    sumar(c.conteo, g); c.porT.set(g.claveT, (c.porT.get(g.claveT) || 0) + 1); porC.set(g.claveC, c);
    const d = porD.get(g.departamento) || nuevoConteo(); sumar(d, g); porD.set(g.departamento, d);
    const dia = new Date(new Date(g.fecha).getTime() - 5 * 3600e3).toISOString().slice(0, 10);
    porDia.set(dia, (porDia.get(dia) || 0) + 1);
  }
  const transportadoras = [...porT].map(([clave, c]) => ({ clave, nombre: nombreT.get(clave) || clave, ...resumenConteo(c) })).sort((a, b) => b.guias - a.guias);
  const ciudades = [...porC].map(([clave, x]) => ({
    clave, nombre: nombreC.get(clave) || clave, departamento: x.departamento, ...resumenConteo(x.conteo),
    porTransportadora: [...x.porT].map(([k, n]) => ({ clave: k, nombre: nombreT.get(k) || k, guias: n })).sort((a, b) => b.guias - a.guias),
  })).sort((a, b) => b.guias - a.guias);
  const departamentos = [...porD].map(([nombre, c]) => ({ nombre, ...resumenConteo(c) })).sort((a, b) => b.guias - a.guias);

  // Opciones de los filtros: con todo el periodo, para que no desaparezcan al elegir una.
  const opT = new Map<string, number>(); const opC = new Map<string, number>(); const opD = new Map<string, number>(); const opS = new Map<string, { nombre: string; n: number }>(); const opP = new Map<string, number>();
  for (const g of todas) {
    opT.set(g.claveT, (opT.get(g.claveT) || 0) + 1);
    if (!f.departamento || norm(g.departamento) === norm(f.departamento)) opC.set(g.claveC, (opC.get(g.claveC) || 0) + 1);
    opD.set(g.departamento, (opD.get(g.departamento) || 0) + 1);
    const s = opS.get(g.tiendaId) || { nombre: g.tienda, n: 0 }; s.n++; opS.set(g.tiendaId, s);
    opP.set(g.despacho, (opP.get(g.despacho) || 0) + 1);
  }
  const orden = <T extends { n: number }>(a: T[]) => a.sort((x, y) => y.n - x.n);
  return {
    desde: f.desde, hasta: f.hasta,
    resumen: { ...resumenConteo(total), ciudades: porC.size, transportadoras: porT.size, recaudo: lista.reduce((s, g) => s + g.total, 0) },
    transportadoras, ciudades: ciudades.slice(0, 500), departamentos,
    porDia: [...porDia].sort((a, b) => a[0].localeCompare(b[0])).map(([dia, n]) => ({ dia, n })),
    opciones: {
      transportadoras: orden([...opT].map(([clave, n]) => ({ clave, nombre: nombreT.get(clave) || clave, n }))),
      ciudades: orden([...opC].map(([clave, n]) => ({ clave, nombre: nombreC.get(clave) || clave, n }))),
      departamentos: orden([...opD].map(([nombre, n]) => ({ nombre, n }))),
      tiendas: orden([...opS].map(([id, s]) => ({ id, nombre: s.nombre, n: s.n }))),
      despachos: orden([...opP].map(([nombre, n]) => ({ nombre, n }))),
    },
    totalLista: lista.length,
    guias: lista.slice(0, 3000).map(({ claveT: _t, claveC: _c, tiendaId: _s, ...g }) => g),
  };
}

const csvCelda = (v: unknown) => { const s = txt(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const ETIQUETA_GRUPO = { entregada: 'Entregada', devuelta: 'Devuelta', novedad: 'Novedad', encamino: 'En camino' };

/** Todas las guías filtradas en CSV (Excel), sin el tope de la pantalla. */
export function csvGuias(f: FiltrosGuias): string {
  const lista = filtrar(guiasDelPeriodo(f), f);
  const cab = ['Fecha guía', 'Tienda', 'Pedido', 'Cliente', 'Ciudad', 'Departamento', 'Transportadora', 'Guía', 'Estado', 'Grupo', 'Despachó', 'Envío', 'Valor pedido'];
  const filas = lista.map((g) => [new Date(new Date(g.fecha).getTime() - 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), g.tienda, `DF-${g.numero}`, g.cliente, g.ciudad, g.departamento,
    g.transportadora, g.guia, g.estado, ETIQUETA_GRUPO[g.grupo], g.despacho, g.envio, g.total].map(csvCelda).join(','));
  return '﻿' + [cab.join(','), ...filas].join('\r\n');
}
