'use strict';
/*
 * Función de Vercel: /api/votar
 *   GET  -> estado público de la votación (en caché 5 s) y nominados si está abierta.
 *   POST -> { accion: 'consultar' | 'votar', ... } comprobación y registro del voto.
 *
 * Variables de entorno (Vercel > Settings > Environment Variables):
 *   SUPABASE_URL          https://xxxx.supabase.co
 *   SUPABASE_SECRET_KEY   clave secret (sb_secret_...) o service_role. SOLO aquí, nunca en GitHub.
 *   SECRETO_HASH          texto aleatorio largo (40+ caracteres). No lo cambies durante la votación.
 *   HOSTS_PERMITIDOS      opcional, dominios separados por coma. Por defecto: ccawards.vercel.app
 *   TURNSTILE_SECRET      opcional, clave secret de Cloudflare Turnstile
 */
const crypto = require('crypto');

const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SECRET_KEY || '';
const SALT = process.env.SECRETO_HASH || '';
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || '0x4AAAAAAGen-08KIzXAQbPYWD_lILUI6dw';
const HOSTS = (process.env.HOSTS_PERMITIDOS || 'ccawards.vercel.app').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const MIN_MS = 3000;              // un voto antes de 3 s desde que cargó la página se considera robot
const MAX_MS = 6 * 3600 * 1000;   // el permiso para votar caduca a las 6 h
const HEX64 = /^[a-f0-9]{64}$/;
const COOKIE = 'cca_id';

const hmac = (etiqueta, valor) => crypto.createHmac('sha256', SALT).update(etiqueta + '|' + valor).digest('hex');

function responder(res, codigo, obj, cache) {
  res.statusCode = codigo;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.end(JSON.stringify(obj));
}

async function rpc(fn, args) {
  const cab = { 'Content-Type': 'application/json', apikey: SB_KEY };
  if (SB_KEY.startsWith('eyJ')) cab.Authorization = 'Bearer ' + SB_KEY; // claves antiguas (JWT)
  const r = await fetch(SB_URL + '/rest/v1/rpc/' + fn, {
    method: 'POST', headers: cab, body: JSON.stringify(args || {}), signal: AbortSignal.timeout(8000)
  });
  if (!r.ok) throw new Error('rpc ' + fn + ' ' + r.status);
  return r.json();
}

// ---------- IP ----------
function ipCruda(req) {
  const h = req.headers;
  const v = h['x-vercel-forwarded-for'] || h['x-real-ip'] || (h['x-forwarded-for'] || '').split(',')[0] || (req.socket && req.socket.remoteAddress) || '';
  return String(v).trim().replace(/^::ffff:/, '');
}
function normalizarIp(ip) {
  if (!ip.includes(':')) return ip;                 // IPv4 tal cual
  const [a, b] = ip.split('::');                    // IPv6: nos quedamos con el prefijo /64
  const izq = a ? a.split(':') : [], der = b ? b.split(':') : [];
  const todo = ip.includes('::') ? [...izq, ...Array(Math.max(0, 8 - izq.length - der.length)).fill('0'), ...der] : izq;
  return todo.slice(0, 4).map(x => x.padStart(4, '0')).join(':') + '::/64';
}

// ---------- origen, cookies ----------
function origenOk(req) {
  const sfs = req.headers['sec-fetch-site'];
  if (sfs && sfs !== 'same-origin') return false;
  const o = req.headers.origin || req.headers.referer || '';
  try { return HOSTS.includes(new URL(o).host.toLowerCase()); } catch { return false; }
}
function leerCookies(cab) {
  const o = {};
  String(cab || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
  return o;
}

// ---------- token de formulario (firmado, ligado a la conexión) ----------
function crearToken(ipHash) {
  const ts = String(Date.now());
  return ts + '.' + hmac('tok', ts + '|' + ipHash);
}
function verificarToken(tok, ipHash) {
  if (typeof tok !== 'string' || tok.length > 100) return 'token_invalid';
  const [ts, mac] = tok.split('.');
  if (!/^\d{13}$/.test(ts || '') || !mac) return 'token_invalid';
  const esperado = hmac('tok', ts + '|' + ipHash);
  if (mac.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(esperado))) return 'token_invalid';
  const edad = Date.now() - Number(ts);
  if (edad < MIN_MS) return 'too_fast';
  if (edad > MAX_MS) return 'token_expired';
  return 'ok';
}

async function turnstileOk(tok, ip) {
  if (typeof tok !== 'string' || !tok || tok.length > 2048) return false;
  const cuerpo = new URLSearchParams({ secret: TURNSTILE_SECRET, response: tok });
  if (ip) cuerpo.set('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: cuerpo, signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  return j.success === true;
}

// ---------- GET: estado ----------
async function estado(req, res) {
  const st = await rpc('estado');
  if (!st) return responder(res, 500, { error: 'sin_eleccion' });
  const ahora = Date.parse(st.now), abre = Date.parse(st.opens_at), cierra = Date.parse(st.closes_at);
  const fase = (!st.enabled || ahora >= cierra) ? 'cerrada' : ahora < abre ? 'pronto' : 'abierta';
  const out = { fase, total: st.total, opens_at: st.opens_at };
  if (fase === 'abierta') out.nominados = await rpc('nominados');
  return responder(res, 200, out, 'public, s-maxage=5, stale-while-revalidate=10');
}

// ---------- POST: consultar / votar ----------
async function publicar(req, res) {
  if (!origenOk(req)) return responder(res, 403, { error: 'origen' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return responder(res, 415, { error: 'tipo' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (JSON.stringify(b).length > 2000) return responder(res, 413, { error: 'grande' });
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  if (!ua) return responder(res, 400, { error: 'ua' });
  if ([b.dev, b.fp, b.hw].some(v => typeof v !== 'string' || !HEX64.test(v))) return responder(res, 400, { error: 'huella' });

  const ipRaw = ipCruda(req);
  if (!ipRaw) return responder(res, 400, { error: 'ip' });
  const ip = hmac('ip', normalizarIp(ipRaw));

  // cookie puesta por el servidor (HttpOnly): otra señal que sobrevive a "borrar caché"
  let ck = leerCookies(req.headers.cookie)[COOKIE];
  if (!/^[a-f0-9]{32}$/.test(ck || '')) {
    ck = crypto.randomBytes(16).toString('hex');
    res.setHeader('Set-Cookie', COOKIE + '=' + ck + '; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax');
  }
  const h = { p_dev: hmac('dev', b.dev), p_ck: hmac('ck', ck), p_fp: hmac('fp', b.fp), p_hw: hmac('hw', b.hw), p_ip: ip };

  if (b.accion === 'consultar') {
    const yaVoto = await rpc('consultar_voto', h);
    return responder(res, 200, { voted: yaVoto === true, token: crearToken(ip) });
  }

  if (b.accion === 'votar') {
    if (b.web) return responder(res, 200, { r: 'ok' }); // campo trampa relleno = robot: fingimos éxito y no guardamos nada
    if (!Number.isInteger(b.nominado) || b.nominado < 1 || b.nominado > 1000000) return responder(res, 400, { error: 'nominado' });
    const t = verificarToken(b.token, ip);
    if (t !== 'ok') return responder(res, 200, { r: t });
    if (TURNSTILE_SECRET && !(await turnstileOk(b.cf, ipRaw))) return responder(res, 200, { r: 'captcha' });
    const r = await rpc('registrar_voto', { p_nominee: b.nominado, ...h, p_ua: ua });
    return responder(res, 200, { r: typeof r === 'string' ? r : 'error' });
  }
  return responder(res, 400, { error: 'accion' });
}

module.exports = async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  try {
    if (!SB_URL || !SB_KEY || !SALT) { console.error('Faltan variables de entorno'); return responder(res, 500, { error: 'config' }); }
    if (req.method === 'GET') return await estado(req, res);
    if (req.method === 'POST') return await publicar(req, res);
    res.setHeader('Allow', 'GET, POST');
    return responder(res, 405, { error: 'metodo' });
  } catch (e) {
    console.error(e && e.message);
    return responder(res, 502, { error: 'servidor' });
  }
};
