// Reads a list of songs from a file: an Exportify CSV of Spotify Liked Songs, Spotify's own data
// export (YourLibrary.json), or plain text with one "Artist - Title" per line.
// Returns [{ artist, title, album, duration }].

/** CSV rows, with quoted fields that may hold commas, quotes ("") and line breaks. */
function csvRows(text) {
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false; else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = '' }
    else field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}

// The first name that matches wins (exact before prefix); links and ids are never the column wanted.
function pick(head, ...names) {
  const ok = (h) => !/uri|url|\bid\b/.test(h)
  for (const n of names) { const i = head.findIndex((h) => ok(h) && h === n); if (i >= 0) return i }
  for (const n of names) { const i = head.findIndex((h) => ok(h) && h.startsWith(n)); if (i >= 0) return i }
  return -1
}
const firstArtist = (s) => String(s || '').split(/;|\|/)[0].trim()

export function readSongList(text, name = '') {
  const t = String(text || '').replace(/^﻿/, '')
  if (/\.json$/i.test(name) || /^\s*[[{]/.test(t)) {
    try {
      const data = JSON.parse(t)
      const list = Array.isArray(data) ? data : data.tracks || data.items || []
      return list.map((x) => ({
        artist: firstArtist(x.artist || x.artistName || x.artists?.[0]?.name),
        title: String(x.track || x.trackName || x.title || x.name || '').trim(),
        album: String(x.album || x.albumName || x.album?.name || '').trim() || null,
        duration: Math.round((x.duration_ms || x.msPlayed || 0) / 1000) || null,
      })).filter((x) => x.title)
    } catch { return [] }
  }
  const rows = csvRows(t)
  if (rows.length > 1) {
    const head = rows[0].map((h) => h.trim().toLowerCase())
    const ti = pick(head, 'track name', 'title', 'song', 'name', 'track')
    const ai = pick(head, 'artist name', 'artist', 'artists')
    if (ti >= 0 && ai >= 0) {
      const al = pick(head, 'album name', 'album')
      const du = pick(head, 'duration (ms)', 'duration_ms', 'track duration')
      return rows.slice(1).map((r) => ({
        artist: firstArtist(r[ai]).split(/,\s*/)[0],
        title: String(r[ti] || '').trim(),
        album: al >= 0 ? String(r[al] || '').trim() || null : null,
        duration: du >= 0 ? Math.round(Number(r[du]) / 1000) || null : null,
      })).filter((x) => x.title)
    }
  }
  // plain text: "Artist - Title" per line
  return t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [a, ...rest] = l.split(' - ')
    return rest.length ? { artist: a.trim(), title: rest.join(' - ').trim(), album: null, duration: null } : null
  }).filter(Boolean)
}
