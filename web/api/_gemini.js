// Shared by the API functions: who is asking, and one call to Gemini that must answer in JSON.
export const clean = (s) => String(s || '').trim()

/** True when the request carries a signed-in SheroFetch session (a member or a machine). */
export async function signedIn(req) {
  const token = clean(req.headers.authorization).replace(/^Bearer\s+/i, '')
  const url = process.env.VITE_SUPABASE_URL
  if (!token || !url) return false
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: process.env.VITE_SUPABASE_KEY, authorization: `Bearer ${token}` } })
  return r.ok
}

/** parts: Gemini content parts; schema: the JSON shape wanted. Null when there is no key or no answer. */
export async function gemini(parts, schema) {
  const key = process.env.GEMINI_API_KEY
  if (!key) return null
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 } }),
  })
  if (!r.ok) return null
  try { return JSON.parse((await r.json()).candidates[0].content.parts[0].text) } catch { return null }
}

export function cors(req, res) {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', 'authorization, content-type')
  if (req.method === 'OPTIONS') { res.status(204).end(); return true }
  return false
}

/* ---- checking a song against its real lyrics (LRCLIB) ---- */
export const words = (s) => clean(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ऀ-ॿ ]+/g, ' ').split(/\s+/).filter(Boolean)

/** Share of the line's words found, in order, in the lyrics (handles small typos in the rest). */
// Hindi (and other Devanagari) lyrics are compared by their consonant "skeleton", so the way a
// person types a word in Latin letters still matches: rabta = रब्ता, mein = में, khayal = ख़याल.
const DEVA = { 'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'ङ': 'n', 'च': 'c', 'छ': 'c', 'ज': 'j', 'झ': 'j', 'ञ': 'n', 'ट': 't', 'ठ': 't', 'ड': 'd', 'ढ': 'd', 'ण': 'n',
  'त': 't', 'थ': 't', 'द': 'd', 'ध': 'd', 'न': 'n', 'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'b', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 's', 'ष': 's', 'स': 's', 'ह': '',
  'ं': 'n', 'ँ': 'n', 'ड़': 'r', 'ढ़': 'r', 'क़': 'k', 'ख़': 'k', 'ग़': 'g', 'ज़': 'j', 'फ़': 'f' }
const fromDeva = (w) => [...w.normalize('NFC')].map((c) => (c in DEVA ? DEVA[c] : /[\u0900-\u097f]/.test(c) ? '' : c)).join('')
const skel = (w) => (/[\u0900-\u097f]/.test(w) ? fromDeva(w) : w.replace(/ch/g, 'c').replace(/sh/g, 's').replace(/ph/g, 'f').replace(/[wv]/g, 'v').replace(/z/g, 'j').replace(/q/g, 'k').replace(/h/g, '').replace(/[aeiou]/g, ''))
  .replace(/(.)\1+/g, '$1')

/** Share of the line's words found, in order, in the lyrics (handles small typos in the rest). */
export function match(line, lyrics) {
  const deva = /[\u0900-\u097f]/.test(lyrics)
  const prep = (t) => (deva ? words(t).map(skel).filter(Boolean) : words(t))
  const want = prep(line)
  const have = prep(lyrics)
  if (!want.length || !have.length) return 0
  let best = 0
  for (let i = 0; i < have.length; i++) {
    let k = 0
    for (let j = i; j < have.length && k < want.length && j < i + want.length * 2; j++) if (have[j] === want[k]) k++
    best = Math.max(best, k / want.length)
    if (best === 1) break
  }
  return best
}

export async function lrclib(artist, title) {
  const get = async (params) => {
    try {
      const r = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(params)}`, { headers: { 'user-agent': 'SheroFetch (lyrics search)' } })
      return r.ok ? (await r.json()).filter((x) => x.plainLyrics) : []
    } catch { return [] }
  }
  const exact = await get({ track_name: title, artist_name: artist })
  if (exact.length) return exact[0]
  // Artists are often spelled differently (Arijit Singh, Pritam & Arijit Singh); the title alone,
  // then the closest artist name.
  const loose = await get({ q: title })
  const a = clean(artist).toLowerCase().split(/[,&]/)[0].trim()
  return loose.find((x) => a && clean(x.artistName).toLowerCase().includes(a)) || loose[0] || null
}

