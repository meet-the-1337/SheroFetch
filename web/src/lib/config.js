export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || ''
export const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_KEY || ''
export const hasBackend = Boolean(SUPABASE_URL && SUPABASE_KEY)

const ref = (() => { try { return new URL(SUPABASE_URL).hostname.split('.')[0] } catch { return '' } })()
export const AUTH_STORAGE_KEY = ref ? `sb-${ref}-auth-token` : 'sb-auth-token'

export function hasSession() {
  try { return Boolean(localStorage.getItem(AUTH_STORAGE_KEY)) } catch { return false }
}

export const FORMATS = {
  mp3: { ext: 'mp3', size: 'about 10 MB for a 4-minute song', note: 'Plays everywhere. A real 320 kbps rip from Soulseek when one exists; otherwise made from YouTube audio.' },
  flac: { ext: 'flac', size: 'about 25 to 35 MB for a 4-minute song', note: 'Real lossless (a CD rip from Soulseek) when one exists. Otherwise it is made from YouTube audio, which is not truly lossless.' },
  opus: { ext: 'opus', family: 'opus', kbps: 256, size: 'about 8 MB for a 4-minute song', note: 'Opus 256 kbps, encoded here from a real lossless FLAC. Sounds like the CD at a quarter of the size. If no FLAC exists, YouTube’s own Opus is used.' },
  opus160: { ext: 'opus', family: 'opus', kbps: 160, size: 'about 5 MB for a 4-minute song', note: 'Opus 160 kbps from a real lossless FLAC: the smallest file most people cannot tell from the CD.' },
  opus320: { ext: 'opus', family: 'opus', kbps: 320, size: 'about 10 MB for a 4-minute song', note: 'Opus 320 kbps from a real lossless FLAC: the most headroom Opus needs, for critical listening.' },
}
/** The format buttons (Opus qualities sit under one "OPUS" button). */
export const FORMAT_CHOICES = ['mp3', 'flac', 'opus']
export const OPUS_QUALITIES = [['opus160', 'Small · 160'], ['opus', 'High · 256'], ['opus320', 'Max · 320']]

export function savedFormat() {
  try { const f = localStorage.getItem('sf-format'); return FORMATS[f] ? f : 'mp3' } catch { return 'mp3' }
}
export function saveFormat(f) { try { localStorage.setItem('sf-format', f) } catch { /* private mode */ } }

export const PLAYLIST_RE = /^(https?:\/\/)?(open\.spotify\.com\/(playlist|album|track)\/|(www\.|music\.)?youtube\.com\/(playlist|watch)|youtu\.be\/|music\.apple\.com\/|www\.jiosaavn\.com\/)/i
