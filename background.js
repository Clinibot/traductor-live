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

async function diag(patch) {
  const { diag: d = {} } = await chrome.storage.session.get('diag');
  const next = { ...d, ...patch, t: Date.now() };
  await chrome.storage.session.set({ diag: next });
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
  const tabRes = await tellTab(tabId, { cmd: 'activate' });
  const micOk = !!tabRes?.ok;
  const hasMic = !!tabRes?.hasMic;
  await setState({ active: true, tabId, micOk, hasMic });
  return { ok: true, micOk, hasMic };
}

async function stop({ keepDiag = false } = {}) {
  const { state } = await chrome.storage.session.get('state');
  if (state?.tabId) await tellTab(state.tabId, { cmd: 'deactivate' });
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
      if (msg.cmd === 'ended') { await stop({ keepDiag: true }); return sendResponse({ ok: true }); }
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
