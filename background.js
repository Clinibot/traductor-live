// Service worker: coordina popup ⇄ documento offscreen ⇄ pestaña de la llamada.

const OFFSCREEN_URL = 'offscreen.html';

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
  await stop();
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'start', streamId, tabId });
  if (!res?.ok) {
    await closeOffscreen();
    throw new Error(res?.error || 'No se pudo iniciar el audio');
  }
  const tabRes = await tellTab(tabId, { cmd: 'activate' });
  const micOk = !!tabRes?.ok;
  const hasMic = !!tabRes?.hasMic;
  await setState({ active: true, tabId, micOk, hasMic });
  return { ok: true, micOk, hasMic };
}

async function stop() {
  const { state } = await chrome.storage.session.get('state');
  if (state?.tabId) await tellTab(state.tabId, { cmd: 'deactivate' });
  try { await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'stop' }); } catch {}
  await closeOffscreen();
  await setState({ active: false });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'background') return;
  (async () => {
    try {
      if (msg.cmd === 'start') return sendResponse(await start(msg));
      if (msg.cmd === 'stop') { await stop(); return sendResponse({ ok: true }); }
      if (msg.cmd === 'ended') { await stop(); return sendResponse({ ok: true }); }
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
