# Live clips

Watch a live stream in Cutline, record it, and keep its best moments while it goes on. Needs [Streamlink](https://streamlink.github.io/) and FFmpeg:

```sh
brew install streamlink ffmpeg
```

## Using it

1. On the stage, choose **Twitch** or **YouTube** and open a stream. A red **LIVE** mark appears when it is on the air.
2. Press **Record**. The first time, Cutline asks you to confirm that you may record it. The arrow beside it sets how much is kept (30 minutes, 2 or 8 hours), and can record every live stream you open.
3. Keep clips in any of these ways:
   - **Save last 30 s**, or the last minute from the **…** menu.
   - Click a moment that Cutline found.
   - Turn on **Save strong moments by itself**.
   - Choose **Agent**. The terminal opens and the agent watches until the recording ends.
4. Click a saved clip to add it to the edit.

Clips are MP4 files in `~/Movies/Cutline/Live/<channel>`. The recording itself is temporary: it is deleted when the next one starts. **Save the whole recording** in the **…** menu keeps it as a file.

## What counts as live

| | Live | Not live |
| --- | --- | --- |
| YouTube | YouTube's own player says the broadcast is on the air now | Videos, premieres, finished streams |
| Twitch | A channel's page (`twitch.tv/name`) that shows viewers or a video without an end | `/videos/…`, highlights, clips, channels that are offline |

The page only gives a hint. Streamlink has the last word: without a live stream there, nothing is recorded.

## How moments are found

The recording is judged in steps of five seconds against the ten minutes before. Chat (Twitch only) and sound each add to a score, 3 is remarkable, and 6 is strong. A clip starts 20 seconds before the peak, because people write after they have seen something. Nothing is marked in the first minute. It knows nothing about what is shown, which is what the agent is for.

The agent sees pictures and chat. It does not hear the sound.

## How it works

`Streamlink → Cutline → FFmpeg → pieces of about four seconds`, copied without encoding. Clips are encoded again (H.264, CRF 18) so that they start at the exact frame. Old pieces are deleted, and recording stops when less than 5 GB is free. The code is in `src-tauri/src/modules/live`, the commands in `src-tauri/src/host/live.rs`, and the page in `frontend/src/sections/live`.

## Rules

- Record your own streams, or those whose maker allows clips. The terms of Twitch and YouTube restrict saving streams without permission; Cutline cannot check this for you.
- Videos, VODs and past broadcasts are never downloaded.
- Only the user can start a recording. Agents cannot, and nothing is uploaded.
- Twitch chat is read without an account. Cutline never writes in it.

## Known limits

- Twitch was tried on a real stream with the page in a headless browser: live, offline and VOD pages were told apart, and 1080p60 clips were recorded and saved. Real Twitch chat, recording from YouTube, and the packaged Mac app were not tried yet.
- YouTube may ask for proof that you are not a robot, mostly on servers and VPNs. Streamlink cannot record then.
- A site can change its page or block recording tools. An updated Streamlink usually helps: `brew upgrade streamlink`.
- Streams only for members or subscribers cannot be recorded, as Cutline never signs in.
- The stream is loaded twice, once to watch and once to record.
- Twitch adverts are left out, which can leave a jump in the recording.
- If the connection is lost for long, the recording ends and has to be started again.
