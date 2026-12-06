// Se ejecuta en el "mundo" de la página (MAIN). Envuelve getUserMedia para que el
// micrófono que recibe la web de la videollamada sea una mezcla controlada por nosotros:
//   · Traductor apagado → tu voz original tal cual.
//   · Traductor encendido → tu voz traducida por Gemini (+ tu voz original al volumen elegido).
// Además, cuando está encendido, envía tu voz (16 kHz) a la extensión para traducirla.
(() => {
  if (window.__gtlInstalled) return;
  window.__gtlInstalled = true;

  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return;
  const origGUM = md.getUserMedia.bind(md);

  const TAG = '__gtl';
  const state = { active: false, myOriginalLevel: 0 };
  let ctx = null;
  let bus = null; // aquí suena la traducción saliente
  let tap = null; // captura para enviar a Gemini
  let tapSource = null;
  const pipes = new Set();
  let nextTime = 0;
  const playing = new Set();

  function ensureCtx() {
    if (ctx) return ctx;
    ctx = new AudioContext({ latencyHint: 'interactive' });
    bus = ctx.createGain();
    bus.gain.value = 1;
    // Chrome suspende AudioContext sin gesto del usuario: lo reanudamos al primer clic/tecla.
    const resume = () => ctx.state !== 'running' && ctx.resume().catch(() => {});
    ['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
      window.addEventListener(ev, resume, { capture: true })
    );
    resume();
    return ctx;
  }

  // ---------- captura de mi voz → extensión ----------
  function b64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  function attachTap(pipe) {
    const c = ensureCtx();
    if (!tap) {
      tap = c.createScriptProcessor(4096, 1, 1);
      const sink = c.createGain();
      sink.gain.value = 0;
      tap.connect(sink).connect(c.destination);
      const ratio = c.sampleRate / 16000;
      const out = new Int16Array(1600);
      let pos = 0, acc = 0, n = 0, frac = 0;
      tap.onaudioprocess = (e) => {
        const p = currentPipe();
        // Respeta el botón de silencio de la videollamada.
        if (!state.active || !p || !p.outTrack.enabled || p.outTrack.readyState !== 'live') return;
        const input = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < input.length; i++) {
          acc += input[i]; n++; frac += 1;
          if (frac >= ratio) {
            frac -= ratio;
            const s = Math.max(-1, Math.min(1, acc / n));
            out[pos++] = s < 0 ? s * 0x8000 : s * 0x7fff;
            acc = 0; n = 0;
            if (pos === out.length) {
              window.postMessage({ [TAG]: 'to-iso', type: 'mic', data: b64(new Uint8Array(out.buffer.slice(0))) }, '*');
              pos = 0;
            }
          }
        }
      };
    }
    if (tapSource) try { tapSource.disconnect(tap); } catch {}
    tapSource = pipe.src;
    tapSource.connect(tap);
  }

  function currentPipe() {
    let last = null;
    for (const p of pipes) if (p.outTrack.readyState === 'live') last = p;
    return last;
  }

  function applyGains() {
    const level = state.active ? state.myOriginalLevel : 1;
    for (const p of pipes) p.micGain.gain.setTargetAtTime(level, ctx.currentTime, 0.05);
  }

  // ---------- reproducción de la traducción en el "micrófono" ----------
  function playTranslated(data) {
    if (!ctx) return;
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    if (!pcm.length) return;
    const buf = ctx.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(bus);
    const t = Math.max(ctx.currentTime + 0.04, nextTime);
    src.start(t);
    nextTime = t + buf.duration;
    playing.add(src);
    src.onended = () => playing.delete(src);
  }

  function flush() {
    for (const s of playing) try { s.stop(); } catch {}
    playing.clear();
    nextTime = 0;
  }

  // ---------- getUserMedia envuelto ----------
  function wrap(stream) {
    const [micTrack] = stream.getAudioTracks();
    if (!micTrack) return stream;
    const c = ensureCtx();
    const src = c.createMediaStreamSource(new MediaStream([micTrack]));
    const micGain = c.createGain();
    micGain.gain.value = state.active ? state.myOriginalLevel : 1;
    const dest = c.createMediaStreamDestination();
    src.connect(micGain).connect(dest);
    bus.connect(dest);
    const outTrack = dest.stream.getAudioTracks()[0];

    // Que la web siga viendo los datos del micrófono real (nombre, deviceId…).
    try {
      Object.defineProperty(outTrack, 'label', { get: () => micTrack.label });
      outTrack.getSettings = () => micTrack.getSettings();
      outTrack.getCapabilities = () => micTrack.getCapabilities?.() ?? {};
      outTrack.getConstraints = () => micTrack.getConstraints();
      outTrack.applyConstraints = (c2) => micTrack.applyConstraints(c2);
    } catch {}

    const pipe = { src, micGain, dest, outTrack, micTrack };
    pipes.add(pipe);

    const cleanup = () => {
      if (!pipes.has(pipe)) return;
      pipes.delete(pipe);
      try { micTrack.stop(); } catch {}
      try { src.disconnect(); micGain.disconnect(); bus.disconnect(dest); } catch {}
      const p = currentPipe();
      if (p) attachTap(p);
    };
    const origStop = outTrack.stop.bind(outTrack);
    outTrack.stop = () => { origStop(); cleanup(); };
    micTrack.addEventListener('ended', () => { origStop(); cleanup(); });

    attachTap(pipe);
    return new MediaStream([outTrack, ...stream.getVideoTracks()]);
  }

  md.getUserMedia = async function (constraints) {
    const stream = await origGUM(constraints);
    if (!constraints?.audio) return stream;
    try {
      return wrap(stream);
    } catch (e) {
      console.warn('[Traductor Gemini] no se pudo envolver el micrófono', e);
      return stream;
    }
  };

  // Webs antiguas
  if (navigator.webkitGetUserMedia) {
    navigator.webkitGetUserMedia = function (c, ok, ko) {
      md.getUserMedia(c).then(ok, ko);
    };
  }

  // ---------- mensajes desde el content script aislado ----------
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.data?.[TAG] !== 'to-main') return;
    const m = ev.data;
    if (m.type === 'activate') {
      state.active = true;
      if (typeof m.myOriginalLevel === 'number') state.myOriginalLevel = m.myOriginalLevel;
      if (ctx) applyGains();
    } else if (m.type === 'deactivate') {
      state.active = false;
      flush();
      if (ctx) applyGains();
    } else if (m.type === 'config') {
      if (typeof m.myOriginalLevel === 'number') state.myOriginalLevel = m.myOriginalLevel;
      if (ctx) applyGains();
    } else if (m.type === 'audio') {
      if (state.active) playTranslated(m.data);
    } else if (m.type === 'flush') {
      flush();
    } else if (m.type === 'ping') {
      window.postMessage({ [TAG]: 'to-iso', type: 'pong', hasMic: !!currentPipe() }, '*');
    }
  });
})();
