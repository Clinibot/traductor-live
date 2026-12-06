import { DEFAULTS, LANGS, loadSettings } from './lib/settings.js';
import { BRAND } from './lib/brand.js';

const $ = (id) => document.getElementById(id);
let s;

const GENDERS = { hombre: 'Hombre', mujer: 'Mujer', otro: 'Otro' };

async function save(patch) {
  Object.assign(s, patch);
  await chrome.storage.local.set(patch);
  refreshNotes();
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
function bindVoices() {
  for (const g of Object.keys(GENDERS)) {
    const el = $(`voice-${g}`);
    el.value = s.voices[g] || '';
    el.oninput = () => { s.voices[g] = el.value.trim(); save({ voices: s.voices }); };
  }
}

async function loadVoices() {
  if (!s.apiKey) return ($('voicesMsg').textContent = 'Primero pon la API key.');
  $('voicesMsg').textContent = 'Cargando…';
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt&pageSize=1000&key=${encodeURIComponent(s.apiKey)}`
    );
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || r.status);
    const list = data.voices || data.prebuiltVoices || [];
    const dl = $('voiceList');
    dl.innerHTML = '';
    for (const v of list) {
      const id = (v.voiceName || v.name || '').replace(/^voices\//, '');
      if (!id) continue;
      const extra = [v.gender || v.ssmlGender, v.description || v.displayName].filter(Boolean).join(' · ');
      dl.append(new Option(extra, id));
    }
    $('voicesMsg').textContent = `${list.length} voces cargadas: escribe en los campos para elegir.`;
  } catch (e) {
    $('voicesMsg').textContent = `No se pudieron cargar: ${e.message}`;
  }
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
        throw new Error('Primero pon tu API key de Gemini en Ajustes (es gratis en Google AI Studio).');
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      const res = await chrome.runtime.sendMessage({ target: 'background', cmd: 'start', tabId: tab.id, streamId });
      if (!res?.ok) throw new Error(res?.error || 'Error desconocido');
      if (!res.micOk) {
        msg('Traduciendo lo que oyes. Tu voz NO se traduce en esta web (no soportada o recarga la pestaña).', true);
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
  bindInput('apiKey');
  bindInput('model');
  bindVoices();
  renderParticipants();
  refreshNotes();
  $('addP').onclick = () => {
    s.participants.push({ name: '', gender: 'hombre' });
    save({ participants: s.participants });
    renderParticipants();
  };
  $('loadVoices').onclick = loadVoices;
  $('toggle').onclick = toggle;
  $('logoLink').href = BRAND.site;
  $('creditLink').href = BRAND.site;
  if (BRAND.coffee) {
    $('coffee').href = BRAND.coffee;
    $('coffee').hidden = false;
  }
  paintToggle();
  paintDiag((await chrome.storage.session.get('diag')).diag);
  const st = await getState();
  if (st.active) msg('Los cambios de ajustes se aplican al volver a activar.');
})();
