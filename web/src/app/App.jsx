import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, rpc, emailFor, explainAuthError } from '../lib/supabase.js'
import { hasBackend, FORMATS, FORMAT_CHOICES, OPUS_QUALITIES, savedFormat, saveFormat, SUPABASE_URL, SUPABASE_KEY } from '../lib/config.js'
import { crayonize } from '../lib/covers.js'
import { useSession, useJobs, useMachineLinks, useOnline, fileUrl, thumbUrl, machineName, fmtTime, parseLrc, loadLrc, explainFailure } from './data.js'
import { usePlaylists, PlaylistCard, FailHelp } from './lists.jsx'
import { Library, Cover, useAutoSave, PLACEHOLDER_ALBUMS } from './library.jsx'
import { Devices, DeviceChoice, deviceChoiceMade, useMachines } from './devices.jsx'
import { THEMES, getTheme, setTheme } from '../lib/theme.js'
import { isNative, apiUrl, siteUrl, localSrc, phoneSongs, readLocalText, outbox, setOutbox, addToOutbox, mirrorMedia, onShare, enableReadyNotes, stopReadyNotes, markSeen, listen, canListen, onAction, updateWidget } from '../lib/native.js'
import { Guide, Help, welcomed } from './guide.jsx'
import { readSongList } from './songlist.js'

const TABS = [['fetch', 'Fetch'], ['queue', 'Queue'], ['library', 'Library'], ['devices', 'Devices']]

// Links: anything starting with http is fetched as a link. Playlists and albums fetch every song
// in them; a single song (YouTube, Spotify track, Instagram reel...) is one song.
const ANY_LINK = /^https?:\/\/\S+$/i
const LIST_LINK = /spotify\.com\/(intl-[a-z]+\/)?(playlist|album)\/|youtube\.com\/playlist|music\.apple\.com\/.+\/(playlist|album)\/|jiosaavn\.com\/(featured|album|s\/playlist)\//i
export const linkKind = (u) => (LIST_LINK.test(u) && !/[?&](v|i)=/.test(u) ? 'playlist' : /youtube\.com\/watch.*[?&]list=/.test(u) && !/[?&]v=/.test(u) ? 'playlist' : 'track')
const SOCIAL = /instagram\.com|tiktok\.com|facebook\.com|fb\.watch|snapchat\.com/i
const firstLink = (text) => (String(text || '').match(/https?:\/\/\S+/) || [''])[0].replace(/[).,]+$/, '')
// Only "(From ...)" and "(feat. ...)" are dropped: a remix, live or lofi version is a different song.
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[([]\s*(from|feat\.?|ft\.?|featuring)\b[^)\]]*[)\]]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
export const songKey = (artist, title) => `${norm(String(artist || '').split(/,|&| feat/i)[0])}|${norm(title)}`

export function App() {
  const online = useOnline()
  const { session, profile, profileError, cachedProfile } = useSession(online)
  const [localOnly, setLocalOnly] = useState(false)
  if (!hasBackend) return <Center><p>This copy of SheroFetch is not connected to its server yet.</p></Center>
  if (session === undefined) return <Center><p className="muted">Waking Shero up…</p></Center>
  // In the Android app nothing here needs a signal: with no connection, or no answer from the
  // server, it opens on the songs already on the phone and keeps new requests until it is back.
  if (isNative && !session && localOnly) return <Offline profile={null} signedIn={false} onBack={() => setLocalOnly(false)} />
  if (isNative && (!online || profileError)) return <Offline profile={profile || cachedProfile()} signedIn={Boolean(session)} />
  if (!session) return <Auth onPhoneSongs={isNative ? () => setLocalOnly(true) : null} />
  if (profileError) return <Center><p>Cannot reach Shero’s server right now. Check your connection and reload.</p></Center>
  if (!profile) return <Center><p className="muted">Loading your account…</p></Center>
  if (profile.disabled) return <Center><p>Your account is paused. Ask the owner to switch it back on.</p><SignOut /></Center>
  if (profile.role === 'worker') return <Center><p>This is a machine account; it cannot use the app.</p><SignOut /></Center>
  return <Shell profile={profile} />
}


function Center({ children }) {
  return <main className="center"><a className="wordmark" href={siteUrl('/')}>SheroFetch</a>{children}</main>
}

function LookSwitch() {
  const [t, setT] = useState(getTheme)
  useEffect(() => { const on = (e) => setT(e.detail); addEventListener('sf-theme', on); return () => removeEventListener('sf-theme', on) }, [])
  return (
    <div className="looks" role="group" aria-label="Site look">
      {THEMES.map((x) => <button key={x.id} type="button" aria-pressed={t === x.id} onClick={() => setTheme(x.id)}>{x.label}</button>)}
    </div>
  )
}

function SignOut() {
  return <button className="btn btn--quiet" type="button" onClick={() => { stopReadyNotes(); supabase.auth.signOut() }}>Sign out</button>
}

/* ------------------------------------------------------------------ sign in and join */

function Auth({ onPhoneSongs }) {
  // An invite link (/app?invite=CODE) opens the join form with the code already filled in.
  const invited = new URLSearchParams(location.search).get('invite') || ''
  const [mode, setMode] = useState(location.hash === '#join' || invited ? 'join' : 'signin')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [form, setForm] = useState({ username: '', password: '', code: invited })
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    setMsg('')
    const username = form.username.trim().toLowerCase()
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return setMsg('Usernames are 3 to 20 letters, digits or underscores.')
    if (form.password.length < 8) return setMsg('Passwords need at least 8 characters.')
    setBusy(true)
    try {
      if (mode === 'join') {
        const code = form.code.trim().toLowerCase()
        if (!(await rpc('check_invite', { p_code: code }))) throw new Error('invite_invalid')
        if (!(await rpc('username_free', { p_name: username }))) throw new Error('already registered')
        const { error } = await supabase.auth.signUp({ email: emailFor(username), password: form.password, options: { data: { username, invite_code: code } } })
        if (error) throw error
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: emailFor(username), password: form.password })
        if (error) throw error
      }
    } catch (err) {
      setMsg(explainAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth">
      <a className="wordmark" href={siteUrl('/')}>SheroFetch</a>
      <h1>{mode === 'join' ? 'Join with your invite' : 'Welcome back'}</h1>
      <div className="seg" role="tablist" aria-label="Sign in or join">
        <button type="button" role="tab" aria-selected={mode === 'signin'} onClick={() => { setMode('signin'); setMsg('') }}>Sign in</button>
        <button type="button" role="tab" aria-selected={mode === 'join'} onClick={() => { setMode('join'); setMsg('') }}>I have an invite</button>
      </div>
      <form className="stack" onSubmit={submit} noValidate>
        {mode === 'join' && (
          <label className="lbl">Invite code
            <input className="field" name="code" autoComplete="off" spellCheck="false" value={form.code} onChange={set('code')} placeholder="shero-xxxxx-xxxxx" required />
          </label>
        )}
        <label className="lbl">Username
          <input className="field" name="username" autoComplete="username" spellCheck="false" value={form.username} onChange={set('username')} required />
        </label>
        <label className="lbl">Password
          <input className="field" name="password" type="password" autoComplete={mode === 'join' ? 'new-password' : 'current-password'} value={form.password} onChange={set('password')} required />
        </label>
        <p className="help" role="alert">{msg}</p>
        <button className="btn btn--primary" type="submit" disabled={busy} aria-busy={busy}>{busy ? 'One moment…' : mode === 'join' ? 'Create my account' : 'Sign in'}</button>
      </form>
      <p className="muted small">No email needed. If you forget your password, the owner can reset it.</p>
      {onPhoneSongs && <button className="btn btn--ghost" type="button" onClick={onPhoneSongs}>Play songs already on this phone</button>}
    </main>
  )
}

/* ------------------------------------------------------------------ the shell */

function Shell({ profile }) {
  const [tab, setTab] = useState(() => (['queue', 'library', 'devices'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'fetch'))
  const { jobs, state } = useJobs(profile.id)
  const links = useMachineLinks()
  const [playing, setPlaying] = useState(null)
  const [incoming, setIncoming] = useState(null)
  const [sheet, setSheet] = useState(() => (welcomed() ? null : 'guide'))
  useAutoSave(jobs, links)
  // Each tab is a history step, so the phone's back button returns to the previous tab before
  // it leaves the app.
  const go = (t) => { if (t !== tab) history.pushState(null, '', `#${t}`); setTab(t); scrollTo({ top: 0 }) }
  useEffect(() => {
    const back = () => { const h = location.hash.slice(1); setTab(['queue', 'library', 'devices'].includes(h) ? h : 'fetch'); scrollTo({ top: 0 }) }
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])
  // A link shared to SheroFetch from another app opens the Fetch tab with it, ready to fetch.
  useEffect(() => onShare((text) => {
    const link = firstLink(text)
    setIncoming({ text: link || String(text).trim(), shared: true, at: Date.now() })
    setSheet(null)
    setTab('fetch')
  }), [])
  // Home-screen widget: its buttons open the app here, and it lists the last songs that arrived.
  const [voiceAt, setVoiceAt] = useState(0)
  useEffect(() => onAction((a) => {
    setSheet(null)
    if (a === 'library') { setTab('library'); return }
    setTab('fetch')
    if (a === 'voice') setVoiceAt(Date.now())
    else setTimeout(() => document.getElementById('appq')?.focus(), 300)
  }), [])
  useEffect(() => {
    if (!isNative || state !== 'ready') return
    const last = jobs.filter((j) => j.kind === 'track' && j.status === 'done').sort((a, b) => new Date(b.finished_at) - new Date(a.finished_at)).slice(0, 3)
    updateWidget(last.map((j) => ({ title: j.result?.track || j.title || j.query, artist: j.result?.artist || '' })))
  }, [jobs, state])
  // "Your song is ready" with the app closed: the background check needs this person's notify key.
  useEffect(() => {
    if (!isNative) return
    rpc('my_notify_key').then((k) => { if (k) enableReadyNotes(SUPABASE_URL, SUPABASE_KEY, k) }).catch(() => {})
  }, [])
  const running = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length
  const [held, setHeld] = useState(() => outbox().length)
  // "Yatta!" toast whenever one of my songs finishes while the app is open.
  const [toasts, setToasts] = useState([])
  const seen = useRef(null)
  useEffect(() => {
    const now = new Map(jobs.map((j) => [j.id, j.status]))
    if (seen.current) {
      for (const j of jobs) {
        if (j.kind === 'track' && j.status === 'done' && seen.current.get(j.id) && seen.current.get(j.id) !== 'done') {
          const id = `${j.id}-${Date.now()}`
          const name = j.result?.track || j.title || ''
          setToasts((t) => [...t.slice(-2), { id, text: `Yatta! ${name} is ready.` }])
          setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600)
          // Seen only when on screen; in the background the notification still tells the person.
          if (isNative && document.visibilityState === 'visible') markSeen()
          // On the website, a notification when the tab is in the background (if allowed).
          else if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try { new Notification('Yatta! Your song is ready', { body: `${name}${j.result?.artist ? `, ${j.result.artist}` : ''} is ready.`, icon: '/icons/icon-192.png', tag: j.id }) } catch { /* not allowed here */ }
          }
        }
      }
    }
    seen.current = now
  }, [jobs])

  // Requests made with no signal go into the queue as soon as the server answers again.
  useEffect(() => {
    let stop = false
    async function flush() {
      const rows = outbox()
      if (!rows.length) return
      const left = []
      for (const { _at, ...row } of rows) {
        if (stop) { left.push({ ...row, _at }); continue }
        const { error } = await supabase.from('jobs').insert(row)
        if (error && /fetch|network|failed/i.test(error.message)) left.push({ ...row, _at })
      }
      setOutbox(left)
      setHeld(left.length)
    }
    flush()
    addEventListener('online', flush)
    return () => { stop = true; removeEventListener('online', flush) }
  }, [])

  return (
    <div className="shell">
      <header className="bar">
        <a className="wordmark" href={siteUrl('/')}>SheroFetch</a>
        <nav className="tabs" aria-label="Sections">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
              {label}{id === 'queue' && running > 0 && <span key={running} className="count">{running}</span>}
            </button>
          ))}
        </nav>
        <div className="who">
          <button className="helpbtn" type="button" aria-label="Help" title="Help" onClick={() => setSheet('help')}>?</button>
          <LookSwitch />
          {profile.role === 'owner' && <a className="link" href={siteUrl('/control')}>Control Room</a>}
          <span className="muted">{profile.username}</span>
          <SignOut />
        </div>
      </header>
      <main key={tab} className={`view view--${tab}`}>
        {tab === 'fetch' && <Fetch profile={profile} jobs={jobs} incoming={incoming} onShareDone={() => setIncoming(null)} voiceAt={voiceAt} onQueued={() => go('queue')} onSetup={() => go('devices')} />}
        {tab === 'devices' && <Devices />}
        {tab === 'queue' && <Queue jobs={jobs} state={state} held={held} />}
        {tab === 'library' && <Library jobs={jobs} state={state} links={links} onPlay={setPlaying} playing={playing} profile={profile} />}
      </main>
      {playing && <Player job={playing} links={links} onClose={() => setPlaying(null)} />}
      {sheet === 'guide' && <Guide onClose={() => setSheet(null)} onTry={(text) => { setIncoming({ text, at: Date.now() }); go('fetch') }} />}
      {sheet === 'help' && <Help onClose={() => setSheet(null)} onGuide={() => setSheet('guide')} controlUrl={profile.role === 'owner' ? siteUrl('/control') : null} onSignOut={() => { stopReadyNotes(); supabase.auth.signOut() }} />}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <p key={t.id} className="toast">{t.text}</p>)}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ fetch */

function Fetch({ profile, jobs, incoming, onShareDone, voiceAt, onQueued, onSetup }) {
  const [machines] = useMachines()
  const devices = machines && machines.filter((m) => m.personal)
  const [asked, setAsked] = useState(deviceChoiceMade)
  const mineOnline = devices?.some((d) => d.online)
  const onlineMachines = (machines || []).filter((m) => m.online && m.power === 'on')
  const ssWorking = onlineMachines.find((m) => m.soulseek_status?.state === 'working')
  const ssBlocked = onlineMachines.filter((m) => m.soulseek_status?.state === 'blocked')
  const [q, setQ] = useState('')
  const [mode, setMode] = useState('song') // 'song' or 'lyrics'
  const [results, setResults] = useState([])
  const [covers, setCovers] = useState({})
  const [format, setFormat] = useState(savedFormat())
  const [target, setTarget] = useState(() => { try { return localStorage.getItem('sf-target') || 'any' } catch { return 'any' } })
  const pickTarget = (v) => { setTarget(v); try { localStorage.setItem('sf-target', v) } catch { /* storage off */ } }
  const hasDevice = devices?.length > 0
  const sendTo = target === 'mine' && hasDevice ? 'mine' : profile.role === 'owner' && ['pc', 'phone'].includes(target) ? target : 'any'
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const isLink = ANY_LINK.test(q.trim())
  const isList = isLink && linkKind(q.trim()) === 'playlist'
  const [follow, setFollow] = useState(false)
  const [shared, setShared] = useState(false)
  // Once a shared link is fetched or dismissed it is forgotten, so it does not come back on the next visit.
  const dropShare = () => { setShared(false); onShareDone() }
  // Songs already in the library (or on their way), so search results can say so.
  const have = useMemo(() => {
    const m = new Map()
    for (const j of jobs || []) {
      if (j.kind !== 'track' || !['done', 'queued', 'running'].includes(j.status)) continue
      m.set(songKey(j.result?.artist || j.artist, j.result?.track || j.title), j.status)
    }
    return m
  }, [jobs])
  useEffect(() => {
    if (!incoming) return
    setQ(incoming.text)
    setShared(Boolean(incoming.shared))
  }, [incoming?.at]) // eslint-disable-line react-hooks/exhaustive-deps

  async function queue(payload) {
    setBusy(true)
    setMsg('')
    const row = { query: payload.query, artist: payload.artist || null, title: payload.title || null, album: payload.album || null, duration: payload.duration || null,
      url: payload.url || null, kind: payload.url ? linkKind(payload.url) : 'track',
      format: payload.format || format, target: sendTo }
    if (row.url && row.kind === 'track') row.query = row.url
    const { error } = await supabase.from('jobs').insert(row)
    setBusy(false)
    if (error && isNative && /fetch|network|failed/i.test(error.message)) {
      addToOutbox(row)
      setMsg('No signal. Shero will ask for this song as soon as the phone is back online.')
      return false
    }
    if (error) {
      setMsg(/row-level security/i.test(error.message) ? 'That is today’s limit of songs. Oyasumi! More tomorrow.' : error.message)
      return false
    }
    if (row.kind === 'playlist' && follow) {
      rpc('follow_playlist', { p_url: row.url, p_name: null, p_format: row.format, p_target: row.target }).catch(() => {})
    }
    // On the website, ask once (on this tap) whether to say when songs are ready.
    if (!isNative && typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission().catch(() => {})
    dropShare()
    onQueued()
    return true
  }

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    let pending = params.get('fetch')
    if (!pending) { try { pending = sessionStorage.getItem('sf-pending') } catch { /* private mode */ } }
    if (!pending) return
    try { sessionStorage.removeItem('sf-pending') } catch { /* private mode */ }
    history.replaceState(null, '', location.pathname + location.hash)
    try { queue(JSON.parse(pending)) } catch { /* ignore a bad link */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2 || isLink) { setResults([]); return }
    const mine = ++seq.current
    if (mode === 'lyrics') {
      if (term.split(/\s+/).length < 3) { setResults([]); setMsg('Type at least three words you remember.'); return }
      const t = setTimeout(async () => {
        setMsg('Shero is humming it over…')
        try {
          const token = (await supabase.auth.getSession()).data.session?.access_token
          const res = await fetch(apiUrl(`/api/lyrics?q=${encodeURIComponent(term)}`), { headers: { authorization: `Bearer ${token}` } })
          const data = await res.json()
          if (mine !== seq.current) return
          // Each suggestion gets its cover and album from the normal search.
          const list = await Promise.all((data.results || []).map(async (c) => {
            try {
              const hits = (await (await fetch(apiUrl(`/api/search?v=3&q=${encodeURIComponent(`${c.artist} ${c.title}`)}`))).json()).results || []
              const same = hits.find((h) => songKey(h.artist, h.title).split('|')[1] === songKey('', c.title).split('|')[1]) || null
              return { ...(same || { artist: c.artist, title: c.title, album: c.album, duration: c.duration, art: '' }), verified: c.verified }
            } catch { return { artist: c.artist, title: c.title, album: c.album, duration: c.duration, art: '', verified: c.verified } }
          }))
          if (mine !== seq.current) return
          setResults(list)
          setMsg(data.error || (list.length ? '' : 'Gomen, no song with those words. Try another line?'))
          list.forEach((r, i) => r.art && crayonize(r.art, i + 1).then((src) => setCovers((c) => ({ ...c, [r.art]: src }))))
        } catch { setMsg('Lyrics search is not answering right now.') }
      }, 700)
      return () => clearTimeout(t)
    }
    const t = setTimeout(async () => {
      try {
        const data = await (await fetch(apiUrl(`/api/search?v=3&q=${encodeURIComponent(term)}`))).json()
        if (mine !== seq.current) return
        setResults(data.results || [])
        setMsg(data.error || ((data.results || []).length ? '' : 'Gomen, no match. Check the spelling, or add the artist.'))
        ;(data.results || []).forEach((r, i) => crayonize(r.art, i + 1).then((src) => setCovers((c) => ({ ...c, [r.art]: src }))))
      } catch { setMsg('Gomen, search is not answering right now. Try again in a moment.') }
    }, 280)
    return () => clearTimeout(t)
  }, [q, isLink, mode])

  async function speak() {
    try {
      const said = await listen()
      if (said) { setMode('song'); setQ(said.replace(/^(shero|hey shero)[, ]+(fetch|play|get)?( me)?\s*/i, '')) }
    } catch (e) { setMsg(String(e?.message || e)) }
  }

  useEffect(() => { if (voiceAt) speak() }, [voiceAt]) // eslint-disable-line react-hooks/exhaustive-deps

  async function importFile(file) {
    if (!file) return
    setBusy(true)
    setMsg('Reading the list…')
    try {
      const tracks = readSongList(await file.text(), file.name)
      if (!tracks.length) { setMsg('Gomen, no songs found in that file. It needs track and artist columns.'); return }
      const name = file.name.replace(/\.(csv|json|txt)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Imported songs'
      const r = await rpc('import_tracks', { p_name: name, p_tracks: tracks, p_format: format, p_target: sendTo })
      setMsg(`Imported “${name}”: ${r.queued} queued${r.waiting ? `, ${r.waiting} wait for the next days` : ''}${r.skipped ? `, ${r.skipped} already yours` : ''}.`)
      if (r.queued) onQueued()
    } catch (e) { setMsg(String(e?.message || e)) } finally { setBusy(false) }
  }

  return (
    <section className="fetchview" aria-labelledby="fetch-title">
      <h1 id="fetch-title">What should Shero fetch?</h1>
      {!asked && profile.role !== 'owner' && devices?.length === 0 && <DeviceChoice onSetup={onSetup} onDone={() => setAsked(true)} />}
      {shared && isLink && (SOCIAL.test(q) ? (
        // Instagram, TikTok and Facebook do not tell other apps which song a reel uses.
        <div className="sharedcard" role="status">
          <p><b>A reel was shared to SheroFetch</b></p>
          <p className="muted small">Shero listens to the reel, picks out the sung words and finds the full song. If nobody sings in it, type the name instead; it is at the bottom of the reel, next to the ♫.</p>
          <div className="sharedcard__acts">
            <button className="btn btn--primary" type="button" disabled={busy} onClick={() => queue({ query: q.trim(), url: q.trim() })}>Find the song in this reel</button>
            <button className="btn btn--ghost" type="button" onClick={() => { dropShare(); setQ(''); setTimeout(() => document.getElementById('appq')?.focus(), 50) }}>I know its name</button>
          </div>
        </div>
      ) : (
        <div className="sharedcard" role="status">
          <p><b>{isList ? 'A playlist was shared to SheroFetch' : 'A song was shared to SheroFetch'}</b></p>
          <p className="muted small sharedcard__link">{q.trim()}</p>
          <div className="sharedcard__acts">
            <button className="btn btn--primary" type="button" disabled={busy} onClick={() => queue({ query: q.trim(), url: q.trim() })}>{isList ? 'Fetch every song' : 'Fetch it'}</button>
            <button className="btn btn--ghost" type="button" onClick={() => { dropShare(); setQ('') }}>Not now</button>
          </div>
        </div>
      ))}
      <div className="chips modechips" role="group" aria-label="Search by">
        <button type="button" aria-pressed={mode === 'song'} onClick={() => setMode('song')}>Song or artist</button>
        <button type="button" aria-pressed={mode === 'lyrics'} onClick={() => setMode('lyrics')}>A line of the lyrics</button>
      </div>
      <form className="searchrow" role="search" onSubmit={(e) => { e.preventDefault(); if (isLink) queue({ query: q.trim(), url: q.trim() }); else if (results[0]) queue({ query: `${results[0].artist} - ${results[0].title}`, ...results[0] }) }}>
        <label className="visually-hidden" htmlFor="appq">Song, artist or playlist link</label>
        <span className="searchrow__box">
          <input id="appq" className="field" type="search" autoComplete="off" spellCheck="false" placeholder={mode === 'lyrics' ? 'The words you remember, like “is this the real life”' : 'Song, artist, or a Spotify or YouTube link'} value={q} onChange={(e) => setQ(e.target.value)} />
          {canListen && <button className="micbtn" type="button" aria-label="Say the song" title="Say the song" onClick={speak}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" /></svg></button>}
        </span>
        <button className="btn btn--primary" type="submit" disabled={busy || (!isLink && !results.length)}>{isList ? 'Fetch every song' : isLink ? 'Fetch this link' : 'Fetch it, Shero!'}</button>
      </form>
      {isList && (
        <label className="followbox">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          <span>Follow this playlist: every week, fetch the songs added to it since</span>
        </label>
      )}
      {results.length > 0 && (
        <ul className="hits">
          {results.map((r) => {
            const got = have.get(songKey(r.artist, r.title))
            return (
              <li key={`${r.artist}|${r.title}`} className={got ? 'is-had' : ''}>
                <img src={covers[r.art] || ''} alt="" width="56" height="56" />
                <div><b>{r.title}</b><span>{r.artist}{r.album ? `, ${r.album}` : ''}</span>{mode === 'lyrics' && <em className={r.verified ? 'had' : 'maybe'}>{r.verified ? 'Lyrics match' : 'Maybe this one'}</em>}{got && <em className="had">{got === 'done' ? 'Already in your library' : 'Already in your queue'}</em>}</div>
                <time>{fmtTime(r.duration)}</time>
                <button className="btn btn--quiet" type="button" disabled={busy}
                  onClick={() => { if (!got || confirm(got === 'done' ? `“${r.title}” is already in your library. Fetch it again?` : `“${r.title}” is already in your queue. Fetch another copy?`)) queue({ query: `${r.artist} - ${r.title}`, ...r }) }}>{got ? 'Again' : 'Fetch'}</button>
              </li>
            )
          })}
        </ul>
      )}
      <label className="importbtn">
        <input type="file" accept=".csv,.json,.txt,text/csv,application/json,text/plain" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = '' }} disabled={busy} />
        <span>Import a song list</span>
        <small>A CSV of your Spotify Liked Songs (for example from Exportify), Spotify’s own data export, or a text file with “Artist - Title” lines.</small>
      </label>
      <div className="options">
        <fieldset className="seg">
          <legend>Format</legend>
          {FORMAT_CHOICES.map((f) => (
            <label key={f}><input type="radio" name="format" value={f} checked={format === f || FORMATS[format].family === f} onChange={() => { setFormat(f); saveFormat(f) }} /><span>{f.toUpperCase()}</span></label>
          ))}
        </fieldset>
        {FORMATS[format].family === 'opus' && (
          <fieldset className="seg">
            <legend>Opus quality</legend>
            {OPUS_QUALITIES.map(([v, l]) => (
              <label key={v}><input type="radio" name="opusq" value={v} checked={format === v} onChange={() => { setFormat(v); saveFormat(v) }} /><span>{l}</span></label>
            ))}
          </fieldset>
        )}
        {(profile.role === 'owner' || hasDevice) && (
          <fieldset className="seg">
            <legend>Fetch on</legend>
            {[...(profile.role === 'owner' ? [['any', 'Whichever is awake'], ['phone', 'Phone'], ['pc', 'PC']] : [['any', 'SheroFetch machines']]), ...(hasDevice ? [['mine', 'My device']] : [])].map(([v, l]) => (
              <label key={v}><input type="radio" name="target" value={v} checked={sendTo === v} onChange={() => pickTarget(v)} /><span>{l}</span></label>
            ))}
          </fieldset>
        )}
        {!hasDevice && devices && profile.role !== 'owner' && <button className="link" type="button" onClick={onSetup}>Fetch on my own device instead</button>}
      </div>
      <p className="help" aria-live="polite">{sendTo === 'mine' && !mineOnline ? 'Your device is offline. Songs wait in the queue until it is back.' : isList ? (sendTo === 'mine' ? 'A playlist. Your device will fetch every song in it.' : 'A playlist. Shero fetches as many songs as today’s limit allows; the rest wait for tomorrow.') : isLink ? 'A link to one song.' : msg || FORMATS[format].note}</p>
      {onlineMachines.length > 0 && (
        <p className="help" role="status">
          {ssWorking
            ? `● Soulseek connected on ${ssWorking.name} (${ssWorking.soulseek_status.results} results) — real FLAC and 320 kbps rips available.`
            : ssBlocked.length > 0 && (format === 'flac' || FORMATS[format].family === 'opus')
              ? `○ Soulseek is blocked on ${ssBlocked.map((m) => m.name).join(' and ')}'s network. FLAC, Opus and 320 MP3 requests will come from YouTube (labelled so) until a machine's network allows Soulseek.`
              : ssBlocked.length > 0
                ? `○ Soulseek is blocked on ${ssBlocked.map((m) => m.name).join(' and ')}'s network — songs come from YouTube.`
                : null}
        </p>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ queue */

const STATUS = { queued: 'Waiting for a machine', running: 'Fetching', failed: 'Could not fetch', cancelled: 'Cancelled', done: 'Ready' }

function Queue({ jobs, state, held = 0 }) {
  // Songs of a playlist live on its card; only loose songs are listed on their own.
  const open = jobs.filter((j) => j.kind === 'track' && (j.status === 'queued' || j.status === 'running'))
  const loose = open.filter((j) => !j.parent_id)
  const trouble = jobs.filter((j) => j.kind === 'track' && !j.parent_id && (j.status === 'failed' || j.status === 'cancelled')).slice(0, 30)
  const lists = usePlaylists(jobs).filter(({ parent, kids }) => parent.status !== 'done' || parent.result?.pending?.length
    || kids.some((k) => k.status !== 'done') || Date.now() - new Date(parent.finished_at) < 6 * 3600e3)
  if (state === 'loading') return <p className="muted">Loading your queue…</p>
  if (state === 'error') return <p>Could not load your queue. Check your connection and reload.</p>
  return (
    <section aria-labelledby="queue-title">
      <h1 id="queue-title">{open.length ? `Shero has ${open.length} ${open.length === 1 ? 'song' : 'songs'} to fetch` : 'Nothing waiting'}</h1>
      {held > 0 && <p className="note">{held} {held === 1 ? 'song was' : 'songs were'} asked for with no signal and will join the queue when the phone is back online.</p>}
      {!open.length && !trouble.length && !held && !lists.length && <p className="muted">Songs you ask for show up here until they are ready. For now Shero is sunbathing on the porch.</p>}
      {lists.map((pl) => <PlaylistCard key={pl.parent.id} pl={pl} Row={JobRow} />)}
      <ol className="rows">
        {loose.map((j) => <JobRow key={j.id} job={j} />)}
      </ol>
      {trouble.length > 0 && <>
        <h2 className="sub">Did not make it</h2>
        <ol className="rows">{trouble.map((j) => <JobRow key={j.id} job={j} />)}</ol>
      </>}
    </section>
  )
}

function JobRow({ job }) {
  const pct = Math.round((job.progress || 0) * 100)
  const bad = job.status === 'failed' || job.status === 'cancelled'
  const [help, setHelp] = useState(false)
  return (
    <li className={`row row--${job.status}`}>
      <div className="row__main">
        <b>{job.title || job.query}</b>
        <span>{job.artist || ''}</span>
      </div>
      <div className="row__state">
        <span>{job.status === 'running' ? `${job.stage || 'Fetching'} on the ${machineName(job.worker_id)}` : bad ? explainFailure(job).title : STATUS[job.status]}</span>
        {job.status === 'running' && <progress max="100" value={pct} aria-label={`${pct} percent`} />}
      </div>
      <span className="fmt">{job.format.startsWith('opus') ? `OPUS ${job.format.slice(4) || '256'}` : job.format.toUpperCase()}</span>
      {(job.status === 'queued' || job.status === 'running') && <button className="btn btn--quiet" type="button" onClick={() => rpc('cancel_job', { p_job: job.id })}>Cancel</button>}
      {bad && <button className="btn btn--quiet" type="button" aria-expanded={help} onClick={() => setHelp(!help)}>{help ? 'Hide options' : 'Why, and what to try'}</button>}
      {bad && help && <FailHelp job={job} />}
    </li>
  )
}

/* ------------------------------------------------------------------ player and lyrics */

function Player({ job, links, onClose }) {
  const audio = useRef(null)
  const [t, setT] = useState(0)
  const [dur, setDur] = useState(0)
  const [paused, setPaused] = useState(true)
  const [lrc, setLrc] = useState(job.lrc ?? null)
  const [showLyrics, setShowLyrics] = useState(true)
  useEffect(() => { let live = true; if (job.lrc !== undefined) setLrc(job.lrc); else loadLrc(job).then((l) => live && setLrc(l)); return () => { live = false } }, [job.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => parseLrc(lrc), [lrc])
  const current = lines.findLastIndex ? lines.findLastIndex((l) => l.t <= t + 0.25) : -1
  const lyricsRef = useRef(null)
  const src = job.localSrc || fileUrl(job, links)

  useEffect(() => { audio.current?.play().catch(() => {}) }, [job.id])
  // Lock screen, notification shade and headset buttons.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const el = audio.current
    if (!el) return undefined
    return mirrorMedia(el, { title: job.result?.track, artist: job.result?.artist, art: job.localPath ? null : thumbUrl(job, links), file: job.localPath }, {
      play: () => el.play().catch(() => {}),
      pause: () => el.pause(),
      stop: () => { el.pause(); closeRef.current() },
      seek: (pos) => { if (Number.isFinite(pos)) el.currentTime = pos },
      next: () => {}, previous: () => { el.currentTime = 0 },
    })
  }, [job.id, src]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = lyricsRef.current?.querySelector('[aria-current="true"]')
    el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [current])

  return (
    <aside className="player" aria-label="Player">
      {showLyrics && lines.length > 0 && (
        <div className="lyrics" ref={lyricsRef}>
          {lines.map((l, i) => <p key={i} aria-current={i === current} onClick={() => { audio.current.currentTime = l.t }}>{l.text || '\u00a0'}</p>)}
        </div>
      )}
      <div className="player__bar">
        <button className="btn btn--primary btn--round" type="button" aria-label={paused ? 'Play' : 'Pause'} onClick={() => (paused ? audio.current.play() : audio.current.pause())}>{paused ? 'Play' : 'Pause'}</button>
        <div className="player__info"><b>{job.result?.track}</b><span>{job.result?.artist}</span></div>
        <time>{fmtTime(t)}</time>
        <input className="seek" type="range" min="0" max={dur || 1} step="0.1" value={t} aria-label="Position" onChange={(e) => { audio.current.currentTime = Number(e.target.value) }} />
        <time>{fmtTime(dur)}</time>
        {lines.length > 0 && <button className="btn btn--quiet" type="button" aria-pressed={showLyrics} onClick={() => setShowLyrics(!showLyrics)}>Lyrics</button>}
        <button className="btn btn--ghost" type="button" onClick={onClose}>Close</button>
      </div>
      {src ? (
        <audio ref={audio} src={src} preload="metadata" onTimeUpdate={(e) => setT(e.target.currentTime)} onLoadedMetadata={(e) => setDur(e.target.duration)}
          onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onEnded={() => setPaused(true)} />
      ) : <p className="help">The machine holding this song just went to sleep.</p>}
    </aside>
  )
}

/** A song's cover: the machine's thumbnail, else the art inside the file on this phone, loaded once in view. */
/* ------------------------------------------------------------------ the app with no signal */

function Offline({ profile, signedIn, onBack }) {
  const [songs, setSongs] = useState(null)
  const [playing, setPlaying] = useState(null)
  const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  const [held, setHeld] = useState(() => outbox().length)
  const [find, setFind] = useState('')
  useEffect(() => { phoneSongs().then(setSongs).catch(() => setSongs([])) }, [])

  async function play(song) {
    const lrc = song.lrc ? await readLocalText(song.lrc) : null
    setPlaying({ id: song.path, localSrc: song.src, localPath: song.path, lrc, result: { track: song.track, artist: song.artist } })
  }
  function hold(e) {
    e.preventDefault()
    const term = q.trim()
    if (!term || !signedIn) return
    const [artist, ...rest] = term.split(' - ')
    addToOutbox({ query: term, artist: rest.length ? artist.trim() : null, title: rest.length ? rest.join(' - ').trim() : null, album: null, duration: null,
      url: ANY_LINK.test(term) ? term : null, kind: ANY_LINK.test(term) ? linkKind(term) : 'track', format: savedFormat(), target: 'any' })
    setHeld(outbox().length)
    setQ('')
    setMsg('Saved. Shero asks for it the moment the phone is back online.')
  }

  return (
    <div className="shell">
      <header className="bar">
        <span className="wordmark">SheroFetch</span>
        <div className="who"><span className="muted">{profile?.username || ''}</span></div>
      </header>
      <main className="view view--library">
        <section aria-labelledby="off-title">
          <h1 id="off-title">{onBack ? 'Songs on this phone' : 'No signal, so Shero plays what is on this phone'}</h1>
          {onBack ? <p><button className="btn btn--quiet" type="button" onClick={onBack}>Back to sign in</button></p>
            : <p className="muted">The queue and your machines come back by themselves when the connection does.</p>}
          {signedIn && (
            <form className="searchrow" onSubmit={hold}>
              <label className="visually-hidden" htmlFor="offq">Song to fetch later, as Artist - Title, or a playlist link</label>
              <input id="offq" className="field" autoComplete="off" spellCheck="false" placeholder="Artist - Title, fetched once you are online" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn btn--primary" type="submit" disabled={!q.trim()}>Fetch later</button>
            </form>
          )}
          <p className="help" aria-live="polite">{msg || (held ? `${held} ${held === 1 ? 'song is' : 'songs are'} waiting to be asked for.` : '')}</p>
          {songs === null && <p className="muted">Looking in Music/SheroFetch…</p>}
          {songs?.length === 0 && <p className="muted">No songs saved on this phone yet. Use Save to phone in the library when you are online.</p>}
          {songs?.length > 12 && <input className="field field--small" type="search" placeholder={`Filter ${songs.length} songs`} aria-label="Filter the songs on this phone" value={find} onChange={(e) => setFind(e.target.value)} />}
          <ol className="rows">
            {(songs || []).filter((s) => !find || `${s.track} ${s.artist} ${s.album}`.toLowerCase().includes(find.toLowerCase())).slice(0, 300).map((s) => (
              <li key={s.path} className={`row row--done${playing?.id === s.path ? ' is-playing' : ''}`}>
                <Cover remote={s.art} path={s.path} />
                <div className="row__main"><b>{s.track}</b><span>{[s.artist, s.album && !PLACEHOLDER_ALBUMS.includes(s.album) ? s.album : ''].filter(Boolean).join(', ') || s.ext.toUpperCase()}</span></div>
                <div className="row__state"><span>{s.ext.toUpperCase()} {(s.bytes / 1048576).toFixed(1)} MB</span></div>
                <button className="btn btn--quiet" type="button" onClick={() => play(s)}>Play</button>
              </li>
            ))}
          </ol>
        </section>
      </main>
      {playing && <Player job={playing} links={{}} onClose={() => setPlaying(null)} />}
    </div>
  )
}
