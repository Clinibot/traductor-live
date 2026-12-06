// Cliente mínimo (sin SDK) para Gemini Live Translate por WebSocket.
// Entrada: PCM 16 bits, 16 kHz, mono (base64). Salida: PCM 16 bits, 24 kHz, mono (base64).

const WS_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export class LiveTranslateSession {
  /**
   * @param {object} o
   * @param {string} o.label            Nombre para logs ("entrante" / "saliente")
   * @param {string} o.apiKey
   * @param {string} o.model            p. ej. "gemini-4-live-translate"
   * @param {string} o.targetLanguageCode  BCP-47, p. ej. "es"
   * @param {string} [o.voiceName]      Voz predefinida. Vacío = réplica de voz del hablante.
   * @param {string} [o.systemInstruction]
   */
  constructor(o) {
    this.o = o;
    this.ws = null;
    this.ready = false;
    this.closedByUser = false;
    this.failures = 0;
    this.retryTimer = null;
  }

  connect() {
    this.closedByUser = false;
    this.ready = false;
    this.lastUsage = null; // cada conexión nueva empieza su cuenta
    const ws = new WebSocket(`${WS_URL}?key=${encodeURIComponent(this.o.apiKey)}`);
    this.ws = ws;

    ws.onopen = () => {
      const generationConfig = {
        responseModalities: ['AUDIO'],
        translationConfig: {
          targetLanguageCode: this.o.targetLanguageCode,
          echoTargetLanguage: false,
        },
      };
      if (this.o.voiceName) {
        generationConfig.speechConfig = {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: this.o.voiceName } },
        };
      }
      const setup = {
        model: `models/${this.o.model}`,
        generationConfig,
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      };
      if (this.o.systemInstruction) {
        setup.systemInstruction = { parts: [{ text: this.o.systemInstruction }] };
      }
      ws.send(JSON.stringify({ setup }));
    };

    ws.onmessage = async (ev) => {
      let text = ev.data;
      if (typeof text !== 'string') text = await new Blob([text]).text();
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      if (msg.setupComplete) {
        this.ready = true;
        this.failures = 0;
        this.o.onStatus?.('conectado');
        return;
      }
      if (msg.usageMetadata) this.handleUsage(msg.usageMetadata);
      if (msg.goAway) {
        // El servidor avisa de que va a cerrar: reconectamos en limpio.
        this.o.onStatus?.('renovando sesión…');
        this.reconnectSoon(0);
        return;
      }
      const sc = msg.serverContent;
      if (!sc) return;
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) this.o.onAudio?.(part.inlineData.data);
      }
      if (sc.inputTranscription?.text) this.o.onInputText?.(sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.o.onOutputText?.(sc.outputTranscription.text);
      if (sc.interrupted) this.o.onInterrupted?.();
    };

    ws.onerror = () => {};

    ws.onclose = (ev) => {
      this.ready = false;
      if (this.closedByUser || this.ws !== ws) return;
      this.failures++;
      const why = ev.reason ? `${ev.code} ${ev.reason}` : `${ev.code}`;
      if (ev.code === 1007 || ev.code === 1008) {
        // Petición rechazada (API key, modelo, voz o configuración no válidos): no tiene sentido reintentar.
        this.o.onStatus?.(`rechazado por Google: ${why}`, true);
        this.o.onFatal?.(why);
        return;
      }
      if (this.failures > 5) {
        this.o.onStatus?.(`error: ${why}`, true);
        this.o.onFatal?.(why);
        return;
      }
      this.o.onStatus?.(`reconectando (${why})…`);
      this.reconnectSoon(Math.min(1000 * 2 ** (this.failures - 1), 10000));
    };
  }

  // Google puede mandar el uso acumulado de la sesión o el de cada respuesta.
  // Si el total crece, contamos solo la diferencia; si baja, es un valor nuevo.
  handleUsage(u) {
    const p = u.promptTokenCount || 0;
    const r = (u.responseTokenCount ?? u.candidatesTokenCount) || 0;
    const last = this.lastUsage || { p: 0, r: 0 };
    const cumulative = p >= last.p && r >= last.r;
    const dp = cumulative ? p - last.p : p;
    const dr = cumulative ? r - last.r : r;
    this.lastUsage = { p, r };
    if (dp || dr) this.o.onUsage?.({ prompt: dp, response: dr, raw: u });
  }

  reconnectSoon(ms) {
    clearTimeout(this.retryTimer);
    const old = this.ws;
    this.ws = null;
    try { old?.close(); } catch {}
    this.retryTimer = setTimeout(() => !this.closedByUser && this.connect(), ms);
  }

  sendAudio(base64) {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({ realtimeInput: { audio: { data: base64, mimeType: 'audio/pcm;rate=16000' } } })
    );
  }

  close() {
    this.closedByUser = true;
    clearTimeout(this.retryTimer);
    try { this.ws?.close(); } catch {}
    this.ws = null;
  }
}
