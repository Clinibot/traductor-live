// Service worker: coordina popup ⇄ documento offscreen ⇄ pestaña de la llamada.

import { loadSettings, forEngine } from './lib/settings.js';

const OFFSCREEN_URL = 'offscreen.html';

// El documento offscreen puede tardar un instante en registrar su listener.
async function sendToOffscreen(msg, tries = 20) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await chrome.runtime.sendMessage({ target: 'offscreen', ...msg });
      if (r !== undefined) return r;
    } catch (e) {
      if (!String(e?.message || e).includes('Receiving end')) throw e;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { ok: false, error: 'El motor de audio no responde (offscreen).' };
}

// Segundos de audio: enviado = trozos de 100 ms; recibido = PCM 24 kHz 16 bits (48.000 bytes/s).
export function secondsOf(c = {}) {
  return {
    sent: ((c.tabChunks || 0) + (c.micChunks || 0)) * 0.1,
    recv: ((c.inBytes || 0) + (c.outBytes || 0)) / 48000,
    tokIn: c.tokIn || 0,
    tokOut: c.tokOut || 0,
  };
}

async function diag(patch) {
  const { diag: d = {} } = await chrome.storage.session.get('diag');
  const next = { ...d, ...patch, t: Date.now() };
  await chrome.storage.session.set({ diag: next });
  if (patch.counters) {
    // Acumula el uso total (para estimar el coste) sumando solo lo nuevo.
    const now = secondsOf(patch.counters);
    const before = secondsOf(d.counters);
    const dSent = Math.max(0, now.sent - (now.sent >= before.sent ? before.sent : 0));
    const dRecv = Math.max(0, now.recv - (now.recv >= before.recv ? before.recv : 0));
    const dTokIn = Math.max(0, now.tokIn - (now.tokIn >= before.tokIn ? before.tokIn : 0));
    const dTokOut = Math.max(0, now.tokOut - (now.tokOut >= before.tokOut ? before.tokOut : 0));
    const { usage = { sent: 0, recv: 0, since: Date.now() } } = await chrome.storage.local.get('usage');
    usage.sent += dSent;
    usage.recv += dRecv;
    usage.tokIn = (usage.tokIn || 0) + dTokIn;
    usage.tokOut = (usage.tokOut || 0) + dTokOut;
    // Tiempo cubierto por los tokens de Google (para no contarlo dos veces en la estimación).
    if (dTokIn || dTokOut) { usage.sentTok = (usage.sentTok || 0) + dSent; usage.recvTok = (usage.recvTok || 0) + dRecv; }
    await chrome.storage.local.set({ usage });
  }
}

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (existing.length) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification: 'Capturar el audio de la llamada y reproducir la traducción.',
  });
}

async function closeOffscreen() {
  try { await chrome.offscreen.closeDocument(); } catch {}
}

async function setState(state) {
  await chrome.storage.session.set({ state });
  chrome.action.setBadgeText({ text: state.active ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#1a73e8' });
}

async function tellTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    return null; // la página no tiene el content script (sitio no soportado o no recargado)
  }
}

// ¿La pestaña tiene el micrófono virtual? Si se abrió antes de instalar o actualizar la
// extensión, la web ya tiene el micro real y no se puede interceptar sin recargar.
async function probe(tabId) {
  let r = await tellTab(tabId, { cmd: 'probe' });
  if (!r) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/isolated.js'] });
      r = await tellTab(tabId, { cmd: 'probe' });
    } catch {}
  }
  return { iso: !!r?.iso, main: !!r?.main, hasMic: !!r?.hasMic };
}

async function start({ tabId, streamId }) {
  await stop({ keepDiag: true });
  await chrome.storage.session.set({ diag: { in: 'conectando…', out: 'conectando…', tab: 'iniciando…' } });
  // Los documentos offscreen no pueden leer chrome.storage: les pasamos los ajustes.
  const settings = forEngine(await loadSettings());
  await ensureOffscreen();
  const res = await sendToOffscreen({ cmd: 'start', streamId, tabId, settings });
  if (!res?.ok) {
    await diag({ tab: `error: ${res?.error || 'no se pudo iniciar'}`, in: '—', out: '—', inErr: true });
    await closeOffscreen();
    throw new Error(res?.error || 'No se pudo iniciar el audio');
  }
  let tabRes = await tellTab(tabId, { cmd: 'activate' });
  if (!tabRes) {
    // Web sin content script (YouTube, etc.): inyectamos solo los subtítulos.
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/isolated.js'] });
      await tellTab(tabId, { cmd: 'activate' });
    } catch {}
  }
  const micOk = !!tabRes?.ok;
  const hasMic = !!tabRes?.hasMic;
  await setState({ active: true, tabId, micOk, hasMic });
  return { ok: true, micOk, hasMic };
}

async function stop({ keepDiag = false, reason = '' } = {}) {
  const { state } = await chrome.storage.session.get('state');
  if (state?.tabId) await tellTab(state.tabId, { cmd: 'deactivate', reason });
  try { await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'stop' }); } catch {}
  if (!keepDiag) await chrome.storage.session.remove('diag');
  await closeOffscreen();
  await setState({ active: false });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'background') return;
  (async () => {
    try {
      if (msg.cmd === 'start') return sendResponse(await start(msg));
      if (msg.cmd === 'stop') { await stop(); return sendResponse({ ok: true }); }
      if (msg.cmd === 'ended') { await stop({ keepDiag: true, reason: msg.reason || 'se cortó la conexión' }); return sendResponse({ ok: true }); }
      if (msg.cmd === 'probe') return sendResponse(await probe(msg.tabId));
      if (msg.cmd === 'reload') { await chrome.tabs.reload(msg.tabId); return sendResponse({ ok: true }); }
      if (msg.cmd === 'diag') { await diag(msg.patch); return sendResponse({ ok: true }); }
    } catch (e) {
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { state } = await chrome.storage.session.get('state');
  if (state?.active && state.tabId === tabId) stop();
});
