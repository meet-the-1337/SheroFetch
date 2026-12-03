#!/usr/bin/env python3
"""Runs one fetch in its own process, so the worker can read its progress line by line and stop it.

Before the pipeline runs, it picks the exact YouTube upload itself: official "Topic" or VEVO
channels first, titles and artists that match, a length within seconds of the real song, and no
covers, remixes or sped-up edits. After the pipeline runs it measures the file; a wrong length is
retried once on YouTube, then reported as a failure instead of being kept as the wrong song.

Soulseek is always asked first (inside the pipeline). When no trustworthy YouTube upload exists the
job still runs, so a P2P rip can be found; only the YouTube tiers then have nothing exact to use.

Prints the pipeline's own log lines, then one final line: @@RESULT <json>.
"""
import argparse
import os
import json
import math
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DERIVATIVE = re.compile(
    r"\b(cover|karaoke|instrumental|remix|re-?mix|sped ?up|slowed|reverb|nightcore|8d|lo-?fi|live|acoustic|"
    r"piano|guitar|tutorial|lesson|reaction|mashup|medley|1 hour|10 hours|extended|bass ?boosted|chipmunk|"
    r"teaser|trailer|shorts?|status|ringtone|parody|dance ?mix|unplugged|rehearsal|fan ?made|tik ?tok|experience|version|edit|loop)\b", re.I)
YT_VIDEO = re.compile(r"(youtube\.com/watch\?v=|youtu\.be/)")
SOCIAL = re.compile(r"instagram\.com|tiktok\.com|facebook\.com|fb\.watch|snapchat\.com", re.I)
FEAT = re.compile(r"\s*[\(\[]?\b(feat\.?|ft\.?|featuring|with)\b.*$", re.I)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9 ]+", " ", s.lower()).strip()


def tokens(s: str) -> set:
    return {t for t in norm(s).split() if t not in {"the", "a", "an", "of", "and", "official", "video", "audio", "song", "music", "lyrics", "lyric", "hd", "4k", "full"}}


def score(entry: dict, artist: str, title: str, duration: float) -> float:
    vt = entry.get("title") or ""
    ch = entry.get("channel") or entry.get("uploader") or ""
    want = tokens(FEAT.sub("", title)) or tokens(title)
    have = tokens(vt) | tokens(ch)
    s = 0.0
    if not want or not want <= tokens(vt):
        missing = len(want - tokens(vt)) / max(1, len(want))
        s -= 8 * missing
    first_artist = re.split(r",|&| x | and |feat", artist, flags=re.I)[0]
    if tokens(first_artist) and tokens(first_artist) <= have:
        s += 3
    nch = norm(ch)
    if nch.endswith(" topic") and tokens(first_artist) <= tokens(ch):
        s += 5
    if "vevo" in nch or "official" in vt.lower():
        s += 1.5
    extra = DERIVATIVE.findall(vt)
    if extra and not DERIVATIVE.search(title):
        s -= 7
    if FEAT.search(vt) and not FEAT.search(title) and not re.search(r"\b(feat|ft)\b", artist, re.I):
        s -= 4
    d = entry.get("duration")
    if duration and d:
        gap = abs(float(d) - duration)
        s += 5 if gap <= 3 else 3 if gap <= 8 else 1 if gap <= 25 else -4 if gap <= 60 else -12
    views = entry.get("view_count") or 0
    s += min(2.5, math.log10(views + 1) / 3)
    return s


def pick_upload(artist: str, title: str, duration: float):
    """Best YouTube upload for this exact song (or None when nothing is close enough), and the top
    uploads found, so a person can pick one themselves if the fetch fails."""
    import yt_dlp

    queries = [f"{artist} {FEAT.sub('', title)} topic", f"{artist} {title} official audio", f"{artist} {title}"]
    seen, ranked = set(), []
    opts = {"quiet": True, "no_warnings": True, "extract_flat": "in_playlist", "skip_download": True}
    with yt_dlp.YoutubeDL(opts) as ydl:
        for q in queries:
            try:
                info = ydl.extract_info(f"ytsearch8:{q}", download=False)
            except Exception as e:  # noqa: BLE001
                print(f"[PICK] search failed for '{q}': {e}", flush=True)
                continue
            for e in info.get("entries") or []:
                vid = e.get("id")
                if not vid or vid in seen:
                    continue
                seen.add(vid)
                ranked.append((score(e, artist, title, duration), e))
            if ranked and max(r[0] for r in ranked) >= 11:
                break
    ranked.sort(key=lambda r: r[0], reverse=True)
    for sc, e in ranked[:3]:
        print(f"[PICK] {sc:5.1f}  {e.get('duration')}s  {e.get('channel')}  {e.get('title')}", flush=True)
    candidates = [{"url": f"https://www.youtube.com/watch?v={e['id']}", "title": e.get("title"), "channel": e.get("channel") or e.get("uploader"),
                   "duration": e.get("duration"), "score": round(sc, 1)} for sc, e in ranked[:5] if sc > -6]
    if not ranked or ranked[0][0] < 2:
        return None, candidates
    return f"https://www.youtube.com/watch?v={ranked[0][1]['id']}", candidates


def identify_reel(url: str):
    """Instagram and TikTok never say which song a reel uses. Its sound is downloaded, a 20 s slice
    from a third of the way in is sent to the site's /api/identify (Gemini listens to it), and the
    answer becomes the song to fetch. Returns (artist, title) or (None, None)."""
    import base64
    import subprocess
    import tempfile
    import urllib.request

    import yt_dlp
    import checkpoint4_pipeline as pipeline

    site, token = os.environ.get("SHEROFETCH_SITE"), os.environ.get("SHEROFETCH_TOKEN")
    if not site or not token:
        return None, None
    with tempfile.TemporaryDirectory() as tmp:
        print("[REEL] Listening to the reel to find its song...", flush=True)
        opts = {"quiet": True, "no_warnings": True, "noprogress": True, "format": "bestaudio/best", "outtmpl": f"{tmp}/reel.%(ext)s", "noplaylist": True}
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=True)
        except Exception as e:  # noqa: BLE001
            print(f"[REEL] Could not download the reel: {e}", flush=True)
            return None, None
        src = next(Path(tmp).glob("reel.*"), None)
        if not src:
            return None, None
        length = float(info.get("duration") or 0) or 30.0
        ff = pipeline.get_ffmpeg_path() or "ffmpeg"
        ans = {}
        # Up to three 20 s slices (a fifth, under half, and two thirds in): the first one where
        # Shero hears clear sung words that match a song's lyrics wins.
        for i, frac in enumerate((0.33, 0.66, 0.15)):
            start = max(0.0, min(length * frac, length - 20))
            clip = Path(tmp) / f"clip{i}.mp3"
            subprocess.run([ff, "-y", "-loglevel", "error", "-ss", f"{start:.1f}", "-t", "20", "-i", str(src), "-ac", "1", "-ar", "22050", "-b:a", "64k", str(clip)], timeout=60)
            if not clip.exists():
                continue
            body = json.dumps({"audio": base64.b64encode(clip.read_bytes()).decode(), "mime": "audio/mp3",
                               "hint": (info.get("description") or "")[:300]}).encode()
            req = urllib.request.Request(f"{site}/api/identify", data=body, method="POST",
                                         headers={"content-type": "application/json", "authorization": f"Bearer {token}"})
            try:
                with urllib.request.urlopen(req, timeout=90) as r:
                    ans = json.loads(r.read())
            except Exception as e:  # noqa: BLE001
                print(f"[REEL] Recognition failed: {e}", flush=True)
                continue
            if ans.get("known"):
                break
            print(f"[REEL] Slice {i + 1}: heard '{(ans.get('heard') or '')[:60]}', no match yet.", flush=True)
            if length <= 25:
                break
    if ans.get("known") and ans.get("title"):
        print(f"[REEL] It is '{ans.get('artist')} - {ans.get('title')}' ({ans.get('confidence')}).", flush=True)
        return ans.get("artist") or "", ans["title"]
    print("[REEL] The song was not recognised.", flush=True)
    return None, None


def upgrade(a) -> None:
    """--mode upgrade: ask Soulseek for a real FLAC or 320 kbps copy of a song already on disk. A
    copy whose length is within 4 s of the current file replaces it; anything else is left alone."""
    import shutil
    import tempfile
    import checkpoint4_pipeline as pipeline

    old = Path(a.file)
    have = audio_length(str(old)) or a.duration or 0
    # Opus is made from a lossless file, so an Opus song is upgraded from a FLAC too.
    want = "flac" if a.format in ("flac", "opus") else "mp3"
    with tempfile.TemporaryDirectory(dir=str(old.parent)) as tmp:
        got = pipeline.run_sockseek_query(f"{a.artist} {a.title}", Path(tmp), timeout_sec=150,
                                          prefer_flac=want == "flac", audio_format=want)
        if not got or not Path(got).exists():
            print("@@RESULT " + json.dumps({"status": "none"}), flush=True)
            return
        new_len = audio_length(str(got)) or 0
        if have and new_len and abs(new_len - have) > 4:
            print(f"[UPGRADE] Soulseek copy is {new_len:.0f}s, the song is {have:.0f}s: not the same recording.", flush=True)
            print("@@RESULT " + json.dumps({"status": "none"}), flush=True)
            return
        verdict, _, _ = pipeline.treble_check(Path(got))
        if (want == "flac" and verdict != "lossless") or (want == "mp3" and verdict == "lossy"):
            print(f"[UPGRADE] The Soulseek copy failed the lossless check ({verdict}); keeping the current file.", flush=True)
            print("@@RESULT " + json.dumps({"status": "none"}), flush=True)
            return
        source = "Soulseek P2P Network, verified lossless" if want == "flac" else "Soulseek P2P Network, verified 320 kbps"
        if a.format == "opus":
            kb = pipeline.opus_kbps()
            got = pipeline.flac_to_opus(Path(got), kb)
            if not got:
                print("@@RESULT " + json.dumps({"status": "none"}), flush=True)
                return
            source = f"Soulseek P2P Network, verified lossless (FLAC to Opus {kb} kbps)"
        target = old.with_suffix(Path(got).suffix.lower())
        shutil.move(str(got), str(target))
        if target != old:
            old.unlink(missing_ok=True)
    print("@@RESULT " + json.dumps({"status": "upgraded", "path": str(target), "source": source}), flush=True)


def audio_length(path: str):
    try:
        import mutagen

        f = mutagen.File(path)
        return float(f.info.length) if f and f.info else None
    except Exception:  # noqa: BLE001
        return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["track", "playlist", "upgrade"], default="track")
    ap.add_argument("--file")
    ap.add_argument("--query", required=True)
    ap.add_argument("--artist")
    ap.add_argument("--title")
    ap.add_argument("--album")
    ap.add_argument("--duration", type=float, default=0.0)
    ap.add_argument("--url")
    ap.add_argument("--format", default="mp3", choices=["mp3", "flac", "opus", "opus160", "opus320"])
    ap.add_argument("--base-dir", required=True)
    a = ap.parse_args()
    # opus / opus160 / opus320: Opus made from a real FLAC at that bitrate (opus = 256 kbps).
    if a.format.startswith("opus"):
        os.environ["SHEROFETCH_OPUS_KBPS"] = a.format[4:] or "256"
        a.format = "opus"

    if a.mode == "playlist":
        import playlist_resolver

        print("@@RESULT " + json.dumps(playlist_resolver.resolve_playlist(a.url or a.query), default=str), flush=True)
        return

    if a.mode == "upgrade":
        upgrade(a)
        return

    import checkpoint4_pipeline as pipeline

    artist, title = (a.artist or "").strip(), (a.title or "").strip()
    if a.url and SOCIAL.search(a.url):
        artist, title = identify_reel(a.url)
        if not title:
            print("@@RESULT " + json.dumps({"status": "failed", "code": "reel_unknown",
                  "reason": "Could not recognise the song in this reel. Type its name instead; it shows at the bottom of the reel."}), flush=True)
            return
        a.url, a.query = None, f"{artist} - {title}"
    if not (artist and title) and " - " in a.query and not a.url:
        artist, title = [p.strip() for p in a.query.split(" - ", 1)]
    album = re.sub(r"\s*-\s*(single|ep)$", "", (a.album or "").strip(), flags=re.I) or None

    url, candidates = a.url, []
    # A YouTube video the person chose (pasted, or picked after a failure) is the song they want,
    # so it is fetched from that upload directly instead of asking Soulseek for something else.
    chosen = bool(url and YT_VIDEO.search(url))
    if not url and artist and title:
        print("[SEARCH] Picking the exact upload on YouTube...", flush=True)
        try:
            url, candidates = pick_upload(artist, title, a.duration)
        except Exception as e:  # noqa: BLE001
            print(f"[PICK] YouTube search failed: {e}", flush=True)
        if not url:
            print("[PICK] No trustworthy YouTube upload. Asking Soulseek anyway...", flush=True)

    def done(res: dict) -> None:
        # Kept on success too: if the song that came back is the wrong one, the person can pick
        # one of the other uploads Shero found.
        res = {**res, "candidates": candidates, "picked_url": url}
        print("@@RESULT " + json.dumps(res, default=str), flush=True)

    def run(force_no_p2p: bool):
        return pipeline.process_song(
            input_query=a.query, base_dir=a.base_dir, preferred_format=a.format,
            exact_url=url, exact_title=title or None, exact_artist=artist or None,
            expected_duration=a.duration or None, override_album=album, force_sockseek_fail=force_no_p2p,
        )

    from path_manager import cleanup_failed_track

    if chosen:
        os.environ["SHEROFETCH_REPLACE"] = "1"
    res = run(chosen) or {}
    path = (res or {}).get("file_path") or (res or {}).get("final_file_path")
    if res.get("status") == "success" and a.duration and path:
        got = audio_length(path)
        tolerance = max(12.0, a.duration * 0.06)
        if got and abs(got - a.duration) > tolerance:
            print(f"[VALIDATE] Length {got:.0f}s does not match the real song ({a.duration:.0f}s). Retrying from the picked upload...", flush=True)
            cleanup_failed_track(Path(path))
            if not url:
                done({"status": "failed", "code": "length", "reason": f"The only copy found was {got:.0f}s long, but the song is {a.duration:.0f}s, and there is no exact upload to retry from."})
                return
            res = run(True) or {}
            path = (res or {}).get("file_path") or (res or {}).get("final_file_path")
            got = audio_length(path) if path else None
            if res.get("status") == "success" and got and abs(got - a.duration) > max(25.0, a.duration * 0.12):
                cleanup_failed_track(Path(path))
                res = {"status": "failed", "code": "length", "reason": f"Every copy found was {got:.0f}s long, but the song is {a.duration:.0f}s. Not keeping a wrong version."}
    done(res)


if __name__ == "__main__":
    main()
