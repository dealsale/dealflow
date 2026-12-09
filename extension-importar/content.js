// DealFlow · Importar productos (LucidSales) — versión 2.
// Un botón "Importar a DealFlow" en panel.lucidsales.co. Al tocarlo lee TODOS los productos de la
// cuenta tal como Lucid los guarda (con la sesión abierta en esta pestaña; no da clics en su
// pantalla), muestra la lista para marcar cuáles traer y los manda a DealFlow uno por uno.
// DealFlow toma solo lo que usa y descarga las fotos y videos directo de Lucid.
// No cambia nada en LucidSales: solo lee.
(() => {
  if (window.__dealflowImportar) return;
  window.__dealflowImportar = true;
  const api = globalThis.browser || globalThis.chrome;
  const enviar = (msg) => (globalThis.browser ? api.runtime.sendMessage(msg) : new Promise((ok) => api.runtime.sendMessage(msg, ok)));
  // En Firefox el fetch del content script no lleva la sesión de la página: content.fetch sí.
  const pedir = (globalThis.content && globalThis.content.fetch) ? globalThis.content.fetch.bind(globalThis.content) : fetch;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const lista = (v) => { let x = v; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { return []; } } return Array.isArray(x) ? x : []; };
  const pesos = (v) => Number(String(v == null ? '' : v).trim().replace(/[.,]\d{2}$/, '').replace(/[^\d]/g, '')) || 0;
  const plata = (n) => (n ? '$' + n.toLocaleString('es-CO') : 'sin precio');

  // ── Lo que se lee de Lucid ──
  class SinSesion extends Error {}
  async function lucid(ruta, cuerpo) {
    const token = localStorage.getItem('token');
    if (!token) throw new SinSesion('Inicia sesión en LucidSales en esta pestaña y vuelve a intentar.');
    const r = await pedir(location.origin + '/b' + ruta, {
      method: cuerpo ? 'POST' : 'GET',
      headers: { 'x-token': token, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      credentials: 'include',
    });
    if (r.status === 401 || r.status === 403) throw new SinSesion('Tu sesión de LucidSales se venció: recarga la página (o vuelve a entrar) y toca de nuevo «Importar a DealFlow».');
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.ok === false) throw new Error((j && j.msg) || `LucidSales respondió ${r.status}.`);
    return j;
  }

  // Solo lo que DealFlow usa (el resto del producto de Lucid no viaja).
  const CAMPOS = ['id', 'Nombre', 'Precio', 'sku', 'Descripcion', 'CaracteristicasTecnicas', 'ModoDeUso', 'ContenidoPaquete', 'Reglas', 'PreguntasFrecuentes',
    'imagenes', 'videos', 'Testimonios', 'bundle', 'variantes', 'mixedvariantes', 'MensajeInicial', 'initialMessages'];
  function paraDealFlow(d) {
    const o = {};
    for (const k of CAMPOS) if (d[k] !== undefined) o[k] = d[k];
    // Códigos de Effi/Dropi por variante: vienen dentro de los bundles de Lucid (se toma el de 1 unidad).
    const bv = lista(d.bundleVariantes);
    const uno = lista(d.bundle).find((b) => Math.round(Number(b.cant) || 0) === 1);
    const base = (uno && bv.find((b) => b.sku === uno.sku)) || bv[0];
    o.refsVariantes = lista(base && base.variantes)
      .map((v) => ({ items: lista(v.items).map(String), effi: v.idEffi ? String(v.idEffi) : '', dropi: v.idVarianteDropi ? String(v.idVarianteDropi) : '' }))
      .filter((v) => v.items.length && (v.effi || v.dropi));
    return o;
  }

  // ── Interfaz ──
  const estilo = document.createElement('style');
  estilo.textContent = `
    #dfi-btn{position:fixed;right:22px;bottom:86px;z-index:2147483646;display:flex;align-items:center;gap:8px;border:none;border-radius:999px;padding:12px 18px;
      font:700 14px/1 -apple-system,Segoe UI,Roboto,sans-serif;color:#fff;background:linear-gradient(135deg,#7c3aed,#10b981);box-shadow:0 10px 30px -8px rgba(124,58,237,.6);cursor:pointer}
    #dfi-btn img{width:20px;height:20px;border-radius:5px;background:#fff}
    #dfi-panel{position:fixed;right:22px;bottom:140px;z-index:2147483647;width:460px;max-width:calc(100vw - 44px);max-height:calc(100vh - 170px);display:flex;flex-direction:column;
      background:#111827;color:#fff;border-radius:14px;font:500 13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 18px 40px -12px rgba(0,0,0,.55);overflow:hidden}
    #dfi-panel .cab{padding:14px 16px 10px;border-bottom:1px solid #1f2937} #dfi-panel .cab b{font-size:15px}
    #dfi-panel .cuerpo{overflow:auto;padding:6px 8px;flex:1} #dfi-panel .pie{padding:10px 16px 14px;border-top:1px solid #1f2937;display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    #dfi-panel input[type=search]{width:100%;box-sizing:border-box;margin-top:8px;border:1px solid #374151;background:#0b1220;color:#fff;border-radius:8px;padding:7px 10px;font:13px inherit}
    #dfi-panel .fila{display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:8px;cursor:pointer} #dfi-panel .fila:hover{background:#1f2937}
    #dfi-panel .fila img,#dfi-panel .fila .sinfoto{width:38px;height:38px;border-radius:7px;object-fit:cover;background:#374151;flex:none}
    #dfi-panel .fila .txt{flex:1;min-width:0} #dfi-panel .fila .nom{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #dfi-panel .fila .sub{font-size:12px;opacity:.7} #dfi-panel .tag{font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;background:#374151;white-space:nowrap}
    #dfi-panel .tag.ya{background:#065f46} #dfi-panel .tag.err{background:#7f1d1d} #dfi-panel .tag.va{background:#5b21b6}
    #dfi-panel button{border:none;border-radius:8px;padding:8px 12px;font-weight:700;cursor:pointer;background:#374151;color:#fff}
    #dfi-panel button.pri{background:linear-gradient(135deg,#7c3aed,#10b981)} #dfi-panel button[disabled]{opacity:.5;cursor:default}
    #dfi-panel a{color:#6ee7b7;font-weight:800} #dfi-panel .err{color:#fca5a5} #dfi-panel .det{font-size:12px;opacity:.8;margin:2px 0 0 56px}
    #dfi-panel input[type=checkbox]{width:16px;height:16px;accent-color:#10b981;flex:none}`;
  document.documentElement.appendChild(estilo);

  function pintarBoton() {
    let b = document.getElementById('dfi-btn');
    const sesion = !!localStorage.getItem('token') && !/\/(login|registro|register)/i.test(location.pathname);
    if (!sesion) { if (b) b.remove(); return; }
    if (b) return;
    b = document.createElement('button');
    b.id = 'dfi-btn';
    b.innerHTML = `<img src="${api.runtime.getURL('icons/icon-32.png')}" alt=""> Importar a DealFlow`;
    b.addEventListener('click', () => { if (document.getElementById('dfi-panel')) cerrar(); else void abrir(); });
    document.body.appendChild(b);
  }
  setInterval(pintarBoton, 1500);
  pintarBoton();

  let ocupado = false;
  function cerrar() { if (ocupado) return; document.getElementById('dfi-panel')?.remove(); }
  function marco(cab, cuerpo, pie) {
    let p = document.getElementById('dfi-panel');
    if (!p) { p = document.createElement('div'); p.id = 'dfi-panel'; document.body.appendChild(p); }
    p.innerHTML = `<div class="cab">${cab}</div><div class="cuerpo">${cuerpo || ''}</div><div class="pie">${pie || ''}</div>`;
    return p;
  }
  const error = (t) => {
    const p = marco('<b>DealFlow · Importar productos</b>', `<div class="err" style="padding:10px 8px">⚠️ ${esc(t)}</div>`, '<button id="dfi-x">Cerrar</button>');
    p.querySelector('#dfi-x').onclick = cerrar;
  };

  // ── Paso 1: la lista para elegir ──
  async function abrir() {
    marco('<b>DealFlow · Importar productos</b>', '<div style="padding:10px 8px">Leyendo tus productos de LucidSales…</div>');
    let productos, df;
    try {
      [productos, df] = await Promise.all([lucid('/productos/getproductos', {}).then((j) => j.productos || []), enviar({ tipo: 'lucidImportados' })]);
    } catch (e) { return error(e.message || String(e)); }
    if (!df || df.error) return error((df && df.error) || 'No pudimos hablar con DealFlow.');
    if (!productos.length) return error('No encontramos productos en esta cuenta de LucidSales.');
    const nombres = new Set(df.nombres || []);
    const filas = productos.map((p) => {
      const ya = df.ids && df.ids[String(p.id)];
      const mismo = !ya && nombres.has(norm(p.Nombre));
      const img = lista(p.imagenes)[0];
      return { id: p.id, nombre: String(p.Nombre || '').trim() || `Producto ${p.id}`, precio: pesos(p.Precio), foto: (img && (img.image || img.url)) || (typeof img === 'string' ? img : ''), ya, mismo, marcado: !ya && !mismo };
    });
    pintarLista(filas, df.tienda);
  }

  function pintarLista(filas, tienda) {
    const n = () => filas.filter((f) => f.marcado).length;
    const p = marco(
      `<b>Elige qué productos traer</b><div style="opacity:.8;margin-top:2px">${filas.length} productos en LucidSales → tienda <b>${esc(tienda || 'DealFlow')}</b></div><input type="search" id="dfi-q" placeholder="Buscar producto…">`,
      filas.map((f, i) => `<label class="fila" data-i="${i}"><input type="checkbox" ${f.marcado ? 'checked' : ''}>${f.foto ? `<img src="${esc(f.foto)}" alt="" loading="lazy">` : '<span class="sinfoto"></span>'}
        <span class="txt"><div class="nom">${esc(f.nombre)}</div><div class="sub">#${esc(f.id)} · ${plata(f.precio)}</div></span>
        ${f.ya ? '<span class="tag ya">Ya importado</span>' : f.mismo ? '<span class="tag">Ya hay uno con ese nombre</span>' : ''}</label>`).join(''),
      '<button id="dfi-todos">Todos</button><button id="dfi-ninguno">Ninguno</button><span style="flex:1"></span><button id="dfi-x">Cerrar</button><button class="pri" id="dfi-ir"></button>',
    );
    const boton = p.querySelector('#dfi-ir');
    const contar = () => { boton.textContent = `Importar ${n()}`; boton.disabled = !n(); };
    contar();
    p.querySelectorAll('.fila').forEach((el) => {
      el.querySelector('input').addEventListener('change', (e) => { filas[Number(el.dataset.i)].marcado = e.target.checked; contar(); });
    });
    const visibles = () => [...p.querySelectorAll('.fila')].filter((el) => el.style.display !== 'none');
    const marcar = (v) => { visibles().forEach((el) => { el.querySelector('input').checked = v; filas[Number(el.dataset.i)].marcado = v; }); contar(); };
    p.querySelector('#dfi-todos').onclick = () => marcar(true);
    p.querySelector('#dfi-ninguno').onclick = () => marcar(false);
    p.querySelector('#dfi-q').addEventListener('input', (e) => {
      const q = norm(e.target.value);
      p.querySelectorAll('.fila').forEach((el) => { el.style.display = !q || norm(filas[Number(el.dataset.i)].nombre).includes(q) ? '' : 'none'; });
    });
    p.querySelector('#dfi-x').onclick = cerrar;
    boton.onclick = () => void importar(filas.filter((f) => f.marcado), tienda);
  }

  // ── Paso 2: importar los elegidos, uno por uno ──
  async function importar(elegidos, tienda) {
    ocupado = true;
    const estado = elegidos.map(() => ({ tag: '<span class="tag">En espera</span>', det: '' }));
    let servidor = '';
    const pintar = (titulo, pie) => marco(`<b>${titulo}</b><div style="opacity:.8;margin-top:2px">No cierres esta pestaña mientras termina.</div>`,
      elegidos.map((f, i) => `<div class="fila" style="cursor:default">${f.foto ? `<img src="${esc(f.foto)}" alt="">` : '<span class="sinfoto"></span>'}
        <span class="txt"><div class="nom">${esc(f.nombre)}</div></span>${estado[i].tag}</div>${estado[i].det ? `<div class="det">${estado[i].det}</div>` : ''}`).join(''), pie || '');
    let ok = 0;
    for (let i = 0; i < elegidos.length; i++) {
      const f = elegidos[i];
      estado[i].tag = '<span class="tag va">Importando…</span>';
      pintar(`Importando ${i + 1} de ${elegidos.length}…`);
      try {
        const d = (await lucid('/productos/getproducto/' + encodeURIComponent(f.id))).producto;
        if (!d) throw new Error('LucidSales no devolvió el producto.');
        const r = await enviar({ tipo: 'lucidProducto', producto: paraDealFlow(d) });
        if (!r || r.error) throw new Error((r && r.error) || 'DealFlow no respondió.');
        servidor = r.servidor || servidor;
        ok++;
        estado[i].tag = '<span class="tag ya">✓ Listo</span>';
        estado[i].det = esc((r.resumen || []).join(' · ')) + (r.avisos && r.avisos.length ? `<div class="err">${esc(r.avisos.join(' '))}</div>` : '')
          + (r.servidor ? ` · <a href="${esc(r.servidor)}/productos?producto=${encodeURIComponent(r.id)}" target="_blank" rel="noopener">Abrir ↗</a>` : '');
      } catch (e) {
        estado[i].tag = '<span class="tag err">No se pudo</span>';
        estado[i].det = `<span class="err">${esc(e.message || String(e))}</span>`;
        if (e instanceof SinSesion) { for (let k = i + 1; k < elegidos.length; k++) estado[k].tag = '<span class="tag">Sin importar</span>'; break; }
      }
    }
    ocupado = false;
    const p = pintar(`${ok} de ${elegidos.length} importado${elegidos.length === 1 ? '' : 's'} a ${esc(tienda || 'DealFlow')}`,
      `${servidor ? `<a href="${esc(servidor)}/productos" target="_blank" rel="noopener">Ver mis productos en DealFlow ↗</a>` : ''}<span style="flex:1"></span><button id="dfi-otra">Elegir más</button><button id="dfi-x">Cerrar</button>`);
    p.querySelector('.cab div').textContent = ok ? 'Revisa cada producto en DealFlow antes de venderlo (precio, combos y mensaje inicial).' : '';
    p.querySelector('#dfi-x').onclick = cerrar;
    p.querySelector('#dfi-otra').onclick = () => void abrir();
  }
})();
