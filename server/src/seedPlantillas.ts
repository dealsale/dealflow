import { db, uid } from './db.js';

/**
 * Precarga el set genérico de plantillas de mensajes de Meta (sin nombre de
 * tienda, solo variables {{n}}). Es idempotente: solo inserta las que falten
 * por nombre, así no duplica al reiniciar ni pisa lo que el superadmin edite.
 * El superadmin luego las revisa y les da "Publicar en todas".
 */

interface Boton { tipo: 'QUICK_REPLY' | 'URL'; texto: string; url?: string }
interface Semilla {
  nombre: string; categoria: 'UTILITY' | 'MARKETING'; idioma: string;
  encabezado?: string; cuerpo: string; pie?: string; botones?: Boton[]; ejemplos?: string[];
}

const PLANTILLAS: Semilla[] = [
  // ── Utilidad ──
  {
    nombre: 'confirmacion_pedido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 ¡Gracias por tu compra! Tu pedido quedó confirmado:\n{{2}}\nTotal: {{3}}\nTe avisamos apenas salga para entrega. Cualquier duda, respóndenos por aquí.',
    ejemplos: ['Camila', '2 camisetas talla M', '$120.000'],
  },
  {
    nombre: 'pedido_en_camino', categoria: 'UTILITY', idioma: 'es',
    cuerpo: '¡Buenas noticias, {{1}}! 🚚 Tu pedido ya va en camino.\nTransportadora: {{2}}\nGuía de rastreo: {{3}}\nLlega en un estimado de {{4}}. ¡Gracias por confiar en nosotros!',
    ejemplos: ['Camila', 'Servientrega', '1234567890', '2 a 3 días hábiles'],
  },
  {
    // Guía del pedido. Se usa sola cuando: (a) el cliente dejó un celular de
    // contacto distinto al del chat (ese número nunca nos escribió), o (b) la
    // ventana de 24 h del chat está cerrada. Variables: nombre, tienda, pedido,
    // transportadora y número de guía.
    nombre: 'guia_envio_pedido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} ya fue despachado 📦\n\n🚚 Transportadora: {{4}}\n🧾 Número de guía: {{5}}\n\nCon este número puedes hacerle seguimiento a tu envío. Si el pago es contra entrega, ten el valor listo al recibirlo. ¿Alguna duda? Responde este mensaje y te ayudamos.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', '240012345678'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Recibido, gracias' }, { tipo: 'QUICK_REPLY', texto: 'Tengo una duda' }],
  },
  {
    // La misma guía con la FOTO de la guía arriba (encabezado de imagen). Se usa cuando el
    // cliente no escribe hace más de 24 h (p. ej. pedidos de Shopify que solo respondieron
    // la confirmación) o en el celular de contacto. Mismas variables que guia_envio_pedido.
    nombre: 'guia_envio_imagen', categoria: 'UTILITY', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} ya fue despachado 📦 Arriba está la imagen de tu guía.\n\n🚚 Transportadora: {{4}}\n🧾 Número de guía: {{5}}\n\nCon este número puedes hacerle seguimiento a tu envío. Si el pago es contra entrega, ten el valor listo al recibirlo. ¿Alguna duda? Responde este mensaje y te ayudamos.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', '240012345678'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Recibido, gracias' }, { tipo: 'QUICK_REPLY', texto: 'Tengo una duda' }],
  },
  {
    // Confirma el pedido en el celular de contacto cuando es distinto al del chat
    // (la transportadora llamará a ese número).
    nombre: 'confirmar_contacto_pedido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Recibimos tu pedido {{2}} en {{3}}:\n{{4}}\n\nDejaste este número como contacto para la entrega. ¿Nos confirmas que es correcto? La transportadora te llamará aquí para coordinar.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'DF-1049', 'Luna Accesorios', '2 camisetas talla M · Total $120.000'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, es correcto' }, { tipo: 'QUICK_REPLY', texto: 'No, es otro número' }],
  },
  {
    // Novedad de envío reportada por la transportadora, cuando la ventana de 24 h
    // está cerrada. Variables: nombre, tienda, pedido, transportadora y motivo.
    nombre: 'novedad_envio_pedido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nLa transportadora {{4}} reportó una novedad con tu pedido {{3}}: {{5}}.\n\nPara que lo recibas sin problema, respóndenos por aquí y dinos si te lo vuelven a llevar a la misma dirección (y qué día te queda bien) o a otra dirección en tu ciudad.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', 'cliente ausente'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Misma dirección' }, { tipo: 'QUICK_REPLY', texto: 'Otra dirección' }],
  },
  {
    // Cambio de estado del envío (en camino, en reparto, novedad, entregado) cuando el
    // cliente no escribe hace más de 24 h. Variables: nombre, tienda, pedido, frase del
    // estado (una línea) y número de guía.
    nombre: 'estado_envio_pedido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} {{4}}.\n\n🧾 Guía: {{5}}\n\n¿Alguna duda? Responde este mensaje y te ayudamos.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'salió a reparto 🛵: hoy te lo entregan, ten el celular a mano', '240012345678'],
  },
  {
    // v3, la más simple: Meta toma como Marketing cualquier plantilla de Utilidad que empiece a
    // llevar precios, direcciones o detalles del pedido. Solo el nombre del cliente y el aviso.
    // Las versiones anteriores (pedido_en_oficina y _v2) Meta las rechazó por categoría y se retiraron.
    // Si la v3 no está aprobada en la tienda, sale la plantilla general de estado del envío.
    nombre: 'pedido_en_oficina_v3', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋\nTu pedido ya está disponible para recoger en la oficina de la transportadora.\n¡Gracias por tu compra!',
    ejemplos: ['Camila'],
  },
  {
    // Pedido que entró por la tienda online (Shopify): el comprador confirma con un
    // botón y, si dice que sí, se despacha solo. Variables: nombre, tienda, productos, total.
    nombre: 'confirmacion_pedido_tienda', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Recibimos tu pedido en {{2}}:\n{{3}}\nTotal: {{4}}\n\n¿Confirmas que te lo enviemos?',
    pie: 'Responde con uno de los botones',
    ejemplos: ['Camila', 'Luna Accesorios', '1× Jean mom fit (Talla 8 · Azul)', '$129.900 · pago contra entrega'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, confirmo' }, { tipo: 'QUICK_REPLY', texto: 'No' }],
  },
  {
    // Igual que la anterior, pero con TODOS los datos del pedido, como el resumen que muestra el
    // bot (Shopify, extensión de Chrome y Tienda en línea). Variables: nombre, tienda, número de
    // pedido, productos, total, nombre completo, celular, dirección, ciudad y departamento.
    // Mientras Meta no la apruebe, se sigue usando "confirmacion_pedido_tienda".
    nombre: 'confirmacion_pedido_completa', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Recibimos tu pedido {{3}} en {{2}}.\n\n🛍️ Pediste: {{4}}\n💰 Total: {{5}}\n\n📦 Datos de envío\n👤 Nombre: {{6}}\n📞 Celular: {{7}}\n🏠 Dirección: {{8}}\n🏙️ Ciudad: {{9}}\n📍 Departamento: {{10}}\n\nRevisa con cuidado que todos los datos estén bien, así la transportadora te lo entrega sin problema. ¿Confirmas que los datos están correctos y que te lo enviemos?',
    pie: 'Responde con uno de los botones',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', '2× Jean mom fit (Talla 8 · Azul)', '$129.900 · pago contra entrega', 'Camila Torres', '3001234567', 'CRA 7 # 45 - 20 APTO 301', 'Medellín', 'Antioquia'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, confirmo' }, { tipo: 'QUICK_REPLY', texto: 'No' }],
  },
  // ── Versión 2 (textos simples: dónde está el pedido y qué sigue) ──
  // Mismas variables y mismo orden que las de arriba: el código usa la v2 apenas Meta la
  // aprueba en cada tienda y, mientras tanto, la de antes.
  {
    nombre: 'confirmacion_pedido_v2', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nRecibimos tu pedido {{3}} 🛍️\n\nLo que pediste: {{4}}\nVas a pagar: {{5}}\n\nA dónde lo enviamos:\n👤 Nombre: {{6}}\n📞 Celular: {{7}}\n🏠 Dirección: {{8}}\n🏙️ Ciudad: {{9}}\n📍 Departamento: {{10}}\n\nPor favor revisa que todo esté bien. Si está bien, toca «Sí, está bien». Si algo está mal, toca «Corregir datos» y dinos qué cambiar.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', '2× Jean mom fit (Talla 8 · Azul)', '$129.900 · pago contra entrega', 'Camila Torres', '3001234567', 'CRA 7 # 45 - 20 APTO 301', 'Medellín', 'Antioquia'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, está bien' }, { tipo: 'QUICK_REPLY', texto: 'Corregir datos' }],
  },
  {
    // v3 de la confirmación (la v2 o la completa pueden quedar pausadas por Meta). Mismas 10
    // variables y en el mismo orden. Dice por qué le escribimos (hizo un pedido en la tienda en
    // línea) y trae «No hice este pedido» para que quien no lo reconoce no lo marque como spam.
    nombre: 'confirmacion_pedido_v3', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}} porque hiciste un pedido en nuestra tienda en línea.\nTu número de pedido es {{3}} 🛍️\n\nLo que pediste: {{4}}\nVas a pagar: {{5}}\n\nA dónde lo enviamos:\n👤 Nombre: {{6}}\n📞 Celular: {{7}}\n🏠 Dirección: {{8}}\n🏙️ Ciudad: {{9}}\n📍 Departamento: {{10}}\n\nRevisa que todo esté bien y toca un botón. Si tú no hiciste este pedido, toca «No hice este pedido» y no te volvemos a escribir.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', '2× Jean mom fit (Talla 8 · Azul)', '$129.900 · pago contra entrega', 'Camila Torres', '3001234567', 'CRA 7 # 45 - 20 APTO 301', 'Medellín', 'Antioquia'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, está bien' }, { tipo: 'QUICK_REPLY', texto: 'Corregir datos' }, { tipo: 'QUICK_REPLY', texto: 'No hice este pedido' }],
  },
  {
    nombre: 'guia_pedido_v2', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} ya tiene guía de envío 🧾\n\n🚚 Transportadora: {{4}}\n🔢 Número de guía: {{5}}\nGuarda este número: con él puedes ver por dónde va tu pedido.\n\n¿Qué sigue? Primero la transportadora recoge el paquete en nuestra bodega y después lo lleva hasta tu ciudad. Te vamos contando cada paso por aquí.\n\nPor ahora no tienes que hacer nada. Si tienes una duda, respóndenos este mensaje.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', '240012345678'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Recibido, gracias' }, { tipo: 'QUICK_REPLY', texto: 'Tengo una duda' }],
  },
  {
    nombre: 'guia_pedido_imagen_v2', categoria: 'UTILITY', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} ya tiene guía de envío 🧾 Arriba está la foto de tu guía.\n\n🚚 Transportadora: {{4}}\n🔢 Número de guía: {{5}}\nGuarda este número: con él puedes ver por dónde va tu pedido.\n\n¿Qué sigue? Primero la transportadora recoge el paquete en nuestra bodega y después lo lleva hasta tu ciudad. Te vamos contando cada paso por aquí.\n\nPor ahora no tienes que hacer nada. Si tienes una duda, respóndenos este mensaje.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', '240012345678'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Recibido, gracias' }, { tipo: 'QUICK_REPLY', texto: 'Tengo una duda' }],
  },
  {
    nombre: 'novedad_pedido_v2', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nEl mensajero de {{4}} no pudo entregarte el pedido {{3}} ⚠️\nMotivo: {{5}}.\n\nNo te preocupes, se puede arreglar. Respóndenos este mensaje y dinos qué prefieres:\n1️⃣ Que te lo vuelvan a llevar a la misma dirección (y qué día te queda bien).\n2️⃣ Que te lo lleven a otra dirección en tu ciudad.',
    pie: 'Mensaje sobre tu compra',
    ejemplos: ['Camila', 'Luna Accesorios', 'DF-1049', 'Interrapidísimo', 'no había nadie en la casa'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Misma dirección' }, { tipo: 'QUICK_REPLY', texto: 'Otra dirección' }],
  },
  {
    // Dropshipping (proveedores.ts): al proveedor que no ha escrito en 24 h. Solo avisa; cuando
    // responde, DealFlow le manda las guías (número + PDF) dentro de la ventana abierta.
    // Variables: nombre del proveedor y tienda.
    nombre: 'guia_para_proveedor', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTenemos pedidos listos para despachar 📦\nResponde este mensaje y te enviamos las guías por aquí.',
    ejemplos: ['Carlos', 'Luna Accesorios'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Enviar guías' }],
  },
  {
    nombre: 'recordatorio_abono', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}}, te recordamos que tu pedido {{2}} está apartado.\nPara despacharlo necesitamos confirmar el pago de {{3}}.\nCuando quieras, respóndenos por aquí y te ayudamos a completarlo. 🙌',
    ejemplos: ['Camila', '#1098', '$60.000'],
  },
  {
    nombre: 'pedido_incompleto', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Notamos que dejaste tu pedido a medias.\nAún tenemos disponible: {{2}}\n¿Quieres que lo dejemos listo para envío? Respóndenos y lo terminamos en un minuto.',
    ejemplos: ['Camila', 'el vestido negro talla S'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, quiero terminarlo' }, { tipo: 'QUICK_REPLY', texto: 'Ahora no' }],
  },
  // ── Restaurantes (solo se mandan a Meta en las cuentas de restaurantes) ──
  {
    // Confirmación del pedido hecho en la carta en línea: el cliente quizá nunca le ha escrito al
    // restaurante. Variables: nombre, restaurante, pedido, lo que pidió, total y pago, entrega.
    nombre: 'pedido_restaurante_recibido', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nRecibimos tu pedido {{3}} 🍽️\n\nPediste: {{4}}\nTotal: {{5}}\n{{6}}\n\nTe vamos avisando por aquí. Si tienes una duda, responde este mensaje.',
    pie: 'Mensaje sobre tu pedido',
    ejemplos: ['Camila', 'La Parrilla', 'DF-1049', '2× Hamburguesa clásica, 1× Limonada', '$45.000 · Efectivo', '🛵 Llega en 30 a 45 minutos a Calle 45 # 30-12, Laureles'],
    botones: [{ tipo: 'QUICK_REPLY', texto: '¡Gracias!' }, { tipo: 'QUICK_REPLY', texto: 'Tengo una duda' }],
  },
  {
    // «En camino», «listo para recoger» o «cancelado» cuando el cliente no escribe hace más de 24 h.
    // Variables: nombre, restaurante, pedido y la frase del estado.
    nombre: 'pedido_restaurante_estado', categoria: 'UTILITY', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido {{3}} {{4}}.\n\n¿Alguna duda? Responde este mensaje.',
    pie: 'Mensaje sobre tu pedido',
    ejemplos: ['Camila', 'La Parrilla', 'DF-1049', 'va en camino 🛵 Ten listo el pago: $45.000'],
  },
  // ── Marketing (requieren opt-in) ──
  // Remarketing saliente (remarketing.ts). Mismo texto que el mensaje normal que va cuando
  // la ventana de 24 h está abierta.
  {
    nombre: 'recuperar_pedido', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTu pedido quedó a un paso: {{3}} por {{4}}.\n\n¿Te lo enviamos? Responde *Sí* y lo despachamos hoy mismo 🚚',
    pie: 'Responde BAJA si no quieres más mensajes.',
    ejemplos: ['Camila', 'Luna Accesorios', '1× Jean mom fit (Talla 8 · Azul)', '$129.900'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, envíamelo' }, { tipo: 'QUICK_REPLY', texto: 'No, gracias' }],
  },
  {
    nombre: 'seguimos_disponible', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nHace unos días nos preguntaste por {{3}} y todavía lo tenemos disponible.\n\n¿Quieres que te lo apartemos? Responde por aquí y te ayudamos a terminar tu pedido 🛍️',
    pie: 'Responde BAJA si no quieres más mensajes.',
    ejemplos: ['Camila', 'Luna Accesorios', 'el Jean mom fit'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Sí, lo quiero' }, { tipo: 'QUICK_REPLY', texto: 'Ahora no' }],
  },
  {
    nombre: 'volver_a_comprar', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nGracias por tu compra anterior 💜 {{3}}.\n\n¿Quieres que te mostremos? Responde por aquí.',
    pie: 'Responde BAJA si no quieres más mensajes.',
    ejemplos: ['Camila', 'Luna Accesorios', 'Llegó la colección nueva y tienes 10% de descuento esta semana'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero ver' }, { tipo: 'QUICK_REPLY', texto: 'Ahora no' }],
  },
  {
    nombre: 'nueva_coleccion', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}}, ya llegó lo nuevo 🔥\nEstrenamos {{2}} y sabemos que te va a encantar.\nMíralo antes de que se agote y aparta el tuyo respondiéndonos por aquí.',
    pie: 'Responde BAJA para no recibir más novedades.',
    ejemplos: ['Camila', 'la colección de verano'],
  },
  {
    nombre: 'te_extranamos', categoria: 'MARKETING', idioma: 'es',
    cuerpo: '¡Hola {{1}}! Hace rato no sabemos de ti y llegaron prendas nuevas 😍\nTenemos algo especial para ti: {{2}}.\nEscríbenos por aquí y te asesoramos con gusto.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', '10% en tu próxima compra'],
  },
  {
    nombre: 'promo_tiempo_limitado', categoria: 'MARKETING', idioma: 'es',
    cuerpo: '¡Hola {{1}}! Solo por hoy: {{2}} 🛍️\nAprovecha antes de que termine {{3}}.\nResponde por aquí y te ayudamos a elegir tu talla y color.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', '20% en toda la tienda', 'hoy a medianoche'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero aprovechar' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  // Remarketing de restaurantes (se usan desde Remarketing → campaña con plantilla). Las que tienen
  // foto arriba ({{IMAGEN}}) piden la foto de la promoción al enviar.
  {
    nombre: 'rest_promo_foto', categoria: 'MARKETING', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 Te escribimos de {{2}}.\nTenemos una promoción para ti: {{3}} 😋\nVálida {{4}}.\n\n¿Te antojaste? Responde este mensaje y te tomamos el pedido.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', '2x1 en hamburguesas clásicas', 'hoy hasta las 10 p. m.'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero pedir' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'rest_te_extranamos_foto', categoria: 'MARKETING', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 ¡Te extrañamos en {{2}}!\nComo ya nos pediste antes, tenemos algo especial para ti: {{3}} 🎁\n\nResponde este mensaje y te tomamos el pedido.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', 'domicilio gratis en tu próximo pedido'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero pedir' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'rest_plato_nuevo_foto', categoria: 'MARKETING', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 En {{2}} tenemos algo nuevo en la carta: {{3}} 🤤\nPruébalo {{4}}.\n\n¿Te lo llevamos? Responde este mensaje y pide.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', 'la hamburguesa BBQ doble', 'con 20% de descuento esta semana'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero probarlo' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'rest_fecha_especial_foto', categoria: 'MARKETING', idioma: 'es', encabezado: '{{IMAGEN}}',
    cuerpo: 'Hola {{1}} 👋 En {{2}} celebramos {{3}} con algo especial: {{4}} 🥳\n\nPide o reserva respondiendo este mensaje.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', 'el Día de la Madre', 'postre gratis para mamá en cada pedido'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero pedir' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'rest_fin_de_semana', categoria: 'MARKETING', idioma: 'es',
    cuerpo: '¡Hola {{1}}! 🎉 Este fin de semana en {{2}} tenemos {{3}}.\nPide antes de que se acabe: solo responde este mensaje.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', 'combo familiar con gaseosa de 1.5 L a $59.900'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero pedir' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'rest_cupon_cliente', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}} 👋 Gracias por pedir en {{2}} 💛\nTe regalamos este código para tu próximo pedido: {{3}}\nÚsalo {{4}}. Responde este mensaje con tu pedido y el código.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'La Parrilla', 'PARRILLA10 (10% de descuento)', 'hasta el domingo'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Quiero pedir' }, { tipo: 'QUICK_REPLY', texto: 'BAJA' }],
  },
  {
    nombre: 'carrito_abandonado', categoria: 'MARKETING', idioma: 'es',
    cuerpo: 'Hola {{1}}, ¿te quedaste pensando en {{2}}? 👀\nTodavía lo tenemos disponible para ti.\nRespóndenos y lo dejamos apartado hoy mismo.',
    pie: 'Responde BAJA para no recibir promociones.',
    ejemplos: ['Camila', 'el bolso café'],
  },
];

export function seedPlantillas(): void {
  const existe = db.prepare('SELECT 1 FROM meta_templates WHERE nombre = ?');
  const insert = db.prepare(
    `INSERT INTO meta_templates (id, nombre, categoria, idioma, encabezado, cuerpo, pie, botones, ejemplos)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  );
  let nuevas = 0;
  for (const p of PLANTILLAS) {
    if (existe.get(p.nombre)) continue;
    insert.run(uid(), p.nombre, p.categoria, p.idioma, p.encabezado || '', p.cuerpo, p.pie || '',
      JSON.stringify(p.botones || []), JSON.stringify(p.ejemplos || []));
    nuevas++;
  }
  if (nuevas) console.log(`[seed] ${nuevas} plantilla(s) de Meta precargadas`);
  // Meta rechaza el cuerpo que empieza o termina con una variable: las precargadas que
  // quedaron así se corrigen con el texto nuevo (las que el equipo cambió no se tocan).
  const mala = db.prepare('SELECT id, cuerpo FROM meta_templates WHERE nombre = ?');
  const arreglar = db.prepare('UPDATE meta_templates SET cuerpo = ? WHERE id = ?');
  for (const p of PLANTILLAS) {
    const r = mala.get(p.nombre) as { id: string; cuerpo: string } | undefined;
    if (r && r.cuerpo !== p.cuerpo && problemaVariables(r.cuerpo) && !problemaVariables(p.cuerpo)) {
      arreglar.run(p.cuerpo, r.id);
      console.log(`[seed] plantilla ${p.nombre}: se quitó la variable del inicio/final`);
    }
  }
}

/** Meta no acepta un cuerpo que empiece o termine con una variable ({{1}}…). */
export function problemaVariables(cuerpo: string): string {
  const t = String(cuerpo || '').trim();
  if (/^\{\{\s*\d+\s*\}\}/.test(t)) return 'Meta no acepta plantillas que empiecen con una variable. Pon texto antes, por ejemplo: "Hola {{1}}, …".';
  if (/\{\{\s*\d+\s*\}\}[\s.!?¡¿,;:)]*$/.test(t)) return 'Meta no acepta plantillas que terminen con una variable. Agrega una frase después, por ejemplo: "… {{3}}. ¡Gracias!".';
  return '';
}
