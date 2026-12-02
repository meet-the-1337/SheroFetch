// Inside the Android app (Capacitor) the page is served from the phone itself, so it opens with no
// signal. These helpers cover what only the app can do: save songs into Music/SheroFetch with a
// media scan, list what is already on the phone, and hold requests made offline until the queue
// can be reached again.
import { Capacitor, registerPlugin } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()
export const SITE = 'https://sherofetch.vercel.app'
// The search function lives on Vercel; in the app it has to be asked by its full address.
export const apiUrl = (path) => (isNative ? `${SITE}${path}` : path)
export const siteUrl = (path) => (isNative ? `${SITE}${path}` : path)

const SheroSave = isNative ? registerPlugin('SheroSave') : null

// Same rules as the PC library (path_manager.sanitize_component), so both vaults look alike.
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
export function safeName(value, fallback) {
  let s = String(value || '').trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '')
  if (RESERVED.test(s.split('.')[0])) s = `${s}_`
  return s.slice(0, 120) || fallback
}

// Music/SheroFetch/<Artist>/<Album>/<Artist> - <Track>.<ext>, relative to Music/SheroFetch.
export function vaultPaths(r) {
  const artist = safeName(r.artist, 'Unknown Artist')
  const album = safeName(r.album, 'Unknown Album')
  const base = `${artist}/${album}/${safeName(`${r.artist || 'Unknown Artist'} - ${r.track || 'Untitled'}`, 'Untitled')}`
  return { dir: `${artist}/${album}`, audio: `${base}.${r.ext || 'mp3'}`, lrc: `${base}.lrc`, cover: `${artist}/${album}/cover.jpg` }
}

/** Saves one finished job into the phone's music vault. Returns the audio file's path. */
export async function saveToPhone(job, { file, cover }, onProgress) {
  const r = job.result || {}
  const p = vaultPaths(r)
  const sub = onProgress ? await SheroSave.addListener('progress', (e) => { if (e.url === file) onProgress(e.progress) }) : null
  try {
    const saved = await SheroSave.download({ url: file, path: p.audio })
    // No cover.jpg: Android only lets an app create audio files in Music/, and the album art is
    // already embedded in the song, which is what Poweramp and other players show.
    if (job.lrc) await SheroSave.writeText({ path: p.lrc, text: job.lrc }).catch(() => {})
    rememberSaved(job.id, saved.path)
    return saved.path
  } finally {
    sub?.remove()
  }
}

/** Songs already in Music/SheroFetch on this phone, newest first. */
export async function phoneSongs() {
  if (!SheroSave) return []
  const { songs } = await SheroSave.list()
  return (songs || []).sort((a, b) => b.modified - a.modified).map((s) => {
    const stem = s.name.replace(/\.[^.]+$/, '')
    const [artist, ...rest] = stem.split(' - ')
    return { ...s, artist: rest.length ? artist : '', track: rest.length ? rest.join(' - ') : stem, ext: s.name.split('.').pop(), src: Capacitor.convertFileSrc(s.path), art: s.cover ? Capacitor.convertFileSrc(s.cover) : null }
  })
}

export const localSrc = (path) => Capacitor.convertFileSrc(path)
/** Status-bar icons follow the site look: dark on Crayon, light on Stage. */
export function syncBars() {
  if (!SheroSave) return
  const apply = () => SheroSave.setBars({ light: document.documentElement.dataset.theme !== 'stage' }).catch(() => {})
  apply()
  addEventListener('sf-theme', apply)
  // Some phones (Oppo/ColorOS) reset the icon colour when the screen turns.
  addEventListener('resize', () => setTimeout(apply, 250))
}
export const writePhoneText = (path, text) => SheroSave?.writeText({ path, text })

/** File name -> path of every song already in Music/SheroFetch (saved here, or fetched by this phone as a server). */
export async function phoneIndex() {
  if (!SheroSave) return new Map()
  try { return new Map((await SheroSave.list()).songs?.map((s) => [s.name.toLowerCase(), s.path]) || []) } catch { return new Map() }
}
export const audioName = (r) => vaultPaths(r).audio.split('/').at(-1).toLowerCase()

export async function readLocalText(path) {
  try { return await (await fetch(Capacitor.convertFileSrc(path))).text() } catch { return null }
}

/* ---------- which jobs are already on this phone ---------- */

const SAVED_KEY = 'sf-saved'
function readSaved() { try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '{}') } catch { return {} } }
function rememberSaved(id, path) { try { localStorage.setItem(SAVED_KEY, JSON.stringify({ ...readSaved(), [id]: path })) } catch { /* storage off */ } }
export const savedPath = (id) => readSaved()[id] || null

/* ---------- requests made while the queue could not be reached ---------- */

const OUTBOX_KEY = 'sf-outbox'
export function outbox() { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]') } catch { return [] } }
export function setOutbox(rows) { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(rows)) } catch { /* storage off */ } }
export function addToOutbox(row) { setOutbox([...outbox(), { ...row, _at: Date.now() }]) }

/* ---------- lock-screen and notification controls ---------- */

/**
 * Mirrors the page's <audio> into the phone's media controls (lock screen, notification shade,
 * headset buttons). In the app this goes through the native media session; on the website the
 * browser's own Media Session does it. Returns a function that stops mirroring.
 */
export function mirrorMedia(el, { title, artist, art, file }, actions) {
  const subs = []
  if (SheroSave) {
    SheroSave.nowPlaying({ title: title || '', artist: artist || '', duration: el.duration || 0, art: art || undefined, file: file || undefined }).catch(() => {})
    const state = () => SheroSave.mediaState({ playing: !el.paused && !el.ended, position: el.currentTime || 0, duration: el.duration || 0 }).catch(() => {})
    for (const ev of ['play', 'pause', 'ended', 'seeked', 'loadedmetadata']) { el.addEventListener(ev, state); subs.push(() => el.removeEventListener(ev, state)) }
    const h = SheroSave.addListener('media', (e) => actions[e.action]?.(e.position))
    subs.push(() => h.then((x) => x.remove()))
    return () => { subs.forEach((f) => f()); SheroSave.mediaStop().catch(() => {}) }
  }
  const ms = navigator.mediaSession
  if (!ms || typeof MediaMetadata === 'undefined') return () => {}
  ms.metadata = new MediaMetadata({ title: title || '', artist: artist || '', artwork: art ? [{ src: art, sizes: '200x200', type: 'image/jpeg' }] : [] })
  const set = (k, f) => { try { ms.setActionHandler(k, f) } catch { /* not supported here */ } }
  set('play', () => actions.play())
  set('pause', () => actions.pause())
  set('stop', () => actions.stop())
  set('seekto', (d) => actions.seek(d.seekTime))
  return () => { ms.metadata = null; ['play', 'pause', 'stop', 'seekto'].forEach((k) => set(k, null)) }
}

/** The cover embedded in a song file on this phone, cached small. Null when it has none. */
const artCache = new Map()
export function localArt(path) {
  if (!SheroSave) return Promise.resolve(null)
  if (!artCache.has(path)) artCache.set(path, SheroSave.art({ path, size: 160 }).then((r) => (r.path ? Capacitor.convertFileSrc(r.path) : null)).catch(() => null))
  return artCache.get(path)
}

/* ---------- other music apps ---------- */

/** Opens a song or playlist from Music/SheroFetch in Poweramp or whichever player the person picks. */
export const openInPlayer = (path) => (SheroSave ? SheroSave.open({ path }) : Promise.reject(new Error('Only in the app')))

/**
 * Writes Music/SheroFetch/Playlists/<name>.m3u8 pointing at songs already on the phone (by their
 * real paths, so songs this phone fetched itself are included). Returns the playlist's path.
 */
export async function writeJam(name, songs) {
  const rel = (p) => { const i = p.indexOf('/SheroFetch/'); return i < 0 ? null : `../${p.slice(i + '/SheroFetch/'.length)}` }
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`]
  for (const s of songs) {
    const r = rel(s.path)
    if (r) lines.push(`#EXTINF:${Math.round(s.duration || -1)},${s.artist || ''} - ${s.track || ''}`, r)
  }
  const { path } = await SheroSave.writeText({ path: `Playlists/${safeName(name, 'Jam')}.m3u8`, text: `${lines.join('\n')}\n` })
  return path
}

/* ---------- links shared to SheroFetch from other apps ---------- */

/** Calls back with the text of every link shared to the app (Share > SheroFetch), including the
 *  one that opened it. On the website, the installed web app's share target does the same. */
export function onShare(cb) {
  if (SheroSave) {
    SheroSave.takeShared().then((r) => { if (r?.text) cb(r.text, r.subject) }).catch(() => {})
    const h = SheroSave.addListener('share', (e) => cb(e.text, e.subject))
    return () => h.then((x) => x.remove())
  }
  const p = new URLSearchParams(location.search)
  const text = [p.get('url'), p.get('text')].filter(Boolean).join(' ')
  if (text) {
    history.replaceState(null, '', location.pathname + location.hash)
    cb(text, p.get('title'))
  }
  return () => {}
}

/* ---------- "your song is ready", with the app closed ---------- */

export const enableReadyNotes = (url, anon, key) => SheroSave?.setNotify({ url, anon, key }).catch(() => {})
export const stopReadyNotes = () => SheroSave?.stopNotify().catch(() => {})
export const markSeen = () => SheroSave?.markSeen().catch(() => {})

/* ---------- deleting songs from the phone ---------- */

export const removeFromPhone = (paths) => (SheroSave ? SheroSave.remove({ paths }) : Promise.resolve({ deleted: 0, kept: paths.length }))
export function forgetSaved(ids) {
  const all = readSaved()
  ids.forEach((id) => delete all[id])
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(all)) } catch { /* storage off */ }
}

/* ---------- voice ---------- */

/** The phone's own speech recognizer (free, no account). Resolves with what was said. */
export const canListen = Boolean(SheroSave)
export async function listen() {
  if (!SheroSave) throw new Error('Speaking a song works in the Android app.')
  const r = await SheroSave.listen({ prompt: 'Say a song or an artist' })
  return r?.text || ''
}

/* ---------- home-screen widget ---------- */

/** The widget shows the last few finished songs; the page tells it whenever they change. */
export const updateWidget = (songs) => SheroSave?.updateWidget({ songs: songs.slice(0, 4) }).catch(() => {})

/* ---------- sending songs to a PC over Wi-Fi ---------- */

/** Starts a small server on this phone for the local network: the PC opens its address and can
 *  download Music/SheroFetch or upload songs to it. Resolves with { url } (address and key). */
export const startWifiShare = () => SheroSave.startShare()
export const stopWifiShare = () => SheroSave?.stopShare().catch(() => {})

/** Widget buttons that opened the app: 'voice', 'fetch' or 'library'. */
export function onAction(cb) {
  if (!SheroSave) return () => {}
  SheroSave.takeAction().then((r) => { if (r?.action) cb(r.action) }).catch(() => {})
  const h = SheroSave.addListener('action', (e) => cb(e.action))
  return () => h.then((x) => x.remove())
}

/** Asks the home screen to add the SheroFetch widget. Resolves false when the launcher cannot. */
export const pinWidget = () => (SheroSave ? SheroSave.pinWidget().then((r) => Boolean(r?.ok)).catch(() => false) : Promise.resolve(false))
