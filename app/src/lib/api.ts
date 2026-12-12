import { conEspera, textoDeUrl, ambitoDeUrl } from '../components/Proceso';
export interface ApiUser {
  id: string;
  email: string;
  nombre: string;
  role: 'VENDEDOR' | 'ADMIN' | 'SUPERADMIN' | 'SOPORTE' | 'MARKETING';
  storeId: string | null;
  /** true si es el dueño de la tienda; false si es un agente con permisos limitados */
  esDueno?: boolean;
  /** true si un admin está "entrando" a esta tienda (modo soporte) */
  impersonando?: boolean;
  /** nombre de la tienda cuando se está impersonando */
  tiendaNombre?: string;
  /** Foto de perfil (URL), opcional. */
  foto?: string;
  /** Permisos del rol en la tienda (el dueño los tiene todos). */
  permisos?: string[];
  /** Tipo de negocio de la tienda (ecommerce | restaurante). */
  tipoNegocio?: string;
}

/**
 * Detecta si el panel está servido por el backend (misma URL) y si hay
 * sesión activa. Si no hay API (demo estática o dev sin servidor),
 * devuelve available=false y el panel usa el modo demo local.
 */
export async function apiMe(): Promise<{ available: boolean; user: ApiUser | null }> {
  try {
    const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { available: false, user: null };
    if (r.ok) {
      const b = (await r.json()) as { user: ApiUser };
      return { available: true, user: b.user };
    }
    if (r.status === 401) return { available: true, user: null };
    return { available: false, user: null };
  } catch {
    return { available: false, user: null };
  }
}

export async function apiLogin(email: string, password: string): Promise<{ user?: ApiUser; error?: string }> {
  try {
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const b = (await r.json()) as { user?: ApiUser; error?: string };
    if (!r.ok) return { error: b.error || 'No pudimos iniciar sesión. Intenta de nuevo.' };
    return { user: b.user };
  } catch {
    return { error: 'No pudimos hablar con el servidor. Revisa tu conexión.' };
  }
}

export function apiLogout() {
  return fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
}

export async function apiUpdateMe(nombre: string): Promise<{ user?: ApiUser; error?: string }> {
  try {
    const r = await fetch('/api/me', { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }) });
    const b = (await r.json()) as { user?: ApiUser; error?: string };
    if (!r.ok) return { error: b.error || 'No pudimos guardar el nombre.' };
    return { user: b.user };
  } catch {
    return { error: 'No pudimos hablar con el servidor. Revisa tu conexión.' };
  }
}

export async function apiUploadAvatar(dataUrl: string): Promise<{ foto?: string; user?: ApiUser; error?: string }> {
  try {
    const r = await fetch('/api/me/foto', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) });
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      // El servidor (o un proxy delante) rechazó la petición antes de que
      // nuestro código respondiera JSON — lo típico cuando la foto pesa
      // demasiado. Mensaje claro en vez del genérico "revisa tu conexión".
      return { error: r.status === 413 || r.status === 0 ? 'Esa foto pesa demasiado para subirla. Prueba con una más liviana.' : 'El servidor rechazó la foto. Prueba con una más liviana o en otro formato.' };
    }
    const b = (await r.json()) as { foto?: string; user?: ApiUser; error?: string };
    if (!r.ok) return { error: b.error || 'No pudimos subir la foto.' };
    return { foto: b.foto, user: b.user };
  } catch {
    return { error: 'No pudimos hablar con el servidor. Revisa tu conexión.' };
  }
}

export const apiChangePassword = (actual: string, nueva: string) => req<{ ok: true }>('/api/me/password', 'POST', { actual, nueva });

async function req<T>(url: string, method: string, body?: unknown): Promise<{ data?: T; error?: string }> {
  // Guardados y procesos: ventana de "procesando" que bloquea la pantalla si tarda.
  const texto = method === 'GET' ? null : textoDeUrl(url, method);
  return texto ? conEspera(texto, reqBase<T>(url, method, body), ambitoDeUrl(url)) : reqBase<T>(url, method, body);
}

async function reqBase<T>(url: string, method: string, body?: unknown): Promise<{ data?: T; error?: string }> {
  try {
    const r = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const ct = r.headers.get('content-type') || '';
    const b = ct.includes('application/json') ? await r.json() : {};
    if (!r.ok) {
      const e = b as { error?: string; offline?: boolean; whatsapp?: string };
      // Pagos en línea apagados: se abre el aviso de pago offline con el WhatsApp de DealFlow.
      if (e.offline) void import('../components/PagoOffline').then((m) => m.avisarPagoOffline({ mensaje: e.error || '', whatsapp: e.whatsapp || '' }));
      return { error: e.error || 'Algo salió mal. Intenta de nuevo.' };
    }
    return { data: b as T };
  } catch {
    return { error: 'No pudimos hablar con el servidor. Revisa tu conexión.' };
  }
}

export interface AdminStore {
  id: string;
  tienda: string;
  correo: string;
  plan: string;
  ventas: number;
  activa: boolean;
  planEstado?: string;
  planVence?: string | null;
  creditos?: number;
  temaPremium?: boolean;
  oculta?: boolean;
  tipo?: 'ecommerce' | 'restaurante';
  diasRestantes?: number | null;
  inicialPagado?: boolean;
}
export interface AdminPlan {
  id: string;
  nombre: string;
  precio: number; // instalación (una vez)
  mensual?: number; // mensualidad
  incluyeTienda?: boolean; // incluye la Tienda en línea (no se paga aparte)
  visible?: boolean; // se ofrece a las tiendas nuevas
  orden?: number;
  features: string[];
  cuentas: number;
  tipo?: 'ecommerce' | 'restaurante'; // para qué negocio es el plan
}
export interface PlanEditable { nombre?: string; precio?: number; mensual?: number; incluyeTienda?: boolean; visible?: boolean; orden?: number; features?: string[]; tipo?: 'ecommerce' | 'restaurante' }

export interface ApiMensaje {
  id?: string;
  de: string;
  texto: string;
  hora: string;
  createdAt?: string;
  estado?: string;
  error?: string;
  tipo?: string;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaNombre?: string | null;
  citaTexto?: string;
  citaDe?: string;
  /** Quién del equipo de la tienda lo envió. */
  autor?: string;
}

// Anuncio del que llegó un chat (atribución de campaña). Solo viene cuando el
// cliente entró por una pauta (Click-to-WhatsApp / Click-to-Messenger/Instagram).
export interface Anuncio {
  id: string;
  titular: string;
  texto: string;
  media: string;
  mediaTipo: string;
  url: string;
  canal: string;
  ts: string;
}

export interface ApiLead {
  id: string;
  nombre: string;
  tel: string;
  etapa: string;
  asignado: string;
  etiqueta?: string;
  canal?: string;
  notaInterna?: string;
  productoOrigen?: string;
  anuncio?: Anuncio | null;
  promosOptin?: boolean;
  mensajes: ApiMensaje[];
  // Solo en modo resumen (sondeo liviano del Inbox): el servidor manda estos
  // en vez de todos los mensajes de cada chat.
  ultimo?: string;
  ultimoIso?: string | null;
  hora?: string;
  /** Aplica la ventana de 24 h de WhatsApp y cuándo escribió el cliente por última vez (UTC). */
  ventana24h?: boolean;
  ultClienteIso?: string | null;
  sinResponder?: number;
}

// ── Suscripción (pago de la tienda a DealFlow) ──
export interface Suscripcion {
  plan: string;
  precioInicial: number; // valor inicial (una vez)
  mensual: number; // renta mensual
  estado: 'sin_plan' | 'activa' | 'vencida';
  inicialPagado: boolean;
  vence: string | null;
  diasRestantes: number | null;
  bloqueado: boolean; // true = la tienda no puede usar la plataforma todavía
  primeraVez: boolean; // true = nunca tuvo pago aprobado (tienda nueva, no "vencida" real)
  /** Tienda conectada con la app de Shopify: el plan se elige y se paga en Shopify. */
  shopify?: { shop: string; planesUrl: string };
}
export interface PlanPublico {
  nombre: string;
  precio: number; // valor inicial
  mensual: number; // renta mensual
  features: string[];
  incluyeTienda?: boolean;
}
export interface Cupon {
  id: string;
  codigo: string;
  descuento: number;
  montoFijo: number | null; // si no es null, es cupón de precio fijo
  activo: boolean;
  vence: string | null;
  maxUsos: number | null;
  usos: number;
  nota: string;
  alcance?: 'instalacion' | 'total';
  creadoPor?: string;
}
export interface NuevoCupon {
  codigo: string;
  tipo: 'porcentaje' | 'monto';
  descuento?: number;
  montoFijo?: number;
  vence: string | null;
  maxUsos: number | null;
  nota: string;
  alcance?: 'instalacion' | 'total';
}
export const apiSuscripcion = () => req<{ suscripcion: Suscripcion | null }>('/api/suscripcion', 'GET');
export const apiRevisarPlanShopify = () => req<{ activo: boolean; plan?: string; error?: string; suscripcion: Suscripcion | null }>('/api/suscripcion/shopify/revisar', 'POST');
export const apiPlanes = () => req<{ planes: PlanPublico[] }>('/api/planes', 'GET');
export const apiCheckoutSuscripcion = (plan?: string, cupon?: string) =>
  req<{ url?: string; gratis?: boolean }>('/api/suscripcion/checkout', 'POST', { ...(plan ? { plan } : {}), ...(cupon ? { cupon } : {}) });
export const apiValidarCupon = (codigo: string) => req<{ valido: boolean; descuento: number; montoFijo: number | null; mensaje: string; codigo?: string; alcance?: 'instalacion' | 'total' }>('/api/suscripcion/cupon', 'POST', { codigo });
export const apiVerificarPago = (id: string) => req<{ activado: boolean; estado?: string }>('/api/suscripcion/verificar', 'POST', { id });
export const apiExtenderSuscripcion = (id: string, dias: number, motivo = 'Ajuste desde el panel') => req<{ ok: true }>(`/api/admin/stores/${id}/suscripcion`, 'POST', { dias, motivo });
/** Ajuste de la mensualidad (admin o superadmin): suma/resta días o fija la fecha; siempre con motivo. */
export const apiAjustarMensualidad = (id: string, b: { dias?: number; vence?: string; motivo: string }) =>
  req<{ ok: true; antes: string; despues: string; diasRestantes: number }>(`/api/admin/stores/${id}/suscripcion`, 'POST', b);
export interface AjustePlan { id: string; store_id: string; tienda: string | null; tipo: 'manual' | 'pago'; antes: string; despues: string; dias: number; motivo: string; quien: string; rol: string; referencia: string; created_at: string }
/** Historial de cambios de la mensualidad (solo superadmin). */
export const apiPlanAjustes = (storeId?: string) => req<{ ajustes: AjustePlan[] }>(`/api/admin/plan-ajustes${storeId ? `?store=${encodeURIComponent(storeId)}` : ''}`, 'GET');
// Cupones (admin)
export const apiCupones = () => req<{ cupones: Cupon[] }>('/api/admin/cupones', 'GET');
export const apiCrearCupon = (c: NuevoCupon) => req<{ id: string; codigo: string }>('/api/admin/cupones', 'POST', c);
export const apiToggleCupon = (id: string, activo: boolean) => req<{ ok: true }>(`/api/admin/cupones/${id}`, 'PATCH', { activo });
export const apiEliminarCupon = (id: string) => req<{ ok: true }>(`/api/admin/cupones/${id}`, 'DELETE');
// Link de referidos (app.dealflow.sbs/?ref=CODIGO): se guarda apenas abre la página para mandarlo al crear la cuenta.
try { const r = new URLSearchParams(location.search).get('ref'); if (r) localStorage.setItem('dealflow:ref', r.slice(0, 40)); } catch { /* sin almacenamiento */ }
export const codigoReferido = () => { try { return localStorage.getItem('dealflow:ref') || ''; } catch { return ''; } };
export const olvidarReferido = () => { try { localStorage.removeItem('dealflow:ref'); } catch { /* nada */ } };
export const apiQuienInvita = (codigo: string) => req<{ nombre: string }>(`/api/referidos/codigo/${encodeURIComponent(codigo)}`, 'GET');

export async function apiRegistro(nombre: string, negocio: string, correo: string, password: string, tipo = 'ecommerce'): Promise<{ user?: ApiUser; error?: string }> {
  try {
    const r = await fetch('/api/auth/registro', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, negocio, correo, password, tipo, ref: codigoReferido() || undefined }),
    });
    const b = (await r.json()) as { user?: ApiUser; error?: string };
    if (!r.ok) return { error: b.error || 'No pudimos crear tu cuenta. Intenta de nuevo.' };
    olvidarReferido();
    return { user: b.user };
  } catch {
    return { error: 'No pudimos hablar con el servidor. Revisa tu conexión.' };
  }
}

// ── Integraciones por tienda ──
export interface IntegracionConfigurada {
  tipo: string;
  campos: Record<string, string>; // valores enmascarados (••••1234)
}
/** Modelos de Claude que la tienda puede elegir (precios en USD por millón de tokens) y el que tiene puesto. */
export interface ClaudeIA { modelo: string; modelos: { id: string; nombre: string; nota: string; entrada: number; salida: number }[] }
export const apiIntegraciones = () => req<{ configuradas: IntegracionConfigurada[]; iaPredeterminada: string; claude?: ClaudeIA }>('/api/integraciones', 'GET');
export const apiGuardarIntegracion = (tipo: string, config: Record<string, string>, predeterminada?: boolean) =>
  req<{ ok: true }>(`/api/integraciones/${tipo}`, 'PUT', { config, predeterminada });
export const apiEliminarIntegracion = (tipo: string) => req<{ ok: true }>(`/api/integraciones/${tipo}`, 'DELETE');
export const apiSetIaPredeterminada = (proveedor: string) => req<{ ok: true }>('/api/integraciones-ia/predeterminada', 'PUT', { proveedor });

// ── Webchat (canal web, sin sesión de usuario) ──
export const apiWebchatSend = (storeId: string, session: string, texto: string, nombre?: string) =>
  req<{ ok: true }>(`/api/webchat/${storeId}/messages`, 'POST', { session, texto, nombre });
export const apiWebchatList = (storeId: string, session: string) =>
  req<{ tienda: string; mensajes: ApiMensaje[] }>(`/api/webchat/${storeId}/messages?session=${encodeURIComponent(session)}`, 'GET');

export interface ApiProduct {
  id: string;
  nombre: string;
  precio: number;
  precioPromo?: number;
  color: string;
  txt: string;
  tipo?: 'producto' | 'servicio';
  duracion?: string;
  sku?: string;
  /** Por cuál se despacha este producto: 'dropi' | 'effi' | '' (sin definir, se muestran ambos). */
  despachoProveedor?: string;
  bodegaId?: string;
  colorChat?: string;
  colorChatFondo?: boolean;
  variantesFuente?: string;
  bloqueado?: boolean;
  plantillaId?: string;
  reglas: string[];
  descripcion: string;
  caracteristicas: string;
  mensajeInicial: string;
  faqs: { pregunta: string; respuesta: string }[];
  testimonios: string[];
  modosUso: string;
  videos: string[];
  mensajeBloques: { tipo: string; valor?: string; valores?: string[] }[];
  mensajes?: { id: string; nombre: string; activo: boolean; bloques: { tipo: string; valor?: string; valores?: string[] }[] }[];
  bundles: { cantidad: number; precio: number; etiqueta?: string }[];
  opciones: { nombre: string; valores: ({ valor: string; foto?: string } | string)[] }[];
  contenidoPaquete: string;
  disparador: string;
  mensajeInicialActivo: boolean;
  fotos: string[];
  fotosSubidas: string[];
  variantes: { id: string; label: string; stock: number; fotos: number; fotosSubidas: string[]; sku?: string; refs?: Record<string, string> }[];
}

export const apiUpload = (dataUrl: string, nombre?: string) => req<{ url: string }>('/api/upload', 'POST', { dataUrl, nombre });
export const apiCreateProduct = (b: { nombre: string; precio: number; stock: number; tipo?: string; duracion?: string }) => req<{ id: string }>('/api/products', 'POST', b);
export const apiPatchProduct = (id: string, patch: Record<string, unknown>) => req<{ ok: true }>(`/api/products/${id}`, 'PATCH', patch);
export const apiDeleteProduct = (id: string) => req<{ ok: true }>(`/api/products/${id}`, 'DELETE');
export const apiDuplicarProducto = (id: string) => req<{ ok: true; id: string; nombre: string }>(`/api/products/${id}/duplicar`, 'POST');
export const apiAddVariant = (productId: string, b: { label: string; stock: number }) => req<{ id: string }>(`/api/products/${productId}/variants`, 'POST', b);
export const apiGenerarVariantes = (productId: string) => req<{ ok: true; creadas: number; eliminadas: number; total: number }>(`/api/products/${productId}/variants/generar`, 'POST');
export const apiPatchVariant = (id: string, patch: Record<string, unknown>) => req<{ ok: true }>(`/api/variants/${id}`, 'PATCH', patch);
export const apiDeleteVariant = (id: string) => req<{ ok: true }>(`/api/variants/${id}`, 'DELETE');
export interface EstiloAsistente {
  idioma?: 'es' | 'en' | 'auto';
  trato?: 'tu' | 'usted'; emojis?: boolean; emojiNivel?: 'nada' | 'pocos' | 'muchos'; largo?: 'corto' | 'medio' | 'detallado';
  personalidad?: 'amigable' | 'profesional' | 'divertido' | 'experto' | 'directo'; modismos?: 'neutro' | 'colombiano';
  insistencia?: 'suave' | 'equilibrada' | 'persuasiva'; sugerirCombos?: boolean;
  saludo?: string; despedida?: string; prohibido?: string;
  negocio?: { envios?: string; pagos?: string; cambios?: string; horario?: string; ubicacion?: string; extra?: string };
  faqs?: { pregunta: string; respuesta: string }[];
  humano?: { activo?: boolean; cuando?: string; mensaje?: string };
  /** Mensajes de actividad personalizados (si no, van los automáticos de 5 min, 30 min y 1 h). */
  seguimiento?: ConfigSeguimiento;
}
export interface PasoSeguimiento {
  id: string;
  cuando: 'silencio' | 'inicio' | 'accion';
  accion?: 'fotos' | 'precio' | 'datos';
  espera: number;
  unidad: 'min' | 'h';
  contenido: 'ia' | 'texto';
  texto?: string;
  guia?: string;
  media?: { url: string; mime: string; nombre: string } | null;
}
export interface ConfigSeguimiento { personalizado?: boolean; pasos?: PasoSeguimiento[] }
export const apiPutAssistant = (b: { instrucciones: string; reglas: string[]; nombre?: string; seguimientoActivo?: boolean; estilo?: EstiloAsistente }) => req<{ ok: true }>('/api/assistant', 'PUT', b);

export interface ApiOrder {
  id: string;
  rowId: string;
  cliente: string;
  ciudad: string;
  departamento?: string;
  tel: string;
  direccion: string;
  estado: string;
  transportadora: string;
  guia?: string;
  wooId?: string;
  dropiOrderId?: string;
  guiaUrl?: string;
  guiaImg?: string;
  effiGuiaCreada?: boolean;
  despachoProveedor?: string;
  /** Dropshipping (Skydropx): bodega del proveedor desde la que salió y si la guía le llegó. */
  bodegaId?: string;
  guiaProveedor?: { estado: string; at: string; detalle: string } | null;
  estadoWoo?: string;
  barrio?: string;
  pago?: string;
  domicilio?: number;
  entrega?: string;
  effiRemision?: string;
  origen?: string;
  landingId?: string;
  landingNombre?: string;
  leadId?: string;
  effiGuiaTx?: string;
  cambioCliente?: { at: string; detalle: string; anular: boolean; guia?: string } | null;
  guiaAviso?: { ok: boolean; chat: string; contacto: string; con: string; detalle: string; at: string; entrega?: string; entregaC?: string; falloChat?: string; falloContacto?: string; modo?: string; reintento?: boolean } | null;
  envio: number;
  nota: string;
  total: number;
  createdAt: string;
  items: { qty: number; nombre: string; precio: number }[];
  novedad?: NovedadPedido | null;
  effiDevolucion?: string;
  confirmacion?: string;
  confirmacionError?: string;
  shopifyEnviado?: boolean;
  shopifyShop?: string;
}
/** Novedad de envío reportada por la transportadora (Effi). */
export interface PropuestaNovedad { solucion: 'ofrecer' | 'redireccionar' | 'devolver'; fecha?: string; recibe?: string; direccion?: string; telefono?: string; nota?: string; origen?: 'bot' | 'panel' }
export interface NovedadPedido {
  id: string; orderId: string; nombre: string; aclaracion: string; estado: string; est: number; abierta: boolean; transportadora: string;
  fechaReporte: string; foto: string; aviso: string; propuesta: PropuestaNovedad | null; propuestaEstado: string;
  gestionTxt: string; gestionEst: number; gestionMsg: string; cantGestion: number; dias: number;
  tipo: number; guia: string; destinatario: string;
}
export interface PasoRastreo { fecha: string; estado: string; estadoGlobal: string; observacion: string; foto: string }
export interface CoberturaCiudad { destino: string; transportadoras: { nombre: string; recaudo: boolean; dias: number }[]; conRecaudo: boolean; dias: number | null; error?: string }
export const apiRastreo = (rowId: string, forzar = false) => req<{ pasos: PasoRastreo[] }>(`/api/orders/${rowId}/rastreo${forzar ? '?forzar=1' : ''}`, 'GET');
export const apiCobertura = (rowId: string) => req<{ cobertura: CoberturaCiudad | null; texto?: string }>(`/api/orders/${rowId}/cobertura`, 'GET');
export const apiDevolucionEffi = (rowId: string) => req<{ ok: true; devolucion: string }>(`/api/orders/${rowId}/devolucion-effi`, 'POST');
export interface ResumenRecaudos {
  mes: string; recaudado: number; descuentos: number; retirado: number; neto: number; movimientos: number;
  pendientes: { orderId: string; numero: number; cliente: string; guia: string; total: number; entregado: string }[];
  pagados: { orderId: string; numero: number; cliente: string; guia: string; total: number; recaudo: number; descuentos: number; fecha: string }[];
}
export const apiRecaudos = (mes: string) => req<ResumenRecaudos>(`/api/effi-api/recaudos?mes=${encodeURIComponent(mes)}`, 'GET');
export interface ResumenCalidad {
  cfg: { avisarContacto: boolean; frenoAuto: boolean }; bajas: number; proactivos7d: number; tope: number;
  porTipo: Record<string, number>; opcionales: number; calidadMeta: string; calidadAt: string | null; freno: boolean;
}
export const apiCalidad = () => req<ResumenCalidad>('/api/calidad', 'GET');
export const apiGuardarCalidad = (c: { avisarContacto?: boolean; frenoAuto?: boolean }) => req<{ avisarContacto: boolean; frenoAuto: boolean }>('/api/calidad', 'POST', c);
export interface EstadoNovedades { ts: string; error: string; leidas: number; sinPedido: NovedadPedido[] }
export const apiNovedadOcultar = (id: string) => req<{ ok: boolean }>(`/api/novedades/${encodeURIComponent(id)}/ocultar`, 'POST');
export const apiNovedadVincular = (id: string, numero: string) => req<{ ok: true; orderId: string }>(`/api/novedades/${encodeURIComponent(id)}/vincular`, 'POST', { numero });
export const apiNovedadesEstado = () => req<EstadoNovedades>('/api/novedades/estado', 'GET');
export const apiNovedadesSync = () => req<{ ok: true; abiertas: number; nuevas: number }>('/api/novedades/sync', 'POST');
export const apiNovedadSolucion = (id: string, p: PropuestaNovedad) => req<{ ok: true; estado: string }>(`/api/novedades/${encodeURIComponent(id)}/solucion`, 'POST', p);
export const apiNovedadAvisar = (id: string) => req<{ ok: true; via: string }>(`/api/novedades/${encodeURIComponent(id)}/avisar`, 'POST');
export const apiState = () => req<{ store: { id: string; nombre: string; plan: string; temaPremium?: boolean; landings?: boolean; marketingIA?: boolean; whatsappDemo?: string }; assistant: { instrucciones: string; reglas: string[]; nombre?: string; seguimientoActivo?: boolean; estilo?: EstiloAsistente; plantilla?: PlantillaActiva | null }; products: ApiProduct[]; orders: ApiOrder[]; whatsapp: { conectado: boolean; modo: string; wabaId: string; phoneNumberId: string; numero: string; tokenGuardado: boolean; verifyToken: string; signup?: MetaSignupCfg; signupAuto?: boolean }; leads: ApiLead[]; versiones?: { leads: number; orders: number }; suscripcion: Suscripcion | null }>('/api/state', 'GET');
// Pedidos. Con `desde` (versión que la app ya vio) el servidor manda SOLO los que cambiaron
// después (`parcial: true`); `total` permite detectar pedidos borrados.
export const apiOrders = (desde?: number) => req<{ orders: ApiOrder[]; v?: number; total?: number; parcial?: boolean }>(`/api/orders${desde ? `?desde=${desde}` : ''}`, 'GET');
export const apiOrderAdvance = (rowId: string) => req<{ estado: string }>(`/api/orders/${rowId}/advance`, 'POST');
export const apiOrderEstado = (rowId: string, estado: string) => req<{ estado: string }>(`/api/orders/${rowId}/estado`, 'POST', { estado });
export const apiDeleteOrder = (rowId: string) => req<{ ok: true }>(`/api/orders/${rowId}`, 'DELETE');
export interface CrearPedidoItem { qty: number; nombre: string; precio: number }
export const apiCrearPedido = (body: { cliente: string; tel?: string; ciudad?: string; departamento?: string; direccion?: string; nota?: string; envio?: number; total?: number; items: CrearPedidoItem[]; leadId?: string; confirmar?: boolean }) =>
  req<{ ok: true; id: string; rowId: string }>('/api/orders', 'POST', body);
export const apiOrderDespacharSync = (rowId: string) => req<{ estado: string; guia: string }>(`/api/orders/${rowId}/despachar/sync`, 'POST');
// Dropi (API directa): cotizar transportadoras y crear la orden con la elegida.
export const apiDropiEstado = () => req<{ conectado: boolean; integrationUrl: string; preferencia: string; urlSugerida?: string }>('/api/dropi/estado', 'GET');
export const apiDropiConectar = (token: string, integrationUrl: string, preferencia = 'operador') => req<{ ok: true }>('/api/dropi/conectar', 'POST', { token, integrationUrl, preferencia });
export const apiDropiPreferencia = (preferencia: string, transportadoraFija = '') => req<{ ok: true; preferencia: string }>('/api/dropi/preferencia', 'POST', { preferencia, transportadoraFija });
export interface DropiVariacion { id: number; atributos: string; sku: string }
export interface DropiProducto { id: number; name: string; tipo: string; userId: number; variaciones: DropiVariacion[] }
export const apiDropiProducto = (id: string) => req<DropiProducto>(`/api/dropi/producto/${encodeURIComponent(id)}`, 'GET');
export interface DropiTransportadora { id: number; nombre: string; service: string; precio: number }
export const apiDropiCotizar = (rowId: string, recaudo: 'con' | 'sin' = 'con') => req<{ ciudad: string; disponibles: DropiTransportadora[]; noDisponibles: { nombre: string; motivo: string }[] }>(`/api/orders/${rowId}/dropi/cotizar`, 'POST', { recaudo });
export const apiDropiCrear = (rowId: string, transportadora?: DropiTransportadora, reintentar = false, recaudo: 'con' | 'sin' = 'con', soloPedido = false) => req<{ ok: true; dropiId: string; transportadora: string; aviso?: string }>(`/api/orders/${rowId}/dropi/crear`, 'POST', { transportadora, reintentar, recaudo, soloPedido });
// Skydropx: una cuenta para cotizar y generar guías con varias transportadoras.
export interface OrigenSkydropx { nombre: string; empresa: string; telefono: string; email: string; direccion: string; referencia: string; departamento: string; ciudad: string; nit: string }
export interface PaqueteSkydropx { largo: number; ancho: number; alto: number; peso: number; contenido: string }
export interface EstadoSkydropx { conectado: boolean; clientId: string; ambiente: 'sandbox' | 'produccion'; origen: OrigenSkydropx; paquete: PaqueteSkydropx; webhookUrl: string }
export interface TarifaSkydropx { id: string; transportadora: string; carrier: string; servicio: string; precio: number; dias: number | null }
export const apiSkydropxEstado = () => req<EstadoSkydropx>('/api/skydropx/estado', 'GET');
export const apiSkydropxConectar = (body: { clientId: string; clientSecret: string; ambiente: string; origen: OrigenSkydropx; paquete: PaqueteSkydropx }) => req<{ ok: true }>('/api/skydropx/conectar', 'POST', body);
export const apiSkydropxDesconectar = () => req<{ ok: true }>('/api/skydropx/desconectar', 'POST');
export interface MunicipioSkydropx { codigo: string; nombre: string; depto: string; sugerido: boolean }
export interface ElegirMunicipioSkydropx { mensaje: string; departamento: string; ciudad: string; opciones: MunicipioSkydropx[] }
export const apiSkydropxMunicipio = (departamento: string, ciudad: string, codigo: string) => req<{ ok: true; ciudad: string }>('/api/skydropx/municipio', 'POST', { departamento, ciudad, codigo });
export const apiSkydropxCotizar = (rowId: string, recaudo: 'con' | 'sin' = 'con', bodegaId = '') => req<{ ciudad: string; disponibles: TarifaSkydropx[]; noDisponibles: { nombre: string; motivo: string }[]; elegirMunicipio?: undefined } | { elegirMunicipio: ElegirMunicipioSkydropx; ciudad?: undefined; disponibles?: undefined; noDisponibles?: undefined }>(`/api/orders/${rowId}/skydropx/cotizar`, 'POST', { recaudo, bodegaId });
export const apiSkydropxCrear = (rowId: string, tarifa: TarifaSkydropx, bodegaId = '') => req<{ ok: true; envioId: string; guia: string }>(`/api/orders/${rowId}/skydropx/crear`, 'POST', { tarifa, bodegaId });
// Variantes de la tienda ↔ productos creados en Skydropx.
export interface ProductoSkydropx { id: string; nombre: string; sku: string; precio: number }
export interface VarianteSkydropx { productId: string; variantId: string; producto: string; label: string; sku: string; precio: number; skyId: string; skyNombre: string; auto: boolean }
export const apiSkydropxProductos = () => req<{ variantes: VarianteSkydropx[]; productosSky: ProductoSkydropx[]; error: string; pausados?: string[] }>('/api/skydropx/productos', 'GET');
export const apiSkydropxVincularAuto = () => req<{ vinculadas: number; sinVinculo: number; total: number; productosSky: number }>('/api/skydropx/productos/auto', 'POST');
export const apiSkydropxVincular = (productId: string, variantId: string, sky: ProductoSkydropx | null) => req<{ ok: true }>('/api/skydropx/productos/vincular', 'POST', { productId, variantId, skyId: sky?.id || '', skyNombre: sky?.nombre || '', skySku: sky?.sku || '' });
export const apiSkydropxCsv = () => req<{ csv: string }>('/api/skydropx/productos/csv', 'GET');
// Bodegas de los proveedores (dropshipping): desde dónde recoge la transportadora y a quién se le manda la guía.
export interface BodegaProveedor { id: string; nombre: string; empresa: string; telefono: string; email: string; direccion: string; referencia: string; departamento: string; ciudad: string; nit: string; avisar: boolean }
export const apiBodegas = () => req<{ bodegas: BodegaProveedor[] }>('/api/bodegas', 'GET');
export const apiBodegaGuardar = (b: Partial<BodegaProveedor>) => req<{ ok: true; id: string }>('/api/bodegas', 'POST', b);
export const apiBodegaBorrar = (id: string) => req<{ ok: true }>(`/api/bodegas/${id}`, 'DELETE');
export const apiBodegaPedido = (rowId: string) => req<{ sugerido: string; mixto: boolean }>(`/api/orders/${rowId}/bodega`, 'GET');
export const apiGuiaProveedorReenviar = (rowId: string) => req<{ estado: string; detalle: string }>(`/api/orders/${rowId}/proveedor/reenviar`, 'POST');
export const apiSkydropxCancelar = (rowId: string, motivo: string) => req<{ ok: true }>(`/api/orders/${rowId}/skydropx/cancelar`, 'POST', { motivo });

// ── Shopify (Admin API) ──
export interface RevisionShopify { at: string; ok: boolean; nuevos: number; revisados: number; error: string; aviso: string }
export interface TiendaShopify { shop: string; nombre: string; principal: boolean }
export interface EstadoShopify { conectado: boolean; shop: string; nombre: string; via?: string; metodo?: string; revision?: RevisionShopify | null; appDisponible?: boolean; tiendas?: TiendaShopify[] }
export const apiShopifyEstado = () => req<EstadoShopify>('/api/shopify/estado', 'GET');
export interface TiendaPapelera { archivo: string; storeId: string; nombre: string; correo: string; eliminadaAt: string; eliminadaPor: string; venceAt: string; pedidos: number; leads: number; productos: number; tamanoKb: number }
export interface Respaldo { archivo: string; tamanoMb: number; fecha: string; cifrado?: boolean; manual?: boolean }
export interface EspacioDisco { totalMb: number; libreMb: number; baseMb: number; copiasMb: number; papeleraMb: number; archivosMb: number }
export const apiRespaldoEliminar = (archivo: string) => req<{ ok: true; respaldos: Respaldo[]; espacio: EspacioDisco }>(`/api/admin/respaldos/${encodeURIComponent(archivo)}`, 'DELETE');
export const apiPapeleraEliminar = (archivo: string) => req<{ ok: true; tiendas: TiendaPapelera[]; espacio: EspacioDisco }>(`/api/admin/papelera/${encodeURIComponent(archivo)}`, 'DELETE');
export const apiCifrado = () => req<{ activo: boolean; llaveSugerida: string }>('/api/admin/cifrado', 'GET');
export const apiPapelera = () => req<{ tiendas: TiendaPapelera[]; dias: number; respaldos: Respaldo[]; espacio?: EspacioDisco }>('/api/admin/papelera', 'GET');
export const apiPapeleraRestaurar = (archivo: string) => req<{ ok: true; nombre: string; filas: number }>(`/api/admin/papelera/${encodeURIComponent(archivo)}/restaurar`, 'POST');
export const apiRespaldoAhora = () => req<{ ok: true; archivo: string; respaldos: Respaldo[]; espacio: EspacioDisco }>('/api/admin/respaldos/ahora', 'POST');
export const apiShopifyAppInstalar = (shop: string) => req<{ url: string }>('/api/shopify/app/instalar', 'POST', { shop });
export const apiShopifyAppVincular = (codigo: string) => req<{ ok: true; shop: string }>('/api/shopify/app/vincular', 'POST', { codigo });
export const apiShopifyConectar = (shop: string, creds: { token?: string; clientId?: string; clientSecret?: string }) =>
  req<{ ok: true; nombre: string; shop: string }>('/api/shopify/conectar', 'POST', { shop, ...creds });
export const apiShopifyPublicarProducto = (productId: string, activar?: boolean) =>
  req<{ ok: true; productId: string; status: string; variantes: number; imagenes: number; vinculadas: number }>('/api/shopify/publicar-producto', 'POST', { productId, activar: !!activar });
export const apiShopifyDesconectar = (shop?: string) => req<{ ok: true }>('/api/shopify/desconectar', 'POST', shop ? { shop } : {});

export interface EventoLog { nivel: string; evento: string; detalle: string; leadId: string | null; createdAt: string }
export const apiLogs = (leadId?: string) => req<{ logs: EventoLog[] }>(`/api/logs${leadId ? `?leadId=${encodeURIComponent(leadId)}` : ''}`, 'GET');
// Web Push
export const apiPushVapid = () => req<{ key: string; disponible: boolean }>('/api/push/vapid', 'GET');
export const apiPushSubscribe = (sub: unknown, prefs: { pedidos: boolean; contactos: boolean }) => req<{ ok: true }>('/api/push/subscribe', 'POST', { sub, prefs });
export const apiPushUnsubscribe = (endpoint: string) => req<{ ok: true }>('/api/push/unsubscribe', 'POST', { endpoint });
export const apiClearLogs = () => req<{ ok: true }>('/api/logs', 'DELETE');
export const apiTranscribirAudio = (id: string) => req<{ texto: string }>(`/api/messages/${encodeURIComponent(id)}/transcribir`, 'POST');
export const apiReenviarMensaje = (id: string) => req<{ ok: boolean; estado: string; error?: string }>(`/api/messages/${id}/reenviar`, 'POST');
export const apiLeads = () => req<{ leads: ApiLead[] }>('/api/leads', 'GET');
// Sondeo liviano del Inbox: resumen de todos los chats (sin todos sus mensajes),
// y la conversación completa solo del chat abierto (`abierto`).
// Con `desde` (versión ya vista) llegan SOLO los chats que cambiaron después (`parcial: true`).
export const apiLeadsResumen = (abierto?: string, desde?: number) =>
  req<{ leads: ApiLead[]; v?: number; total?: number; parcial?: boolean }>(`/api/leads?resumen=1${abierto ? `&abierto=${encodeURIComponent(abierto)}` : ''}${desde ? `&desde=${desde}` : ''}`, 'GET');
// Conversación completa de un chat (al abrirlo).
export const apiLeadMensajes = (id: string) => req<{ mensajes: ApiMensaje[] }>(`/api/leads/${id}/mensajes`, 'GET');
export const apiAnuncioProducto = (adId: string) => req<{ productId: string; auto: boolean }>(`/api/anuncios/${encodeURIComponent(adId)}/producto`, 'GET');
export const apiVincularAnuncio = (adId: string, productId: string, titular = '') => req<{ ok: true }>(`/api/anuncios/${encodeURIComponent(adId)}/producto`, 'POST', { productId, titular });
export const apiSendLeadMessage = (id: string, texto: string) =>
  req<{ ok: true; enviadoPorWhatsapp: boolean; aviso?: string }>(`/api/leads/${id}/messages`, 'POST', { texto });
export const apiSendLeadMedia = (id: string, dataUrl: string, nombre: string, caption: string) =>
  req<{ ok: true; enviadoPorWhatsapp: boolean; aviso?: string }>(`/api/leads/${id}/media`, 'POST', { dataUrl, nombre, caption });
export const apiAssignLead = (id: string, asignado: string) => req<{ ok: true }>(`/api/leads/${id}`, 'PATCH', { asignado });
export const apiSetLeadEtiqueta = (id: string, etiqueta: string) => req<{ ok: true }>(`/api/leads/${id}`, 'PATCH', { etiqueta });
export const apiSetLeadAsignado = (id: string, asignado: string) => req<{ ok: true }>(`/api/leads/${id}`, 'PATCH', { asignado });
export const apiSetLeadNotaInterna = (id: string, notaInterna: string) => req<{ ok: true }>(`/api/leads/${id}`, 'PATCH', { notaInterna });
export const apiDeleteLead = (id: string) => req<{ ok: true }>(`/api/leads/${id}`, 'DELETE');
export const apiResetLead = (id: string) => req<{ ok: true }>(`/api/leads/${id}/reset`, 'POST');
export const apiEnviarFlujoInicial = (id: string, productId: string) => req<{ ok: true }>(`/api/leads/${id}/flujo-inicial`, 'POST', { productId });

export const apiSetOptin = (leadId: string, optin: boolean) => req<{ ok: true; optin: boolean }>(`/api/leads/${leadId}/optin`, 'POST', { optin });

export interface AntibaneoEstado { nivel: 'ok' | 'aviso' | 'alerta'; porMinuto: number; tope: number; cerca: boolean; calidad: string; limite: string; avisos: string[] }
export const apiAntibaneoEstado = () => req<AntibaneoEstado>('/api/antibaneo/estado', 'GET');

export interface PlantillaAprobada {
  id: string; nombre: string; idioma: string; categoria: string; encabezado: string; cuerpo: string; pie: string; variables: number; ejemplos: string[];
  /** 'dealflow' = publicada por DealFlow; 'meta' = creada por la tienda directo en Meta. */
  origen?: 'dealflow' | 'meta'; encabezadoTipo?: string; varsEncabezado?: number; mediaEjemplo?: string; botonVariable?: boolean;
  /** Qué es cada variable ({{1}} = campos[0]): 'nombre', 'pedido', 'total'… ('' = no se sabe). */
  campos?: string[]; campoEncabezado?: string; campoBoton?: string;
  /** Se puede subir el archivo del encabezado (foto/video/PDF) desde DealFlow. */
  adjuntable?: boolean;
}
export const NOMBRE_CAMPO_PLANTILLA: Record<string, string> = {
  nombre: 'nombre del cliente', nombre_completo: 'nombre completo', tienda: 'nombre de tu tienda', pedido: 'número del pedido',
  productos: 'productos del pedido', total: 'total del pedido', celular: 'celular', direccion: 'dirección', ciudad: 'ciudad',
  departamento: 'departamento', transportadora: 'transportadora', guia: 'número de guía', novedad: 'novedad del envío',
};
export const apiDatosPlantilla = (leadId: string, plantillaId: string) =>
  req<{ params: string[]; encabezado: string; boton: string; pedido: string }>(`/api/leads/${encodeURIComponent(leadId)}/plantilla-datos?plantillaId=${encodeURIComponent(plantillaId)}`, 'GET');
export interface ExtraPlantilla { encabezado?: string; media?: string; boton?: string; mediaNombre?: string }
/** ¿Hay que llenar algo antes de enviarla? (variables, foto/video/documento, enlace del botón) */
export const plantillaPideDatos = (p: PlantillaAprobada) => p.variables > 0 || !!p.varsEncabezado || ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(p.encabezadoTipo || '') || !!p.botonVariable;
export const apiPlantillasAprobadas = () => req<{ plantillas: PlantillaAprobada[] }>('/api/plantillas-aprobadas', 'GET');
export const apiSincronizarPlantillas = () => req<{ ok: true; total: number; aprobadas: number; pendientes: number; rechazadas: number; plantillas: PlantillaAprobada[]; otras: { nombre: string; estado: string; motivo: string }[] }>('/api/plantillas-aprobadas/sincronizar', 'POST');
export const apiIniciarConPlantilla = (b: { plantillaId: string; params: string[]; extra?: ExtraPlantilla; asistente: boolean; contactos: { tel: string; nombre: string }[] }) =>
  reqBase<{ resultados: { tel: string; nombre: string; ok: boolean; error?: string; leadId?: string }[] }>('/api/leads/iniciar-plantilla', 'POST', b);
export const apiEnviarPlantilla = (leadId: string, plantillaId: string, params?: string[], extra?: ExtraPlantilla) => req<{ ok: true }>(`/api/leads/${leadId}/enviar-plantilla`, 'POST', { plantillaId, params, extra });

// ── Completar pedido desde el chat ──
export interface PropuestaPedido {
  cliente: string; tel: string; departamento: string; ciudad: string; direccion: string;
  items: { qty: number; nombre: string; precio: number; productId?: string; variantId?: string; label?: string }[]; total: number;
}
export interface PedidoReciente {
  /** Pedido del último resumen del chat que todavía no se ha creado (se crea con un «Sí»). */
  porCrear?: PropuestaPedido | null;
  resumen: { texto: string; fecha: string } | null;
  pedido: { rowId: string; id: string; estado: string; confirmacion: string; total: number; cliente: string; tel: string; ciudad: string; departamento: string; direccion: string; guia: string; fecha: string; items: { qty: number; nombre: string; precio: number }[] } | null;
}
export const apiPedidoReciente = (leadId: string) => req<PedidoReciente>(`/api/leads/${encodeURIComponent(leadId)}/pedido-reciente`, 'GET');
// Conector de Claude (MCP): dirección, conexiones, claves y lo que hizo la IA.
export interface ConectorInfo {
  url: string;
  conexiones: { id: string; nombre: string; tipo: 'oauth' | 'clave'; creado: string; ultimo_uso: string | null; usos: number; tienda: string | null }[];
  acciones: { via: 'mcp' | 'sky'; herramienta: string; ok: number; detalle: string; created_at: string }[];
  herramientas: { nombre: string; titulo: string; tipo: 'leer' | 'cambiar' | 'cliente'; alcance: 'tienda' | 'equipo' | 'super' }[];
  /** El equipo DealFlow entró a la tienda: ve lo mismo que el cliente. */
  comoEquipo?: boolean;
}
// vista 'tienda' = lo que ve el cliente (Integraciones); 'equipo' = Administración.
export const apiConector = (vista: 'tienda' | 'equipo') => req<ConectorInfo>(`/api/conector?vista=${vista}`, 'GET');
export const apiCrearClaveConector = (nombre: string, vista: 'tienda' | 'equipo') => req<{ id: string; clave: string }>('/api/conector/claves', 'POST', { nombre, vista });
export const apiQuitarConector = (id: string, vista: 'tienda' | 'equipo') => req<{ ok: true }>(`/api/conector/${encodeURIComponent(id)}?vista=${vista}`, 'DELETE');
export const apiReporteDiario = () => req<{ activo: boolean; reporte: { lineas: string[] } }>('/api/reporte-diario', 'GET');
export const apiGuardarReporteDiario = (activo: boolean, probar = false) => req<{ activo: boolean }>('/api/reporte-diario', 'PUT', { activo, probar });
export const apiCrearDesdeResumen = (leadId: string) => req<{ ok: true; id: string; rowId: string }>(`/api/leads/${encodeURIComponent(leadId)}/crear-desde-resumen`, 'POST');
export const apiConfirmarPedidoChat = (rowId: string, avisar = true) => req<{ ok: true; yaEstaba: boolean }>(`/api/orders/${encodeURIComponent(rowId)}/confirmar-chat`, 'POST', { avisar });
export const apiExtraerPedido = (leadId: string) =>
  req<{ propuesta: PropuestaPedido | null; ordenExistente: { rowId: string; id: string } | null }>(`/api/leads/${leadId}/extraer-pedido`, 'POST');
export const apiActualizarPedido = (rowId: string, body: { cliente: string; tel?: string; departamento?: string; ciudad?: string; direccion?: string; nota?: string; envio?: number; total?: number; items?: { qty: number; nombre: string; precio: number }[] }) =>
  req<{ ok: true; id: string }>(`/api/orders/${rowId}`, 'PUT', body);

export const apiWaLinkCloud = (b: { wabaId: string; phoneNumberId: string; accessToken: string }) =>
  req<{ conectado: boolean; numero: string; aviso?: string }>('/api/whatsapp', 'PUT', b);
export const apiWaUnlink = () => req<{ conectado: boolean }>('/api/whatsapp', 'DELETE');
/** Conexión en un clic: datos que devuelve el popup de Facebook (Embedded Signup). */
export interface MetaSignupCfg { disponible: boolean; appId: string; configId: string; messagingConfigId?: string }
export const apiWaEmbedded = (b: { code: string; wabaId: string; phoneNumberId: string }) =>
  req<{ conectado: boolean; numero: string; aviso?: string }>('/api/whatsapp/embedded', 'POST', b);

/** Chequeo del número contra Meta + enlaces rápidos al panel de Meta. */
export interface EnlaceRapido { id: string; titulo: string; sub: string; url: string }
export interface EstadoNumero {
  disponible: boolean;
  motivo?: string;
  semaforo: 'ok' | 'aviso' | 'problema' | 'desconocido';
  titulo: string;
  numero: string;
  nombreVerificado: string;
  calidad: string;
  limite: string;
  verificado: boolean;
  revisionCuenta: string;
  avisos: string[];
  enlaces: EnlaceRapido[];
}
export const apiWaEstado = () => req<EstadoNumero>('/api/whatsapp/estado', 'GET');
export const apiWaQrStart = () => req<{ ok: true }>('/api/whatsapp/qr/start', 'POST');
export const apiWaQrStatus = () => req<{ estado: string; qr: string | null; numero: string; error: string }>('/api/whatsapp/qr/status', 'GET');

export interface TeamMember {
  id: string;
  nombre: string;
  email: string;
  esDueno: boolean;
  esTu: boolean;
  roleId?: string;
  rol?: string;
}
export interface RolEquipo { id: string; nombre: string; permisos: string[]; miembros: number }
export interface PermisoDef { id: string; nombre: string; desc: string }
export interface Plantilla {
  id: string;
  nombre: string;
  descripcion: string;
  precio: number;
  features: string[];
  instalada: boolean;
  version?: string;
  nuevo?: boolean;
  /** Instalada con una versión anterior: hay actualización. */
  actualizacion?: boolean;
  /** Id de la plantilla instalada que esta mejora (se ofrece «Actualizar»). */
  mejoraDe?: string | null;
  puedeDeshacer?: boolean;
  detalle?: { instrucciones: string; reglas: string[]; estilo: Record<string, unknown> } | null;
}
/** Plantilla activa en el asistente (su método y reglas van aparte de lo de la tienda). */
export interface PlantillaActiva { id: string; nombre: string; version: string; metodo: string; reglas: string[] }


export interface PreviaPlantilla { reemplazar: string[]; conservar: string[]; quitaInstrucciones: boolean; respetado: string[] }




// ── Multi-tienda por cuenta ──
export interface MiTienda { id: string; nombre: string; activa: boolean; estado: string; bloqueada: boolean }
export const apiMisTiendas = () => req<{ tiendas: MiTienda[] }>('/api/mis-tiendas', 'GET');
export const apiCambiarTienda = (id: string) => req<{ ok: true }>(`/api/cambiar-tienda/${id}`, 'POST');
export const apiCrearTienda = (nombre: string, tipo = 'ecommerce') => req<{ ok: true; storeId: string }>('/api/crear-tienda', 'POST', { nombre, tipo });
export const apiEliminarMiTienda = (id: string) => req<{ ok: true }>(`/api/mis-tiendas/${id}`, 'DELETE');

// ── Effi por API directa ──
export interface EffiOpcion { id: string; nombre: string; [k: string]: unknown }
export interface EffiTransportadora { id: string; nombre: string; effi: string; servicios: EffiOpcion[]; formasPago: EffiOpcion[] }
export interface EffiListas {
  sucursales: EffiOpcion[]; bodegas: (EffiOpcion & { sucursal: string })[]; centrosCostos: EffiOpcion[];
  formasPago: (EffiOpcion & { contado: boolean })[]; mediosPago: EffiOpcion[]; cajas: EffiOpcion[]; cuentas: EffiOpcion[];
  transportadoras: EffiTransportadora[]; remitentes: EffiOpcion[]; ecommerce: (EffiOpcion & { plataforma: string })[];
  /** Effi no entregó los remitentes (la lista puede estar incompleta). */
  avisoRemitentes?: string;
}
export interface EffiGuiaCfg { activa: boolean; transportadora: string; servicio: string; formaPagoFlete: string; remitente: string; peso: number; volumen: number; alto: number; ancho: number; largo: number }
export interface EffiApiEstado {
  conectado: boolean; listo?: boolean; apiKeyFin?: string; webhookSecreto?: boolean; webhookSecretos?: number; webhookUrl?: string; articulosEnCache?: number;
  sucursal?: string; bodega?: string; centroCostos?: string; formaPago?: string; formaPagoContado?: boolean; medioPago?: string; caja?: string; cuenta?: string;
  vendedor?: string; articuloFlete?: string; diasEntrega?: number; autoDespacho?: boolean; guia?: EffiGuiaCfg;
  convenioDropshipping?: string;
  remitenteDefecto?: string;
  convenios?: { id: string; nombre: string }[];
  novedades?: { avisarCliente: boolean; botGestiona: boolean; autoEnviar: boolean };
  devolucionAuto?: boolean;
  vinculoManual?: boolean;
}
export interface EffiArticulo { id: string; descripcion: string; referencia: string; ecommerce: string; stock: number | null }
export interface EffiEvento { id: number; evento: string; entrega: string; resumen: string; payload: string; created_at: string }
export interface EffiPreview { lineas: { item: string; articulo: string }[]; ubicacion: string; avisos: string[]; total: number; convenio?: string }
export const apiEffiApiEstado = () => req<EffiApiEstado>('/api/effi-api/estado', 'GET');
export const apiEffiAutoconfigurar = (paso: 'config' | 'convenios' | 'productos') => req<{ ok: boolean; detalle: string; listo: boolean }>(`/api/effi-api/autoconfigurar/${paso}`, 'POST', {});
export const apiEffiApiConectar = (apiKey: string) => req<{ ok: true }>('/api/effi-api/conectar', 'POST', { apiKey });
export const apiEffiApiListas = () => req<EffiListas>('/api/effi-api/listas', 'GET');
export const apiEffiApiConfig = (cfg: Partial<EffiApiEstado>) => req<{ ok: true; listo: boolean }>('/api/effi-api/config', 'POST', cfg);
export const apiEffiApiSecreto = (secreto: string) => req<{ ok: true; secretos: number }>('/api/effi-api/webhook-secreto', 'POST', { secreto });
export const apiEffiApiDesconectar = () => req<{ ok: true }>('/api/effi-api/desconectar', 'POST');
export const apiEffiApiSyncArticulos = () => req<{ total: number; soloVinculados: boolean; vinculadas: number; sinVinculo: { variantId: string | null; nombre: string }[]; productosEffi: number; sinProveedor: number; marcados?: number; stockActualizado?: number }>('/api/effi-api/articulos/sync', 'POST');
export interface EffiVarianteDF { variantId: string; productId: string; producto: string; proveedor: string; nombre: string; effiId: string; auto?: boolean; provId?: string; sinAuto?: boolean }
export const apiEffiApiArticulos = (productId = '') => req<{ articulos: EffiArticulo[]; variantes: EffiVarianteDF[]; nombres: Record<string, string>; conveniosProducto?: Record<string, string>; conveniosAprendidos?: Record<string, string>; convenios?: { id: string; nombre: string }[] }>(`/api/effi-api/articulos${productId ? `?productId=${encodeURIComponent(productId)}` : ''}`, 'GET');
export const apiEffiApiBuscar = (q: string) => req<{ articulos: EffiArticulo[] }>(`/api/effi-api/articulos/buscar?q=${encodeURIComponent(q)}`, 'GET');
export const apiEffiApiProveedor = (productIds: string[], proveedor: 'effi' | 'dropi' | '') => req<{ ok: true; actualizados: number }>('/api/effi-api/producto-proveedor', 'POST', { productIds, proveedor });
export const apiEffiApiConvenioProducto = (productIds: string[], convenio: string) => req<{ ok: true; actualizados: number }>('/api/effi-api/producto-convenio', 'POST', { productIds, convenio });
export interface ArtVinculo { id: string; descripcion: string; drop: boolean; stock: number | null }
export interface SugerenciaVinculo { variantId: string; label: string; auto: boolean; actual: ArtVinculo | null; sugerido: ArtVinculo | null; estado: 'ok' | 'cambiar' | 'sin' | 'revisar' }
export const apiRevisarVinculos = (productId: string) => req<{ producto: string; filas: SugerenciaVinculo[] }>(`/api/effi-api/producto/${encodeURIComponent(productId)}/vinculos`, 'GET');
export const apiAplicarVinculos = (productId: string, cambios: { variantId: string; effiId: string }[]) => req<{ ok: true; cambios: number }>(`/api/effi-api/producto/${encodeURIComponent(productId)}/vinculos`, 'POST', { cambios });
export interface ArticuloVerificado { id: string; descripcion: string; referencia: string; stock: number | null; drop?: number }
export const apiEffiApiVincular = (variantId: string, effiId: string, tipo: 'propio' | 'proveedor' = 'propio') => req<{ ok: true; articulo: ArticuloVerificado | null }>('/api/effi-api/articulos/vincular', 'POST', { variantId, effiId, tipo });
export const apiEffiTodos = (refrescar = false) => req<{ articulos: { id: string; descripcion: string; referencia: string; drop: number; stock: number | null }[] }>(`/api/effi-api/articulos/todos${refrescar ? '?refrescar=1' : ''}`, 'GET');
export const apiProveedorSugerido = (effiId: string) => req<{ articulo: ArticuloVerificado | null }>(`/api/effi-api/proveedor-sugerido/${encodeURIComponent(effiId)}`, 'GET');
export const apiEffiApiEventos = () => req<{ eventos: EffiEvento[] }>('/api/effi-api/eventos', 'GET');
/** Remitente que le corresponde al pedido. `pendiente`: es de un proveedor cuya bodega aún no se sabe. */
export interface RemitenteSugerido { remitente: string; nombre: string; motivo: string; convenio?: string; proveedor?: string; pendiente?: boolean }
export interface OpcionesGuia { transportadoras: EffiTransportadora[]; remitentes: EffiOpcion[]; defaults: EffiGuiaCfg; sugerido?: RemitenteSugerido | null }
export interface DatosGuia { transportadora: string; servicio: string; formaPagoFlete: string; remitente: string; cantPaquetes: number; peso: number; volumen: number; alto: number; ancho: number; largo: number; contenido: string; valorDeclarado: number; nota: string; recibeSabado: boolean; recordar?: boolean }
export interface OpcionCotizadaEffi { id: string; nombre: string; llega: boolean | null; recaudo: boolean | null; dias: number | null; flete: number; base: number; seguro: number; comision: number; pct: number; declarado: number; muestras: number; alcance: 'ciudad' | 'ciudad_otra_bodega' | 'departamento' | 'nacional' | 'otras_tiendas' | 'promedio' | ''; metodo: 'igual' | 'tarifa' | ''; sinRecaudo: boolean; usos: number }
export interface CotizacionEffi { ciudad: string; departamento: string; recaudo: number; cobertura: boolean; opciones: OpcionCotizadaEffi[]; predeterminada: string; origen: string }
export const apiEffiCotizar = (rowId: string, remitente = '', declarado = 0) => req<CotizacionEffi>(`/api/orders/${encodeURIComponent(rowId)}/effi/cotizar?remitente=${encodeURIComponent(remitente)}&declarado=${declarado || ''}`, 'GET');
export const apiEffiOpcionesGuia = (orderId?: string, convenio?: string) => req<OpcionesGuia>(`/api/effi-api/opciones-guia${orderId || convenio ? `?orderId=${encodeURIComponent(orderId || '')}&convenio=${encodeURIComponent(convenio || '')}` : ''}`, 'GET');
export interface GuiaBodegaEquivocada { orderId: string; numero: string; estado: string; guia: string; fecha: string; proveedor: string; usado: string; correcta: string[]; recogida: boolean }
export interface RemitentesConvenioResp {
  convenios: { id: string; nombre: string }[]; asignados: { convenio: string; remitente: string; origen: string }[];
  bodegas?: { convenio: string; nombre: string; remitentes: string[]; historial: { remitente: string; envios: number }[] }[];
  duenos?: Record<string, string[]>; equivocadas?: GuiaBodegaEquivocada[]; guiaAutomatica?: boolean;
  /** NIT del proveedor de cada convenio (de la tienda o de su cuenta de proveedor) y las bodegas con ese NIT. */
  nits?: Record<string, { nit: string; origen: 'tienda' | 'proveedor'; remitentes: string[] }>;
}
export const apiRemitentesConvenio = () => req<RemitentesConvenioResp>('/api/effi-api/remitentes-convenio', 'GET');
export const apiNitConvenio = (convenio: string, nit: string) => req<{ ok: true }>('/api/effi-api/convenio-nit', 'PUT', { convenio, nit });
export const apiFijarRemitenteConvenio = (convenio: string, remitente: string) => req<{ ok: true }>('/api/effi-api/remitentes-convenio', 'PUT', { convenio, remitente });
export const apiEffiGuia = (rowId: string, d: DatosGuia) => req<{ ok: true; guia: string; transportadora: string; idTransaccion: string }>(`/api/orders/${rowId}/effi/guia`, 'POST', d);
export const apiGuiaDocumento = (rowId: string, dataUrl: string) => req<{ ok: true; guiaUrl: string; guiaImg: string; convertida: boolean }>(`/api/orders/${rowId}/guia-documento`, 'POST', { dataUrl });
export interface ResultadoAvisoGuia { chat: 'enviado' | 'plantilla' | 'bloqueado' | 'error' | 'sin_chat'; contacto: 'plantilla' | 'mismo' | 'sin_plantilla' | 'error' | 'no_aplica'; con: 'image' | 'document' | 'texto'; detalle: string[] }
export const apiGuiaManual = (rowId: string, guia: string, transportadora = '') => req<{ ok: true; guia: string; aviso: string }>(`/api/orders/${rowId}/guia-manual`, 'POST', { guia, transportadora });
export interface VarianteFaltante { itemId: string; qty: number; nombre: string; producto: string; opciones: { variantId: string; label: string }[] }
export const apiVariantesFaltantes = (rowId: string) => req<{ faltan: VarianteFaltante[] }>(`/api/orders/${rowId}/variantes-faltantes`, 'GET');
export const apiCorregirVariante = (rowId: string, itemId: string, variantId: string) => req<{ ok: true; nombre: string }>(`/api/orders/${rowId}/items/${itemId}/variante`, 'POST', { variantId });
export const apiGuiaEnviar = (rowId: string) => req<{ ok: true } & ResultadoAvisoGuia>(`/api/orders/${rowId}/guia-enviar`, 'POST');
export const apiEffiPreview = (rowId: string, convenio = '') => req<EffiPreview>(`/api/orders/${rowId}/effi/preview${convenio ? `?convenio=${encodeURIComponent(convenio)}` : ''}`, 'GET');
export interface GuiaLogistica {
  id: string; rowId: string; numero: number; cliente: string; tel: string; leadId: string; ciudad: string; departamento: string;
  total: number; envioCobrado: number; recaudo: number; flete: number; guia: string; guiaUrl: string; transportadora: string; remision: string;
  estado: string; estadoEffi: string; etapa: 'sin_guia' | 'por_recoger' | 'transito' | 'reparto' | 'oficina' | 'novedad' | 'entregado' | 'devuelto'; creado: string;
  ultimoMovimiento: { fecha: string; estado: string; observacion: string } | null; entregaEstimada: string; llegaHoy: boolean; entregadoHoy: boolean;
  /** Guía que está en Effi pero no es de un pedido de DealFlow. */
  externa?: boolean;
}
export interface TableroLogistica {
  guias: GuiaLogistica[]; actualizado: string; revisadas?: number; guiasEffiAt?: string;
  resumen: { total: number; activas: number; llegaHoy: number; novedades: number; entregadas: number; devueltas: number; porRecaudar: number; fleteTotal: number; envioCobrado: number; efectividad: number | null; soloEffi?: number };
}
export const apiLogistica = (dias = 45) => req<TableroLogistica>(`/api/logistica/effi?dias=${dias}`, 'GET');
export interface FleteGuia { total: number; base: number; manejo: number; otros: number; descuento: number; cargos: number; campos: string[] }
export interface DatosGuiaEffi { guia: string; fuentes: { nombre: string; flete: FleteGuia; campos: { campo: string; valor: string }[] }[] }
export const apiGuiaEffiDatos = (o: { guia?: string; pedido?: string }) => req<DatosGuiaEffi>(`/api/logistica/effi/guia?${new URLSearchParams({ guia: o.guia || '', pedido: o.pedido || '' })}`, 'GET');
export const apiLogisticaActualizar = (dias = 45) => req<TableroLogistica>('/api/logistica/effi/actualizar', 'POST', { dias });
export const apiEffiConveniosConocidos = () => req<{ convenios: { id: string; nombre: string }[]; porDefecto: string }>('/api/effi-api/convenios-conocidos', 'GET');
export const apiCambioResuelto = (rowId: string) => req<{ ok: true }>(`/api/orders/${rowId}/cambio-resuelto`, 'POST');
export const apiEffiDespachar = (rowId: string, reintentar = false, convenio = '', remitente = '', recordar = false) => req<{ ok: true; remision: string; guia?: string; transportadora?: string; avisos?: string[]; aviso?: string; guiaCreada?: boolean }>(`/api/orders/${rowId}/effi/despachar`, 'POST', { reintentar, convenio, remitente, recordar });

// ── Campañas del Marketing IA ──
export interface Brief {
  producto: string; descripcion: string; precio: string; publico: string;
  dolores: string[]; beneficios: string[]; angulos: string[];
  propuesta: string; ideasCreativo: string[];
}
export interface CopysAnuncio { textos: string[]; titulos: string[]; descripciones: string[] }
export interface Campana {
  id: string; nombre: string; estado: string; paso: number; objetivo: string;
  brief: Brief | null; creativos: string[]; copys: CopysAnuncio | null;
  publicacion: Record<string, unknown> | null; fecha: string;
}
export interface CuentaAds {
  conectada: boolean; adAccountId: string; adAccountNombre: string;
  pageId: string; pageNombre: string; moneda: string;
  /** Otras cuentas publicitarias de la misma cuenta de Meta (su gasto y resultados también se traen). */
  extras?: CuentaAdsExtra[];
}
export interface CuentaAdsExtra { id: string; nombre: string; moneda: string }
export interface OpcionesAds {
  cuentas: { id: string; nombre: string; moneda: string }[];
  paginas: { id: string; nombre: string }[];
}
type ConCreditos<T> = T & { creditos?: number; error?: string; sinCreditos?: boolean };

export const apiCampanas = () => req<{ campanas: Campana[]; ads: CuentaAds }>('/api/campanas', 'GET');
export const apiCampana = (id: string) => req<{ campana: Campana }>(`/api/campanas/${id}`, 'GET');
export const apiCrearCampana = (nombre: string, objetivo: string) => req<{ id: string }>('/api/campanas', 'POST', { nombre, objetivo });
export const apiGuardarCampana = (id: string, patch: { nombre?: string; brief?: Brief; creativos?: string[]; copys?: CopysAnuncio }) =>
  req<{ ok: true }>(`/api/campanas/${id}`, 'PUT', patch);
export const apiBorrarCampana = (id: string) => req<{ ok: true }>(`/api/campanas/${id}`, 'DELETE');
// Los tres pasos
export const apiCampanaProducto = (id: string, b: { idea: string; precio?: string; publico?: string; imagen?: string }) =>
  req<ConCreditos<{ brief: Brief }>>(`/api/campanas/${id}/producto`, 'POST', b);
export const apiCampanaCreativos = (id: string, b: { instruccion?: string; cantidad?: number; tamano?: string }) =>
  req<ConCreditos<{ creativos: string[] }>>(`/api/campanas/${id}/creativos`, 'POST', b);
export const apiCampanaTextos = (id: string, b: { tono?: string; cantidad?: number }) =>
  req<ConCreditos<{ copys: CopysAnuncio }>>(`/api/campanas/${id}/textos`, 'POST', b);
// Administrador de anuncios del cliente
export const apiAdsConectar = (acceso: { code?: string; accessToken?: string }) => req<{ opciones: OpcionesAds }>('/api/ads/conectar', 'POST', acceso);
export interface PaginaMeta { pageId: string; nombre: string; conIg: boolean }
export interface PaginaCandidata extends PaginaMeta { conectada: boolean; enOtraTienda: boolean }
export interface EstadoMeta { messenger: boolean; instagram: boolean; paginas: string[]; detalle?: PaginaMeta[]; candidatas?: PaginaCandidata[] }
export const apiMetaEstado = () => req<EstadoMeta>('/api/meta/estado', 'GET');
export const apiMetaConectar = (acceso: { code?: string; accessToken?: string }) => req<{ ok: true; paginas: { nombre: string; conIg: boolean }[]; elegir?: boolean; candidatas?: PaginaCandidata[] }>('/api/meta/conectar', 'POST', acceso);
export const apiMetaElegirPaginas = (pageIds: string[]) => req<{ ok: true; paginas: { nombre: string; conIg: boolean }[] }>('/api/meta/paginas/elegir', 'POST', { pageIds });
export const apiMetaQuitarPagina = (pageId: string) => req<{ ok: true }>(`/api/meta/paginas/${encodeURIComponent(pageId)}`, 'DELETE');
export const apiAdsCuentasDisponibles = () => req<{ cuentas: CuentaAdsExtra[] }>('/api/ads/cuentas/disponibles', 'GET');
export const apiAdsGuardarExtras = (extras: CuentaAdsExtra[]) => req<{ ads: CuentaAds }>('/api/ads/cuentas/extras', 'POST', { extras });
export const apiAdsPrincipal = (id: string) => req<{ ads: CuentaAds }>('/api/ads/cuentas/principal', 'POST', { id });
export const apiMetaDesconectar = () => req<{ ok: true }>('/api/meta', 'DELETE');
export const apiAdsSeleccionar = (b: { adAccountId: string; adAccountNombre: string; moneda: string; pageId: string; pageNombre: string; extras?: CuentaAdsExtra[] }) =>
  req<{ ads: CuentaAds }>('/api/ads/seleccionar', 'POST', b);
export const apiAdsDesconectar = () => req<{ ads: CuentaAds }>('/api/ads', 'DELETE');
export const apiPublicarCampana = (id: string, b: { presupuesto: number; textoIdx?: number; tituloIdx?: number; descripcionIdx?: number; creativoIdx?: number }) =>
  req<{ ok: true; ids: Record<string, string> }>(`/api/campanas/${id}/publicar`, 'POST', b);

// ── Créditos del Marketing IA ──
export interface PaqueteCreditos { id: string; nombre: string; creditos: number; precio: number }
export interface MovimientoCredito { delta: number; motivo: string; fecha: string }
export const apiCreditos = () => req<{ saldo: number; movimientos: MovimientoCredito[]; paquetes: PaqueteCreditos[]; costo: { texto: number; imagen: number } }>('/api/creditos', 'GET');
export const apiRecargarCreditos = (paquete: string) => req<{ url: string }>('/api/creditos/recargar', 'POST', { paquete });
export const apiDarCreditos = (storeId: string, cantidad: number) => req<{ ok: true }>(`/api/admin/stores/${storeId}/creditos`, 'POST', { cantidad });

export const apiTeamList = () => req<{ team: TeamMember[]; roles: RolEquipo[]; permisos: PermisoDef[] }>('/api/team', 'GET');
export const apiTeamCreate = (b: { nombre: string; email: string; password: string; roleId?: string }) => req<{ id: string }>('/api/team', 'POST', b);
export const apiTeamEditar = (id: string, b: { nombre?: string; roleId?: string; password?: string }) => req<{ ok: true }>(`/api/team/${encodeURIComponent(id)}`, 'PATCH', b);
export const apiRolGuardar = (id: string | null, nombre: string, permisos: string[]) => req<{ rol: RolEquipo }>(id ? `/api/team/roles/${encodeURIComponent(id)}` : '/api/team/roles', id ? 'PUT' : 'POST', { nombre, permisos });
export const apiRolBorrar = (id: string) => req<{ ok: true }>(`/api/team/roles/${encodeURIComponent(id)}`, 'DELETE');
export const apiTeamDelete = (id: string) => req<{ ok: true }>(`/api/team/${id}`, 'DELETE');

export const apiAdminOverview = () => req<{ stores: AdminStore[]; plans: AdminPlan[] }>('/api/admin/overview', 'GET');
export const apiCreateStore = (b: { nombre: string; correo: string; password: string; plan: string; tipo?: string }) =>
  req<{ storeId: string }>('/api/admin/stores', 'POST', b);
export const apiToggleStore = (id: string, activa: boolean) => req<{ ok: true }>(`/api/admin/stores/${id}`, 'PATCH', { activa });
export const apiTogglePremiumTema = (id: string, temaPremium: boolean) => req<{ ok: true }>(`/api/admin/stores/${id}`, 'PATCH', { temaPremium });
export const apiUpdateStore = (id: string, b: { nombre?: string; correo?: string; plan?: string; password?: string; activa?: boolean }) =>
  req<{ ok: true }>(`/api/admin/stores/${id}`, 'PATCH', b);
export const apiDeleteStore = (id: string) => req<{ ok: true }>(`/api/admin/stores/${id}`, 'DELETE');
export const apiOnboardingTienda = (id: string, body: { nombre?: string; estilo?: { trato?: string; emojis?: boolean; largo?: string }; instrucciones?: string; reglas?: string[]; productos?: string[] }) =>
  req<{ ok: true; productosCreados: number }>(`/api/admin/stores/${id}/onboarding`, 'POST', body);
// ── Estadísticas / Rendimiento ──
export interface Estadisticas {
  rango: { desde: string; hasta: string };
  totales: {
    chats: number;
    chatsAnuncio: number;
    chatsOrganicos: number;
    pedidos: number;
    ventas: number;
    ventasAnuncio: number;
    ticketPromedio: number;
    conversion: number;
  };
  serie: { fecha: string; chats: number; pedidos: number; ventas: number }[];
  porCanal: { canal: string; n: number }[];
  topAnuncios: { id: string; titular: string; canal: string; url: string; media: string; chats: number; ventas: number; pedidos: number }[];
}
export const apiStats = (desde: string, hasta: string) =>
  req<Estadisticas>(`/api/stats?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`, 'GET');

export const apiImpersonate = (id: string) => req<{ ok: true }>(`/api/admin/stores/${id}/impersonate`, 'POST');
export const apiStopImpersonate = () => req<{ ok: true }>('/api/auth/stop-impersonate', 'POST');
export const apiSoporteTiendas = () => req<{ tiendas: { id: string; nombre: string }[]; actual: string | null }>('/api/auth/soporte/tiendas', 'GET');
export const apiSoporteCambiar = (id: string) => req<{ ok: true }>(`/api/auth/soporte/cambiar/${id}`, 'POST');
// Barra de soporte (dentro de una tienda): editarla sin volver al panel administrativo.
// ── Plantillas de WhatsApp de la tienda (constructor, automatizaciones, documento) ──
export interface PermisosPlantillas { crear: boolean; automatizaciones: boolean; documentos: boolean }
export interface RiesgoPlantilla { nivel: 'bajo' | 'medio' | 'alto'; motivos: string[]; sugerencias: string[] }
export interface PlantillaTiendaWA {
  id: string; metaId: string; nombre: string; idioma: string; categoria: string; estado: 'aprobada' | 'pendiente' | 'rechazada' | 'pausada'; motivo: string; calidad: string;
  encabezadoTipo: string; encabezado: string; varsEncabezado: number; cuerpo: string; pie: string; variables: number;
  botones: { tipo: string; texto: string }[]; mediaEjemplo: boolean; creadaAqui: boolean; categoriaPedida: string; campos: string[]; reclasificada: boolean;
}
export interface AutomatizacionWA {
  clave: string; titulo: string; descripcion: string; campos: string[]; doc: ('guia' | 'archivo')[]; deDealflow: string[];
  seleccion: { metaId: string; nombre: string; mapa: string[]; doc: { fuente?: string; archivo?: string; nombre?: string }; estado: string; motivo: string; desde: string } | null;
}
export interface BasePlantillaWA { id: string; titulo: string; uso: string; categoria: 'UTILITY'; encabezadoTipo: '' | 'TEXT' | 'DOCUMENT' | 'IMAGE'; encabezado: string; cuerpo: string; pie: string; botones: { tipo: 'QUICK_REPLY'; texto: string }[]; documento?: boolean }
export interface EstadoPlantillasWA { permisos: PermisosPlantillas; propias: PlantillaTiendaWA[]; automatizaciones: AutomatizacionWA[]; campos: Record<string, string>; bases: BasePlantillaWA[] }
export interface DefPlantillaWA {
  nombre: string; categoria: 'UTILITY' | 'MARKETING'; base?: string; encabezadoTipo: '' | 'TEXT' | 'IMAGE' | 'DOCUMENT'; encabezado?: string; archivoEjemplo?: string;
  cuerpo: string; pie?: string; botones?: { tipo: 'QUICK_REPLY' | 'URL'; texto: string; url?: string }[];
}
export const apiWaPlantillas = () => req<EstadoPlantillasWA>('/api/wa-plantillas', 'GET');
export const apiWaPlantillaRevisar = (d: DefPlantillaWA) => req<{ errores: string[]; riesgo: RiesgoPlantilla; nombre: string; vista: string; campos: string[] }>('/api/wa-plantillas/revisar', 'POST', d);
export const apiWaPlantillaCrear = (d: DefPlantillaWA) => req<{ ok: true; nombre: string; estado: string; riesgo: RiesgoPlantilla }>('/api/wa-plantillas/crear', 'POST', d);
export const apiWaAutomatizacion = (clave: string, b: { metaId: string; mapa?: string[]; doc?: { fuente?: string; archivo?: string; nombre?: string } }) =>
  req<EstadoPlantillasWA & { ok: true }>(`/api/wa-plantillas/automatizacion/${clave}`, 'PUT', b);

export interface TiendaSoporte {
  tienda: { nombre: string; correo: string; plan: string; planEstado: string; planVence: string | null; activa: boolean; creditos: number; temaPremium: boolean; marketingIA?: boolean; creada: string; whatsapp: { conectado: boolean; numero: string }; plantillas: PermisosPlantillas };
  usuarios: { id: string; nombre: string; email: string; dueno: boolean }[];
  planes: string[];
  esSuperadmin?: boolean;
}
export const apiTiendaSoporte = () => req<TiendaSoporte>('/api/soporte-tienda', 'GET');
export const apiTiendaSoporteEditar = (b: { nombre?: string; correo?: string; plan?: string; activa?: boolean; temaPremium?: boolean; marketingIA?: boolean; plantillas?: Partial<PermisosPlantillas> }) => req<{ ok: true }>('/api/soporte-tienda/editar', 'POST', b);
export const apiTiendaSoporteClave = (userId: string, password: string) => req<{ ok: true }>('/api/soporte-tienda/clave', 'POST', { userId, password });
export const apiTiendaSoporteCreditos = (cantidad: number) => req<{ ok: true }>('/api/soporte-tienda/creditos', 'POST', { cantidad });
export const apiTiendaSoporteSuscripcion = (dias: number) => req<{ ok: true }>('/api/soporte-tienda/suscripcion', 'POST', { dias });
export const apiEntrarBiblioteca = () => req<{ ok: true }>('/api/superadmin/biblioteca/entrar', 'POST');

export interface AdminStoreDetalle {
  id: string; nombre: string; correo: string; plan: string; activa: boolean; creada: string;
  whatsapp: { conectado: boolean; numero: string; modo: string };
  productos: number; pedidos: number; leads: number; agentes: number; ventasMes: number;
  porEstado: { estado: string; n: number }[];
  recientes: { id: string; cliente: string; estado: string; total: number; fecha: string }[];
}
export const apiStoreDetalle = (id: string) => req<{ detalle: AdminStoreDetalle }>(`/api/admin/stores/${id}`, 'GET');

// Barrido: sincroniza el número de WhatsApp de una tienda con lo que hay HOY en su WABA de Meta.
export interface WaSyncResp {
  ok: boolean;
  needsChoice?: boolean;
  aplicado?: { phoneNumberId: string; numero: string; nombre: string };
  anterior?: { phoneNumberId: string; numero: string };
  actual?: { phoneNumberId: string; numero: string; sigueEnMeta: boolean };
  numeros?: { id: string; numero: string; nombre: string }[];
}
export const apiSyncWhatsapp = (id: string, phoneNumberId?: string) =>
  req<WaSyncResp>(`/api/admin/stores/${id}/whatsapp/sync`, 'POST', phoneNumberId ? { phoneNumberId } : {});
// Pone TODOS los chats de una tienda en intervención humana (los atiende una persona, no el bot).
export const apiIntervenirTodos = (id: string, nombre?: string) =>
  req<{ ok: true; intervenidos: number; nombre: string }>(`/api/admin/stores/${id}/intervenir-todos`, 'POST', nombre ? { nombre } : {});

// Auditoría anti-baneo: recorre todos los chats y reporta posibles infracciones.
export interface Hallazgo { gravedad: 'alta' | 'media' | 'baja' | 'ok'; titulo: string; detalle: string; dato?: string }
export interface ReporteBaneo {
  tienda: { id: string; nombre: string };
  rango: { desde: string; hasta: string; dias: number };
  totales: { chats: number; entrantes: number; salientes: number; mediaSalientes: number; fallidos: number; bloqueados?: number };
  senales: {
    iniciadosPorNegocio: number; ejemplosIniciados: string[]; fueraDe24h: number;
    rafagas: number; rafagaMax: number; gapMinSaliente: number; picoPorMinuto: number;
    difusion: { texto: string; chats: number }[]; respuestaPromSeg: number; respuestasInstantaneas: number;
  };
  volumenDiario: { dia: string; salientes: number }[];
  hallazgos: Hallazgo[];
  veredicto: string;
}

export const apiAuditoriaBaneo = (id: string, desde?: string, hasta?: string) => {
  const q = new URLSearchParams();
  if (desde) q.set('desde', desde);
  if (hasta) q.set('hasta', hasta);
  const qs = q.toString();
  return req<{ reporte: ReporteBaneo }>(`/api/admin/stores/${id}/auditoria-baneo${qs ? '?' + qs : ''}`, 'GET');
};

// Plantillas de mensajes de Meta, definidas una vez y publicadas en todas las tiendas.
export interface BotonPlantilla { tipo: 'QUICK_REPLY' | 'URL'; texto: string; url?: string }
export interface PlantillaMeta {
  id: string; nombre: string; categoria: string; idioma: string;
  encabezado: string; cuerpo: string; pie: string; botones: BotonPlantilla[]; ejemplos: string[];
  publicadas: number; resumen: { aprobada: number; pendiente: number; rechazada: number; error: number };
  /** Tiendas donde Meta la pasó a Marketing aunque se creó como Utilidad. */
  reclasificadas?: string[];
}
export interface NuevaPlantilla {
  nombre?: string; categoria: string; idioma: string; encabezado: string; cuerpo: string; pie: string;
  botones: BotonPlantilla[]; ejemplos: string[];
}
export const apiMetaTemplates = () =>
  req<{ plantillas: PlantillaMeta[]; tiendasCloud: number }>(`/api/superadmin/meta-templates`, 'GET');
export const apiCrearPlantillaMeta = (p: NuevaPlantilla) =>
  req<{ ok: true; id: string }>(`/api/superadmin/meta-templates`, 'POST', p);
export const apiActualizarPlantillaMeta = (id: string, p: NuevaPlantilla) =>
  req<{ ok: true }>(`/api/superadmin/meta-templates/${id}`, 'PUT', p);
export const apiEliminarPlantillaMeta = (id: string) =>
  req<{ ok: true }>(`/api/superadmin/meta-templates/${id}`, 'DELETE');
export const apiPublicarPlantillaMeta = (id: string) =>
  req<{ ok: true; total: number; exitosas: number; errores: number }>(`/api/superadmin/meta-templates/${id}/publicar`, 'POST');
export interface ProgresoPlantillas { corriendo: boolean; plantillas: number; hechas: number; exitosas: number; errores: number; saltadas: number; inicio: string; fin: string }
export const apiPublicarTodasPlantillasMeta = () =>
  req<{ ok: true } & ProgresoPlantillas>(`/api/superadmin/meta-templates/publicar-todas`, 'POST');
export const apiProgresoPlantillasMeta = () =>
  req<{ ok: true } & ProgresoPlantillas>(`/api/superadmin/meta-templates/progreso`, 'GET');
export const apiRefrescarTodasPlantillasMeta = () =>
  req<{ ok: true; plantillas: number; actualizadas: number }>(`/api/superadmin/meta-templates/refrescar-todas`, 'POST');
export interface EstadoPlantillaTienda { store_id: string; nombre: string; estado: string; motivo: string; updated_at: string }
export const apiPlantillaMetaTiendas = (id: string) =>
  req<{ tiendas: EstadoPlantillaTienda[] }>(`/api/superadmin/meta-templates/${id}/tiendas`, 'GET');
export const apiRefrescarPlantillaMeta = (id: string) =>
  req<{ ok: true; actualizadas: number }>(`/api/superadmin/meta-templates/${id}/refrescar`, 'POST');

// ── Superadmin ──
export interface SuperStore {
  id: string; tienda: string; correo: string; plan: string; ventas: number; activa: boolean; oculta: boolean; tipo?: string;
}
export const apiSuperStores = () => req<{ stores: SuperStore[] }>('/api/superadmin/stores', 'GET');
export const apiToggleHideStore = (id: string, oculta: boolean) => req<{ ok: true }>(`/api/superadmin/stores/${id}/hide`, 'PATCH', { oculta });

// ── Biblioteca de productos ──
export interface LibraryItem {
  id: string; nombre: string; precio: number; gratis: boolean; precioImportacion: number; portada: string | null; adquirido: boolean;
  /** Producto de la Bodega DealFlow: lo despacha DealFlow; la tienda paga el costo por unidad + envío al despachar. */
  bodegaDF?: { costo: number; costoMax: number; ciudad: string } | null;
}

// ── Bodega DealFlow ──
export interface MovBilletera { id: string; tipo: string; nombre: string; monto: number; detalle: string; pedido: string; fecha: string }
export interface RetiroBilletera { id: string; monto: number; estado: string; nota: string; fecha: string; resuelto: string }
export interface PedidoDF {
  id: string; codigo: string; tienda: string; storeId: string; cliente: string; ciudad: string; total: number; estado: string; dfEstado: string; dfEstadoTexto: string; detalle: string;
  guia: string; guiaUrl: string; transportadora: string; estadoTransportadora: string; producto: number; envio: number; recaudo: number; cod: boolean; recogido: string; fecha: string; servicioTienda: number; servicio: number; propio?: boolean;
  escalado: { nota: string; at: string; respuesta: string; resuelto: string } | null;
}
export interface BodegaDFTienda {
  saldo: number; movimientos: MovBilletera[]; retiros: RetiroBilletera[]; pedidos: PedidoDF[]; listo: boolean;
  mes: { recargas: number; despachos: number; cobrado: number };
  ajustes: { recargaMin: number; retiroMin: number; comisionPct: number; comisionFija: number; fleteDevolucionPct: number; tarifaTienda: number };
}
export const apiBodegaDF = () => req<BodegaDFTienda>('/api/bodega-df', 'GET');
export const apiRecargarBilletera = (monto: number) => req<{ url: string; shopify?: boolean }>('/api/billetera/recargar', 'POST', { monto });
export const apiRetiroBilletera = (monto: number, datos: string) => req<{ ok: true }>('/api/bodega-df/retiro', 'POST', { monto, datos });
export const apiDespacharDF = (id: string) => req<{ ok: true; guia: string }>(`/api/bodega-df/pedidos/${encodeURIComponent(id)}/despachar`, 'POST');
export const apiResolverEscaladoDF = (id: string, respuesta: string) => req<{ ok: true }>(`/api/bodega-df/pedidos/${encodeURIComponent(id)}/resolver`, 'POST', { respuesta });

// ── Referidos ──
export type EstadoReferida = 'sin_activar' | 'activa' | 'vencida';
export interface CuentaReferida { id: string; nombre: string; correo?: string; origen: 'link' | 'manual'; desde: string; estado: EstadoReferida; vence: string; plan: string; ganado: number; pagos: number; sinAbonar?: number }
export interface ProgramaReferidos {
  activo: boolean; codigo: string; monto: number; ganado: number; ganadoMes: number; red: CuentaReferida[];
  abonos: { id: string; cuenta: string; tipo: string; monto: number; fecha: string }[];
}
export interface ReferidorAdmin { storeId: string; nombre: string; correo: string; codigo: string; monto: number; activo: boolean; desde: string; ganado: number; ganadoMes: number; red: CuentaReferida[] }
export interface ReferidosAdmin { cuentas: ReferidorAdmin[]; tiendas: { id: string; nombre: string; correo: string; red: string }[]; totalAbonado: number; abonadoMes: number; montoPorDefecto: number }
export const linkReferido = (codigo: string) => `${location.origin}/?ref=${encodeURIComponent(codigo)}`;
export const apiReferidos = () => req<{ programa: ProgramaReferidos | null }>('/api/referidos', 'GET');
export const apiReferidosAdmin = () => req<ReferidosAdmin>('/api/superadmin/referidos', 'GET');
export const apiActivarReferidor = (storeId: string, monto: number) => req<{ ok: true; codigo: string }>('/api/superadmin/referidos', 'POST', { storeId, monto });
export const apiEditarReferidor = (storeId: string, cambios: { monto?: number; activo?: boolean; codigo?: string }) => req<{ ok: true }>(`/api/superadmin/referidos/${encodeURIComponent(storeId)}`, 'PATCH', cambios);
export const apiAgregarARed = (referidorId: string, storeId: string) => req<{ ok: true; movida: string }>(`/api/superadmin/referidos/${encodeURIComponent(referidorId)}/red`, 'POST', { storeId });
export const apiAbonarAnteriores = (storeId: string) => req<{ ok: true; abonados: number; total: number }>(`/api/superadmin/referidos/red/${encodeURIComponent(storeId)}/abonar`, 'POST');
export const apiPagadoPorFuera = (storeId: string) => req<{ ok: true; marcados: number }>(`/api/superadmin/referidos/red/${encodeURIComponent(storeId)}/pagado-fuera`, 'POST');
export const apiQuitarDeRed = (storeId: string) => req<{ ok: true }>(`/api/superadmin/referidos/red/${encodeURIComponent(storeId)}`, 'DELETE');

export interface BodegaProvDF { empresa: string; telefono: string; email: string; direccion: string; referencia: string; departamento: string; ciudad: string; nit: string }
export interface AjustesDF { comisionPct: number; comisionFija: number; fleteDevolucionPct: number; recargaMin: number; retiroMin: number; tarifaTienda: number; tarifaProveedor: number; tarifaPropia: number }
export interface ProductoDFAdmin {
  id: string; nombre: string; precio: number; visible: boolean; activo: boolean; proveedorId: string; costo: number; costos: Record<string, number>;
  paquete: { largo: number; ancho: number; alto: number; peso: number; contenido: string }; variantes: string[]; importos: number;
}
export interface BodegaDFAdmin {
  cuenta: { configurada: boolean; ambiente: string; clientId: string; webhook: string; verificacion: { ok: boolean; error?: string } | null };
  ajustes: AjustesDF;
  bodegas: { id: string; nombre: string; email: string; activo: boolean; bodega: BodegaProvDF; faltan: string[]; productos: number; cuentas?: { entregados: number; debemos: number; guias: number; mesEntregados: number; mesDebemos: number } }[];
  productos: ProductoDFAdmin[];
  esSuper?: boolean;
  billeteras: null | { tiendas: { storeId: string; tienda: string; saldo: number; ultimo: string }[]; retiros: { id: string; storeId: string; tienda: string; monto: number; datos: string; estado: string; nota: string; fecha: string; resuelto: string }[]; enCustodia: number; todasLasTiendas: { id: string; nombre: string }[] };
  despachos: PedidoDF[];
  ganancia: null | { total: number; mes: number; guias: number; guiasMes: number };
}
export const apiBodegaDFAdmin = () => req<BodegaDFAdmin>('/api/superadmin/bodega-df', 'GET');
export const apiVerificarCuentaDF = () => req<BodegaDFAdmin['cuenta']>('/api/superadmin/bodega-df/verificar', 'POST');
export const apiAjustesDF = (a: Partial<AjustesDF>) => req<AjustesDF>('/api/superadmin/bodega-df/ajustes', 'PUT', a);
export const apiBodegaProveedorDF = (id: string, b: Partial<BodegaProvDF>) => req<{ ok: true }>(`/api/superadmin/bodega-df/bodegas/${encodeURIComponent(id)}`, 'PUT', b);
export const apiProductoDF = (id: string, b: Partial<Omit<ProductoDFAdmin, 'id'>>) => req<{ ok: true }>(`/api/superadmin/bodega-df/productos/${encodeURIComponent(id)}`, 'PUT', b);
export const apiAjusteBilleteraDF = (storeId: string, monto: number, motivo: string) => req<{ ok: true; saldo: number }>('/api/superadmin/bodega-df/billetera', 'POST', { storeId, monto, motivo });
export const apiResolverRetiroDF = (id: string, estado: 'pagado' | 'rechazado', nota: string) => req<{ ok: true }>(`/api/superadmin/bodega-df/retiros/${encodeURIComponent(id)}`, 'POST', { estado, nota });
export const apiDespacharDFAdmin = (storeId: string, id: string) => req<{ ok: true; guia: string }>(`/api/superadmin/bodega-df/pedidos/${encodeURIComponent(storeId)}/${encodeURIComponent(id)}/despachar`, 'POST');
export interface SuperStoreProduct { id: string; nombre: string; precio: number; tipo: string; foto: string | null }
export interface DetalleTiendaAdmin {
  productos: SuperStoreProduct[];
  tienda: { id: string; nombre: string; correo: string; plan: string; activa: boolean; tipo: string; creada: string; pedidos: number };
  asistente: { nombre: string; reglas: number; instrucciones: boolean; estilo: boolean; plantilla: boolean };
}

export const apiBiblioteca = () => req<{ productos: LibraryItem[] }>('/api/biblioteca', 'GET');
export const apiImportarBiblioteca = (id: string) => req<{ ok?: true; productId?: string; requierePago?: boolean; precio?: number }>(`/api/biblioteca/${id}/importar`, 'POST');
export const apiCheckoutBiblioteca = (id: string) => req<{ url: string }>(`/api/biblioteca/${id}/checkout`, 'POST');

export const apiSuperStoreProducts = (storeId: string) => req<DetalleTiendaAdmin>(`/api/superadmin/stores/${encodeURIComponent(storeId)}/products`, 'GET');
export interface BibliotecaAdminItem { id: string; nombre: string; precio: number; gratis: boolean; precioImportacion: number; activo: boolean; portada: string | null; importos: number }
export const apiSuperBiblioteca = () => req<{ productos: BibliotecaAdminItem[] }>('/api/superadmin/biblioteca', 'GET');
export const apiSuperABiblioteca = (productId: string, gratis = true, precioImportacion = 0) => req<{ ok: true; id: string }>(`/api/superadmin/products/${encodeURIComponent(productId)}/biblioteca`, 'POST', { gratis, precioImportacion });
export const apiSuperBibliotecaPatch = (id: string, patch: { activo?: boolean; gratis?: boolean; precioImportacion?: number; nombre?: string }) => req<{ ok: true }>(`/api/superadmin/biblioteca/${encodeURIComponent(id)}`, 'PATCH', patch);
export const apiSuperBibliotecaQuitar = (id: string) => req<{ ok: true }>(`/api/superadmin/biblioteca/${encodeURIComponent(id)}`, 'DELETE');
export const apiCopiarProducto = (productId: string, storeId: string) => req<{ ok: true; productId: string }>(`/api/superadmin/products/${encodeURIComponent(productId)}/copiar`, 'POST', { storeId });
export const apiCopiarAsistente = (origen: string, destino: string) => req<{ ok: true }>(`/api/superadmin/stores/${encodeURIComponent(origen)}/copiar-asistente`, 'POST', { destino });

export const apiCreatePlan = (b: PlanEditable & { nombre: string; precio: number; features: string[] }) => req<{ id: string }>('/api/admin/plans', 'POST', b);
export const apiUpdatePlan = (id: string, b: PlanEditable) =>
  req<{ ok: true }>(`/api/admin/plans/${id}`, 'PATCH', b);
export const apiDeletePlan = (id: string) => req<{ ok: true }>(`/api/admin/plans/${id}`, 'DELETE');

// ── Trazabilidad de pedidos (admin) ──
export interface EventoTraza { id: number; store_id: string; tienda: string | null; order_id: string; numero: number | null; cliente: string | null; estado: string | null; etapa: string; nivel: 'info' | 'ok' | 'warn' | 'error'; titulo: string; detalle: string; created_at: string; tieneDatos: number }
export interface AvisosTienda { storeId: string; tienda: string; total: number; enviados: number; seguimientos: number; omitidos: number; normales: number; fallidos: number; pendientes: number; plantilla: string }
export interface ResumenAvisos { dias: number; tiendas: AvisosTienda[]; motivos: { motivo: string; n: number; tiendas: string[]; totalTiendas: number }[] }
export const apiResumenAvisos = (dias = 7, store = '') => req<ResumenAvisos>(`/api/admin/avisos/resumen?dias=${dias}${store ? `&store=${encodeURIComponent(store)}` : ''}`, 'GET');
export interface ResumenTraza { pedidos: number | null; despachos: number | null; fallos: number | null; apiFallos: number | null }
export const apiTrazabilidad = (f: { store?: string; q?: string; nivel?: string; etapa?: string; antes?: number }) => {
  const qs = Object.entries(f).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return req<{ eventos: EventoTraza[]; resumen: ResumenTraza }>(`/api/admin/trazabilidad${qs ? '?' + qs : ''}`, 'GET');
};
export interface PedidoTraza { id: string; store_id: string; tienda: string; numero: number; cliente: string; tel: string; ciudad: string; departamento: string; direccion: string; estado: string; total: number; envio: number; origen: string; despacho_proveedor: string; effi_remision: string; dropi_order_id: string; guia: string; transportadora: string; estado_woo: string; created_at: string }
export const apiTrazaPedido = (orderId: string) => req<{ pedido: PedidoTraza | null; items: { qty: number; nombre: string; precio: number }[]; eventos: (Omit<EventoTraza, 'store_id' | 'tienda' | 'order_id' | 'numero' | 'cliente' | 'estado' | 'tieneDatos'> & { datos: unknown })[] }>(`/api/admin/trazabilidad/pedido/${orderId}`, 'GET');
export const apiEffiConvenios = () => req<{ convenios: { id: string; nombre: string }[]; actual: string }>('/api/effi-api/convenios', 'GET');

// ── Leads por estado (embudo) ──
export type EstadoLead = 'preguntando' | 'interesado' | 'faltan_datos' | 'datos_completos' | 'venta' | 'perdido';
export interface LeadEstado { id: string; nombre: string; tel: string; canal: string; asignado: string; estado: EstadoLead; auto: EstadoLead; manual: boolean; ultimo: string; ultimoIso: string; hora: string; mensajes: number; pedido: { numero: number; total: number; estado: string } | null }
export const apiLeadsEstados = () => req<{ leads: LeadEstado[] }>('/api/leads/estados', 'GET');
export const apiSetLeadEstado = (id: string, estado: EstadoLead | '') => req<{ ok: true }>(`/api/leads/${id}/estado`, 'POST', { estado });
export interface EstadoBloqueo { bloqueado: boolean; enMeta: boolean; nota: string }
export const apiLeadBloqueo = (id: string) => req<EstadoBloqueo>(`/api/leads/${id}/bloqueo`, 'GET');
export const apiLeadBloquear = (id: string) => req<{ ok: true; enMeta: boolean; nota: string }>(`/api/leads/${id}/bloquear`, 'POST');
export const apiLeadDesbloquear = (id: string) => req<{ ok: true }>(`/api/leads/${id}/desbloquear`, 'POST');
export interface AppConectada { id: string; nombre: string; enlace: string; esDealFlow: boolean }
export const apiAppsConectadas = () => req<{ apps: AppConectada[]; waba: string; faltaDealflow?: boolean }>('/api/whatsapp/apps-conectadas', 'GET');
export const apiActivarRecepcion = () => req<{ apps: AppConectada[]; waba: string; faltaDealflow?: boolean; ok: boolean; error?: string }>('/api/whatsapp/apps-conectadas/suscribir', 'POST');

export interface ResultadoSyncDropi { deDropi?: string[]; tipo: 'SIMPLE' | 'VARIABLE'; nombreDropi: string; vinculadas: number; creadas: number; conStock: number; sinDropi: string[]; total: number; renombradas?: number; repetidas?: string[]; sinVariante?: string[]; duplicadasQuitadas?: number; gruposQuitados?: string[] }
export const apiSincronizarDropi = (productId: string, dropiId: string) => req<ResultadoSyncDropi>(`/api/products/${encodeURIComponent(productId)}/dropi/sincronizar`, 'POST', { dropiId });
export const apiSoltarVariantesDropi = (productId: string) => req<{ ok: true }>(`/api/products/${encodeURIComponent(productId)}/dropi/soltar-variantes`, 'POST');

// Vinculación de variantes por producto: automática, «Quitar todo» (pausa) y reanudar.
export type IntegVinculo = 'effi' | 'dropi' | 'skydropx';
export interface ArticuloOpcionEffi { id: string; descripcion: string; referencia: string; drop: boolean; stock: number | null }
export const apiEffiProductoAuto = (productId: string) => req<{ pausado: boolean; vinculadas: number; dudas: Record<string, ArticuloOpcionEffi[]> }>(`/api/effi-api/producto/${encodeURIComponent(productId)}/auto`, 'POST');
export const apiQuitarVinculos = (productId: string, integ: IntegVinculo) => req<{ ok: true; quitadas: number }>(`/api/products/${encodeURIComponent(productId)}/vinculos/quitar`, 'POST', { integ });
export const apiReanudarVinculos = (productId: string, integ: IntegVinculo) => req<{ ok: true }>(`/api/products/${encodeURIComponent(productId)}/vinculos/reanudar`, 'POST', { integ });

export interface CfgPedidosShopify { confirmar: boolean; autoDespacho: boolean; modoPrueba: boolean }
export const apiShopifyPedidosCfg = () => req<CfgPedidosShopify>('/api/shopify/pedidos-config', 'GET');
export const apiShopifyTraerPedidos = () => req<{ nuevos: number; revisados: number; aviso: string }>('/api/shopify/pedidos/traer', 'POST', {});
export const apiShopifyPedidosGuardar = (c: Partial<CfgPedidosShopify>) => req<CfgPedidosShopify>('/api/shopify/pedidos-config', 'POST', c);
export const apiShopifyReenviarConfirmacion = (rowId: string) => req<{ ok: true }>(`/api/orders/${encodeURIComponent(rowId)}/shopify/confirmacion`, 'POST');

export interface PuntoSeguridad { punto: string; ok: boolean; detalle: string }
export interface AccesoEquipo { usuario: string; rol: string; soporte: number; metodo: string; ruta: string; ip: string; at: string; tienda: string }
export const apiSeguridad = () => req<{ estado: PuntoSeguridad[]; accesos: AccesoEquipo[] }>('/api/admin/seguridad', 'GET');

// ── Correos ──
export const apiOlvide = (correo: string) => req<{ ok: true }>('/api/auth/olvide', 'POST', { correo });
export const apiValidarRestablecer = (token: string) => req<{ ok: true; correo: string }>(`/api/auth/restablecer/${encodeURIComponent(token)}`, 'GET');
export const apiRestablecer = (token: string, password: string) => req<{ ok: true }>('/api/auth/restablecer', 'POST', { token, password });
export interface PrefsCorreo { pedidos: boolean; novedades: boolean; alertas: boolean; para: string; correoCuenta: string; activo: boolean }
export const apiCorreoPrefs = () => req<PrefsCorreo>('/api/correo/prefs', 'GET');
export const apiGuardarCorreoPrefs = (p: Partial<PrefsCorreo>) => req<PrefsCorreo>('/api/correo/prefs', 'POST', p);
export const apiCorreoPrueba = () => req<{ ok: true; para: string }>('/api/correo/prueba', 'POST');
export interface EstadoCorreo { proveedor: '' | 'resend' | 'smtp'; configurado: boolean; desde: string; responderA: string; host: string; ultimos24h: number; errores24h: number; ultimos: { para: string; asunto: string; estado: string; error: string; created_at: string }[] }
export const apiAdminCorreo = () => req<EstadoCorreo>('/api/admin/correo', 'GET');
export const apiAdminCorreoPrueba = (para: string) => req<{ ok: true }>('/api/admin/correo/prueba', 'POST', { para });
export interface ResultadoRecordatorio { enviados: number; correos: number; correoListo: boolean; repetidas: string[]; sinPlan: number }
export const apiRecordarVencimiento = (storeIds: string[]) => req<ResultadoRecordatorio>('/api/admin/recordar-vencimiento', 'POST', { storeIds });

// ── Conversión por anuncio ──
export interface ConversionAnuncio {
  id: string; titular: string; canal: string; url: string; media: string; producto: string;
  chats: number; respondieron: number; pedidos: number; conversion: number;
  confirmados: number; despachados: number; enCamino: number; entregados: number; devueltos: number; cancelados: number;
  ventas: number; ventasEntregadas: number; ticket: number; tasaEntrega: number;
  productos: { nombre: string; unidades: number; ventas: number }[];
  serie: { fecha: string; chats: number; pedidos: number; ventas: number; gasto: number }[];
  adName: string; campaignId: string; campaignName: string; adsetId: string; adsetName: string;
  gasto: number; impresiones: number; clics: number; conversacionesMeta: number;
  costoChat: number; costoPedido: number; costoEntregado: number; roas: number;
}
export interface EstadoMetaAds { conectada: boolean; cuenta: string; moneda: string; ultima: string; error: string; filas: number }
export const apiSincronizarAnuncios = (dias = 30) => req<{ ok: true; filas: number; meta: EstadoMetaAds }>('/api/stats/anuncios/sincronizar', 'POST', { dias });
export const apiStatsAnuncios = (desde: string, hasta: string) =>
  req<{ rango: { desde: string; hasta: string }; anuncios: ConversionAnuncio[]; organico: ConversionAnuncio | null; meta: EstadoMetaAds }>(`/api/stats/anuncios?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`, 'GET');

// ── Meta: diagnóstico de Messenger y API de Conversiones ──
export interface DiagnosticoMeta {
  paginas: { pageId: string; nombre: string; ig: boolean; accesoOk: boolean; suscrita: boolean; campos: string[]; faltan: string[]; ultimoAviso: string; error: string }[];
  ultimoMensaje: string; avisosDePaginasNoConectadas: { id: string; at: string }[];
  urlWebhook: string; webhookSalud: { ultimoRecibido: string; rechazadosFirma: number };
}
export const apiMetaDiagnostico = () => req<DiagnosticoMeta>('/api/meta/diagnostico', 'GET');
export const apiMetaResuscribir = () => req<{ ok: number; errores: string[] }>('/api/meta/resuscribir', 'POST');
export interface EstadoCapi {
  activo: boolean; datasetId: string; compra: 'pedido' | 'entregado'; leads: boolean; testCode: string; whatsapp: boolean;
  compras30: number; valor30: number; leads30: number; errores30: number;
  /** Píxel al que van las ventas por chat (WhatsApp, Messenger, Instagram) y el que de verdad se usa (con token). */
  pixelVentas: string; pixelActivo: string; ventasChat30: number; valorChat30: number; erroresChat30: number;
  /** Clic a WhatsApp, últimos 7 días: chats de anuncios, cuántos traen el id del clic, ventas de esos chats y envíos a Meta. */
  ctwa?: { chats: number; chatsConClic: number; ventasDeAnuncio: number; enviadas: number; errores: number; enEspera?: number; ultimoError: string };
  activoManual?: boolean;
  ultimos: { evento: string; valor: number; canal: string; estado: string; error: string; created_at: string }[];
}
export const apiCapi = () => req<EstadoCapi>('/api/meta/capi', 'GET');
export const apiGuardarCapi = (c: Partial<EstadoCapi>) => req<EstadoCapi>('/api/meta/capi', 'POST', c);
export const apiCapiDetectar = () => req<EstadoCapi>('/api/meta/capi/detectar', 'POST');
export const apiCapiEnviar = () => req<EstadoCapi & { enviados: number }>('/api/meta/capi/enviar', 'POST');
export interface AnuncioMeta { adId: string; nombre: string; campana: string; conjunto: string; gasto: number; ultima: string; thumb: string; url: string; estado: string; productId: string; auto: boolean }
export const apiAnunciosMeta = () => req<{ anuncios: AnuncioMeta[] }>('/api/ads/anuncios', 'GET');

// ── Análisis con filtros ──
export interface FiltrosAnalisis { canal?: string; origen?: string; producto?: string; campana?: string; ad?: string; ciudad?: string; estado?: string }
export interface Analisis {
  rango: { desde: string; hasta: string };
  kpis: { chats: number; chatsAnuncio: number; respondieron: number; pedidos: number; cancelados: number; despachados: number; entregados: number; devueltos: number; ventas: number; ventasEntregadas: number; unidades: number; ticket: number; conversion: number; tasaEntrega: number; gasto: number; roas: number; costoPedido: number; costoChat: number };
  serie: { fecha: string; chats: number; pedidos: number; ventas: number; gasto: number; entregados: number }[];
  embudo: { paso: string; n: number }[];
  porProducto: { id: string; nombre: string; unidades: number; pedidos: number; ventas: number }[];
  porCiudad: { ciudad: string; pedidos: number; ventas: number; entregados: number; devueltos: number }[];
  porEstado: { estado: string; n: number }[];
  porCanal: { canal: string; chats: number; pedidos: number; ventas: number }[];
  porOrigen: { anuncio: { chats: number; pedidos: number; ventas: number }; organico: { chats: number; pedidos: number; ventas: number } };
  porHora: { h: number; chats: number; pedidos: number }[];
  porSemana: { dia: string; pedidos: number; ventas: number }[];
  opciones: { canales: string[]; ciudades: string[]; estados: string[]; productos: { id: string; nombre: string }[]; campanas: { id: string; nombre: string }[]; anuncios: { id: string; nombre: string }[] };
}
export const apiAnalisis = (desde: string, hasta: string, f: FiltrosAnalisis) => {
  const p = new URLSearchParams({ desde, hasta });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return req<Analisis>(`/api/stats/analisis?${p}`, 'GET');
};

// ── Extensión DealFlow x Shopify ──
export interface CodigoExt { id: string; nombre: string; ultimo_uso: string; created_at: string }
export const apiCodigosExt = () => req<{ codigos: CodigoExt[] }>('/api/ext/codigos', 'GET');
export const apiCrearCodigoExt = (nombre: string) => req<{ id: string; codigo: string }>('/api/ext/codigos', 'POST', { nombre });
export const apiBorrarCodigoExt = (id: string) => req<{ ok: true }>(`/api/ext/codigos/${encodeURIComponent(id)}`, 'DELETE');

// ── Creador de landings ──────────────────────────────────────────────
export interface LandingOpcion { nombre: string; valores: { valor: string; foto: string }[] }
export interface LandingBundle { cantidad: number; titulo: string; subtitulo: string; precio: number; precioAntes: number; insignia: string; imagen: string }
export interface LandingComentario { autor: string; avatar: string; texto: string }
export interface LandingTestimonio { autor: string; avatar: string; tiempo: string; texto: string; imagen: string; reacciones: string; comentarioAutor: string; comentarioAvatar: string; comentarioTexto: string; comentarios?: LandingComentario[] }
export interface LandingDatos {
  plantilla: string; nombre: string; mostrarTitulo: boolean; precio: number; precioAntes: number; calificacion: number; resenas: string; destacado: string; anuncios: string[];
  bannerSuperior: string; galeria: string[]; opciones: LandingOpcion[]; tituloOfertas: string; bundles: LandingBundle[]; bundleInicial: number;
  /** Precio normal de una unidad antes de la promo; con antesAuto, el tachado de cada oferta = unidades × este precio. */
  precioUnidadAntes: number; antesAuto: boolean;
  boton: string; botonSub: string; tituloForm: string; botonForm: string; beneficios: string[]; descripcion: string; envioMin: number; envioMax: number; imagenes: string[];
  tituloTestimonios: string; testimonios: LandingTestimonio[]; colorPrincipal: string; colorBoton: string; colorAcento: string; logo: string; nombreTienda: string;
  whatsapp: string; pixelMeta: string; confirmarWhatsapp: boolean; autoDespacho: boolean; pedirCorreo: boolean; gracias: string;
  seoTitulo: string; seoDescripcion: string; seoImagen: string;
}
export interface LandingResumen { id: string; slug: string; nombre: string; productId: string; estado: string; desbloqueada: boolean; modo: string; vistas: number; pedidos: number; url: string; publicadaAt: string | null; updatedAt: string; modoCodigo?: boolean; plantillaId?: string }
export interface Landing extends LandingResumen { datos: LandingDatos }
export interface MembresiaTienda { activa: boolean; cortesia: boolean; vence: string; diasRestantes: number; enGracia: boolean; precio: number; incluidaEnPlan?: boolean }
export interface TiendaConfig { nombre: string; logo: string; favicon: string; banner: string; titulo: string; descripcion: string; anuncios: string[]; colorPrincipal: string; colorBoton: string; colorAcento: string; whatsapp: string; pixelMeta: string; seoTitulo: string; seoDescripcion: string; seoImagen: string }
export interface RegistroDns { tipo: string; nombre: string; valor: string; para: string; obligatorio?: boolean }
export interface DiagDominio { dns: 'ok' | 'pendiente' | 'error'; dnsDetalle: string; ssl: 'ok' | 'pendiente' | 'desconocido'; sslDetalle: string; extra: RegistroDns[]; revisado: string }
export interface DominioLandings { dominio: string; estado: string; detalle: string; cname: string; nombreRegistro: string; inicio: string; raiz: string; sub: string; conectadoAt?: string; diag?: DiagDominio | null; apex?: boolean }
export const apiLandings = () => req<{ landings: LandingResumen[]; membresia: MembresiaTienda; dominio: DominioLandings; tienda: TiendaConfig }>('/api/landings', 'GET');
export const apiGuardarTienda = (tienda: TiendaConfig) => req<{ tienda: TiendaConfig }>('/api/landings/tienda', 'PUT', { tienda });
export const apiVistaTienda = (tienda: TiendaConfig) => req<{ html: string }>('/api/landings/tienda/vista', 'POST', { tienda });
export const apiPagarMembresia = () => req<{ url?: string; gratis?: boolean }>('/api/landings/membresia/pagar', 'POST');
export const apiConectarDominio = (dominio: string) => req<DominioLandings>('/api/landings/dominio', 'POST', { dominio });
export const apiVerificarDominio = () => req<DominioLandings>('/api/landings/dominio/verificar', 'POST');
export const apiEstadoDominio = () => req<DominioLandings>('/api/landings/dominio', 'GET');
export const apiQuitarDominio = () => req<DominioLandings>('/api/landings/dominio', 'DELETE');
export const apiSubdominio = (sub: string) => req<DominioLandings>('/api/landings/dominio/sub', 'PUT', { sub });
export const apiInicioDominio = (landingId: string) => req<DominioLandings>('/api/landings/dominio/inicio', 'PUT', { landingId });
export const apiCrearLanding = (nombre: string, productId: string) => req<{ landing: Landing }>('/api/landings', 'POST', { nombre, productId });
export const apiLanding = (id: string) => req<{ landing: Landing }>(`/api/landings/${encodeURIComponent(id)}`, 'GET');
export const apiGuardarLanding = (id: string, b: { datos?: LandingDatos; slug?: string; productId?: string }) => req<{ landing: Landing }>(`/api/landings/${encodeURIComponent(id)}`, 'PUT', b);
export const apiBorrarLanding = (id: string) => req<{ ok: true }>(`/api/landings/${encodeURIComponent(id)}`, 'DELETE');
export const apiDuplicarLanding = (id: string) => req<{ landing: Landing }>(`/api/landings/${encodeURIComponent(id)}/duplicar`, 'POST');
export const apiVistaLanding = (id: string, datos: LandingDatos) => req<{ html: string }>(`/api/landings/${encodeURIComponent(id)}/vista`, 'POST', { datos });
export const apiImagenLanding = (dataUrl: string) => req<{ url: string }>('/api/landings/imagen', 'POST', { dataUrl });
export const apiPublicarLanding = (id: string) => req<{ ok?: true; landing?: LandingResumen; requierePago?: true; precio?: number }>(`/api/landings/${encodeURIComponent(id)}/publicar`, 'POST');
export const apiDespublicarLanding = (id: string) => req<{ ok: true }>(`/api/landings/${encodeURIComponent(id)}/despublicar`, 'POST');
export interface PrecioServicio { clave: string; nombre: string; descripcion: string; precio: number; unidad: 'mes' | 'unico' | 'uso' }
export const apiPreciosServicios = () => req<{ precios: PrecioServicio[] }>('/api/admin/precios', 'GET');
export const apiCambiarPrecioServicio = (clave: string, precio: number) => req<{ precio: PrecioServicio }>(`/api/admin/precios/${encodeURIComponent(clave)}`, 'PUT', { precio });

// Portal de proveedores: cuentas que crea el equipo de DealFlow y sus convenios de Effi.
export interface LogisticaPropia { activa: boolean; ciudades: string[] }
export interface ProveedorAcceso { id: string; nombre: string; email: string; convenios: string[]; activo: boolean; creado: string; ultimoAcceso: string; pedidos30: number; logistica?: LogisticaPropia; nit?: string }
export interface ConvenioConocido { id: string; nombre: string; tiendas: string[]; pedidos: number }
export const apiProveedores = () => req<{ proveedores: ProveedorAcceso[]; convenios: ConvenioConocido[] }>('/api/admin/proveedores', 'GET');
export const apiCrearProveedor = (b: { nombre: string; email: string; password: string; convenios: string[]; logistica?: LogisticaPropia; nit?: string }) => req<{ proveedor: ProveedorAcceso }>('/api/admin/proveedores', 'POST', b);
export const apiEditarProveedor = (id: string, b: Partial<{ nombre: string; email: string; password: string; convenios: string[]; activo: boolean; logistica: LogisticaPropia; nit: string }>) => req<{ proveedor: ProveedorAcceso }>(`/api/admin/proveedores/${encodeURIComponent(id)}`, 'PUT', b);
export const apiBorrarProveedor = (id: string) => req<{ ok: true }>(`/api/admin/proveedores/${encodeURIComponent(id)}`, 'DELETE');
export const apiVerComoProveedor = (id: string) => reqBase<{ ok: true }>(`/api/admin/proveedores/${encodeURIComponent(id)}/ver`, 'POST');

export const apiDireccionPedido = (rowId: string, direccion: string) => req<{ ok: true; direccion: string }>(`/api/orders/${rowId}/direccion`, 'PUT', { direccion });
export const apiSugerirDireccion = (rowId: string) => reqBase<{ sugerida?: string; error?: string }>(`/api/orders/${rowId}/direccion/sugerir`, 'POST');
export const apiAdminTiendaOnline = (storeId: string) => req<MembresiaTienda>(`/api/admin/stores/${storeId}/tienda-online`, 'GET');
export const apiAdminAjustarTiendaOnline = (storeId: string, dias: number, apagar = false) => req<MembresiaTienda>(`/api/admin/stores/${storeId}/tienda-online`, 'POST', { dias, apagar });
export const apiEffiAnular = (rowId: string, motivo: string) => reqBase<{ ok: true; remision: string; guias: string[] }>(`/api/orders/${rowId}/effi/anular`, 'POST', { motivo });
export interface HistorialCliente {
  celular: string;
  red: { pedidos: number; entregados: number; devueltos: number; cancelados: number; enCurso: number };
  /** Lo de ESTA tienda (con su nombre). */
  propia: { pedidos: number; entregados: number; devueltos: number; cancelados: number; enCurso: number; tienda: string };
  effi: { guias: number; entregadas: number; devoluciones: number; conNovedad: number } | null;
  efectividad: number | null; riesgo: 'nuevo' | 'bajo' | 'medio' | 'alto'; resumen: string;
}
export const apiHistorialCliente = (rowId: string) => reqBase<HistorialCliente>(`/api/orders/${rowId}/historial-cliente`, 'GET');

// Asistente de soporte flotante (agente externo que configura DealFlow).
export interface ServicioLlamadas { activo: boolean; abierto: boolean; horario: string; aviso: string; siguiente?: string; hasta?: string; pausa?: string }
export const apiSoporteConfig = () => reqBase<{ listo: boolean; nombre: string; bienvenida: string; llamadas?: ServicioLlamadas }>('/api/soporte/config', 'GET');
// Soporte en vivo por llamada (audio + pantalla compartida).
export interface LlamadaSoporte { id: string; estado: 'esperando' | 'en_curso' | 'terminada' | 'cancelada' | 'sin_atender'; atendidoPor: string; creado: string; atendidoAt: string }
export const apiSoporteLlamar = (motivo: string, seccion: string) => reqBase<LlamadaSoporte>('/api/soporte/llamadas', 'POST', { motivo, seccion });
export const apiSoporteLlamada = (id: string) => reqBase<LlamadaSoporte>(`/api/soporte/llamadas/${id}`, 'GET');
export const apiSoporteCancelarLlamada = (id: string) => reqBase<{ ok: boolean }>(`/api/soporte/llamadas/${id}/cancelar`, 'POST');
export interface LlamadaEquipo { id: string; storeId: string; tienda: string; usuario: string; motivo: string; seccion: string; estado: string; atendidoPor: string; creado: string; atendidoAt: string; finAt: string; direccion?: 'entrante' | 'saliente'; equipo?: { id: string; nombre: string }[] }
/** Franja de atención en minutos desde la medianoche (hora Colombia): [inicio, fin). */
export type FranjaSoporte = [number, number];
export interface CfgLlamadas { activo: boolean; semana: FranjaSoporte[][]; cerrados: string[]; pausaHasta: string | null; pausaMotivo: string; aviso: string }
export const apiAdminLlamadas = () => reqBase<{ llamadas: LlamadaEquipo[]; cfg: CfgLlamadas; servicio: ServicioLlamadas; maxEquipo?: number; yo?: string }>('/api/admin/soporte/llamadas', 'GET');
export const apiAdminLlamadaAccion = (id: string, accion: 'atender' | 'terminar') => req<{ ok: true }>(`/api/admin/soporte/llamadas/${id}/${accion}`, 'POST');
// Llamada saliente: el superadmin llama a una tienda; la tienda ve el aviso grande y contesta o rechaza.
export interface TiendaLlamable { id: string; nombre: string; correo: string; oculta: boolean; conectada: boolean }
export const apiAdminTiendasLlamar = () => reqBase<{ tiendas: TiendaLlamable[] }>('/api/admin/soporte/tiendas', 'GET');
export const apiAdminLlamar = (storeId: string, motivo: string) => reqBase<{ id: string; tienda: string }>('/api/admin/soporte/llamar', 'POST', { storeId, motivo });
export const apiSoporteEntrante = () => reqBase<{ llamada: { id: string; motivo: string; quien: string } | null }>('/api/soporte/entrante', 'GET');
export const apiSoporteContestar = (id: string) => reqBase<{ ok: true; quien: string }>(`/api/soporte/llamadas/${id}/contestar`, 'POST');
export const apiSoporteRechazar = (id: string) => reqBase<{ ok: boolean }>(`/api/soporte/llamadas/${id}/rechazar`, 'POST');
export const apiAdminSoporteConfig = (p: Partial<Pick<CfgLlamadas, 'activo' | 'semana' | 'cerrados' | 'aviso'>>) => req<{ cfg: CfgLlamadas; servicio: ServicioLlamadas }>('/api/admin/soporte/config', 'PUT', p);
export const apiAdminSoportePausa = (p: { minutos?: number; restoDelDia?: boolean; motivo?: string }) => req<{ cfg: CfgLlamadas; servicio: ServicioLlamadas }>('/api/admin/soporte/pausa', 'POST', p);
export const apiSoporteVoz = (dataUrl: string) => reqBase<{ texto: string }>('/api/soporte/voz', 'POST', { dataUrl });
export const apiSoporteChat = (mensaje: string, conversacion: string, seccion: string) => reqBase<{ respuesta: string; conversacion: string }>('/api/soporte/chat', 'POST', { mensaje, conversacion, seccion });
export interface CfgSoporteAdmin { activo: boolean; modo: 'deepseek' | 'dify' | 'webhook'; url: string; tokenPuesto: boolean; claveServidor: boolean; nombre: string; bienvenida: string; instrucciones: string; conectado: boolean; listo: boolean }
export const apiAdminSoporte = () => req<CfgSoporteAdmin>('/api/admin/soporte-chat', 'GET');
export const apiAdminGuardarSoporte = (b: Partial<{ activo: boolean; modo: string; url: string; token: string; nombre: string; bienvenida: string; instrucciones: string }>) => req<CfgSoporteAdmin>('/api/admin/soporte-chat', 'PUT', b);
export const apiSkyClavePropia = () => req<{ activo: boolean; claude: boolean }>('/api/integraciones-ia/sky', 'GET');
export const apiGuardarSkyClavePropia = (activo: boolean) => req<{ activo: boolean; claude: boolean }>('/api/integraciones-ia/sky', 'PUT', { activo });
export const apiGuardarSkyClaude = (claude: boolean) => req<{ activo: boolean; claude: boolean }>('/api/integraciones-ia/sky', 'PUT', { claude });
// ── Contabilidad (administración) ──
export interface ArchivoConta { id: string; nombre: string; mime: string; tamano: number; created_at: string }
export interface MovimientoConta {
  id: string; tipo: 'ingreso' | 'egreso'; categoria: string; fecha: string; concepto: string; tercero: string; tercero_doc: string; store_id: string;
  valor: number; base: number; iva: number; retencion: number; medio: string; documento: string; origen: 'manual' | 'wompi' | 'bold' | 'shopify' | string; referencia: string; notas: string;
  estado: 'vigente' | 'anulado'; motivo_anulacion: string; creado_por: string; created_at: string; archivos: ArchivoConta[];
}
export interface Contabilidad {
  movimientos: MovimientoConta[];
  resumen: { ingresos: number; egresos: number; utilidad: number; ivaGenerado: number; ivaDescontable: number; retencionesPracticadas: number; retencionesQueTeHicieron: number; sinComprobante: number };
  porCategoria: { categoria: string; tipo: string; valor: number; n: number }[];
  porMes: { mes: string; ingresos: number; egresos: number }[];
  categorias: { ingreso: string[]; egreso: string[] }; medios: string[]; tiendas: { id: string; nombre: string }[];
}
// ── Superadmin: guías generadas por ciudad y transportadora (para negociar convenios) ──
export interface ConteoGuias { guias: number; entregadas: number; devueltas: number; novedades: number; enCamino: number; efectividad: number | null; envioPromedio: number }
export interface GuiaAdmin { id: string; numero: number; tienda: string; cliente: string; ciudad: string; departamento: string; transportadora: string; guia: string; estado: string; grupo: 'entregada' | 'devuelta' | 'novedad' | 'encamino'; envio: number; total: number; despacho: string; fecha: string }
export interface PanelGuias {
  desde: string; hasta: string;
  resumen: ConteoGuias & { ciudades: number; transportadoras: number; recaudo: number };
  transportadoras: (ConteoGuias & { clave: string; nombre: string })[];
  ciudades: (ConteoGuias & { clave: string; nombre: string; departamento: string; porTransportadora: { clave: string; nombre: string; guias: number }[] })[];
  departamentos: (ConteoGuias & { nombre: string })[];
  porDia: { dia: string; n: number }[];
  opciones: { transportadoras: { clave: string; nombre: string; n: number }[]; ciudades: { clave: string; nombre: string; n: number }[]; departamentos: { nombre: string; n: number }[]; tiendas: { id: string; nombre: string; n: number }[]; despachos: { nombre: string; n: number }[] };
  totalLista: number;
  guias: GuiaAdmin[];
}
export const apiGuiasAdmin = (q: Record<string, string>) => reqBase<PanelGuias>(`/api/admin/guias?${new URLSearchParams(q)}`, 'GET');
export const urlGuiasCsv = (q: Record<string, string>) => `/api/admin/guias/exportar?${new URLSearchParams(q)}`;
export const apiContabilidad = (q: Record<string, string>) => reqBase<Contabilidad>(`/api/admin/contabilidad?${new URLSearchParams(q)}`, 'GET');
export const apiContaMovimiento = (id: string) => reqBase<{ movimiento: MovimientoConta }>(`/api/admin/contabilidad/movimiento/${id}`, 'GET');
export const apiContaCrear = (b: Partial<MovimientoConta>) => req<{ id: string }>('/api/admin/contabilidad', 'POST', b);
export const apiContaEditar = (id: string, b: Partial<MovimientoConta>) => req<{ ok: true }>(`/api/admin/contabilidad/${id}`, 'PUT', b);
export const apiContaAnular = (id: string, motivo: string, restaurar = false) => req<{ ok: true }>(`/api/admin/contabilidad/${id}/anular`, 'POST', { motivo, restaurar });
export const apiContaEliminar = (id: string) => req<{ ok: true }>(`/api/admin/contabilidad/${id}`, 'DELETE');
export const apiContaAdjuntar = (id: string, dataUrl: string, nombre: string) => req<{ id: string }>(`/api/admin/contabilidad/${id}/adjuntos`, 'POST', { dataUrl, nombre });
export const apiContaQuitarAdjunto = (id: string) => req<{ ok: true }>(`/api/admin/contabilidad/adjuntos/${id}`, 'DELETE');
export interface RemitenteAuditado { codigo: string; nombre: string; ciudad: string; direccion: string; vigente: boolean; configurado: boolean; effi: { guias: number; entregadas: number; devoluciones: number; conNovedad: number } | null; dealflow: number; porRecoger: { numero: string; guia: string; estado: string; fecha: string; transportadora: string }[] }
export interface AuditoriaRemitentes { storeId: string; tienda: string; configurado: string; guiaAutomatica: boolean; remitentes: RemitenteAuditado[]; error?: string }
export const apiAdminAuditoriaRemitentes = () => reqBase<{ tiendas: AuditoriaRemitentes[] }>('/api/admin/auditoria-remitentes', 'GET');
export interface CfgPagosAdmin { offline: boolean; whatsapp: string; numeroLanding: string; wompiListo: boolean; boldListo?: boolean }
export const apiAdminPagos = () => req<CfgPagosAdmin>('/api/admin/pagos', 'GET');
export const apiAdminGuardarPagos = (b: Partial<{ offline: boolean; whatsapp: string }>) => req<CfgPagosAdmin>('/api/admin/pagos', 'PUT', b);
export const apiAdminProbarSoporte = () => req<{ respuesta: string }>('/api/admin/soporte-chat/probar', 'POST');

// ── Biblioteca de landings ──
export interface LibraryLanding { id: string; nombre: string; precio: number; gratis: boolean; precioImportacion: number; portada: string | null; adquirida: boolean }
export interface LibraryLandingAdmin { id: string; nombre: string; origen: string; precio: number; gratis: boolean; precioImportacion: number; activo: boolean; portada: string | null; importos: number; modoCodigo?: boolean; conPlantilla?: boolean }
/** Una landing de cualquier tienda, en el catálogo del superadmin. */
export interface SuperLandingTienda {
  id: string; storeId: string; tienda: string; nombre: string; estado: string; precio: number; portada: string | null; vistas: number; pedidos: number;
  updatedAt: string; publicadaAt: string | null; modoCodigo: boolean; conPlantilla: boolean; url: string; enBiblioteca: string;
}
export const apiSuperTodasLasLandings = () => req<{ landings: SuperLandingTienda[] }>('/api/superadmin/landings', 'GET');
export const apiSuperEnviarLandingATienda = (storeId: string, landingId: string, destino: string) =>
  req<{ ok: true; landingId: string }>(`/api/superadmin/landings/${encodeURIComponent(storeId)}/${encodeURIComponent(landingId)}/enviar-a-tienda`, 'POST', { storeId: destino });
export const urlVistaSuperLanding = (storeId: string, landingId: string) => `/api/superadmin/landings/${encodeURIComponent(storeId)}/${encodeURIComponent(landingId)}/vista`;
export const apiBibliotecaLandings = () => req<{ landings: LibraryLanding[] }>('/api/biblioteca-landings', 'GET');
export const apiImportarBibliotecaLanding = (id: string) => req<{ ok?: true; landingId?: string; requierePago?: boolean; precio?: number }>(`/api/biblioteca-landings/${encodeURIComponent(id)}/importar`, 'POST');
export const apiCheckoutBibliotecaLanding = (id: string) => req<{ url: string }>(`/api/biblioteca-landings/${encodeURIComponent(id)}/checkout`, 'POST');
export const apiSuperBibliotecaLandings = () => req<{ landings: LibraryLandingAdmin[] }>('/api/superadmin/biblioteca-landings', 'GET');
export const apiSuperLandingsDeTienda = (storeId: string) => req<{ landings: { id: string; nombre: string; estado: string }[] }>(`/api/superadmin/stores/${encodeURIComponent(storeId)}/landings`, 'GET');
export const apiSuperAgregarLandingBiblioteca = (storeId: string, landingId: string, gratis: boolean, precioImportacion: number) =>
  req<{ id: string }>('/api/superadmin/biblioteca-landings', 'POST', { storeId, landingId, gratis, precioImportacion });
export const apiSuperBibliotecaLandingPatch = (id: string, patch: { nombre?: string; gratis?: boolean; precioImportacion?: number; activo?: boolean }) =>
  req<{ ok: true }>(`/api/superadmin/biblioteca-landings/${encodeURIComponent(id)}`, 'PATCH', patch);
export const apiSuperBibliotecaLandingDelete = (id: string) => req<{ ok: true }>(`/api/superadmin/biblioteca-landings/${encodeURIComponent(id)}`, 'DELETE');
export const apiSuperBibliotecaLandingEnviar = (id: string, storeId: string) =>
  req<{ ok: true; landingId: string }>(`/api/superadmin/biblioteca-landings/${encodeURIComponent(id)}/enviar-a-tienda`, 'POST', { storeId });

// Registro (línea de tiempo) de un pedido.
export interface EventoPedido { id: number; etapa: string; nivel: string; titulo: string; detalle: string; datos: unknown; created_at: string }
export const apiRegistroPedido = (rowId: string) => req<{ eventos: EventoPedido[] }>(`/api/orders/${encodeURIComponent(rowId)}/registro`, 'GET');

// ── Modo código de las landings ──
export interface CodigoLanding { modo: boolean; codigo: string; gracias: string; avisos: string[]; instrucciones?: string }
export const apiCodigoLanding = (id: string) => req<CodigoLanding>(`/api/landings/${encodeURIComponent(id)}/codigo`, 'GET');
export const apiExportarCodigoLanding = (id: string, tipo: 'landing' | 'gracias') => req<{ html: string; nombre: string }>(`/api/landings/${encodeURIComponent(id)}/codigo/exportar?tipo=${tipo}`, 'GET');
export const apiGuardarCodigoLanding = (id: string, b: { modo?: boolean; codigo?: string; gracias?: string }) => req<CodigoLanding>(`/api/landings/${encodeURIComponent(id)}/codigo`, 'PUT', b);
export const apiVistaCodigoLanding = (id: string, codigo: string, tipo: 'landing' | 'gracias') => req<{ html: string; avisos: string[] }>(`/api/landings/${encodeURIComponent(id)}/codigo/vista`, 'POST', { codigo, tipo });

// ── Plantillas de landing de la tienda ──
export interface PlantillaTienda { id: string; nombre: string; html: string; gracias: string; usos: number; updatedAt: string }
export const apiPlantillasTienda = () => req<{ plantillas: PlantillaTienda[]; ejemplo: string; guia: string }>('/api/landings/plantillas', 'GET');
export const apiGuardarPlantillaTienda = (id: string | null, b: { nombre?: string; html?: string; gracias?: string }) => req<{ plantilla: PlantillaTienda }>(id ? `/api/landings/plantillas/${encodeURIComponent(id)}` : '/api/landings/plantillas', id ? 'PUT' : 'POST', b);
export const apiBorrarPlantillaTienda = (id: string) => req<{ ok: true }>(`/api/landings/plantillas/${encodeURIComponent(id)}`, 'DELETE');
export const apiVistaPlantillaTienda = (html: string, tipo: 'landing' | 'gracias', landingId?: string) => req<{ html: string; avisos: string[]; landing: string }>('/api/landings/plantillas/vista', 'POST', { html, tipo, landingId });
export const apiUsarPlantilla = (landingId: string, plantillaId: string) => req<{ ok: true }>(`/api/landings/${encodeURIComponent(landingId)}/plantilla`, 'PUT', { plantillaId });
export const apiDatosRemitente = (codigo: string, d: { alias: string; proveedor: string }) => req<{ ok: true }>(`/api/effi-api/remitentes/${encodeURIComponent(codigo)}/datos`, 'PUT', d);
export const apiNombrarConvenio = (id: string, nombre: string) => req<{ ok: true; convenios: { id: string; nombre: string }[] }>(`/api/effi-api/convenios/${encodeURIComponent(id)}/nombre`, 'PUT', { nombre });
export const apiAliasRemitente = (codigo: string, alias: string) => req<{ ok: true }>(`/api/effi-api/remitentes/${encodeURIComponent(codigo)}/alias`, 'PUT', { alias });

// ── Mensajes rápidos del Inbox ("/" en el chat) ──
export interface RespuestaRapida { id: string; atajo: string; texto: string; usos: number }
export const apiRespuestasRapidas = () => req<{ respuestas: RespuestaRapida[] }>('/api/respuestas-rapidas', 'GET');
export const apiGuardarRespuestaRapida = (r: { id?: string; atajo: string; texto: string }) =>
  req<{ ok: true; respuesta: RespuestaRapida }>(r.id ? `/api/respuestas-rapidas/${encodeURIComponent(r.id)}` : '/api/respuestas-rapidas', r.id ? 'PUT' : 'POST', { atajo: r.atajo, texto: r.texto });
export const apiBorrarRespuestaRapida = (id: string) => req<{ ok: true }>(`/api/respuestas-rapidas/${encodeURIComponent(id)}`, 'DELETE');
export const apiUsoRespuestaRapida = (id: string) => req<{ ok: true }>(`/api/respuestas-rapidas/${encodeURIComponent(id)}/uso`, 'POST');

// ── Effi: bodega de cada producto y verificación de la integración ──
export interface BodegaProducto { fija: string; aprendida: { remitente: string; usos: number; total: number } | null; defecto: string; remitentes: { id: string; nombre: string }[]; error?: string }
export const apiBodegaProducto = (productId: string) => req<BodegaProducto>(`/api/effi-api/producto/${encodeURIComponent(productId)}/bodega`, 'GET');
export const apiFijarBodegaProducto = (productId: string, remitente: string) => req<{ ok: true }>(`/api/effi-api/producto/${encodeURIComponent(productId)}/bodega`, 'PUT', { remitente });
export interface ChequeoEffi { estado: 'ok' | 'aviso' | 'error'; titulo: string; detalle: string }
export interface ProductoVerificado {
  id: string; nombre: string; variantes: number; vinculadas: number;
  convenio: { id: string; nombre: string; origen: 'fijo' | 'aprendido' | 'propio' | '' };
  bodega: { remitente: string; nombre: string; origen: 'fija' | 'aprendida' | 'defecto' | 'proveedor' | ''; usos: number; total: number };
}
export const apiEffiVerificacion = () => req<{ chequeos: ChequeoEffi[]; productos: ProductoVerificado[]; aprendido: { productos: number; convenios: number; envios: number } }>('/api/effi-api/verificacion', 'GET');

// ── Remarketing saliente ──
export type SegmentoRmk = 'datos_completos' | 'faltan_datos' | 'interesados' | 'compradores' | 'cancelados';
export interface ResultadoRmk { total: number; enviados: number; pendientes: number; esperandoPlantilla: number; omitidos: number; fallidos: number; respondieron: number; compraron: number; ventas: number }
export interface CfgRemarketing { rescate24h: boolean; recuperar: boolean; toques: 1 | 2; topeDiario: number }
export interface PanelRemarketing {
  cfg: CfgRemarketing; whatsapp: 'oficial' | 'qr' | 'desconectado'; enviadosHoy: number;
  segmentos: { id: SegmentoRmk; titulo: string; ayuda: string; total: number; aptos: number; ventanaAbierta: number }[];
  mensajes: { id: string; titulo: string; plantilla: string; segmentos: SegmentoRmk[]; campos: { id: string; titulo: string; ejemplo: string }[]; ejemplo: string; aprobacion: { estado: string; motivo: string } }[];
  automaticos: { rescate: ResultadoRmk; recuperacion: ResultadoRmk };
  campanas: (ResultadoRmk & { id: string; nombre: string; segmento: SegmentoRmk; mensaje: string; estado: string; motivo: string; creado: string })[];
  etiquetas: { etiqueta: string; n: number }[];
  /** Anuncios por los que llegaron chats ('organico' = sin anuncio). */
  anuncios: { id: string; nombre: string; campana: string; chats: number; ultimo: string }[];
  importados: number;
  plantillas: PlantillaRmk[];
  puedeCrearPlantillas: boolean;
  puedeAdjuntarDocumentos?: boolean;
  /** Restaurante: sus plantillas de remarketing listas y su estado en Meta. */
  restaurante?: { nombre: string; titulo: string; uso: string; foto: boolean; ejemplo: string; estado: string; motivo: string }[];
}
/** Plantilla propia de la tienda aprobada por Meta (la única que se puede usar en campañas). */
export interface PlantillaRmk {
  id: string; nombre: string; categoria: string; cuerpo: string; variables: number; ejemplos: string[];
  encabezado: string; encabezadoTipo: string; varsEncabezado: number; pie: string;
  botones: { tipo: string; texto: string; variable: boolean }[];
}
export interface VariableRmk { tipo: 'nombre' | 'tienda' | 'texto'; valor?: string }
export interface FiltroRmk {
  segmentos: SegmentoRmk[]; etiquetas: string[]; dias: number;
  anuncios?: string[]; estadosPedido?: string[]; combinar?: 'todos' | 'alguno'; claves?: string[];
  /** Fecha en hora Colombia: 'llegada' = primer mensaje · 'ultimo' = su último mensaje. */
  fecha?: { campo: 'llegada' | 'ultimo'; modo: 'horas' | 'hoy' | 'ayer' | 'rango'; horas?: number; desde?: string; hasta?: string };
  /** A quién NO enviarle aunque cumpla los filtros. compraronDias: 0 = cualquier compra. */
  excluir?: { compraron?: boolean; compraronDias?: number; etiquetas?: string[]; claves?: string[] };
}
export interface DestinatarioRmk { clave: string; leadId: string; contactoId: string; nombre: string; tel: string; origen: 'chat' | 'importado'; motivo: string; excluido: string; detalle: string }
export const apiRemarketingAudiencia = (f: FiltroRmk) => req<{ total: number; aptos: number; importados: number; muestra: DestinatarioRmk[] }>('/api/remarketing/audiencia', 'POST', f);
export const apiRemarketingBuscar = (q: string) => req<{ clientes: DestinatarioRmk[] }>(`/api/remarketing/buscar?q=${encodeURIComponent(q)}`, 'GET');
export const apiRemarketingCampanaPlantilla = (d: FiltroRmk & { plantillaId: string; variables: VariableRmk[]; extra: { encabezado?: string; media?: string; mediaNombre?: string; boton?: string }; limite: number; nombre?: string }) =>
  req<{ ok: true; id: string; encolados: number; excluidos: number }>('/api/remarketing/campanas-plantilla', 'POST', d);
export interface ResultadoImportacion { creados: number; yaEran: number; invalidos: number; repetidos: number; ejemplosInvalidos: string[]; etiqueta: string }
export const apiImportarContactos = (d: { filas: { nombre: string; telefono: string; etiquetas?: string }[]; etiqueta: string; origen: string; consentimiento: boolean }) =>
  req<{ ok: true } & ResultadoImportacion>('/api/contactos/importar', 'POST', d);
export const apiBorrarEtiqueta = (etiqueta: string) => req<{ ok: true; quitadas: number }>(`/api/contactos/etiquetas/${encodeURIComponent(etiqueta)}`, 'DELETE');
export interface LeadRmk { id: string; nombre: string; tel: string; ultimo: string; ultCliente: string; excluido: string; ventanaAbierta: boolean }
export const apiRemarketing = (dias = 60) => req<PanelRemarketing>(`/api/remarketing?dias=${dias}`, 'GET');
export const apiPlantillasRestaurante = () => req<{ ok: true; enviadas: number }>('/api/remarketing/plantillas-restaurante', 'POST', {});
export const apiRemarketingConfig = (p: Partial<CfgRemarketing>) => req<{ cfg: CfgRemarketing }>('/api/remarketing/config', 'PUT', p);
export const apiRemarketingSegmento = (id: SegmentoRmk, dias = 60) => req<{ leads: LeadRmk[] }>(`/api/remarketing/segmento/${id}?dias=${dias}`, 'GET');
export const apiRemarketingCampana = (d: { segmento: SegmentoRmk; mensaje: string; campos: Record<string, string>; dias: number; limite: number }) => req<{ ok: true; id: string; encolados: number; excluidos: number }>('/api/remarketing/campanas', 'POST', d);
export const apiRemarketingAccion = (id: string, accion: 'pausar' | 'reanudar' | 'cancelar') => req<{ ok: true }>(`/api/remarketing/campanas/${id}/${accion}`, 'POST');

// ── Equipo DealFlow (solo superadmin): cuentas de administrador y de soporte ──
export interface UsuarioEquipo { id: string; email: string; nombre: string; role: 'SUPERADMIN' | 'ADMIN' | 'SOPORTE' | 'MARKETING'; ultimoAcceso: string }
export const apiEquipoDF = () => reqBase<{ usuarios: UsuarioEquipo[] }>('/api/admin/equipo', 'GET');
export const apiEquipoDFCrear = (d: { nombre: string; email: string; password: string; role: 'ADMIN' | 'SOPORTE' | 'MARKETING' }) => req<{ ok: true; id: string }>('/api/admin/equipo', 'POST', d);
export const apiEquipoDFCambiar = (id: string, d: { nombre?: string; role?: 'ADMIN' | 'SOPORTE' | 'MARKETING'; password?: string }) => req<{ ok: true }>(`/api/admin/equipo/${id}`, 'PATCH', d);
export const apiEquipoDFEliminar = (id: string) => req<{ ok: true }>(`/api/admin/equipo/${id}`, 'DELETE');

export interface ReporteRendimiento {
  arriba: number; memoriaMB: { rss: number; heap: number }; hilo: { p50: number; p99: number; max: number };
  bloqueos: { t: number; ms: number; peticiones: string[]; tareas: string[] }[];
  rutas: { ruta: string; n: number; prom: number; max: number }[];
  lentas: { t: number; ms: number; ruta: string; estado: number }[];
  base: { dbMB: number; walMB: number; tablas: { tabla: string; filas: number; ms: number }[] };
}
export const apiRendimiento = () => req<ReporteRendimiento>('/api/admin/rendimiento', 'GET');
export const apiRendimientoReiniciar = () => req<{ ok: boolean }>('/api/admin/rendimiento/reiniciar', 'POST');

// ── API de Conversiones de Meta para las landings (píxel + token) ──
export interface EstadoConversiones {
  pixeles: { pixelId: string; tieneToken: boolean; final: string; desde: string; auto: boolean }[];
  testCode: string;
  /** Hay cuenta de Anuncios conectada: se puede conectar el píxel sin pegar token. */
  anuncios: boolean;
  resumen: { evento: string; enviados: number; errores: number }[];
  ultimos: { evento: string; estado: string; error: string; valor: number; calidad: string; fecha: string }[];
}
export const apiConversiones = () => req<EstadoConversiones>('/api/landings/conversiones', 'GET');
export const apiTokenConversiones = (pixelId: string, token: string) => req<EstadoConversiones>('/api/landings/conversiones/token', 'PUT', { pixelId, token });
export const apiCodigoPruebaConversiones = (testCode: string) => req<EstadoConversiones>('/api/landings/conversiones/codigo-prueba', 'PUT', { testCode });
export const apiProbarConversiones = (pixelId: string) => req<{ ok: boolean; mensaje: string }>('/api/landings/conversiones/probar', 'POST', { pixelId });

// ── Estudio de creativos (Marketing IA): videos UGC y fotos con créditos ──
export interface BriefEstudio {
  producto: string; categoria: string; precio: number; publico: string; variantes: string; oferta: string;
  beneficios: string[]; estilo: 'ugc' | 'ecommerce' | 'mixto'; formato: '9:16' | '1:1' | '16:9'; videos: number; imagenes: number; notas: string;
}
export interface PiezaEstudio {
  id: string; tipo: 'video' | 'imagen'; orden: number; angulo: string; hook: string; prompt: string; texto: string; titular: string; uso: string;
  formato: string; modelo: string; segundos: number; calidad: string; estado: 'borrador' | 'generando' | 'listo' | 'fallido' | 'aprobado' | 'descartado';
  creditos: number; progreso: number; url: string; miniatura: string; error: string; actualizado: string;
  estiloFoto: string; actorId: string;
}
export interface ProyectoEstudio { id: string; nombre: string; brief: BriefEstudio; foto: string; fotos: string[]; copys: { textos?: string[]; titulares?: string[]; descripciones?: string[] }; piezas: PiezaEstudio[] }
export interface ProyectoEstudioResumen { id: string; nombre: string; foto: string; videos: number; imagenes: number; generando: number; actualizado: string }
export interface PreciosEstudio { paquete: number; imagen: { medium: number; high: number }; video: Record<string, Record<string, number>>; disponible: boolean }
// ── Video UGC con Seedance (Marketing IA) ──
export interface ActorUgc { id: string; nombre: string; genero: string; edad: string; estilo: string; apariencia: string; ambiente: string; voz: string; imagen: string; origen?: 'seedream' | 'ia' | 'propio' | 'byteplus'; assetId?: string; listo?: boolean; aviso?: string }
export interface ConfigUgc {
  producto: { id: string; nombre: string; fotos: string[]; notas: string; precio: number };
  voz: { modo: 'persona' | 'locutor'; id: string };
  duracion: 15 | 30; tono: string; objetivo: string; oferta: string; cta: string;
  formato: '9:16' | '1:1' | '16:9'; subtitulos: 'blanco' | 'caja' | 'no'; textoFinal: string; calidad: 'alta' | 'rapida';
}
export interface ParteGuionUgc { etiqueta: string; texto: string; escena: string; camara: string; segundos: number; habla: boolean }
export interface VideoUgc {
  id: string; nombre: string; actorId: string; config: ConfigUgc; guion: ParteGuionUgc[];
  estado: 'borrador' | 'generando' | 'parcial' | 'montando' | 'listo' | 'fallido';
  tomas: { estado: 'pendiente' | 'generando' | 'lista' | 'fallida'; url: string; error: string; creditos: number }[];
  video: string; miniatura: string; creditos: number; error: string; piezaId: string; costo: number; creado: string; actualizado: string;
}
export interface EstadoUgc {
  activo: { seedance: boolean; openai: boolean; subtitulos: boolean };
  precios: { segundo: number; segundoRapido: number; actor: number; guion: number };
  voces: { id: string; nombre: string }[]; camaras: string[]; saldo: number; actores: ActorUgc[]; videos: VideoUgc[];
}
export const apiUgc = () => reqBase<EstadoUgc>('/api/ugc', 'GET');
export const apiUgcCrearActor = (b: Partial<ActorUgc>) => req<{ actor: ActorUgc }>('/api/ugc/actores', 'POST', b);
export const apiUgcPersonajeBytePlus = (b: { nombre: string; genero: string; edad: string; voz: string; assetId: string; imagen?: string }) => req<{ actor: ActorUgc }>('/api/ugc/actores/byteplus', 'POST', b);
export const apiUgcCodigoActor = (id: string, assetId: string) => reqBase<{ actor: ActorUgc }>(`/api/ugc/actores/${encodeURIComponent(id)}`, 'PATCH', { assetId });
export const apiUgcSubirActor = (b: { nombre: string; genero: string; edad: string; voz: string; imagen: string; permiso: boolean; assetId?: string }) => req<{ actor: ActorUgc }>('/api/ugc/actores/subir', 'POST', b);
export const apiUgcBorrarActor = (id: string) => reqBase<{ ok: true }>(`/api/ugc/actores/${encodeURIComponent(id)}`, 'DELETE');
export const apiUgcVideo = (id: string) => reqBase<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}`, 'GET');
export const apiUgcNuevo = (b: { actorId?: string; config?: Partial<ConfigUgc> }) => reqBase<{ video: VideoUgc }>('/api/ugc/videos', 'POST', b);
export const apiUgcGuardar = (id: string, b: { nombre?: string; actorId?: string; config?: Partial<ConfigUgc>; guion?: ParteGuionUgc[] }) => reqBase<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}`, 'PUT', b);
export const apiUgcBorrar = (id: string) => reqBase<{ ok: true }>(`/api/ugc/videos/${encodeURIComponent(id)}`, 'DELETE');
export const apiUgcGuion = (id: string, parte?: number) => req<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}/guion`, 'POST', parte === undefined ? {} : { parte });
export const apiUgcGenerar = (id: string) => req<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}/generar`, 'POST', {});
export const apiUgcRehacer = (id: string, i: number, b: { texto?: string; escena?: string; camara?: string } = {}) => req<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}/tomas/${i}/rehacer`, 'POST', b);
export const apiUgcMontar = (id: string) => req<{ video: VideoUgc }>(`/api/ugc/videos/${encodeURIComponent(id)}/montar`, 'POST', {});
export const apiEstudio = () => reqBase<{ proyectos: ProyectoEstudioResumen[]; precios: PreciosEstudio; saldo: number }>('/api/estudio', 'GET');
export const apiEstudioProyecto = (id: string) => reqBase<{ proyecto: ProyectoEstudio; saldo: number }>(`/api/estudio/proyectos/${id}`, 'GET');
export const apiEstudioGuardar = (id: string | null, b: { nombre?: string; brief: Partial<BriefEstudio>; fotos?: string[]; fotosNuevas?: string[] }) =>
  req<{ id: string }>(id ? `/api/estudio/proyectos/${id}` : '/api/estudio/proyectos', id ? 'PUT' : 'POST', b);
export const apiEstudioBorrar = (id: string) => req<{ ok: true }>(`/api/estudio/proyectos/${id}`, 'DELETE');
export const apiEstudioPaquete = (id: string) => req<{ ok: true; videos: number; imagenes: number }>(`/api/estudio/proyectos/${id}/paquete`, 'POST');
export const apiEstudioAgregar = (id: string, b: { tipo: 'video' | 'imagen'; prompt: string }) => req<{ id: string }>(`/api/estudio/proyectos/${id}/piezas`, 'POST', b);
/** Foto por tipo: fondo blanco, en uso, con modelo, testimonio (reseña real), banner, detalle o tu propio prompt. Se genera al momento. */
export interface PedidoFoto { estilo: string; instrucciones?: string; actorId?: string; resena?: string; autor?: string; textoBanner?: string; formato?: string; calidad?: 'medium' | 'high' }
export const apiEstudioFoto = (id: string, b: PedidoFoto) => reqBase<{ id: string; estado?: string }>(`/api/estudio/proyectos/${id}/fotos`, 'POST', b);
export const apiEstudioEditarPieza = (id: string, b: Partial<Pick<PiezaEstudio, 'prompt' | 'texto' | 'titular' | 'modelo' | 'segundos' | 'calidad' | 'formato' | 'estado' | 'actorId'>>) =>
  reqBase<{ ok: true }>(`/api/estudio/piezas/${id}`, 'PATCH', b);
export const apiEstudioGenerar = (id: string) => req<{ ok: true; estado: string }>(`/api/estudio/piezas/${id}/generar`, 'POST');

// Lanzar piezas del estudio a Meta
export interface OpcionesLanzar { conectada: boolean; cuenta: string; pagina: string; tienePagina: boolean; moneda: string; whatsapp: string; pixeles: string[]; enlace: string }
export interface LanzamientoEstudio {
  id: string; nombre: string; objetivo: 'mensajes' | 'ventas' | 'trafico'; presupuesto: number; estado: 'creando' | 'en_pausa' | 'activa' | 'error'; paso: string; error: string; creada: string; enlaceMeta: string;
  metricas: { gasto: number; impresiones: number; clics: number; conversaciones: number; compras: number };
  anuncios: { id: string; piezaId: string; tipo: string; nombre: string; estadoMeta: string; listo: boolean; metricas: { gasto: number; impresiones: number; clics: number; ctr: number; conversaciones: number; compras: number } | null }[];
}
export const apiEstudioMeta = (proyectoId: string) => reqBase<{ opciones: OpcionesLanzar; lanzamientos: LanzamientoEstudio[] }>(`/api/estudio/proyectos/${proyectoId}/meta`, 'GET');
export const apiEstudioLanzar = (proyectoId: string, b: { nombre?: string; objetivo: string; presupuesto: number; enlace?: string; pixelId?: string; publico: { advantage: boolean; edadMin: number; edadMax: number; genero: string }; piezas: { id: string; texto: string; titular: string }[] }) =>
  req<{ id: string }>(`/api/estudio/proyectos/${proyectoId}/lanzar`, 'POST', b);
export const apiEstudioLanzEstado = (id: string, activar: boolean) => req<{ ok: true }>(`/api/estudio/lanzamientos/${id}/estado`, 'POST', { activar });
export const apiEstudioLanzReintentar = (id: string) => req<{ ok: true }>(`/api/estudio/lanzamientos/${id}/reintentar`, 'POST');

// Referencias de estilo del Estudio (admin)
export interface ReferenciaEstudio { id: string; titulo: string; estilo: 'ugc' | 'ecommerce' | 'general'; video: string; cuadros: string[]; transcripcion: string; guia: string; activa: boolean; estado: 'analizando' | 'listo' | 'error'; error: string; creadoPor: string; creada: string }
export const apiAdminEstudio = () => reqBase<{ indicaciones: string; referencias: ReferenciaEstudio[] }>('/api/admin/estudio', 'GET');
export const apiAdminEstudioIndicaciones = (texto: string) => req<{ ok: true }>('/api/admin/estudio/indicaciones', 'PUT', { texto });
export const apiAdminEstudioSubir = (b: { titulo: string; estilo: string; videoDataUrl: string }) => req<{ id: string }>('/api/admin/estudio/referencias', 'POST', b);
/** Referencia desde el enlace directo a un video (DealFlow lo baja; hasta 80 MB). */
export const apiAdminEstudioEnlace = (b: { titulo: string; estilo: string; url: string }) => req<{ id: string }>('/api/admin/estudio/referencias/enlace', 'POST', b);
export const apiAdminEstudioEditar = (id: string, b: Partial<Pick<ReferenciaEstudio, 'guia' | 'titulo' | 'estilo' | 'activa'>>) => reqBase<{ ok: true }>(`/api/admin/estudio/referencias/${id}`, 'PATCH', b);
export const apiAdminEstudioAnalizar = (id: string) => reqBase<{ ok: true }>(`/api/admin/estudio/referencias/${id}/analizar`, 'POST');
export const apiAdminEstudioBorrar = (id: string) => req<{ ok: true }>(`/api/admin/estudio/referencias/${id}`, 'DELETE');

// ── Administrador de anuncios ──
export interface MetricasAds {
  gasto: number; impresiones: number; clics: number; chats: number; respondieron: number; dieronDatos: number; pedidos: number; cancelados: number;
  entregados: number; devueltos: number; enCamino: number; ventas: number; ventasEntregadas: number;
  roas: number; roasNeto: number; cpa: number; cpaEntregado: number; costoChat: number; ctr: number; frecuencia: number;
  tasaDevolucion: number; conversion: number; ventasEsperadas: number; utilidad: number;
  /** Según Meta (píxel / API de Conversiones), como en el Administrador de anuncios. */
  comprasMeta: number; valorMeta: number; visitas: number; carritos: number; pagos: number; roasMeta: number; cpaMeta: number;
  /** Meta reporta compras pero DealFlow no tiene pedidos asignados a este anuncio. */
  soloMeta: boolean;
}
export interface ConjuntoAds extends MetricasAds { id: string; nombre: string; campaignId: string; estado: string; activa: boolean; presupuesto: number; aprendizaje: string; edad: string; ubicaciones: string }
export interface CampanaAds extends MetricasAds { id: string; nombre: string; objetivo: string; estado: string; activa: boolean; presupuesto: number; presupuestoEn: 'campaign' | 'adset' | ''; conjuntos: ConjuntoAds[] }
export interface AnuncioAds extends MetricasAds { id: string; nombre: string; campaignId: string; campana: string; conjunto: string; thumb: string; url: string; producto: string }
export interface SugerenciaAds { id: string; tipo: 'escalar' | 'recortar' | 'creativo' | 'publico' | 'aviso'; titulo: string; porque: string; accion?: { tipo: 'presupuesto' | 'estado'; id: string; valor: number } }
export interface ReglaAds { id: string; metrica: 'cpa' | 'roas_neto' | 'gasto_sin_venta' | 'tasa_devolucion'; operador: '>' | '<'; valor: number; dias: number; accion: 'pausar' | 'subir' | 'bajar' | 'avisar'; pct: number; tope: number; activa: boolean; ultima: string }
export interface ConfigAds { costoProductoPct: number; flete: number; costoDevolucion: number; cpaObjetivo: number; topeDiarioCuenta: number }
export interface PanelAds {
  rango: { desde: string; hasta: string }; conectada: boolean; errorMeta: string; moneda: string;
  resumen: MetricasAds; serie: { fecha: string; gasto: number; ventas: number; pedidos: number }[];
  campanas: CampanaAds[]; anuncios: AnuncioAds[];
  ciudades: { ciudad: string; dep: string; pedidos: number; entregados: number; devueltos: number; ventas: number; tasaDevolucion: number; cerrados: number }[];
  config: ConfigAds; tasaEntregaTienda: number; sugerencias: SugerenciaAds[]; reglas: ReglaAds[];
  historial: { objeto_id: string; nivel: string; nombre: string; accion: string; antes: string; despues: string; origen: string; usuario: string; ok: number; error: string; creado: string }[];
}
export const apiAdsPanel = (desde: string, hasta: string) => req<PanelAds>(`/api/anuncios/panel?desde=${desde}&hasta=${hasta}`, 'GET');
export const apiAdsSincronizar = (dias = 3) => req<{ ok: true; filas: number }>('/api/anuncios/sincronizar', 'POST', { dias });
export const apiAdsEstado = (id: string, activar: boolean) => req<{ ok: true }>('/api/anuncios/estado', 'POST', { id, activar });
export const apiAdsPresupuesto = (id: string, valor: number) => req<{ ok: true; presupuesto: number }>('/api/anuncios/presupuesto', 'POST', { id, valor });
export const apiAdsSugerencia = (accion: NonNullable<SugerenciaAds['accion']>) => req<{ ok: true }>('/api/anuncios/sugerencia', 'POST', { accion });
export const apiAdsConfig = (c: Partial<ConfigAds>) => req<{ config: ConfigAds }>('/api/anuncios/config', 'PUT', c);
export const apiAdsRegla = (r: Partial<ReglaAds>) => req<{ reglas: ReglaAds[] }>('/api/anuncios/reglas', 'POST', r);
export const apiAdsBorrarRegla = (id: string) => req<{ reglas: ReglaAds[] }>(`/api/anuncios/reglas/${id}`, 'DELETE');

// Alertas al celular y pruebas A/B de anuncios
export type TipoAlertaAds = 'gasto_sin_venta' | 'cpa_alto' | 'rechazado' | 'cuenta' | 'pixel' | 'resumen';
export interface CfgAlertasAds { activas: TipoAlertaAds[]; gastoSinVenta: number; correo: boolean }
export interface AlertaAds { tipo: TipoAlertaAds; titulo: string; detalle: string; creado: string }
export interface FuenteAtribucion { fuente: 'shopify' | 'landing'; total: number; conAnuncio: number; sinAnuncio: number; sinDatos: number; macros: number; pendientes: number }
export interface DiagnosticoAtribucion { dias: number; fuentes: FuenteAtribucion[]; asignados?: number }
export const apiAdsAtribucion = () => req<DiagnosticoAtribucion>('/api/anuncios/atribucion', 'GET');
export const apiAdsRevisarAtribucion = () => req<DiagnosticoAtribucion>('/api/anuncios/atribucion/revisar', 'POST', {});
export const apiAdsAlertas = () => req<{ config: CfgAlertasAds; tipos: Record<TipoAlertaAds, string>; ultimas: AlertaAds[] }>('/api/anuncios/alertas', 'GET');
export const apiAdsGuardarAlertas = (c: Partial<CfgAlertasAds>) => req<{ config: CfgAlertasAds }>('/api/anuncios/alertas', 'PUT', c);
export const apiAdsProbarAlerta = () => req<{ ok: true }>('/api/anuncios/alertas/probar', 'POST', {});
export const apiAdsRevisarAlertas = () => req<{ enviadas: number; ultimas: AlertaAds[] }>('/api/anuncios/alertas/revisar', 'POST', {});
export interface LadoPruebaAds { id: string; nombre: string; gasto: number; ventas: number; pedidos: number; cpa: number; roas: number; devueltos: number }
export interface PruebaAds {
  id: string; nombre: string; nivel: 'ad' | 'adset'; metrica: 'cpa' | 'roas'; diasMin: number; ventasMin: number; accion: 'pausar' | 'avisar';
  estado: 'corriendo' | 'terminada'; ganador: '' | 'a' | 'b' | 'empate'; resumen: string; desde: string; dias: number; terminada: string;
  a: LadoPruebaAds; b: LadoPruebaAds; ventaja: number; progreso: string;
}
export interface OpcionesPruebaAds { anuncios: { id: string; nombre: string; campana: string; conjunto: string; gasto: number }[]; conjuntos: { id: string; nombre: string; campana: string; activa: boolean }[] }
export const apiAdsPruebas = () => req<{ pruebas: PruebaAds[] }>('/api/anuncios/pruebas', 'GET');
export const apiAdsOpcionesPrueba = () => req<OpcionesPruebaAds>('/api/anuncios/pruebas/opciones', 'GET');
export const apiAdsCrearPrueba = (p: { nombre?: string; nivel: 'ad' | 'adset'; aId: string; aNombre: string; bId: string; bNombre: string; metrica: 'cpa' | 'roas'; diasMin: number; ventasMin: number; accion: 'pausar' | 'avisar' }) =>
  req<{ ok: true; id: string; pruebas: PruebaAds[] }>('/api/anuncios/pruebas', 'POST', p);
export const apiAdsTerminarPrueba = (id: string) => req<{ pruebas: PruebaAds[] }>(`/api/anuncios/pruebas/${id}/terminar`, 'POST', {});
export const apiAdsBorrarPrueba = (id: string) => req<{ pruebas: PruebaAds[] }>(`/api/anuncios/pruebas/${id}`, 'DELETE');
export const apiAdsDuplicarConjunto = (id: string) => req<{ ok: true; id: string }>('/api/anuncios/conjuntos/duplicar', 'POST', { id });

// Píxeles de Meta desde la cuenta de Anuncios
export interface PixelMeta { id: string; nombre: string; ultimoEvento: string; disponible: boolean; usos: string[]; conectado: boolean; auto: boolean }
export interface ListaPixeles { conectada: boolean; pixeles: PixelMeta[]; error?: string }
export const apiPixelesMeta = () => req<ListaPixeles>('/api/meta/pixeles', 'GET');
export const apiCrearPixelMeta = (nombre: string) => req<ListaPixeles & { ok: true; id: string; existente?: boolean; conexion: string; conectado: boolean }>('/api/meta/pixeles', 'POST', { nombre });
export const apiUsarPixelMeta = (pixelId: string, d: { tienda?: boolean; ventas?: boolean; conectar?: boolean }) => req<{ ok: true; conectado: boolean; mensaje: string }>('/api/meta/pixeles/usar', 'POST', { pixelId, ...d });
export const apiConfigurarPixelMeta = () => req<{ ok: true; id: string; creado: boolean; conectado: boolean; mensaje: string }>('/api/meta/pixeles/configurar', 'POST', {});
export const apiConectarAutoConversiones = (pixelId: string) => req<EstadoConversiones & { mensaje: string }>('/api/landings/conversiones/auto', 'POST', { pixelId });

// Comentarios de Facebook e Instagram
export interface CfgComentarios { auto: boolean; modo: 'plantilla' | 'ia'; publicas: string[]; privado: string; enviarPrivado: boolean; ocultarGroserias: boolean; palabras: string[]; avisar: boolean }
export interface ComentarioMeta {
  id: string; canal: 'facebook' | 'instagram'; postId: string; postTexto: string; postUrl: string; adId: string; parentId: string;
  autorId: string; autor: string; texto: string; estado: 'nuevo' | 'respondido' | 'oculto' | 'ignorado'; respuesta: string; privado: string;
  oculto: boolean; motivo: string; error: string; auto: boolean; usuario: string; creado: string;
}
export interface ListaComentarios {
  comentarios: ComentarioMeta[]; config: CfgComentarios; paginas: { nombre: string; instagram: boolean }[];
  resumen: { nuevos: number; respondidos: number; ocultos: number; ignorados: number; total: number; ultimo: string };
}
export const apiComentarios = (f: { estado?: string; canal?: string; q?: string }) => req<ListaComentarios>(`/api/comentarios?${new URLSearchParams(f as Record<string, string>)}`, 'GET');
export const apiConfigComentarios = (c: Partial<CfgComentarios>) => req<{ config: CfgComentarios }>('/api/comentarios/config', 'PUT', c);
export const apiSincronizarComentarios = () => req<{ nuevos: number; errores: string[] }>('/api/comentarios/sincronizar', 'POST', {});
export const apiResponderComentario = (id: string, texto: string, privado: string) => req<{ ok: true }>(`/api/comentarios/${encodeURIComponent(id)}/responder`, 'POST', { texto, privado });
export const apiOcultarComentario = (id: string, ocultar: boolean) => req<{ ok: true }>(`/api/comentarios/${encodeURIComponent(id)}/ocultar`, 'POST', { ocultar });
export const apiIgnorarComentario = (id: string, ignorar: boolean) => req<{ ok: boolean }>(`/api/comentarios/${encodeURIComponent(id)}/ignorar`, 'POST', { ignorar });
export const apiSugerirComentario = (id: string) => req<{ texto: string }>(`/api/comentarios/${encodeURIComponent(id)}/sugerir`, 'POST', {});

// ── Biblioteca de Marketing IA (todo lo generado y lo subido) ──
export interface MedioBiblioteca { id: string; tipo: 'imagen' | 'video'; url: string; miniatura: string; nombre: string; origen: 'fotos' | 'ugc' | 'subido' | 'modelo' | 'campana' | 'video'; fecha: string; borrable: boolean }
export const apiMkBiblioteca = () => reqBase<{ medios: MedioBiblioteca[] }>('/api/marketing/biblioteca', 'GET');
export const apiMkBibliotecaBorrar = (id: string) => reqBase<{ ok: true }>(`/api/marketing/biblioteca/${encodeURIComponent(id)}`, 'DELETE');
/** Sube una foto o video tal cual (sin pasarlo a texto): aguanta videos de hasta ~95 MB y avisa el avance. */
export function apiMkBibliotecaSubir(archivo: File, alAvanzar?: (pct: number) => void): Promise<{ data?: { medio: MedioBiblioteca }; error?: string }> {
  return new Promise((resolver) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/marketing/biblioteca?nombre=${encodeURIComponent(archivo.name)}`);
    x.setRequestHeader('Content-Type', archivo.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable && alAvanzar) alAvanzar(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => {
      let b: { medio?: MedioBiblioteca; error?: string } = {};
      try { b = JSON.parse(x.responseText); } catch { /* respuesta no JSON */ }
      if (x.status === 413) return resolver({ error: 'El archivo es muy pesado (máximo 95 MB).' });
      if (x.status >= 400 || !b.medio) return resolver({ error: b.error || 'No pudimos subir el archivo.' });
      resolver({ data: { medio: b.medio } });
    };
    x.onerror = () => resolver({ error: 'Se cortó la conexión mientras subía el archivo.' });
    x.send(archivo);
  });
}
export const apiInstrucciones = () => reqBase<{ texto: string }>('/api/marketing/instrucciones', 'GET');
export const apiGuardarInstrucciones = (texto: string) => reqBase<{ texto: string }>('/api/marketing/instrucciones', 'PUT', { texto });

// ── Pedidos repetidos (la misma compra registrada dos veces) ──
export interface ParRepetido {
  repetido: { id: string; numero: string; estado: string; total: number; creado: string; guia: string; donde: string; items: string };
  original: { id: string; numero: string; estado: string; total: number; creado: string; guia: string; items: string };
  cliente: string; tel: string; leadId: string;
}
export const apiPedidosRepetidos = () => req<{ pares: ParRepetido[] }>('/api/pedidos-repetidos', 'GET');
export const apiCancelarRepetido = (rowId: string) => req<{ ok: true; nota: string }>(`/api/pedidos-repetidos/${rowId}/cancelar`, 'POST');
export const apiNoEsRepetido = (rowId: string) => req<{ ok: boolean }>(`/api/pedidos-repetidos/${rowId}/no-es`, 'POST');

// ── Tipo de negocio (la plantilla viene preinstalada) ──
export interface TipoNegocio { id: string; nombre: string; descripcion: string; disponible: boolean; plantilla: string; color: string }



// ── Envíos DealFlow (integración de envíos de DealFlow) ──
export interface OrigenEnviosDF { nombre: string; empresa: string; telefono: string; email: string; direccion: string; referencia: string; departamento: string; ciudad: string; nit: string }
export interface PaqueteEnviosDF { largo: number; ancho: number; alto: number; peso: number; contenido: string }
export interface EstadoEnviosDF {
  activo: boolean; aceptado: { por: string; at: string; version: string } | null; terminos: { version: string; texto: string[] }; terminosNuevos: boolean;
  disponible: boolean; origen: OrigenEnviosDF; paquete: PaqueteEnviosDF; faltaOrigen: string[]; saldo: number; tarifas: { propio: number; dealshop: number; recargaMin: number };
}
export interface TarifaEnviosDF { id: string; transportadora: string; servicio: string; precio: number; dias: number | null; servicio_df: number; total: number }
export const apiEnviosDF = () => req<EstadoEnviosDF>('/api/envios-df', 'GET');
export const apiActivarEnviosDF = () => req<{ ok: true }>('/api/envios-df/activar', 'POST', { acepto: true });
export const apiDesactivarEnviosDF = () => req<{ ok: true }>('/api/envios-df/desactivar', 'POST');
export const apiOrigenEnviosDF = (origen: Partial<OrigenEnviosDF>, paquete: Partial<PaqueteEnviosDF>) => req<{ ok: true }>('/api/envios-df/origen', 'PUT', { origen, paquete });
export const apiCotizarEnviosDF = (rowId: string) => req<{ ciudad: string; tarifas: TarifaEnviosDF[]; noDisponibles: { nombre: string; motivo: string }[]; saldo: number; cod: boolean }>(`/api/orders/${rowId}/envios-df/cotizar`, 'POST');
export const apiDespacharEnviosDF = (rowId: string, tarifaId: string) => req<{ ok: true; guia: string }>(`/api/orders/${rowId}/envios-df/despachar`, 'POST', { tarifaId });

// ── Restaurante: barrios con el valor del domicilio, horario, pagos y tiempo estimado ──
export type DiaRestaurante = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';
export interface CfgRestaurante {
  ciudad: string;
  departamento: string;
  zonas: { barrio: string; valor: number }[];
  /** Valor para barrios que no están en la lista. null = no se llega (el chat pasa a una persona). */
  otrosBarrios: number | null;
  usarHorario: boolean;
  horario: Record<DiaRestaurante, { abierto: boolean; abre: string; cierra: string }>;
  pagos: string[];
  tiempo: string;
  pedidoMinimo: number;
  recoger: boolean;
}
export interface EstadoRestaurante { cfg: CfgRestaurante; ahora: { abierto: boolean; abre: string } }
export const apiRestaurante = () => req<EstadoRestaurante>('/api/restaurante', 'GET');
export const apiGuardarRestaurante = (cfg: CfgRestaurante) => req<EstadoRestaurante>('/api/restaurante', 'PUT', cfg);
// ── Carta, restaurante en línea, mesas y cocina ──
export interface PrecioNombre { nombre: string; precio: number }
export interface Plato { id: string; nombre: string; descripcion: string; precio: number; categoria: string; foto: string; fotoWeb: string; tamanos: PrecioNombre[]; quitar: string[]; adicionales: PrecioNombre[]; agotado: boolean; destacado: boolean }
export type PlatoNuevo = Omit<Plato, 'id' | 'fotoWeb'>;
export const apiCarta = () => req<{ categorias: string[]; platos: Plato[] }>('/api/restaurante/carta', 'GET');
export const apiGuardarPlato = (id: string | null, p: PlatoNuevo) => req<{ plato: Plato }>(id ? `/api/restaurante/platos/${encodeURIComponent(id)}` : '/api/restaurante/platos', id ? 'PUT' : 'POST', p);
export const apiBorrarPlato = (id: string) => req<{ ok: true }>(`/api/restaurante/platos/${encodeURIComponent(id)}`, 'DELETE');
export const apiAgotado = (id: string, agotado: boolean) => req<{ ok: true }>(`/api/restaurante/platos/${encodeURIComponent(id)}/agotado`, 'POST', { agotado });
export const apiCategorias = (b: { categorias?: string[]; renombrar?: { de: string; a: string }; borrar?: string }) => req<{ categorias: string[] }>('/api/restaurante/categorias', 'PUT', b);
/** Diseño de los QR del restaurante (mesas y carta). */
export interface DisenoQR { color: string; fondo: string; estilo: 'cuadrado' | 'redondo' | 'puntos'; logo: boolean; texto: string }
/** Diseño y secciones de la carta en línea del restaurante. */
export interface WebCarta {
  tema: 'claro' | 'oscuro'; estilo: 'moderno' | 'elegante' | 'divertido'; vista: 'lista' | 'cuadricula'; portada: 'grande' | 'compacta';
  buscador: boolean; recomendados: boolean; whatsappFlotante: boolean;
  sobre: string; direccion: string; instagram: string; facebook: string; tiktok: string; qr: DisenoQR;
}
export interface RestauranteEnLinea { url: string; qr: string; membresia: MembresiaTienda; dominio: DominioLandings; tienda: TiendaConfig; tema: 'claro' | 'oscuro'; web: WebCarta }
export const apiRestauranteEnLinea = () => req<RestauranteEnLinea>('/api/restaurante/en-linea', 'GET');
export const apiGuardarRestauranteEnLinea = (b: { tienda?: Partial<TiendaConfig>; tema?: 'claro' | 'oscuro'; web?: Partial<WebCarta> }) => req<{ tienda: TiendaConfig; tema: 'claro' | 'oscuro'; web: WebCarta; qr: string }>('/api/restaurante/en-linea', 'PUT', b);
/** Muestra del QR con un diseño aún sin guardar (no bloquea la pantalla). */
export const apiQrPrevia = (qr: DisenoQR, logo: string) => reqBase<{ qr: string; legible: boolean }>('/api/restaurante/qr-previa', 'POST', { qr, logo });
/** La carta como quedaría con los cambios sin guardar (HTML para la vista previa del panel). */
export async function apiVistaCarta(b: { tienda: Partial<TiendaConfig>; web: Partial<WebCarta> }): Promise<string> {
  try {
    const r = await fetch('/api/restaurante/vista', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    return r.ok ? await r.text() : '';
  } catch { return ''; }
}
export interface MesaQR { id: string; nombre: string; url: string; qr: string }
export interface MesasRespuesta { mesas: MesaQR[]; diseno: DisenoQR; acento: string; logo: string }
export const apiMesas = () => req<MesasRespuesta>('/api/restaurante/mesas', 'GET');
export const apiGuardarMesas = (mesas: { id?: string; nombre: string }[]) => req<MesasRespuesta>('/api/restaurante/mesas', 'PUT', { mesas });
export interface PedidoCocina { id: string; numero: number; estado: string; cliente: string; tel: string; direccion: string; entrega: string; mesa: string; barrio: string; pago: string; domicilio: number; total: number; nota: string; origen: string; creado: string; items: { qty: number; nombre: string; precio: number }[] }
export const apiCocina = () => req<{ tienda: string; pedidos: PedidoCocina[] }>('/api/restaurante/cocina', 'GET');
export const apiComanda = (id: string) => req<{ tienda: string; pedido: PedidoCocina }>(`/api/restaurante/comanda/${encodeURIComponent(id)}`, 'GET');
export interface ResumenRestaurante { hoy: { pedidos: number; ventas: number; ticket: number }; ayer: { pedidos: number; ventas: number }; activos: { recibidos: number; preparando: number; listos: number }; origen: { whatsapp: number; web: number; mesa: number }; top: { nombre: string; qty: number }[]; agotados: number; abierto: boolean; abre: string; mesas: number; platos: number }
export const apiResumenRestaurante = () => req<ResumenRestaurante>('/api/restaurante/resumen', 'GET');

