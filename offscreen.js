// Documento offscreen: aquí viven las dos sesiones de Gemini.
//  · Entrante: audio de la pestaña (ellos) → Gemini → mi idioma → mis altavoces.
//  · Saliente: mi micro (llega desde la pestaña) → Gemini → su idioma → de vuelta a la pestaña,
//    que lo inyecta como si fuera mi micrófono.

import { LiveTranslateSession } from './lib/gemini-live.js';
import { createPcmCapture, PcmPlayer } from './lib/audio.js';
import {
  voiceForMe,
  voiceForThem,
  instructionForIncoming,
  instructionForOutgoing,
} from './lib/settings.js';

let run = null; // estado de la traducción en curso
let tabPort = null; // conexión con el content script de la pestaña

function toTab(msg) {
  try { tabPort?.postMessage(msg); } catch {}
}

// Estado visible en el popup (los offscreen no pueden escribir en chrome.storage).
let diagTimer = null;
const diagState = {};
function diag(patch) {
  Object.assign(diagState, patch);
  clearTimeout(diagTimer);
  diagTimer = setTimeout(() => {
    chrome.runtime.sendMessage({ target: 'background', cmd: 'diag', patch: { ...diagState } }).catch(() => {});
  }, 150);
}
const counters = { tabChunks: 0, micChunks: 0, inAudio: 0, outAudio: 0, inBytes: 0, outBytes: 0, tokIn: 0, tokOut: 0 };
let countersTimer = null;

async function start({ streamId, settings }) {
  const s = settings;
  if (!s?.apiKey) throw new Error('Falta la API key de Gemini (Ajustes).');
  Object.keys(counters).forEach((k) => (counters[k] = 0));
  clearInterval(countersTimer);
  countersTimer = setInterval(() => diag({ counters: { ...counters } }), 1000);

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });

  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const src = ctx.createMediaStreamSource(stream);

  // Al capturar la pestaña Chrome la silencia: la volvemos a reproducir, atenuada.
  const normal = 1;
  const ducked = s.duckLevel / 100;
  const tabGain = ctx.createGain();
  tabGain.gain.value = s.duckOnlyWhileSpeaking ? normal : ducked;
  src.connect(tabGain).connect(ctx.destination);

  const aiGain = ctx.createGain();
  aiGain.gain.value = 1;
  aiGain.connect(ctx.destination);

  const player = new PcmPlayer(ctx, aiGain, {
    onSpeakingChange: (speaking) => {
      toTab({ type: 'incoming', speaking });
      if (!s.duckOnlyWhileSpeaking) return;
      tabGain.gain.setTargetAtTime(speaking ? ducked : normal, ctx.currentTime, 0.12);
    },
  });

  const incoming = new LiveTranslateSession({
    label: 'entrante',
    apiKey: s.apiKey,
    model: s.model,
    targetLanguageCode: s.myLang,
    voiceName: voiceForThem(s),
    systemInstruction: instructionForIncoming(s),
    onUsage: (u) => { counters.tokIn += u.prompt; counters.tokOut += u.response; diag({ usageRaw: u.raw }); },
    onAudio: (b64) => { counters.inAudio++; counters.inBytes += (b64.length * 3) >> 2; player.play(b64); },
    onInputText: (t) => toTab({ type: 'sub', dir: 'in', kind: 'src', text: t }),
    onOutputText: (t) => toTab({ type: 'sub', dir: 'in', kind: 'dst', text: t }),
    onStatus: (st, isErr) => { diag({ in: st, inErr: !!isErr }); toTab({ type: 'status', dir: 'in', text: st, error: !!isErr }); },
    onFatal: (why) => sessionDied('in', why),
  });
  incoming.connect();

  const stopCapture = createPcmCapture(ctx, src, (b64) => { counters.tabChunks++; incoming.sendAudio(b64); });
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  diag({ tab: `audio de la pestaña capturado (${ctx.state})` });

  const outgoing = new LiveTranslateSession({
    label: 'saliente',
    apiKey: s.apiKey,
    model: s.model,
    targetLanguageCode: s.theirLang,
    voiceName: voiceForMe(s),
    systemInstruction: instructionForOutgoing(s),
    onUsage: (u) => { counters.tokIn += u.prompt; counters.tokOut += u.response; diag({ usageRaw: u.raw }); },
    onAudio: (b64) => { counters.outAudio++; counters.outBytes += (b64.length * 3) >> 2; toTab({ type: 'audio', data: b64 }); },
    onInputText: (t) => toTab({ type: 'sub', dir: 'out', kind: 'src', text: t }),
    onOutputText: (t) => toTab({ type: 'sub', dir: 'out', kind: 'dst', text: t }),
    onInterrupted: () => toTab({ type: 'flush' }),
    onStatus: (st, isErr) => { diag({ out: st, outErr: !!isErr }); toTab({ type: 'status', dir: 'out', text: st, error: !!isErr }); },
    onFatal: (why) => sessionDied('out', why),
  });
  outgoing.connect();

  // Si una dirección se cae, la otra sigue. Solo paramos del todo si caen las dos.
  const dead = { in: false, out: false };
  function sessionDied(dir, why) {
    dead[dir] = true;
    const reason = friendlyReason(why);
    if (dir === 'out') {
      // Que no se quede la otra persona sin oírte: vuelve tu voz original.
      toTab({ type: 'config', myOriginalLevel: 1, antiEcho: false });
      toTab({ type: 'status', dir, text: `parada: ${reason}`, error: true,
        banner: `Tu voz ya no se traduce (${reason}). Ahora te oyen con tu voz normal, en tu idioma.` });
    } else {
      toTab({ type: 'status', dir, text: `parada: ${reason}`, error: true,
        banner: `La traducción de lo que oyes se ha parado (${reason}).` });
    }
    if (dead.in && dead.out) chrome.runtime.sendMessage({ target: 'background', cmd: 'ended', reason });
  }

  // Si se cierra la pestaña o se corta la captura, paramos todo.
  stream.getAudioTracks()[0].addEventListener('ended', () =>
    chrome.runtime.sendMessage({ target: 'background', cmd: 'ended', reason: 'se dejó de capturar el audio de la pestaña' })
  );

  run = { ctx, stream, incoming, outgoing, player, stopCapture, settings: s };
}

// Motivos de cierre de Google traducidos a algo que se entienda.
function friendlyReason(why = '') {
  const w = String(why).toLowerCase();
  if (/quota|exhaust|rate|limit|billing|429/.test(w)) return 'has llegado al límite de uso de tu API key; revisa que tenga la facturación activada';
  if (/api key|api_key|permission|unauth|invalid.*key/.test(w)) return 'Google ha rechazado la API key';
  if (/model/.test(w)) return 'el modelo no está disponible para tu API key';
  if (/voice/.test(w)) return 'la voz elegida no es válida';
  return why ? `error de conexión con Google (${why})` : 'error de conexión con Google';
}

function stop() {
  clearInterval(countersTimer);
  if (!run) return;
  run.incoming.close();
  run.outgoing.close();
  run.player.stop();
  run.stopCapture();
  run.stream.getTracks().forEach((t) => t.stop());
  run.ctx.close();
  run = null;
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'gtl-tab') return;
  tabPort = port;
  port.onMessage.addListener((msg) => {
    if (msg.type === 'mic' && run) { counters.micChunks++; run.outgoing.sendAudio(msg.data); }
  });
  port.onDisconnect.addListener(() => {
    if (tabPort === port) tabPort = null;
  });
  if (run) {
    port.postMessage({
      type: 'config',
      myOriginalLevel: run.settings.myOriginalLevel / 100,
      antiEcho: run.settings.antiEcho !== false,
      showSubtitles: run.settings.showSubtitles,
    });
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.cmd === 'start') {
    start(msg).then(
      () => sendResponse({ ok: true }),
      (e) => {
        stop();
        sendResponse({ ok: false, error: String(e?.message || e) });
      }
    );
    return true;
  }
  if (msg.cmd === 'stop') {
    stop();
    sendResponse({ ok: true });
  }
});
