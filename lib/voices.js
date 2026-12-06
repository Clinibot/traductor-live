// Catálogo de voces de Google (GET /v1beta/voices?type=prebuilt), filtrado por idioma y género.
// La API no documenta los campos exactos, así que la lectura es tolerante.

const API = 'https://generativelanguage.googleapis.com/v1beta/voices';

// Palabras que suelen aparecer en las descripciones ("Speaks Castilian Spanish (Castellano)").
const LANG_HINTS = {
  es: [/castilian/i, /spain/i, /castellano/i, /\bspanish\b/i, /español/i],
  en: [/\benglish\b/i, /united states/i, /united kingdom/i, /\bamerican\b/i, /\bbritish\b/i],
  fr: [/\bfrench\b/i, /france/i],
  de: [/\bgerman\b/i, /germany/i],
  it: [/\bitalian\b/i, /italy/i],
  'pt-BR': [/brazil/i, /brazilian/i],
  'pt-PT': [/portugal/i, /european portuguese/i],
  ca: [/catalan/i, /català/i],
  nl: [/\bdutch\b/i, /netherlands/i],
  ja: [/japanese/i, /japan/i],
  'zh-Hans': [/mandarin/i, /chinese/i, /china/i],
};
// Para español preferimos España frente a Latinoamérica.
const PREFERRED = { es: [/castilian/i, /spain/i, /es-ES/i], en: [/united states/i, /en-US/i] };

function pick(obj, keys) {
  for (const k of keys) if (obj?.[k] != null && obj[k] !== '') return obj[k];
  return '';
}

function inferGender(v, text) {
  const g = String(pick(v, ['gender', 'ssmlGender', 'voiceGender'])).toLowerCase();
  if (/fem|woman|mujer/.test(g)) return 'mujer';
  if (/male|man|hombre/.test(g) && !/fem/.test(g)) return 'hombre';
  if (/neutral|other|unspecified/.test(g)) return 'otro';
  if (/\b(woman|female|girl|lady|she|her|mujer|actress|mother|grandmother|daughter|sister)\b/i.test(text)) return 'mujer';
  if (/\b(man|male|boy|guy|he|his|hombre|actor|father|grandfather|son|brother)\b/i.test(text)) return 'hombre';
  return 'otro';
}

function findUrl(v) {
  for (const [k, val] of Object.entries(v || {})) {
    if (typeof val === 'string' && /^https?:\/\//.test(val) && /(sample|preview|audio|uri|url)/i.test(k)) return val;
  }
  return '';
}

export function normalizeVoice(v) {
  const rawName = String(pick(v, ['voiceName', 'name', 'voiceId', 'id']));
  const id = rawName.replace(/^voices\//, '');
  const label = String(pick(v, ['displayName', 'title', 'label'])) || id;
  const description = String(pick(v, ['description', 'summary']));
  const langs = [].concat(pick(v, ['languageCodes', 'languageCode', 'languages', 'locale']) || []).map(String);
  const text = `${label} ${description} ${langs.join(' ')}`;
  return { id, label, description, langs, gender: inferGender(v, text), sample: findUrl(v) };
}

export function matchesLang(voice, lang) {
  const base = lang.split('-')[0].toLowerCase();
  if (voice.langs.some((l) => l.toLowerCase() === lang.toLowerCase() || l.toLowerCase().split('-')[0] === base)) return true;
  const text = `${voice.label} ${voice.description}`;
  return (LANG_HINTS[lang] || LANG_HINTS[base] || []).some((re) => re.test(text));
}

function preferredScore(voice, lang) {
  const text = `${voice.description} ${voice.langs.join(' ')}`;
  return (PREFERRED[lang] || []).some((re) => re.test(text)) ? 0 : 1;
}

/** Voces para un idioma y género, primero las preferidas (p. ej. España para español). */
export function voicesFor(catalog, lang, gender) {
  const inLang = catalog.filter((v) => matchesLang(v, lang));
  const byGender = gender ? inLang.filter((v) => v.gender === gender) : inLang;
  const list = byGender.length ? byGender : inLang;
  return list.sort((a, b) => preferredScore(a, lang) - preferredScore(b, lang) || a.label.localeCompare(b.label, 'es', { numeric: true }));
}

/** Descarga el catálogo completo (paginado). Devuelve también una muestra en bruto para depurar. */
export async function fetchCatalog(apiKey) {
  const out = [];
  let token = '';
  let rawSample = null;
  for (let page = 0; page < 20; page++) {
    const url = `${API}?type=prebuilt&pageSize=1000&key=${encodeURIComponent(apiKey)}${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
    const r = await fetch(url);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || `HTTP ${r.status}`);
    const list = data.voices || data.prebuiltVoices || [];
    if (!rawSample && list.length) rawSample = list.slice(0, 2);
    for (const v of list) {
      const n = normalizeVoice(v);
      if (n.id) out.push(n);
    }
    token = data.nextPageToken;
    if (!token) break;
  }
  return { voices: out, rawSample };
}
