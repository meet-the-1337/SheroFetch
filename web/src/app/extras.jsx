// Parties (playlists friends build together), Shero Wrapped (your year in songs), and sharing the
// phone's music with a PC over Wi-Fi.
import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { rpc } from '../lib/supabase.js'
import { isNative, startWifiShare, stopWifiShare } from '../lib/native.js'

/* ---------------------------------------------------------------- parties */

let partiesCache = null
export function useParties() {
  const [list, setList] = useState(partiesCache)
  const load = () => rpc('my_parties').then((p) => { partiesCache = p || []; setList(partiesCache) }).catch(() => setList([]))
  useEffect(() => { load() }, [])
  return [list, load]
}

export function Parties({ setNote }) {
  const [list, load] = useParties()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  async function run(fn, done) {
    setBusy(true)
    try { const r = await fn(); await load(); if (done) setNote(done(r)) } catch (e) { setNote(String(e?.message || e)) } finally { setBusy(false) }
  }
  const invite = (p) => {
    const text = `Join my SheroFetch party “${p.name}” with the code ${p.code}`
    if (navigator.share) navigator.share({ text }).catch(() => {})
    else navigator.clipboard?.writeText(text).then(() => setNote('Party code copied. Send it to your friends.'))
  }
  return (
    <div className="parties">
      <div>
        <h2>Parties</h2>
        <p className="muted small">A playlist you build with friends. Everyone adds songs from their library, and everyone gets them all, with nothing downloaded twice. Kanpai!</p>
      </div>
      <div className="parties__forms">
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(() => rpc('create_party', { p_name: name.trim() }), (c) => { setName(''); return `Party started. Its code is ${c}: send it to your friends.` }) }}>
          <input className="field field--small" placeholder="Name, like “Road trip”" aria-label="Party name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn--primary" type="submit" disabled={busy || !name.trim()}>Start a party</button>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) run(() => rpc('join_party', { p_code: code.trim() }), () => { setCode(''); return 'Joined. Tap “Get all songs” to bring the party’s songs into your library.' }) }}>
          <input className="field field--small" placeholder="Code from a friend" aria-label="Party code" maxLength={12} autoCapitalize="none" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn" type="submit" disabled={busy || !code.trim()}>Join</button>
        </form>
      </div>
      {list?.length > 0 && (
        <ul className="parties__list">
          {list.map((p) => (
            <li key={p.id}>
              <button className="parties__head" type="button" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <b>{p.name}</b>
                <span className="muted small">{p.songs.length} {p.songs.length === 1 ? 'song' : 'songs'}, {(p.members || []).join(', ')}</span>
              </button>
              <div className="parties__acts">
                <button className="btn btn--primary" type="button" disabled={busy} onClick={() => run(() => rpc('party_sync', { p_party: p.id }), (n) => (n ? `${n} new ${n === 1 ? 'song' : 'songs'} from “${p.name}” are in your library, under Playlists.` : 'You already have every song in this party.'))}>Get all songs</button>
                <button className="btn" type="button" onClick={() => invite(p)}>Invite ({p.code})</button>
                <button className="btn btn--ghost" type="button" disabled={busy} onClick={() => { if (confirm(`Leave “${p.name}”? Songs you already got stay in your library.`)) run(() => rpc('leave_party', { p_party: p.id }), () => `You left “${p.name}”.`) }}>Leave</button>
              </div>
              {open === p.id && (
                <ol className="parties__songs">
                  {p.songs.length === 0 && <li className="muted small">No songs yet. Add one from a song’s ⋯ menu.</li>}
                  {p.songs.map((s) => <li key={s.key}><b>{s.track}</b> <span className="muted small">{s.artist}, added by {s.by}</span></li>)}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** In a song's ⋯ menu: put it in one of my parties. */
export function AddToParty({ j, onClose }) {
  const [list] = useParties()
  const [msg, setMsg] = useState('')
  async function add(p) {
    try {
      const fresh = await rpc('add_to_party', { p_party: p.id, p_job: j.id })
      setMsg(fresh ? `Added to “${p.name}”.` : `“${p.name}” already has this song.`)
    } catch (e) { setMsg(String(e?.message || e)) }
  }
  return (
    <div className="rowpanel">
      <p><b>Add “{j.result?.track || j.title}” to a party</b></p>
      {list === null ? <p className="muted small">Loading…</p>
        : list.length === 0 ? <p className="muted small">No parties yet. Start one under Library, Playlists.</p>
        : <div className="rowpanel__acts">{list.map((p) => <button key={p.id} className="btn" type="button" onClick={() => add(p)}>{p.name}</button>)}</div>}
      <div className="rowpanel__acts"><button className="btn btn--ghost" type="button" onClick={onClose}>Close</button></div>
      <p className="help" aria-live="polite">{msg}</p>
    </div>
  )
}

/* ---------------------------------------------------------------- Shero Wrapped */

const MOOD_WORDS = { romantic: 'doki doki', sad: 'a little sniffly', happy: 'all smiles', chill: 'kotatsu-calm', energetic: 'full genki', party: 'matsuri mode', nostalgic: 'old photo album', devotional: 'temple-bell quiet', motivational: 'ganbatte!', dark: 'midnight', angry: 'grrr' }

function countBy(list, key) {
  const m = new Map()
  for (const x of list) for (const k of [].concat(key(x)).filter(Boolean)) m.set(k, (m.get(k) || 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}

export function useWrapped(songs) {
  return useMemo(() => {
    const year = new Date().getFullYear()
    const mine = songs.filter((s) => new Date(s.j.finished_at || 0).getFullYear() === year)
    if (!mine.length) return { year, count: 0 }
    const artists = countBy(mine, (s) => String(s.r.artist || '').split(/\s*(?:,|&|\bfeat\.?|\bx\b)\s*/i)[0])
    const moods = countBy(mine, (s) => s.tags?.mood)
    const genres = countBy(mine, (s) => s.tags?.genre)
    const langs = countBy(mine, (s) => s.tags?.language)
    const months = countBy(mine, (s) => new Date(s.j.finished_at).toLocaleString('en', { month: 'long' }))
    const first = mine.slice().sort((a, b) => new Date(a.j.finished_at) - new Date(b.j.finished_at))[0]
    const minutes = Math.round(mine.reduce((a, s) => a + (s.r.duration || 0), 0) / 60)
    return { year, count: mine.length, minutes, artists: artists.slice(0, 5), mood: moods[0]?.[0], genre: genres[0]?.[0], languages: langs.slice(0, 3), month: months[0]?.[0], first }
  }, [songs])
}

/** Draws the year as a picture to send to friends. */
function wrappedPicture(w) {
  const c = document.createElement('canvas')
  c.width = 1080; c.height = 1350
  const g = c.getContext('2d')
  g.fillStyle = '#F8F1E4'; g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#B3261E'; g.fillRect(0, 0, c.width, 26)
  g.fillStyle = '#2B1F17'
  g.font = '700 46px system-ui, sans-serif'; g.fillText(`SheroFetch Wrapped ${w.year}`, 72, 130)
  g.font = '800 150px system-ui, sans-serif'; g.fillText(String(w.count), 72, 320)
  g.font = '500 40px system-ui, sans-serif'; g.fillText(`songs fetched, ${w.minutes} minutes of music`, 72, 380)
  g.font = '700 38px system-ui, sans-serif'; g.fillStyle = '#B3261E'; g.fillText('Top artists', 72, 490)
  g.fillStyle = '#2B1F17'; g.font = '500 44px system-ui, sans-serif'
  w.artists.forEach(([a, n], i) => g.fillText(`${i + 1}. ${a}  (${n})`, 72, 560 + i * 64))
  let y = 560 + w.artists.length * 64 + 60
  const line = (label, value) => { if (!value) return; g.fillStyle = '#B3261E'; g.font = '700 34px system-ui, sans-serif'; g.fillText(label, 72, y); g.fillStyle = '#2B1F17'; g.font = '500 42px system-ui, sans-serif'; g.fillText(value, 72, y + 52); y += 124 }
  line('Mood of the year', w.mood && `${w.mood[0].toUpperCase()}${w.mood.slice(1)}, ${MOOD_WORDS[w.mood] || 'sugoi'}`)
  line('Top genre', w.genre)
  line('Busiest month', w.month)
  g.fillStyle = '#6B5A4C'; g.font = '500 30px system-ui, sans-serif'; g.fillText('Fetched by Shero, the crayon pup. Otsukaresama!', 72, 1290)
  return new Promise((r) => c.toBlob(r, 'image/png'))
}

export function Wrapped({ songs, onClose }) {
  const w = useWrapped(songs)
  const ref = useRef(null)
  useEffect(() => { ref.current?.focus(); const k = (e) => { if (e.key === 'Escape') onClose() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function share() {
    const blob = await wrappedPicture(w)
    const file = new File([blob], `SheroFetch-Wrapped-${w.year}.png`, { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file], text: `My ${w.year} in songs, fetched by Shero` }).catch(() => {}); return }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <div className="sheet" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet__box sheet__box--wide wrapped" role="dialog" aria-modal="true" aria-label={`Shero Wrapped ${w.year}`} tabIndex={-1} ref={ref}>
        <div className="sheet__head"><p className="sheet__step">Shero Wrapped {w.year}</p><button className="btn btn--ghost" type="button" onClick={onClose}>Close</button></div>
        {!w.count ? <p className="sheet__body">No songs this year yet. Fetch a few and come back. Mata ne!</p> : (
          <>
            <p className="wrapped__big">{w.count}</p>
            <p className="sheet__body">songs fetched this year, {w.minutes} minutes of music. Sugoi!</p>
            <div className="wrapped__grid">
              <section><h3>Top artists</h3><ol>{w.artists.map(([a, n]) => <li key={a}>{a} <span className="muted">{n}</span></li>)}</ol></section>
              {w.mood && <section><h3>Mood of the year</h3><p className="wrapped__word">{w.mood}</p><p className="muted small">{MOOD_WORDS[w.mood] || 'sugoi'}</p></section>}
              {w.genre && <section><h3>Top genre</h3><p className="wrapped__word">{w.genre}</p></section>}
              {w.languages?.length > 0 && <section><h3>Languages</h3><p className="wrapped__word">{w.languages.map(([l]) => l).join(', ')}</p></section>}
              {w.month && <section><h3>Busiest month</h3><p className="wrapped__word">{w.month}</p></section>}
              {w.first && <section><h3>First song of the year</h3><p className="wrapped__word">{w.first.r.track}</p><p className="muted small">{w.first.r.artist}</p></section>}
            </div>
            <div className="sheet__acts"><button className="btn btn--primary" type="button" onClick={share}>Share my year</button></div>
          </>
        )}
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- phone to PC over Wi-Fi */

export function WifiPanel() {
  const [url, setUrl] = useState(null)
  const [qr, setQr] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => () => { stopWifiShare() }, [])
  if (!isNative) return null
  async function start() {
    setErr('')
    try {
      const r = await startWifiShare()
      setUrl(r.url)
      setQr(await QRCode.toDataURL(r.url, { margin: 1, width: 360, color: { dark: '#2B1F17', light: '#FFFDF8' } }))
    } catch (e) { setErr(String(e?.message || e)) }
  }
  return (
    <div className="wifi">
      <div>
        <h2>Send to PC over Wi-Fi</h2>
        <p className="muted small">No cable, no cloud. The PC must be on the same Wi-Fi. Keep this screen open while copying.</p>
      </div>
      {!url ? <button className="btn btn--primary" type="button" onClick={start}>Start sharing</button> : (
        <div className="wifi__on">
          {qr && <img src={qr} alt={`QR code for ${url}`} width="180" height="180" />}
          <div>
            <p className="small">Scan the code with any camera, or type this address into the PC’s browser:</p>
            <p className="wifi__url">{url}</p>
            <p className="muted small">On that page: download everything as a zip, single songs, or send songs from the PC to this phone.</p>
            <button className="btn" type="button" onClick={() => { stopWifiShare(); setUrl(null); setQr(null) }}>Stop sharing</button>
          </div>
        </div>
      )}
      {err && <p className="err small" role="alert">{err}</p>}
    </div>
  )
}
