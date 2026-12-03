/* Votación Creador del Año · CCA */
const SUPABASE_URL = 'https://gysooqetrcerfaqdvjkh.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_77bxdUBtbDizdwpLapIGfA_MlQkG_Jr'; // clave pública (sb_publishable_... o la anon). NUNCA la secret ni la service_role.
const USAR_CORREO = false;     // código por correo como alternativa a Google (plan gratis de Brevo: 300 al día)
const TURNSTILE_SITEKEY = '0x4AAAAAAGdeoKR-lA-33PqD'; // opcional: clave pública de Cloudflare Turnstile

// Mientras no pegues la URL y la clave, la página funciona en modo demostración (no guarda votos).
const DEMO = SUPABASE_URL.startsWith('PEGA') || SUPABASE_ANON_KEY.startsWith('PEGA');
const enApp = /Instagram|FBAN|FBAV|FB_IAB|TikTok|Snapchat/i.test(navigator.userAgent); // Google no permite entrar aquí

const $ = id => document.getElementById(id);
const paso = $('paso'), contador = $('contador');
let sb, estadoKey = '', captcha = '';

const el = (tag, props = {}, ...hijos) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) (k.startsWith('aria-') || k === 'role') ? n.setAttribute(k, v) : (n[k] = v);
  n.append(...hijos); return n;
};
const mostrar = (...nodos) => paso.replaceChildren(...nodos);
const mensaje = (txt, tipo) => el('p', { className: 'msg' + (tipo ? ' ' + tipo : ''), textContent: txt });
const aviso = (p, txt, err) => { p.textContent = txt; p.className = 'msg' + (err ? ' err' : ''); };
const demoAviso = () => paso.prepend(mensaje('Demostración: esta acción aún no está conectada.', 'err'));
const cuando = iso => new Date(iso).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Havana' });
const salir = () => { const b = el('button', { className: 'link', textContent: 'Cerrar sesión' }); b.onclick = async () => { if (!DEMO) await sb.auth.signOut(); estadoKey = ''; ciclo(); }; return b; };

async function ciclo() {
  if (DEMO) return pintar(location.hash.slice(1) || 'votar', { total: 128, opens_at: '2026-12-03T14:00:00Z' });
  const { data: st, error } = await sb.rpc('estado');
  if (error || !st) { if (!estadoKey) mostrar(mensaje('No pudimos cargar la votación. Revisa tu conexión y recarga la página.', 'err')); return; }
  contador.textContent = 'Votos recibidos: ' + st.total;
  const ahora = new Date(st.now), abre = new Date(st.opens_at), cierra = new Date(st.closes_at);
  const { data: { session } } = await sb.auth.getSession();
  pintar(!st.enabled || ahora >= cierra ? 'cerrada' : ahora < abre ? 'pronto' : st.voted ? 'votado' : session ? 'votar' : 'entrar', st);
}

function pintar(fase, st) {
  if (DEMO) contador.textContent = 'Votos recibidos: ' + st.total;
  if (fase === estadoKey) return;
  estadoKey = fase;
  if (fase === 'cerrada') mostrar(mensaje('La votación está cerrada. El resultado se revelará en la gala.'));
  else if (fase === 'pronto') mostrar(mensaje('La votación abre el ' + cuando(st.opens_at) + ' (hora de La Habana).'));
  else if (fase === 'votado') gracias(false);
  else if (fase === 'votar') elegir();
  else entrar();
}

function entrar() {
  const h = [mensaje('Para votar, entra con tu cuenta de Google' + (USAR_CORREO ? ' o con un código por correo' : '') + '. Así reducimos los votos duplicados.')];
  if (enApp) {
    h.push(mensaje('Estás dentro de otra aplicación y Google no permite entrar desde aquí. Abre esta página en tu navegador (menú de tres puntos, Abrir en el navegador) o copia el enlace.', 'nota'));
    const c = el('button', { className: 'btn', textContent: 'Copiar enlace' });
    c.onclick = async () => { try { await navigator.clipboard.writeText(location.href.split('#')[0]); c.textContent = 'Enlace copiado'; } catch { c.textContent = 'Copia el enlace de la barra'; } };
    h.push(c);
  } else {
    const g = el('button', { className: 'btn claro', textContent: 'Continuar con Google' });
    g.onclick = async () => {
      if (DEMO) return demoAviso();
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
      if (error) mostrar(mensaje('No pudimos abrir Google. Inténtalo de nuevo' + (USAR_CORREO ? ' o usa el código por correo.' : '.'), 'err'));
    };
    h.push(g);
  }
  if (USAR_CORREO) { const l = el('button', { className: 'link', textContent: enApp ? 'Entrar con un código por correo' : 'Prefiero usar mi correo' }); l.onclick = pedirCorreo; h.push(l); }
  mostrar(...h);
}

function activarTurnstile() {
  if (!TURNSTILE_SITEKEY) return;
  const dibujar = () => window.turnstile.render('#ts', { sitekey: TURNSTILE_SITEKEY, theme: 'dark', callback: t => { captcha = t; }, 'expired-callback': () => { captcha = ''; } });
  if (window.turnstile) return dibujar();
  document.head.append(el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true, onload: dibujar }));
}

function pedirCorreo() {
  const info = mensaje('Escribe tu correo y te enviaremos un código de verificación.');
  const campo = el('input', { className: 'campo', type: 'email', placeholder: 'tu@correo.com', autocomplete: 'email', 'aria-label': 'Tu correo' });
  const ts = el('div', { id: 'ts' }); ts.style.cssText = 'display:flex;justify-content:center;margin-bottom:14px';
  const btn = el('button', { className: 'btn', textContent: 'Enviar código' });
  const atras = el('button', { className: 'link', textContent: 'Volver' }); atras.onclick = entrar;
  btn.onclick = async () => {
    if (DEMO) return demoAviso();
    const correo = campo.value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(correo)) return aviso(info, 'Escribe un correo válido.', true);
    if (TURNSTILE_SITEKEY && !captcha) return aviso(info, 'Completa la verificación de seguridad.', true);
    btn.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email: correo, options: { shouldCreateUser: true, captchaToken: captcha || undefined } });
    if (window.turnstile) { window.turnstile.reset(); captcha = ''; }
    btn.disabled = false;
    if (error) return aviso(info, error.status === 429 ? 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.' : 'No pudimos enviar el código. Revisa el correo e inténtalo de nuevo.', true);
    pedirCodigo(correo);
  };
  mostrar(info, campo, ts, btn, atras); activarTurnstile();
}

function pedirCodigo(correo) {
  const info = mensaje('Enviamos un código a ' + correo + '. Escríbelo aquí. Si no llega, revisa la carpeta de spam.');
  const campo = el('input', { className: 'campo', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 10, placeholder: 'Código', 'aria-label': 'Código de verificación' });
  const btn = el('button', { className: 'btn', textContent: 'Verificar' });
  const otro = el('button', { className: 'link', textContent: 'Usar otro correo' }); otro.onclick = pedirCorreo;
  btn.onclick = async () => {
    const token = campo.value.replace(/\s/g, ''); if (!token) return;
    btn.disabled = true;
    const { error } = await sb.auth.verifyOtp({ email: correo, token, type: 'email' });
    btn.disabled = false;
    if (error) return aviso(info, 'El código no es válido o venció. Inténtalo de nuevo o pide uno nuevo.', true);
    estadoKey = ''; ciclo();
  };
  mostrar(info, campo, btn, otro);
}

async function elegir() {
  let data;
  if (DEMO) data = [1, 2, 3, 4, 5].map(i => ({ id: i, name: 'Nominado ' + i, bio: 'Descripción breve', photo_url: null }));
  else {
    const r = await sb.from('nominees').select('id,name,bio,photo_url').order('position');
    if (r.error || !r.data || !r.data.length) return mostrar(mensaje('No pudimos cargar los nominados. Recarga la página.', 'err'));
    data = r.data;
  }
  for (let i = data.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [data[i], data[j]] = [data[j], data[i]]; } // orden distinto en cada visita
  let sel = null;
  const nota = mensaje('No podrás cambiar tu voto después de confirmarlo.');
  const btn = el('button', { className: 'btn', textContent: 'Elige a un creador', disabled: true });
  const grupo = el('div', { className: 'nominados', role: 'radiogroup', 'aria-label': 'Nominados a Creador del Año' });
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
    if (DEMO) { estadoKey = 'votado'; return gracias(false); }
    btn.disabled = true; btn.textContent = 'Registrando…';
    const { data: r, error } = await sb.rpc('cast_vote', { p_nominee: sel.id });
    if (!error && (r === 'ok' || r === 'already_voted')) { estadoKey = 'votado'; return gracias(r === 'already_voted'); }
    const txt = { closed: 'La votación ya cerró.', not_open: 'La votación aún no está abierta.', invalid_nominee: 'Ese nominado no está disponible. Recarga la página.', not_verified: 'Verifica tu correo para votar.', not_authenticated: 'Tu sesión venció. Entra de nuevo.' };
    aviso(nota, txt[r] || 'No pudimos registrar tu voto. Inténtalo de nuevo.', true);
    btn.disabled = false; btn.textContent = 'Votar por ' + sel.name;
    if (r === 'closed' || r === 'not_open' || r === 'not_authenticated') { estadoKey = ''; ciclo(); }
  };
  mostrar(grupo, nota, btn, salir());
}

function gracias(repetido) {
  mostrar(el('p', { className: 'gracias', textContent: repetido ? 'Ya registramos tu voto.' : 'Tu voto fue registrado.' }), mensaje('El resultado se revelará en la gala.'), salir());
  if (!DEMO) setTimeout(ciclo, 1500);
}

if (DEMO) {
  $('paso').before(el('p', { className: 'demo-banner', textContent: 'Vista de demostración: los votos no se guardan. Se desactiva al conectar Supabase.' }));
  addEventListener('hashchange', () => { estadoKey = ''; ciclo(); });
  ciclo();
} else {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  ciclo(); setInterval(ciclo, 20000);
}
