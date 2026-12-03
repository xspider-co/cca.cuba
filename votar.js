/* Votación Creador del Año · CCA
   Sin cuentas: huella del dispositivo + comprobación en el servidor (/api/votar). */
const TURNSTILE_SITEKEY = ''; // opcional: clave PÚBLICA (site key) de Cloudflare Turnstile. Si la pones, pon también TURNSTILE_SECRET en Vercel.
const API = '/api/votar';

const $ = id => document.getElementById(id);
const paso = $('paso'), contador = $('contador');
let huella = null, token = '', tokenT = 0, cfToken = '', estadoKey = '';
const dormir = ms => new Promise(r => setTimeout(r, ms));

const el = (tag, props = {}, ...hijos) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) (k.startsWith('aria-') || k === 'role') ? n.setAttribute(k, v) : (n[k] = v);
  n.append(...hijos); return n;
};
const mostrar = (...nodos) => paso.replaceChildren(...nodos);
const mensaje = (txt, tipo) => el('p', { className: 'msg' + (tipo ? ' ' + tipo : ''), textContent: txt });
const aviso = (p, txt, err) => { p.textContent = txt; p.className = 'msg' + (err ? ' err' : ''); };
const cuando = iso => new Date(iso).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Havana' });

/* ---------- huella del dispositivo ---------- */
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const hex = v => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const CLAVE = 'cca_d';

// IndexedDB: tercer sitio donde guardar el identificador. Con límite de tiempo: si el navegador
// no responde (pasa en Safari y en modo privado) seguimos sin él en vez de quedarnos colgados.
const idb = (modo, valor) => Promise.race([idbRaw(modo, valor), dormir(1500).then(() => null)]);
function idbRaw(modo, valor) {
  return new Promise(res => {
    try {
      const r = indexedDB.open('cca', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('k');
      r.onerror = () => res(null);
      r.onsuccess = () => {
        try {
          const db = r.result, tx = db.transaction('k', modo === 'set' ? 'readwrite' : 'readonly'), st = tx.objectStore('k');
          if (modo === 'set') { st.put(valor, CLAVE); tx.oncomplete = () => { db.close(); res(valor); }; tx.onerror = () => res(null); }
          else { const g = st.get(CLAVE); g.onsuccess = () => { db.close(); res(g.result || null); }; g.onerror = () => res(null); }
        } catch { res(null); }
      };
    } catch { res(null); }
  });
}

async function idDispositivo() { // si borran uno de los tres sitios, se recupera de los otros
  let a = null;
  try { a = localStorage.getItem(CLAVE); } catch {}
  const b = (document.cookie.match(/(?:^|; )cca_d=([a-f0-9]{32})/) || [])[1] || null;
  const c = await idb('get');
  let id = [a, b, c].find(hex);
  if (!id) id = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(CLAVE, id); } catch {}
  document.cookie = 'cca_d=' + id + '; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
  await idb('set', id);
  return id;
}

function glInfo() {
  try {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!g) return ['sin-gl', 'sin-gl', 0];
    const x = g.getExtension('WEBGL_debug_renderer_info');
    return [x ? g.getParameter(x.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR), x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER), g.getParameter(g.MAX_TEXTURE_SIZE)];
  } catch { return ['err', 'err', 0]; }
}

function lienzo() {
  try {
    const c = document.createElement('canvas'); c.width = 220; c.height = 40;
    const x = c.getContext('2d');
    x.textBaseline = 'top'; x.font = "16px 'Arial'";
    x.fillStyle = '#f60'; x.fillRect(10, 5, 80, 20);
    x.fillStyle = '#069'; x.fillText('CCA Awards ñáé 2026', 4, 12);
    x.fillStyle = 'rgba(102,204,0,.6)'; x.fillText('CCA Awards ñáé 2026', 6, 14);
    return c.toDataURL();
  } catch { return 'sin-canvas'; }
}

async function calcularHuella() {
  if (!(window.crypto && crypto.subtle)) throw new Error('sin-crypto');
  const id = await idDispositivo();
  const n = navigator, s = screen, g = glInfo(), ua = n.userAgent;
  const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || '';
  const so = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : /Windows/.test(ua) ? 'win' : /Mac/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : 'otro';
  const mm = q => { try { return matchMedia(q).matches ? 1 : 0; } catch { return 0; } };
  // hw: rasgos del TELÉFONO que no cambian de un navegador a otro
  const hw = [so, Math.max(s.width, s.height), Math.min(s.width, s.height), +(window.devicePixelRatio || 1).toFixed(2), n.hardwareConcurrency || 0, s.colorDepth || 0, tz, (n.language || '').split('-')[0], mm('(color-gamut: p3)'), mm('(dynamic-range: high)'), g[1]];
  // fp: huella completa del NAVEGADOR
  const full = [hw, ua, (n.languages || []).join(','), n.platform || '', new Date().getTimezoneOffset(), n.maxTouchPoints || 0, g, lienzo()];
  return { dev: await sha('dev|' + id), hw: await sha('hw|' + JSON.stringify(hw)), fp: await sha('fp|' + JSON.stringify(full)) };
}

/* ---------- comunicación con el servidor ---------- */
async function pedirEstado() {
  const r = await fetch(API, { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) throw new Error('estado ' + r.status);
  return r.json();
}
async function enviar(cuerpo) {
  const r = await fetch(API, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...huella, ...cuerpo }) });
  if (!r.ok) throw new Error('post ' + r.status);
  return r.json();
}

async function ciclo() {
  let st;
  try { st = await pedirEstado(); }
  catch { if (!estadoKey) mostrar(mensaje('No pudimos cargar la votación. Revisa tu conexión y recarga la página.', 'err')); return; }
  contador.textContent = 'Votos recibidos: ' + st.total;
  if (st.fase !== 'abierta') return pintar(st.fase, st);
  if (estadoKey === 'votar' || estadoKey === 'votado') return; // ya sabemos qué mostrar
  let fase;
  try {
    if (!huella) huella = await calcularHuella();
    const c = await enviar({ accion: 'consultar' });
    token = c.token; tokenT = Date.now();
    fase = c.voted ? 'votado' : 'votar';
  } catch (e) {
    console.error(e);
    mostrar(mensaje(String(e && e.message) === 'sin-crypto'
      ? 'Tu navegador no permite verificar el dispositivo. Abre esta página en Chrome o Safari.'
      : 'No pudimos verificar tu dispositivo. Recarga la página e inténtalo de nuevo.', 'err'));
    return;
  }
  pintar(fase, st);
}

function pintar(fase, st) {
  if (fase === estadoKey) return;
  estadoKey = fase;
  if (fase === 'cerrada') mostrar(mensaje('La votación está cerrada. El resultado se revelará en la gala.'));
  else if (fase === 'pronto') mostrar(mensaje('La votación abre el ' + cuando(st.opens_at) + ' (hora de La Habana).'));
  else if (fase === 'votado') gracias(true);
  else if (fase === 'votar') {
    try { elegir(st.nominados); }
    catch (e) { console.error(e); mostrar(mensaje('No pudimos mostrar los nominados. Recarga la página.', 'err')); }
  }
}

/* ---------- Turnstile (opcional, invisible casi siempre) ---------- */
function activarTurnstile() {
  if (!TURNSTILE_SITEKEY) return;
  const dibujar = () => window.turnstile.render('#ts', {
    sitekey: TURNSTILE_SITEKEY, theme: 'dark', appearance: 'interaction-only',
    callback: t => { cfToken = t; }, 'expired-callback': () => { cfToken = ''; }, 'error-callback': () => { cfToken = ''; }
  });
  if (window.turnstile) return dibujar();
  document.head.append(el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, onload: dibujar }));
}

/* ---------- elegir y votar ---------- */
async function enviarVoto(id, trampa, intento = 0) {
  const espera = 3300 - (Date.now() - tokenT); // el servidor rechaza votos "demasiado rápidos"
  if (espera > 0) await dormir(espera);
  for (let i = 0; TURNSTILE_SITEKEY && !cfToken && i < 40; i++) await dormir(250);
  let r;
  try { r = (await enviar({ accion: 'votar', nominado: id, token, web: trampa, cf: cfToken })).r; }
  catch { return 'error'; }
  if (TURNSTILE_SITEKEY && window.turnstile) { try { window.turnstile.reset(); } catch {} cfToken = ''; }
  if (['too_fast', 'token_expired', 'token_invalid'].includes(r) && intento < 2) {
    try {
      const c = await enviar({ accion: 'consultar' });
      if (c.voted) return 'already_voted';
      token = c.token; tokenT = Date.now();
    } catch { return 'error'; }
    return enviarVoto(id, trampa, intento + 1);
  }
  return r;
}

function elegir(lista) {
  if (!lista || !lista.length) return mostrar(mensaje('No pudimos cargar los nominados. Recarga la página.', 'err'));
  const data = [...lista];
  for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; } // orden distinto en cada visita
  let sel = null;
  const nota = mensaje('No podrás cambiar tu voto después de confirmarlo.');
  const btn = el('button', { className: 'btn', textContent: 'Elige a un creador', disabled: true });
  const grupo = el('div', { className: 'nominados', role: 'radiogroup', 'aria-label': 'Nominados a Creador del Año' });
  const trampa = el('input', { type: 'text', name: 'sitio_web', tabIndex: -1, autocomplete: 'off', 'aria-hidden': 'true' }); // campo trampa para robots
  trampa.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0';
  const ts = el('div', { id: 'ts' }); ts.style.cssText = 'display:flex;justify-content:center;margin-bottom:14px';
  data.forEach(n => {
    const foto = el('span', { className: 'foto' }, n.photo_url ? el('img', { src: n.photo_url, alt: '', loading: 'lazy' }) : n.name.charAt(0));
    const b = el('button', { className: 'nom', type: 'button', role: 'radio', 'aria-checked': 'false' }, foto, el('b', { textContent: n.name }), el('small', { textContent: n.bio || '' }));
    b.onclick = () => {
      sel = n; grupo.querySelectorAll('.nom').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      btn.disabled = false; btn.textContent = 'Votar por ' + n.name;
    };
    grupo.append(b);
  });
  btn.onclick = async () => {
    if (!sel) return;
    btn.disabled = true; btn.textContent = 'Registrando…';
    const r = await enviarVoto(sel.id, trampa.value);
    if (r === 'ok') { estadoKey = 'votado'; return gracias(false); }
    if (r === 'already_voted') { estadoKey = 'votado'; return gracias(true); }
    const txt = {
      closed: 'La votación ya cerró.', not_open: 'La votación aún no está abierta.',
      invalid_nominee: 'Ese nominado no está disponible. Recarga la página.',
      rate_limited: 'Hay demasiados intentos desde tu conexión. Espera un minuto e inténtalo de nuevo.',
      ip_limit: 'Se alcanzó el máximo de votos desde esta conexión. Si crees que es un error, escríbenos.',
      captcha: 'No pudimos verificar tu dispositivo. Recarga la página e inténtalo de nuevo.'
    };
    aviso(nota, txt[r] || 'No pudimos registrar tu voto. Inténtalo de nuevo.', true);
    btn.disabled = false; btn.textContent = 'Votar por ' + sel.name;
    if (r === 'closed' || r === 'not_open') { estadoKey = ''; ciclo(); }
  };
  mostrar(grupo, trampa, nota, ts, btn);
  activarTurnstile();
}

function gracias(repetido) {
  mostrar(el('p', { className: 'gracias', textContent: repetido ? 'Ya registramos tu voto.' : 'Tu voto fue registrado.' }), mensaje('El resultado se revelará en la gala.'));
  setTimeout(ciclo, 1500); // actualiza el contador
}

ciclo(); setInterval(ciclo, 30000);
