# SheroFetch

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/meet-the-1337/SheroFetch)](https://github.com/meet-the-1337/SheroFetch/releases/latest)

A shared job system for a personal music library. People ask for a song from the website, the
Android app or another app's Share menu; whichever machine is awake (a laptop, an Android phone
running in Termux, or a friend's own device) claims the job, finds and tags the file, and serves
it back. The songs end up sorted in the phone's Music folder, where any player (Poweramp, the
phone's own) picks them up.

Live at **[sherofetch.vercel.app](https://sherofetch.vercel.app)**. Android app (with a home-screen widget and voice search) and the phone
server's control app are on the [releases page](https://github.com/meet-the-1337/SheroFetch/releases/latest).

> For personal use with content you have the right to download. SheroFetch does not host any
> media; each person's own machine fetches and keeps their files.

## How it fits together

```mermaid
flowchart LR
  subgraph Clients
    W[Website<br/>React, Vercel]
    A[Android app<br/>Capacitor + native plugin]
  end
  subgraph Supabase
    Q[(jobs queue<br/>Postgres + RLS)]
    R[Realtime]
  end
  subgraph Workers["Workers (any that are awake)"]
    PC[Laptop<br/>systemd service]
    PH[Android phone<br/>Termux + Shero Server app]
    FR[A friend's own device<br/>one-line installer]
  end
  W -- insert job --> Q
  A -- insert job --> Q
  Q -- worker_claim --> PC & PH & FR
  PC & PH & FR -- progress, heartbeat, result --> Q
  Q --> R --> W & A
  PC & PH & FR -- signed file links<br/>over Cloudflare tunnels --> A
```

- **Queue and coordination in Postgres.** Workers claim jobs through `security definer` functions
  that lease a row with `for update skip locked`, report progress, and send a heartbeat with
  their health. A machine that disappears has its running jobs put back in the queue. Row-level
  security keeps every person to their own songs, with daily limits on shared machines.
- **Any machine can be a worker.** The same Python worker runs as a systemd service on Linux, as a
  Windows task, or inside Termux on Android. A worker serves finished files through a free
  Cloudflare quick tunnel; links are HMAC-signed and expire.
- **A phone as a full server.** On Android the whole pipeline runs on the phone: yt-dlp, ffmpeg,
  the Soulseek client and the tunnel. **Shero Server** (`server-app/`, a 34 KB native app)
  switches it on and off and sets limits through a token-protected API on `127.0.0.1`, and it
  pairs and starts the server through Termux's `RUN_COMMAND`, which the person has to allow.
- **Bring your own device.** A member can run the worker on their own PC or phone with a one-line
  installer and a one-time device code. Their jobs then skip the shared machines and their limits.

## Things worth looking at

| Problem | What SheroFetch does |
|---|---|
| Picking the right upload, not a cover, remix or hour-long compilation | Ranks YouTube results against the expected title, artist and length; keeps the runners-up, so a wrong result can be swapped in one tap, which replaces the bad file instead of keeping it |
| Quick tunnels got a new address after every sleep, and the health check rejected it | Falls back to DNS over HTTPS and connects by IP with the right SNI when the local resolver has cached "not found" |
| Phone battery and data | Per-machine settings read again on change: download and upload caps, Wi-Fi only, charging only, a battery floor, worldwide or local only |
| Knowing a song is ready while the app is closed | A WorkManager job every 15 minutes asks one RPC with a per-person key that reveals only song titles; no password or session is kept on the device |
| Followed playlists | Workers re-queue each followed playlist weekly; the database skips songs the person already has |
| Players other than our own | Songs saved under `Music/SheroFetch/Artist/Album/` with tags, cover and `.lrc` lyrics, a media scan, and `.m3u8` playlists that point at files already on the phone |
| Sorting a library | Genre from iTunes, plus mood, language and energy from Gemini, cached per song and shared between members |
| Which song is in an Instagram reel? Instagram never says | The worker downloads the reel, sends 20 s slices to an API where Gemini writes down the sung words; a song counts only if those words appear in its published lyrics (LRCLIB). Hindi lyrics stored in Devanagari are compared by consonant skeleton, so "rabta" matches रब्ता |
| Finding a song from one remembered line | Gemini suggests songs for the line; each is checked against its real lyrics before it is shown as a match |
| Better copies later | Idle workers retry songs that came from YouTube on Soulseek once a week; a copy within 4 s of the same length replaces the old file |
| Friends building one playlist | Parties: members add songs from their libraries; "Get all songs" copies the rest into each library as a playlist, pointing at the same files |
| Phone to PC without a cable | A small key-protected web server on the phone for the local Wi-Fi: download everything as a zip, single songs, or upload to the phone; started from a QR code |
| Changing a phone server's limits from anywhere | The Control Room stores the settings with a revision number; the machine applies a newer revision on its next check-in |

## Repository

| Path | What is there |
|---|---|
| `web/` | Website and app UI (React, Vite), `api/` serverless functions (search, tags) |
| `tauri-music-downloader/android/` | Android app: Capacitor shell, native plugin for saving, media session, share target, background checks |
| `server-app/` | Shero Server, the phone server's control app (plain Java, no libraries) |
| `worker/` | The worker: job claiming, tunnel, file server, control API |
| `checkpoint4_pipeline.py`, `playlist_resolver.py` | Finding, downloading, verifying and tagging a song; resolving playlist links |
| `supabase/migrations/` | Schema, row-level security and every RPC the clients and workers use |
| `termux/` | Installing and supervising the server on an Android phone |

## Running it

- **Use it:** open the website, or install the Android app from the releases page. Accounts are
  invite-only.
- **Add your own machine:** in the app, open Devices, make a set-up code and run the one-line
  command it shows (Windows, Linux, macOS or Android in Termux).
- **Run your own copy:** create a Supabase project and apply `supabase/migrations/` in order,
  deploy `web/` to Vercel with `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`, then run
  `worker/sherofetch_worker.py --setup` on a machine. Optional: `GEMINI_API_KEY` on Vercel for mood tags.

## Stack

React, Vite, Supabase (Postgres, row-level security, Realtime, Auth), Vercel functions, Capacitor and
native Android (Java, WorkManager, MediaSession), Python (asyncio, FastAPI, yt-dlp, mutagen),
Cloudflare Tunnel, Termux.

## License

[AGPL-3.0](LICENSE)
