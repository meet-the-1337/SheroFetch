// Find a song from a line of its lyrics. Gemini suggests songs; each suggestion is checked against
// the real lyrics on LRCLIB, so only songs that really contain the line are returned first.
import { cors, signedIn, gemini, clean, words, match, lrclib } from './_gemini.js'

export default async function handler(req, res) {
  if (cors(req, res)) return
  const line = clean(req.query?.q).slice(0, 200)
  if (words(line).length < 3) return res.status(400).json({ error: 'Type at least three words of the lyrics' })
  if (!(await signedIn(req))) return res.status(401).json({ error: 'Sign in first' })
  const ans = await gemini([{ text: `Which songs contain this lyric line (it may be slightly misremembered, and may be Hindi, Punjabi or another language written in Latin letters)? "${line}". List up to 5 candidates, most likely first, with the main artist and the title as released.` }],
    { type: 'ARRAY', items: { type: 'OBJECT', properties: { artist: { type: 'STRING' }, title: { type: 'STRING' } }, required: ['artist', 'title'] } })
  if (!ans) return res.status(503).json({ error: 'Lyrics search is not available right now' })
  const checked = await Promise.all(ans.slice(0, 5).map(async (c) => {
    const hit = await lrclib(c.artist, c.title)
    const score = hit ? match(line, hit.plainLyrics) : 0
    return { artist: clean(hit?.artistName || c.artist), title: clean(hit?.trackName || c.title), album: clean(hit?.albumName), duration: hit?.duration || 0, verified: score >= 0.7, score: Math.round(score * 100) }
  }))
  checked.sort((a, b) => b.verified - a.verified || b.score - a.score)
  res.setHeader('cache-control', 'private, max-age=3600')
  return res.status(200).json({ results: checked })
}
