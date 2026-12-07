import { DEFAULTS, DEFAULT_VOICES, LANGS, loadSettings, voiceFor, themGender } from './lib/settings.js';
import { fetchCatalog, voicesFor } from './lib/voices.js';
import { BRAND } from './lib/brand.js';

const $ = (id) => document.getElementById(id);
let s;

const GENDERS = { hombre: 'Hombre', mujer: 'Mujer', otro: 'Otro' };

async function save(patch) {
  Object.assign(s, patch);
  await chrome.storage.local.set(patch);
  refreshNotes();
  if (['myLang', 'theirLang', 'myGender', 'voiceMode', 'mixedStrategy', 'participants'].some((k) => k in patch)) renderVoicePickers();
  if ('apiKey' in patch && patch.apiKey.length > 30 && !catalog.length) loadVoices();
}

function msg(text, isErr = false) {
  $('msg').textContent = text;
  $('msg').className = 'msg' + (isErr ? ' err' : '');
}

// ---------- participantes ----------
function renderParticipants() {
  const box = $('participants');
  box.innerHTML = '';
  s.participants.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'p-row';
    const name = document.createElement('input');
    name.placeholder = `Nombre ${i + 1} (opcional)`;
    name.value = p.name || '';
    name.oninput = () => { s.participants[i].name = name.value; save({ participants: s.participants }); };
    const g = document.createElement('select');
    for (const [v, t] of Object.entries(GENDERS)) g.add(new Option(t, v, false, v === p.gender));
    g.onchange = () => { s.participants[i].gender = g.value; save({ participants: s.participants }); };
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = 'Quitar';
    del.disabled = s.participants.length === 1;
    del.onclick = () => { s.participants.splice(i, 1); save({ participants: s.participants }); renderParticipants(); };
    row.append(name, g, del);
    box.append(row);
  });
}

function refreshNotes() {
  const genders = new Set(s.participants.map((p) => p.gender));
  const mixed = genders.size > 1;
  $('mixedBox').style.display = s.voiceMode === 'genero' && mixed ? '' : 'none';
  let note = '';
  if (s.voiceMode === 'genero' && mixed) {
    note = s.mixedStrategy === 'replica'
      ? 'Géneros mezclados: se usará la réplica de voz para que cada persona suene con su propia voz.'
      : 'Géneros mezclados: todos se oirán con la voz unisex.';
  } else if (s.participants.length > 1 && s.voiceMode === 'replica') {
    note = 'Cada participante se oirá en tu idioma con una voz parecida a la suya.';
  }
  $('mixedNote').textContent = note;
  $('duckVal').textContent = `${s.duckLevel}%`;
  $('myOrigVal').textContent = `${s.myOriginalLevel}%`;
}

// ---------- bind de controles ----------
function bindSelect(id) {
  const el = $(id);
  for (const [v, t] of Object.entries(LANGS)) el.add(new Option(t, v));
  el.value = s[id];
  el.onchange = () => save({ [id]: el.value });
}
function bindRadio(name) {
  document.querySelectorAll(`input[name=${name}]`).forEach((r) => {
    r.checked = r.value === s[name];
    r.onchange = () => r.checked && save({ [name]: r.value });
  });
}
function bindInput(id, num = false) {
  const el = $(id);
  if (el.type === 'checkbox') {
    el.checked = !!s[id];
    el.onchange = () => save({ [id]: el.checked });
  } else {
    el.value = s[id];
    el.oninput = () => save({ [id]: num ? Number(el.value) : el.value.trim() });
  }
}

// ---------- voces ----------
let catalog = [];
let audio = null;
const GENDER_WORD = { hombre: 'hombre', mujer: 'mujer', otro: 'unisex' };

function voiceSelect(lang, gender, title) {
  const wrap = document.createElement('div');
  wrap.className = 'vp';
  const lab = document.createElement('label');
  lab.textContent = title;
  const row = document.createElement('div');
  row.className = 'vp-row';
  const sel = document.createElement('select');
  const play = document.createElement('button');
  play.className = 'vp-play';
  play.textContent = '▶';
  play.title = 'Escuchar';
  const desc = document.createElement('div');
  desc.className = 'vp-desc';

  const current = voiceFor(s, lang, gender);
  const list = voicesFor(catalog, lang, gender);
  if (!list.some((v) => v.id === current)) {
    const fallback = catalog.find((v) => v.id === current);
    sel.add(new Option(fallback ? fallback.label : `${current} (genérica)`, current));
  }
  for (const v of list) sel.add(new Option(v.label, v.id));
  sel.value = current;

  const sync = () => {
    const v = catalog.find((x) => x.id === sel.value);
    desc.textContent = v?.description || (catalog.length ? '' : 'Pon tu API key para ver la biblioteca de voces.');
    play.disabled = !v?.sample;
  };
  sel.onchange = () => {
    s.voicesByLang[lang] = { ...(s.voicesByLang[lang] || {}), [gender]: sel.value };
    save({ voicesByLang: s.voicesByLang });
    sync();
  };
  play.onclick = () => {
    const v = catalog.find((x) => x.id === sel.value);
    if (!v?.sample) return;
    audio?.pause();
    audio = new Audio(v.sample);
    audio.play().catch(() => {});
  };
  sync();
  row.append(sel, play);
  lab.append(row);
  wrap.append(lab, desc);
  return wrap;
}

function renderVoicePickers() {
  const box = $('voicePickers');
  box.innerHTML = '';
  if (s.voiceMode !== 'genero') return;
  const mine = LANGS[s.myLang] || s.myLang;
  const theirs = LANGS[s.theirLang] || s.theirLang;
  const tg = themGender(s);
  if (tg) box.append(voiceSelect(s.myLang, tg, `Les oyes en ${mine.toLowerCase()} con la voz (${GENDER_WORD[tg]}):`));
  box.append(voiceSelect(s.theirLang, s.myGender, `Te oyen en ${theirs.toLowerCase()} con la voz (${GENDER_WORD[s.myGender]}):`));
}

async function loadVoices(force = false) {
  const cached = (await chrome.storage.local.get('voiceCatalog')).voiceCatalog;
  if (cached?.voices?.length && !force) {
    catalog = cached.voices;
    s.catalog = catalog;
    $('voicesRaw').textContent = JSON.stringify(cached.rawSample, null, 1);
    $('voicesMsg').textContent = `${catalog.length} voces en la biblioteca.`;
    return renderVoicePickers();
  }
  if (!s.apiKey) { $('voicesMsg').textContent = 'Pon tu API key en Ajustes para ver la biblioteca de voces.'; return renderVoicePickers(); }
  $('voicesMsg').textContent = 'Cargando biblioteca de voces…';
  try {
    const { voices, rawSample } = await fetchCatalog(s.apiKey);
    catalog = voices;
    s.catalog = catalog;
    await chrome.storage.local.set({ voiceCatalog: { voices, rawSample, t: Date.now() } });
    $('voicesRaw').textContent = JSON.stringify(rawSample, null, 1);
    $('voicesMsg').textContent = `${voices.length} voces en la biblioteca.`;
  } catch (e) {
    $('voicesMsg').textContent = `No se pudo cargar la biblioteca: ${e.message}`;
  }
  renderVoicePickers();
}

// ---------- activar / desactivar ----------
async function getState() {
  const { state } = await chrome.storage.session.get('state');
  return state || { active: false };
}

async function paintToggle() {
  const st = await getState();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const btn = $('toggle');
  if (st.active) {
    btn.textContent = st.tabId === tab?.id ? 'Desactivar traducción' : 'Desactivar (activa en otra pestaña)';
    btn.classList.add('on');
  } else {
    btn.textContent = 'Activar en esta pestaña';
    btn.classList.remove('on');
  }
}

const CALL_SITES = [/^https:\/\/meet\.google\.com\//, /^https:\/\/[^/]*\.zoom\.us\//, /^https:\/\/teams\.(microsoft|live)\.com\//,
  /^https:\/\/[^/]*\.whereby\.com\//, /^https:\/\/meet\.jit\.si\//, /^https:\/\/app\.slack\.com\//, /^https:\/\/discord\.com\//];
const isCallSite = (url = '') => CALL_SITES.some((r) => r.test(url));
let pendingTab = null;
let forceIncomingOnly = false;

async function toggle() {
  const btn = $('toggle');
  btn.disabled = true;
  try {
    const st = await getState();
    if (st.active) {
      await chrome.runtime.sendMessage({ target: 'background', cmd: 'stop' });
      msg('Traducción desactivada.');
    } else {
      if (!s.apiKey) {
        document.querySelector('details').open = true;
        $('apiKey').focus();
        throw new Error('Primero pon tu API key de Gemini en Ajustes (abajo tienes el enlace para crearla).');
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      $('reloadBox').hidden = true;
      // En las webs de videollamada, comprobamos que la reunión usa nuestro micrófono virtual.
      if (!forceIncomingOnly && isCallSite(tab.url)) {
        const pr = await chrome.runtime.sendMessage({ target: 'background', cmd: 'probe', tabId: tab.id });
        if (!pr?.main) {
          pendingTab = tab.id;
          $('reloadBox').hidden = false;
          msg('');
          return;
        }
      }
      forceIncomingOnly = false;
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      const res = await chrome.runtime.sendMessage({ target: 'background', cmd: 'start', tabId: tab.id, streamId });
      if (!res?.ok) throw new Error(res?.error || 'Error desconocido');
      if (!res.micOk) {
        msg('Traduciendo solo lo que oyes. Tu voz NO se traduce: te oyen en tu idioma. Para traducirla, recarga la pestaña antes de entrar en la reunión.', true);
      } else if (!res.hasMic) {
        msg('Activo. Si ya estabas en la llamada antes de instalar la extensión, recarga la pestaña.');
      } else {
        msg('¡En marcha! Traduciendo en los dos sentidos.');
      }
    }
  } catch (e) {
    msg(e.message || String(e), true);
  } finally {
    btn.disabled = false;
    paintToggle();
  }
}

$('doReload').addEventListener('click', async () => {
  if (pendingTab == null) return;
  await chrome.runtime.sendMessage({ target: 'background', cmd: 'reload', tabId: pendingTab });
  $('reloadBox').hidden = true;
  msg('Pestaña recargada. Cuando cargue (y antes de entrar en la reunión), pulsa «Activar en esta pestaña».');
});
$('onlyIn').addEventListener('click', () => {
  $('reloadBox').hidden = true;
  forceIncomingOnly = true;
  toggle();
});

// ---------- estado en vivo ----------
function esc(t) { return String(t ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function paintDiag(d) {
  const box = $('diag');
  if (!d) { box.hidden = true; return; }
  box.hidden = false;
  const c = d.counters || {};
  const cls = (err, txt) => (err ? 'bad' : /conectado/.test(txt || '') ? 'ok' : '');
  box.innerHTML = `
    <div><b>Ellos → tú:</b> <span class="${cls(d.inErr, d.in)}">${esc(d.in || '…')}</span></div>
    <div><b>Tú → ellos:</b> <span class="${cls(d.outErr, d.out)}">${esc(d.out || '…')}</span></div>
    <div><b>Audio:</b> ${esc(d.tab || '…')}</div>
    <div class="small">Enviado: pestaña ${c.tabChunks ?? 0} · tu micro ${c.micChunks ?? 0} — Recibido: para ti ${c.inAudio ?? 0} · para ellos ${c.outAudio ?? 0}</div>`;
  paintUsage(c);
}

// Precios de Gemini 4 Live Translate (nivel de pago, dic. 2026): audio enviado y recibido por minuto.
const PRICE_IN = 0.0053;
const PRICE_OUT = 0.0315;
// Por token (precio oficial por millón): entrada 3,50 $, salida 21 $.
const PRICE_TOK_IN = 3.5 / 1e6;
const PRICE_TOK_OUT = 21 / 1e6;
function cost(sentSec, recvSec) { return (sentSec / 60) * PRICE_IN + (recvSec / 60) * PRICE_OUT; }
function tokCost(i, o) { return (i || 0) * PRICE_TOK_IN + (o || 0) * PRICE_TOK_OUT; }
// Coste: con tokens de Google donde los hay; el resto, estimado por minutos.
function bestCost(u) {
  const fromTok = tokCost(u.tokIn, u.tokOut);
  const rest = cost(Math.max(0, (u.sent || 0) - (u.sentTok || 0)), Math.max(0, (u.recv || 0) - (u.recvTok || 0)));
  return { total: fromTok + rest, google: (u.tokIn || u.tokOut) > 0 };
}
const fmtTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} k` : String(n || 0));
function money(x) { return x < 0.01 && x > 0 ? '<0,01 $' : `${x.toFixed(2).replace('.', ',')} $`; }
async function paintUsage(c) {
  const { usage } = await chrome.storage.local.get('usage');
  const el = $('usage');
  let html = '';
  if (c) {
    const sent = ((c.tabChunks || 0) + (c.micChunks || 0)) * 0.1;
    const recv = ((c.inBytes || 0) + (c.outBytes || 0)) / 48000;
    const hasTok = (c.tokIn || 0) + (c.tokOut || 0) > 0;
    const sesCost = hasTok ? tokCost(c.tokIn, c.tokOut) : cost(sent, recv);
    html += `<div><b>Esta sesión:</b> ${(sent / 60).toFixed(1).replace('.', ',')} min enviados · ${(recv / 60).toFixed(1).replace('.', ',')} min traducidos · ≈ ${money(sesCost)}</div>`;
    if (hasTok) html += `<div class="small">Tokens según Google: ${fmtTok(c.tokIn)} entrada · ${fmtTok(c.tokOut)} salida</div>`;
  }
  if (usage && (usage.sent || usage.recv)) {
    const d = new Date(usage.since).toLocaleDateString('es-ES');
    const b = bestCost(usage);
    html += `<div><b>Total desde ${d}:</b> ≈ ${money(b.total)} <button id="resetUsage" class="link small">poner a cero</button></div>`;
  }
  if (!html) { el.hidden = true; return; }
  el.hidden = false;
  const anyTok = (c && (c.tokIn || c.tokOut)) || (usage && (usage.tokIn || usage.tokOut));
  el.innerHTML = html + `<div class="small">${anyTok ? 'Calculado con los tokens que informa Google y los precios oficiales.' : 'Estimación por minutos con los precios oficiales.'} El cargo real lo ves en Google AI Studio → Billing.</div>`;
  const r = document.getElementById('resetUsage');
  if (r) r.onclick = async () => { await chrome.storage.local.set({ usage: { sent: 0, recv: 0, tokIn: 0, tokOut: 0, sentTok: 0, recvTok: 0, since: Date.now() } }); paintUsage(c); };
}
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'session' && ch.diag) paintDiag(ch.diag.newValue);
  if (area === 'session' && ch.state) paintToggle();
});

// ---------- init ----------
(async () => {
  s = await loadSettings();
  if (!Array.isArray(s.participants) || !s.participants.length) s.participants = structuredClone(DEFAULTS.participants);
  bindSelect('myLang');
  bindSelect('theirLang');
  bindRadio('myGender');
  bindRadio('voiceMode');
  bindRadio('mixedStrategy');
  bindInput('duckLevel', true);
  bindInput('myOriginalLevel', true);
  bindInput('duckOnlyWhileSpeaking');
  bindInput('showSubtitles');
  bindInput('antiEcho');
  bindInput('apiKey');
  bindInput('model');
  if (!s.apiKey) document.querySelector('details').open = true;
  renderParticipants();
  refreshNotes();
  $('addP').onclick = () => {
    s.participants.push({ name: '', gender: 'hombre' });
    save({ participants: s.participants });
    renderParticipants();
  };
  $('loadVoices').onclick = () => loadVoices(true);
  loadVoices();
  $('toggle').onclick = toggle;
  $('ver').textContent = 'v' + chrome.runtime.getManifest().version;
  $('logoLink').href = BRAND.site;
  $('creditLink').href = BRAND.site;
  if (BRAND.coffee) {
    $('coffee').href = BRAND.coffee;
    $('coffee').hidden = false;
  }
  paintToggle();
  paintDiag((await chrome.storage.session.get('diag')).diag);
  paintUsage((await chrome.storage.session.get('diag')).diag?.counters);
  const st = await getState();
  if (st.active) msg('Los cambios de ajustes se aplican al volver a activar.');
})();
