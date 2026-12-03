// The first-run guide (three steps, once) and the help sheet with the common questions.
import { useEffect, useRef, useState } from 'react'
import { isNative, pinWidget } from '../lib/native.js'

const KEY = 'sf-welcomed'
export const welcomed = () => { try { return localStorage.getItem(KEY) === '1' } catch { return true } }
const markWelcomed = () => { try { localStorage.setItem(KEY, '1') } catch { /* storage off */ } }

/** A modal sheet: focus moves in, Escape and the backdrop close it. */
function Sheet({ label, onClose, children, wide }) {
  const ref = useRef(null)
  useEffect(() => {
    const prev = document.activeElement
    ref.current?.querySelector('button, a, input, summary')?.focus()
    const key = (e) => { if (e.key === 'Escape') onClose() }
    addEventListener('keydown', key)
    return () => { removeEventListener('keydown', key); prev?.focus?.() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="sheet" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} className={`sheet__box${wide ? ' sheet__box--wide' : ''}`} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  )
}

const STEPS = [
  {
    title: 'Name a song, Shero fetches it',
    body: 'Type a song or artist, or paste a Spotify, YouTube or JioSaavn link. A whole playlist works too. Shero finds the right upload and brings it back, tagged, with its cover and lyrics.',
  },
  {
    title: 'Your songs, in your own player',
    body: isNative
      ? 'Finished songs save into Music/SheroFetch on this phone by themselves, sorted by artist and album. Poweramp and every other player see them. The Library is for finding, checking and sorting them.'
      : 'Download songs from the Library, or save a whole playlist to a folder on your PC. In the Android app they save into the phone’s Music folder by themselves.',
  },
  {
    title: 'Try it once',
    body: isNative
      ? 'Fetch one song now. You can also share a song from YouTube or Spotify straight to SheroFetch from the Share menu.'
      : 'Fetch one song now and watch it in the Queue. Most songs take under a minute.',
  },
]

export function Guide({ onClose, onTry }) {
  const [i, setI] = useState(0)
  const done = () => { markWelcomed(); onClose() }
  const s = STEPS[i]
  return (
    <Sheet label="Welcome to SheroFetch" onClose={done}>
      <p className="sheet__step">Step {i + 1} of {STEPS.length}</p>
      <h2>{s.title}</h2>
      <p className="sheet__body">{s.body}</p>
      <div className="sheet__dots" aria-hidden="true">{STEPS.map((_, k) => <span key={k} className={k === i ? 'is-on' : ''} />)}</div>
      <div className="sheet__acts">
        {i < STEPS.length - 1
          ? <>
              <button className="btn btn--ghost" type="button" onClick={done}>Skip</button>
              <button className="btn btn--primary" type="button" onClick={() => setI(i + 1)}>Next</button>
            </>
          : <>
              <button className="btn btn--ghost" type="button" onClick={done}>Later</button>
              <button className="btn btn--primary" type="button" onClick={() => { done(); onTry('Kesariya Arijit Singh') }}>Fetch a song</button>
            </>}
      </div>
    </Sheet>
  )
}

const FAQ = [
  ['How do I get a song?', 'Type a song or artist on the Fetch tab, pick the right one and tap Fetch. A Spotify, YouTube or JioSaavn link works too, whole playlists included. Remember only a line of the lyrics? Switch the search to Lyrics.'],
  ['Where do my songs go?', isNative
    ? 'Into Music/SheroFetch on this phone, sorted by artist and album. With "Save new songs automatically" on, they land there by themselves.'
    : 'Tap Download on a song, or "Save to PC" to save a whole playlist into one folder. In the Android app, songs save to the phone by themselves.'],
  ['Will Poweramp (or my usual player) see them?', 'Yes. Every music player finds Music/SheroFetch on its own. Open on a song hands it to your player, and Library, Playlists, Make jams builds playlists from songs you already have, with no second download.'],
  ['Shero brought the wrong song. Now what?', 'Gomen! Open the song’s ⋯ menu and tap "Wrong song?". Pick the right upload from the list, or paste a YouTube link. The wrong copy is replaced, not kept.'],
  ['Can I send a song here from another app?', isNative
    ? 'Tap Share in YouTube or Spotify and choose SheroFetch. For an Instagram reel, Shero listens to it and works out the song.'
    : 'Install the Android app, then use any app’s Share menu.'],
  ['Can I just say the song?', isNative ? 'Yes. Tap the microphone in the search box, or the Shero widget on your home screen, and say the song’s name.' : 'In the Android app, yes: tap the microphone in the search box.'],
  ['What does following a playlist do?', 'Tick Follow when you paste a playlist link. Every week Shero fetches the songs added to it since; songs you already have are skipped.'],
  ['How do I know a song is ready?', isNative
    ? 'A "Yatta!" notification, even with the app closed (Shero checks every 15 minutes).'
    : 'A note pops up while the tab is open; allow notifications and it tells you when the tab is in the background too.'],
  ['How do I share songs with friends?', 'One song: its ⋯ menu, "Send to a friend". A whole playlist together: start a Party under Library, Playlists. Everyone adds songs, and everyone gets them all.'],
  ['My Spotify Liked Songs?', 'Liked Songs have no link. Export them as a CSV (for example with Exportify) and use "Import a file" on the Fetch tab.'],
  ['My phone is full.', 'Library, Storage shows how much space each playlist takes, and deletes a whole playlist from the phone in one go.'],
  ['Copy songs to my PC without a cable?', isNative ? 'Library, Storage, "Send to PC over Wi-Fi". Scan the code with the PC (same Wi-Fi) and download everything, or upload songs to the phone.' : 'From the Android app: Library, Storage, "Send to PC over Wi-Fi".'],
  ['FLAC, MP3 or OPUS?', 'MP3 plays everywhere. FLAC is the best quality but big. OPUS is small and still good. Not sure? MP3.'],
  ['Why is there a daily limit?', 'Shero’s machines are shared by everyone. Run Shero on your own PC or phone (Devices tab) and there is no limit.'],
  ['My PC and phone are off. Will songs still come?', 'Yes, if any SheroFetch machine is awake or you set up your own device. Songs wait in the queue until a machine is free.'],
  ['What is Soulseek?', 'A peer-to-peer network where people share real FLAC and 320 kbps files. When a song is not there, Shero uses YouTube, and later swaps in a better copy if one appears.'],
  ['What is Shero Wrapped?', 'Your year in songs: top artists, moods and languages. Find it under Library.'],
]

export function Help({ onClose, onGuide, onSignOut, controlUrl }) {
  return (
    <Sheet label="Help" onClose={onClose} wide>
      <div className="sheet__head">
        <h2>Need a hand?</h2>
        <button className="btn btn--ghost" type="button" onClick={onClose}>Close</button>
      </div>
      <p className="sheet__body">The questions people ask most. Anything else, message the owner. Ganbatte!</p>
      <div className="faq">
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
      <div className="sheet__acts">
        <button className="btn" type="button" onClick={onGuide}>Show the intro again</button>
        {isNative && <button className="btn" type="button" onClick={async () => { if (!(await pinWidget())) alert('Your home screen does not allow this. Long-press the home screen, choose Widgets, and find SheroFetch.') }}>Add the widget</button>}
        {controlUrl && <a className="btn btn--ghost" href={controlUrl}>Control Room</a>}
        {onSignOut && <button className="btn btn--ghost" type="button" onClick={onSignOut}>Sign out</button>}
      </div>
    </Sheet>
  )
}
