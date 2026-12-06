// Utilidades de audio PCM compartidas por el documento offscreen.

export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function base64ToInt16(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
}

/**
 * Toma audio de `sourceNode`, lo pasa a 16 kHz mono Int16 y llama a onChunk(base64)
 * cada 100 ms (1600 muestras), que es lo que recomienda la API.
 */
export function createPcmCapture(ctx, sourceNode, onChunk, isEnabled = () => true) {
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const ratio = ctx.sampleRate / 16000;
  const out = new Int16Array(1600);
  let outPos = 0;
  let acc = 0;
  let accN = 0;
  let frac = 0;

  proc.onaudioprocess = (e) => {
    if (!isEnabled()) return;
    const input = e.inputBuffer.getChannelData(0);
    for (let i = 0; i < input.length; i++) {
      acc += input[i];
      accN++;
      frac += 1;
      if (frac >= ratio) {
        frac -= ratio;
        const s = Math.max(-1, Math.min(1, acc / accN));
        out[outPos++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        acc = 0;
        accN = 0;
        if (outPos === out.length) {
          onChunk(bytesToBase64(new Uint8Array(out.buffer.slice(0))));
          outPos = 0;
        }
      }
    }
  };
  const sink = ctx.createGain();
  sink.gain.value = 0;
  sourceNode.connect(proc);
  proc.connect(sink).connect(ctx.destination);
  return () => {
    try { sourceNode.disconnect(proc); } catch {}
    proc.disconnect();
    sink.disconnect();
  };
}

/** Reproduce trozos PCM 24 kHz en cola, sin huecos ni solapes. */
export class PcmPlayer {
  constructor(ctx, destination, { onSpeakingChange } = {}) {
    this.ctx = ctx;
    this.destination = destination;
    this.nextTime = 0;
    this.sources = new Set();
    this.onSpeakingChange = onSpeakingChange;
    this.speaking = false;
    this.idleTimer = null;
  }

  play(b64) {
    const pcm = base64ToInt16(b64);
    if (!pcm.length) return;
    const buf = this.ctx.createBuffer(1, pcm.length, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.destination);
    const start = Math.max(this.ctx.currentTime + 0.04, this.nextTime);
    src.start(start);
    this.nextTime = start + buf.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    this.setSpeaking(true);
    clearTimeout(this.idleTimer);
    const msLeft = (this.nextTime - this.ctx.currentTime) * 1000 + 250;
    this.idleTimer = setTimeout(() => this.setSpeaking(false), msLeft);
  }

  setSpeaking(v) {
    if (v === this.speaking) return;
    this.speaking = v;
    this.onSpeakingChange?.(v);
  }

  stop() {
    for (const s of this.sources) try { s.stop(); } catch {}
    this.sources.clear();
    this.nextTime = 0;
    clearTimeout(this.idleTimer);
    this.setSpeaking(false);
  }
}
