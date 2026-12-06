// Ajustes por defecto y lógica de elección de voz.
import { voicesFor } from './voices.js';

export const LANGS = {
  es: 'Español',
  en: 'Inglés',
  fr: 'Francés',
  de: 'Alemán',
  it: 'Italiano',
  'pt-BR': 'Portugués (Brasil)',
  'pt-PT': 'Portugués (Portugal)',
  ca: 'Catalán',
  nl: 'Neerlandés',
  ja: 'Japonés',
  'zh-Hans': 'Chino simplificado',
};

// Voces predefinidas de Gemini (se pueden cambiar en Ajustes; el botón
// "Cargar voces de Google" trae la lista completa de tu cuenta).
export const DEFAULT_VOICES = {
  hombre: 'Charon',
  mujer: 'Kore',
  otro: 'Achernar', // voz suave y poco marcada; cámbiala si prefieres otra más neutra
};

export const DEFAULTS = {
  apiKey: '',
  model: 'gemini-4-live-translate',
  myLang: 'es',
  theirLang: 'en',
  myGender: 'mujer',
  participants: [{ name: '', gender: 'hombre' }],
  // "genero": voz predefinida según el género elegido.
  // "replica": la IA imita la voz real de cada persona (ideal con varios participantes).
  voiceMode: 'genero',
  // Qué hacer con varios participantes de distinto género en modo "genero".
  mixedStrategy: 'replica', // 'replica' | 'otro'
  // Voces elegidas por idioma de salida y género: { es: { hombre, mujer, otro }, en: {...} }
  voicesByLang: {},
  duckLevel: 15, // % de volumen original mientras traduce
  duckOnlyWhileSpeaking: false,
  myOriginalLevel: 0, // % de mi voz original que se oye de fondo al otro lado
  showSubtitles: true,
  antiEcho: true, // no traducir mi micro mientras la IA me habla (evita que el otro se oiga a sí mismo)
};

export async function loadSettings() {
  const s = await chrome.storage.local.get({ ...DEFAULTS, voices: null, voiceCatalog: null });
  s.catalog = s.voiceCatalog?.voices || [];
  delete s.voiceCatalog;
  // Migración desde la v0.2: voces sin idioma → se usan como valor por defecto.
  s.legacyVoices = s.voices || {};
  delete s.voices;
  s.voicesByLang = s.voicesByLang || {};
  return s;
}

/** Voz para un idioma de salida y un género. */
export function voiceFor(s, lang, gender) {
  const chosen = s.voicesByLang?.[lang]?.[gender];
  if (chosen) return chosen;
  // Sin elección: la primera voz de la biblioteca en ese idioma y género
  // (para español, primero las de España).
  if (s.catalog?.length) {
    const exact = voicesFor(s.catalog, lang, gender).find((v) => v.gender === gender);
    if (exact) return exact.id;
  }
  return s.legacyVoices?.[gender] || DEFAULT_VOICES[gender];
}

/** Ajustes listos para el motor de audio: voces resueltas y sin el catálogo (pesa mucho). */
export function forEngine(s) {
  const out = { ...s, voicesByLang: structuredClone(s.voicesByLang || {}) };
  for (const lang of [s.myLang, s.theirLang]) {
    out.voicesByLang[lang] = out.voicesByLang[lang] || {};
    for (const g of ['hombre', 'mujer', 'otro']) out.voicesByLang[lang][g] = voiceFor(s, lang, g);
  }
  delete out.catalog;
  return out;
}

/** Géneros que necesitan voz al otro lado ('' = réplica de voz). */
export function themGender(s) {
  const genders = new Set((s.participants || []).map((p) => p.gender).filter(Boolean));
  if (genders.size === 0) return 'otro';
  if (genders.size === 1) return [...genders][0];
  // Varias personas de distinto género: una sola voz fija no puede representarlas
  // (la API no permite cambiar de voz a mitad de sesión).
  return s.mixedStrategy === 'otro' ? 'otro' : '';
}

/** Devuelve el nombre de voz, o '' para usar la réplica de voz del hablante. */
export function voiceForMe(s) {
  if (s.voiceMode === 'replica') return '';
  return voiceFor(s, s.theirLang, s.myGender); // me oyen en SU idioma
}

export function voiceForThem(s) {
  if (s.voiceMode === 'replica') return '';
  const g = themGender(s);
  return g ? voiceFor(s, s.myLang, g) : ''; // les oigo en MI idioma
}

function names(s) {
  return (s.participants || []).map((p) => p.name?.trim()).filter(Boolean);
}

// La instrucción debe ir en el idioma de destino de cada sesión.
function instruction(targetLang, s) {
  const n = names(s);
  const count = (s.participants || []).length;
  if (targetLang === 'es') {
    let t = 'Traduce de forma natural y conversacional, como un intérprete humano.';
    if (count > 1) t += ` En la llamada hay ${count} personas además de mí.`;
    if (n.length) t += ` Nombres de los participantes (no los traduzcas): ${n.join(', ')}.`;
    return t;
  }
  let t = 'Translate naturally and conversationally, like a human interpreter.';
  if (count > 1) t += ` There are ${count} other people on the call.`;
  if (n.length) t += ` Participant names (keep them unchanged): ${n.join(', ')}.`;
  return t;
}

export const instructionForIncoming = (s) => instruction(s.myLang, s);
export const instructionForOutgoing = (s) => instruction(s.theirLang, s);
