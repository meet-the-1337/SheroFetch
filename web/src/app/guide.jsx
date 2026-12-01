// The first-run guide (three steps, once) and the help sheet with common questions in Hinglish.
import { useEffect, useRef, useState } from 'react'
import { isNative } from '../lib/native.js'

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
  ['Gaana kaise mangwaun?', 'Fetch tab mein gaane ya artist ka naam likho, list mein se sahi wala chuno aur Fetch dabao. Spotify, YouTube ya JioSaavn ka link bhi paste kar sakte ho, poori playlist bhi chalegi.'],
  ['Gaana save kahan hota hai?', isNative
    ? 'Phone mein Music/SheroFetch folder mein, artist aur album ke hisaab se. "Save new songs automatically" on ho to apne aap save ho jaata hai. Library mein "On this phone" dikhta hai.'
    : 'Library mein Download dabao, ya "Save to PC" se poori playlist ek folder mein. Android app mein gaane apne aap phone mein save ho jaate hain.'],
  ['Poweramp (ya koi aur player) mein kaise dikhega?', 'Gaane Music/SheroFetch mein save hote hain, to har player unhe khud dhoondh leta hai. Kisi gaane pe "Open" dabao to woh tumhare player mein khulega. Library > Playlists > "Make jams" se playlists bhi ban jaati hain, bina dobara download kiye.'],
  ['Galat gaana aa gaya, ab?', 'Library mein us gaane ke ⋯ menu mein "Wrong song?" dabao. Shero ko jo dusre uploads mile the woh dikhenge, sahi wala chuno. Ya YouTube ka link paste kar do, wahi fetch ho jaayega.'],
  ['Kisi aur app se seedha kaise bhejun?', isNative
    ? 'YouTube ya Spotify mein Share dabao aur SheroFetch chuno, link Fetch tab mein aa jaayega, bas ek tap. Instagram reel share karoge to Shero poochega ki kaunsa gaana hai, kyunki Instagram gaane ka naam apps ko nahi batata (reel ke neeche ♫ ke paas likha hota hai).'
    : 'Phone pe SheroFetch app install karo, phir kisi bhi app ke Share menu se SheroFetch chuno.'],
  ['Playlist follow karna kya hai?', 'Playlist ka link paste karte waqt "Follow" tick karo. Har hafte Shero us playlist ke naye gaane khud le aayega; jo pehle se hain woh dobara nahi aayenge.'],
  ['Gaana ready hone pe pata kaise chalega?', isNative
    ? 'App band ho tab bhi har 15 minute mein check hota hai aur "Mil gaya!" notification aata hai. Notifications allow karna padega.'
    : 'Tab khula ho to "Mil gaya!" dikhta hai. Browser notifications allow karoge to tab background mein ho tab bhi bata dega.'],
  ['Dost ko gaana kaise bhejun?', 'Gaane ke ⋯ menu mein "Send to a friend" dabao aur dost ka username chuno. Gaana seedha uski Library mein aa jaata hai, dobara download nahi hota.'],
  ['Phone ki jagah bhar gayi, kya karun?', 'Library > Storage mein dekho kaunsi playlist kitni jagah le rahi hai. Wahin se poori playlist phone se delete kar sakte ho.'],
  ['FLAC, MP3, OPUS mein kya fark hai?', 'MP3 har jagah chalta hai. FLAC sabse achhi quality hai par file badi. OPUS chhoti file mein achhi quality. Confuse ho to MP3 rakho.'],
  ['"Daily limit" kya hai?', 'Shero ki machines sabke liye hain, isliye har din ek limit hai. Apne PC ya phone pe Shero chalao (Devices tab) to koi limit nahi.'],
  ['Mera PC aur phone band hai, phir bhi gaana aayega?', 'Haan, agar Shero ki koi machine on hai ya tumne apna device set up kiya hai. Gaana queue mein wait karega aur machine on hote hi aa jaayega.'],
  ['Soulseek kya hai?', 'Ek P2P network jahan log asli FLAC aur 320 kbps files share karte hain. Gaana wahan na mile to Shero YouTube se le aata hai.'],
]

export function Help({ onClose, onGuide, onSignOut }) {
  return (
    <Sheet label="Help" onClose={onClose} wide>
      <div className="sheet__head">
        <h2>Madad chahiye?</h2>
        <button className="btn btn--ghost" type="button" onClick={onClose}>Close</button>
      </div>
      <p className="sheet__body">Sabse zyada pooche jaane wale sawaal. Kuch aur ho to owner ko message karo.</p>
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
        {onSignOut && <button className="btn btn--ghost" type="button" onClick={onSignOut}>Sign out</button>}
      </div>
    </Sheet>
  )
}
