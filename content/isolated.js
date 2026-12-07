// Content script aislado: hace de puente entre la página (main.js) y la extensión
// (documento offscreen), y pinta los subtítulos en pantalla.
(() => {
  if (window.__gtlIso) return;
  window.__gtlIso = true;
  const TAG = '__gtl';
  let port = null;
  let showSubtitles = true;

  const toMain = (m) => window.postMessage({ [TAG]: 'to-main', ...m }, '*');

  // ---------- subtítulos ----------
  let host = null;
  let lines = null;
  const cur = { in: { src: '', dst: '' }, out: { src: '', dst: '' } };
  const status = { in: '', out: '' };

  function ensureOverlay() {
    if (host || !document.body) return;
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:16px;bottom:96px;z-index:2147483647;max-width:min(560px,60vw);';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        .box{font:14px/1.4 system-ui,sans-serif;color:#f2f2f2;background:rgba(22,25,34,.88);border:1px solid rgba(192,1,247,.45);
             border-radius:12px;padding:10px 12px;box-shadow:0 4px 18px rgba(0,0,0,.35);
             backdrop-filter:blur(6px);cursor:move;user-select:none}
        .row{margin:4px 0}
        .lbl{font-size:11px;color:#c98bff;text-transform:uppercase;letter-spacing:.04em}
        .dst{font-weight:600}
        .src{opacity:.7;font-size:12px}
        .st{font-size:11px;opacity:.6;margin-top:6px}
        .x{float:right;cursor:pointer;opacity:.6;margin-left:8px}
        .by{font-size:10px;opacity:.45;margin-top:4px;text-align:right}
        .ban{display:none;background:#5c1020;border:1px solid #ff8a80;color:#fff;border-radius:8px;padding:8px 10px;margin:0 0 8px;font-weight:600;font-size:13px}
      </style>
      <div class="box">
        <span class="x" title="Ocultar">✕</span>
        <div class="ban" id="ban"></div>
        <div class="row"><div class="lbl">Ellos</div><div class="dst" id="in-dst"></div><div class="src" id="in-src"></div></div>
        <div class="row"><div class="lbl">Tú</div><div class="dst" id="out-dst"></div><div class="src" id="out-src"></div></div>
        <div class="st" id="st"></div>
        <div class="by">Traductor Live · son-ia.online</div>
      </div>`;
    lines = {
      'in-dst': root.getElementById('in-dst'),
      'in-src': root.getElementById('in-src'),
      'out-dst': root.getElementById('out-dst'),
      'out-src': root.getElementById('out-src'),
      st: root.getElementById('st'),
      ban: root.getElementById('ban'),
    };
    root.querySelector('.x').onclick = () => { host.style.display = 'none'; };
    // arrastrable
    const box = root.querySelector('.box');
    box.addEventListener('pointerdown', (e) => {
      const r = host.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = (ev) => {
        host.style.left = `${ev.clientX - dx}px`;
        host.style.top = `${ev.clientY - dy}px`;
        host.style.bottom = 'auto';
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    document.body.appendChild(host);
  }

  const tail = (t) => (t.length > 220 ? '…' + t.slice(-220) : t);
  const timers = {};
  function addSub(dir, kind, text) {
    if (!showSubtitles) return;
    ensureOverlay();
    if (!lines) return;
    host.style.display = '';
    cur[dir][kind] += text;
    lines[`${dir}-${kind}`].textContent = tail(cur[dir][kind]);
    // Tras una pausa empezamos frase nueva.
    clearTimeout(timers[dir + kind]);
    timers[dir + kind] = setTimeout(() => { cur[dir][kind] = ''; }, 2500);
  }
  function setStatus(dir, text, isErr) {
    status[dir] = text;
    if (!showSubtitles && !isErr) return;
    ensureOverlay();
    if (!lines) return;
    lines.st.textContent = `Ellos→ti: ${status.in || '…'} · Tú→ellos: ${status.out || '…'}`;
    lines.st.style.color = isErr ? '#ff8a80' : '';
  }

  // Aviso visible dentro de la llamada (no depende de tener los subtítulos activados).
  function showBanner(text) {
    ensureOverlay();
    if (!lines) return;
    host.style.display = '';
    lines.ban.textContent = text;
    lines.ban.style.display = text ? 'block' : 'none';
  }

  // ---------- puente ----------
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.data?.[TAG] !== 'to-iso') return;
    const m = ev.data;
    if (m.type === 'mic' && port) {
      try { port.postMessage({ type: 'mic', data: m.data }); } catch {}
    }
  });

  function activate() {
    deactivate(false);
    port = chrome.runtime.connect({ name: 'gtl-tab' });
    port.onMessage.addListener((m) => {
      if (m.type === 'audio') toMain({ type: 'audio', data: m.data });
      else if (m.type === 'flush') toMain({ type: 'flush' });
      else if (m.type === 'incoming') toMain({ type: 'incoming', speaking: m.speaking });
      else if (m.type === 'config') {
        showSubtitles = m.showSubtitles;
        toMain({ type: 'config', myOriginalLevel: m.myOriginalLevel, antiEcho: m.antiEcho });
      } else if (m.type === 'sub') addSub(m.dir, m.kind, m.text);
      else if (m.type === 'status') { setStatus(m.dir, m.text, m.error); if (m.banner) showBanner(m.banner); }
    });
    port.onDisconnect.addListener(() => deactivate(true));
    toMain({ type: 'activate' });
    if (lines) showBanner('');
  }

  function deactivate(fromDisconnect, reason) {
    if (port && !fromDisconnect) try { port.disconnect(); } catch {}
    port = null;
    toMain({ type: 'deactivate' });
    if (reason) showBanner(`Traducción parada: ${reason}. Ahora te oyen con tu voz normal, en tu idioma.`);
    else if (host) host.style.display = 'none';
  }

  function pingMain() {
    return new Promise((resolve) => {
      const onMsg = (ev) => {
        if (ev.source !== window || ev.data?.[TAG] !== 'to-iso' || ev.data.type !== 'pong') return;
        window.removeEventListener('message', onMsg);
        resolve(ev.data);
      };
      window.addEventListener('message', onMsg);
      toMain({ type: 'ping' });
      setTimeout(() => { window.removeEventListener('message', onMsg); resolve(null); }, 500);
    });
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg.cmd === 'activate') {
      activate();
      pingMain().then((r) => sendResponse({ ok: !!r, hasMic: !!r?.hasMic }));
      return true;
    }
    if (msg.cmd === 'probe') {
      pingMain().then((r) => sendResponse({ iso: true, main: !!r, hasMic: !!r?.hasMic }));
      return true;
    }
    if (msg.cmd === 'deactivate') {
      deactivate(false, msg.reason);
      sendResponse({ ok: true });
    }
  });
})();
