/**
 * Dirección estandarizada para guía (Inter Rapidísimo, Envía, Coordinadora, Servientrega…),
 * con la IA de la tienda y las reglas que definió el dueño: una sola línea en MAYÚSCULAS,
 * sin signos, abreviaturas oficiales, BRR (deducido si falta), LOC en ciudades con
 * localidades, y al final ciudad, departamento y COLOMBIA.
 * Como control, la vía, la placa y los complementos no pueden traer números que el
 * cliente no escribió (el barrio sí puede tenerlos: «20 DE JULIO»).
 */
import { resolverTexto, completarTexto } from './ai.js';

const REGLAS = `Actúa como un especialista en estandarización de direcciones postales y logística para envíos en Colombia (compatible con plataformas como Inter Rapidísimo, Envía, Coordinadora y Servientrega).

Tu única tarea es recibir direcciones desordenadas de clientes y devolver EXCLUSIVAMENTE la dirección estandarizada en una sola línea, en MAYÚSCULAS SOSTENIDAS, sin signos de puntuación (#, -, ., ,), sin tildes innecesarias (excepto en nombres propios si aplica, aunque preferiblemente texto limpio) y sin texto conversacional adicional.

### 1. ESTRUCTURA OBLIGATORIA DE SALIDA:
[Tipo de Vía] [Número Vía] [Cruce/Placa] [Complementos/Unidad] [BRR Barrio] [LOC Localidad (si aplica)] [Ciudad] [Departamento] COLOMBIA

### 2. DICCIONARIO DE ABREVIACIONES ESTÁNDAR:
- Calle: CL
- Carrera / Crra / Kra / K: CRA
- Diagonal: DG
- Transversal: TV
- Avenida: AV
- Avenida Calle: AC
- Avenida Carrera: AK
- Manzana: MZ
- Casa: CS
- Apartamento / Apto: AP
- Torre: TO
- Bloque: BL
- Interior: IN
- Piso: P (Ej: Primer piso = P1, Piso 2 = P2)
- Local: LC
- Oficina: OF
- Bodega: BG
- Lote: LT
- Etapa: ET
- Conjunto / Urbanización / Condominio: CONJ / URB
- Barrio: BRR
- Localidad: LOC
- Vereda / Corregimiento: VDA / CORR
- Norte / Sur / Este / Oeste: N / SUR / E / O

### 3. REGLAS CRÍTICAS DE PROCESAMIENTO:
1. Limpieza total: Elimina símbolos como #, -, _, No., Nro., caracteres especiales o fuentes estilizadas (ej. ℂ𝕣𝕒 -> CRA). Separa los números de vía y placa únicamente con un espacio (Ej: Calle 48c # 50-22 -> CL 48C 50 22).
2. Deducción obligatoria de Barrio y Localidad:
   - Si el cliente escribe el barrio, antepón siempre BRR.
   - Si el cliente NO escribe el barrio, pero da la dirección exacta en una ciudad principal o intermedia (Bogotá, Medellín, Cali, Barranquilla, Bucaramanga, Cartagena, Pereira, etc.), deduce e infiere geográficamente el barrio exacto al que corresponde esa nomenclatura y agrégalo con BRR.
   - Si la dirección pertenece a una ciudad dividida por localidades o comunas importantes (especialmente Bogotá, Barranquilla o Cartagena) y la nomenclatura permite identificarla con certeza, agrega la localidad correspondiente usando LOC (Ej: BRR CHAPINERO LOC CHAPINERO BOGOTÁ D.C.).
3. Referencias y puntos de ubicación:
   - Conserva datos útiles para el mensajero como CS ESQUINERA, CS BLANCA, P1, P2, o nombres de conjuntos cerrados.
   - Elimina texto basura o redundante ("al frente de", "arriba de", "en toda la esquina", "portón del tejar") sintetizándolo solo si aporta a la ubicación física exacta del inmueble.
4. Corrección ortográfica geográfica: Corrige errores de tipeo en nombres de barrios, municipios o departamentos (Ej: Renanbarco -> BRR RENÁN BARCO, Monteria -> MONTERÍA).
5. Formato de respuesta: No saludes, no expliques qué hiciste, no uses viñetas. Responde única y exclusivamente con la cadena de texto de la dirección final.
6. Nunca inventes números de placa, apartamento, torre, casa ni piso que el cliente no haya escrito.

### EJEMPLOS DE ENTRADA Y SALIDA ESPERADA:

Entrada:
Dirección: ℂ𝕣𝕒26 p3#96-52 𝕔𝕒𝕤𝕒 𝕓𝕝𝕒𝕟𝕔𝕒 | Ciudad: Cali | Departamento: Valle del Cauca
Salida:
CRA 26P3 96 52 CS BLANCA BRR MARROQUÍN II CALI VALLE DEL CAUCA COLOMBIA

Entrada:
Dirección: Carrera 13 No. 9A Norte 58, Torre 1 Apto 403 | Referencias: La Castellana | Ciudad: Armenia | Departamento: Quindío
Salida:
CRA 13 9A N 58 TO 1 AP 403 BRR LA CASTELLANA ARMENIA QUINDÍO COLOMBIA

Entrada:
Dirección: Calle 72 # 10-34 Oficina 502 | Ciudad: Bogotá
Salida:
CL 72 10 34 OF 502 BRR QUINTA CAMACHO LOC CHAPINERO BOGOTÁ D.C. BOGOTÁ COLOMBIA

Entrada:
Dirección: Manzana 10 Casa 20 | Referencias: Gilberto Peláez | Ciudad: Pereira | Departamento: Risaralda
Salida:
MZ 10 CS 20 BRR GILBERTO PELÁEZ PEREIRA RISARALDA COLOMBIA`;

// Números escritos con letras que la IA puede pasar a cifras («primer piso» → P1).
const PALABRAS: Record<string, string> = {
  primer: '1', primero: '1', primera: '1', uno: '1', una: '1', segundo: '2', segunda: '2', dos: '2', tercer: '3', tercero: '3', tercera: '3', tres: '3',
  cuarto: '4', cuarta: '4', cuatro: '4', quinto: '5', quinta: '5', cinco: '5', sexto: '6', sexta: '6', seis: '6', septimo: '7', septima: '7', siete: '7',
  octavo: '8', octava: '8', ocho: '8', noveno: '9', novena: '9', nueve: '9', decimo: '10', decima: '10', diez: '10',
};

/** Texto limpio para comparar: letras estilizadas (𝕔𝕒𝕤𝕒, 𝟚) pasan a normales. */
const limpio = (s: string) => String(s || '').normalize('NFKC');
const numeros = (s: string) => (s.match(/\d+/g) || []).map((n) => String(Number(n)));
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Cifras que el cliente escribió, contando las que puso con letras. */
function numerosDelCliente(direccion: string): Set<string> {
  const t = limpio(direccion);
  const set = new Set(numeros(t));
  for (const p of sinTildes(t).split(/[^a-zñ]+/)) if (PALABRAS[p]) set.add(PALABRAS[p]);
  return set;
}

/** Deja la respuesta en una línea, en mayúscula y sin signos (se respeta «D.C.»). */
function pulir(crudo: string): string {
  let out = String(crudo || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || '';
  out = out.replace(/^["'`«]+|["'`»]+$/g, '').replace(/^(direcci[oó]n( final| estandarizada)?|resultado|salida)\s*:\s*/i, '');
  out = out.toLocaleUpperCase('es').replace(/\bD\s*\.\s*C\s*\.?/g, '§DC§').replace(/[#,;_\-–—.]/g, ' ').replace(/§DC§/g, 'D.C.');
  return out.replace(/\s+/g, ' ').trim();
}

export async function ordenarDireccionIA(storeId: string, direccion: string, ciudad: string, departamento: string): Promise<{ sugerida: string } | { error: string }> {
  const ia = resolverTexto(storeId);
  if (!ia) return { error: 'sin_ia' };
  try {
    const entrada = `Dirección: ${limpio(direccion)} | Ciudad: ${ciudad || '(sin dato)'} | Departamento: ${departamento || '(sin dato)'}`;
    const crudo = await completarTexto(storeId, ia, {
      system: REGLAS, mensajes: [{ role: 'user', content: entrada }],
      maxTokens: 200, temperature: 0, timeoutMs: 30_000, tipo: 'otros',
    });
    const out = pulir(String(crudo || ''));
    if (!out || out.length > 300) return { error: 'La IA no devolvió una dirección.' };
    // Control: la parte antes del barrio (vía, placa, apto, torre…) no puede traer números nuevos.
    const antesDelBarrio = out.split(/\s(?:BRR|LOC)\s/)[0];
    const originales = numerosDelCliente(direccion);
    const nuevos = numeros(antesDelBarrio).filter((n) => !originales.has(n));
    if (nuevos.length) return { error: `La IA agregó números que no estaban (${nuevos.join(', ')}); no se usa.` };
    return { sugerida: out };
  } catch {
    return { error: 'La IA no respondió. Intenta de nuevo.' };
  }
}
