// Which song is playing in this clip? A machine sends ~20 s of a reel's sound (base64). Gemini
// writes down the words it hears and suggests songs; a suggestion is accepted only when those
// words really appear in that song's published lyrics (LRCLIB). Guessing from the sound alone
// proved unreliable, so an instrumental clip, or one with no clear words, is answered "unknown".
import { cors, signedIn, gemini, clean, words, match, lrclib } from './_gemini.js'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } }

export default async function handler(req, res) {
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!(await signedIn(req))) return res.status(401).json({ error: 'Sign in first' })
  const audio = clean(req.body?.audio)
  const mime = /^audio\/[a-z0-9.+-]+$/.test(req.body?.mime || '') ? req.body.mime : 'audio/mp3'
  if (!audio || audio.length > 1_900_000) return res.status(400).json({ error: 'Send 5 to 30 seconds of audio' })
  const hint = clean(req.body?.hint).slice(0, 300)
  const heard = await gemini([
    { inline_data: { mime_type: mime, data: audio } },
    { text: `This is a clip from a social media video with a song in it; people may talk over it. 1) Write down only the SUNG lyrics you can hear, word for word, in Latin letters (transliterate Hindi, Punjabi and other languages). Leave it empty if nothing is sung clearly. 2) Suggest up to 5 released songs these lyrics could be from.${hint ? ` The post says: "${hint}".` : ''}` },
  ], { type: 'OBJECT', properties: { lyrics: { type: 'STRING' }, guesses: { type: 'ARRAY', items: { type: 'OBJECT', properties: { artist: { type: 'STRING' }, title: { type: 'STRING' } }, required: ['title'] } } }, required: ['lyrics'] })
  if (!heard) return res.status(503).json({ error: 'Song recognition is not available right now' })
  const sung = clean(heard.lyrics)
  if (words(sung).length < 4) return res.status(200).json({ known: false, reason: 'no clear lyrics' })
  const checked = await Promise.all((heard.guesses || []).slice(0, 5).map(async (g) => {
    const hit = await lrclib(clean(g.artist), clean(g.title))
    return hit ? { artist: clean(hit.artistName), title: clean(hit.trackName), score: match(sung, hit.plainLyrics) } : null
  }))
  // Hindi and Punjabi lyrics are often stored in their own script, so "the title is sung in the
  // clip" also counts (spelling-tolerant: raabta = rabta). Most songs sing their title.
  const loose = (t) => words(t).map((w) => w.replace(/(.)\1+/g, '$1').replace(/[aeiou]+/g, 'a'))
  const heardSet = new Set(loose(sung))
  const titleSung = (t) => { const ws = loose(String(t).replace(/\(.*?\)|\[.*?\]|-.*$/g, '')); return ws.length > 0 && ws.every((w) => heardSet.has(w)) }
  for (const c of checked) if (c && c.score < 0.5 && titleSung(c.title)) c.score = 0.55
  const fromGuess = (heard.guesses || []).find((g) => titleSung(g.title))
  let best = checked.filter(Boolean).sort((a, b) => b.score - a.score)[0]
  if ((!best || best.score < 0.5) && fromGuess) best = { artist: clean(fromGuess.artist), title: clean(fromGuess.title), score: 0.55 }
  if (!best || best.score < 0.5) {
    // A second try from the words alone, the same way the lyrics search works.
    const more = await gemini([{ text: `Which released songs contain these sung lyrics (Latin letters, may be Hindi or Punjabi, may have mistakes)? "${sung.slice(0, 300)}". List up to 5, most likely first.` }],
      { type: 'ARRAY', items: { type: 'OBJECT', properties: { artist: { type: 'STRING' }, title: { type: 'STRING' } }, required: ['title'] } })
    const again = await Promise.all((more || []).slice(0, 5).map(async (g) => {
      const hit = await lrclib(clean(g.artist), clean(g.title))
      return hit ? { artist: clean(hit.artistName), title: clean(hit.trackName), score: match(sung, hit.plainLyrics) } : (titleSung(g.title) ? { artist: clean(g.artist), title: clean(g.title), score: 0.55 } : null)
    }))
    best = [best, ...again].filter(Boolean).sort((x, y) => y.score - x.score)[0]
  }
  if (!best || best.score < 0.5) return res.status(200).json({ known: false, heard: sung.slice(0, 200) })
  // Guesses sometimes copy the caption: "Singer, Composer, Film Name, 2026". Drop years and names
  // already in the title ("Phir Se (From "Film Name")") so the tag is only the people.
  const inTitle = best.title.toLowerCase()
  const parts = [...new Set(best.artist.split(/\s*,\s*/))].filter((p) => p && !/^\d{4}$/.test(p) && !inTitle.includes(p.toLowerCase()))
  const artist = (parts.length ? parts : [best.artist]).join(', ')
  return res.status(200).json({ known: true, artist, title: best.title, confidence: best.score >= 0.75 ? 'high' : 'medium', heard: sung.slice(0, 200) })
}
