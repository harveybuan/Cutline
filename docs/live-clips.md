# Live clips

Watch a live stream in Cutline, record it, and keep its best moments while it goes on. Needs [Streamlink](https://streamlink.github.io/) and FFmpeg:

```sh
brew install streamlink ffmpeg
```

## Using it

1. On the stage, choose **Twitch** or **YouTube** and open a stream. A red **LIVE** mark appears when it is on the air.
2. Press **Record**. The first time, Cutline asks you to confirm that you may record it. The arrow beside it sets how much is kept (the whole stream, or the last 8 hours, 2 hours or 30 minutes), and can record every live stream you open.
3. Keep clips in any of these ways:
   - **Save last 30 s**, or the last minute from the **…** menu.
   - Click a moment that Cutline found, or choose **Save every moment as a clip** in the **…** menu.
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

A clip needs a reason. The recording is judged in steps of five seconds against the ten minutes before, by three things that add to a score:

- **What is heard.** A small model on your Mac recognises laughter, cheering, applause, clapping, shouting, screaming, gasps, explosions and gunfire. Sounds that go on all the time, such as shots in a shooter, do not count.
- **How loud it is.** The loudest second counts, so a short shout is not lost in an average.
- **Chat**, on Twitch: suddenly more messages than usual.

A score of 3 is a moment and 5 is strong. Only strong moments that can be heard are saved by themselves; busy chat alone can be a raid. A clip starts about 20 seconds before the peak and is cut in a pause, not inside a word. Nothing is marked in the first minute. The bars under a recording show the loudness of the last three minutes with the moments in them.

### Listening

`listen_to_live` lets any agent that speaks MCP (Claude Code, Codex, OpenCode or another) listen to a part of the recording. It returns the recognised sounds with their times, the loudness of every second, hits, pauses, the beat when there is music, whether anything stands out, and where to cut: on the beat, or else in a pause. `save_live_clip` refuses a part in which nothing stands out, unless the agent names what can be seen or read there.

The model is [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) by Google (Apache-2.0, 521 sounds, 4 MB). It is part of the app, needs no account or connection, and takes about a sixtieth of the time it listens to. It names sounds; for words there is speech to text.

### Speech to text

It is off until you turn it on: the arrow beside **Record** → **Know what is said…**. You choose a Whisper model there and download it once (OpenAI's weights, from Hugging Face). It is the same model that the full editor uses for transcripts, so one that is already there is not downloaded again. The sound is written down on your Mac and never leaves it.

The card of a moment then quotes the words nearest to its peak, and agents can use `read_live_speech` to read every sentence of a part with its time. A model can mishear, above all names and speech over music. On a small cloud machine without a Mac's speed, a minute of dense talk took about 45 seconds with the standard model.

## How it works

`Streamlink → Cutline → FFmpeg → pieces of about four seconds`, copied without encoding. Clips are encoded again (H.264, CRF 18) so that they start at the exact frame. When a stream breaks off, Cutline asks for it again for about two minutes and goes on in the same recording. When less than 5 GB is free, the oldest five minutes are deleted to make room, and only a recording of under 15 minutes stops instead. A 1080p60 stream takes about 2 to 4 GB an hour. The code is in `src-tauri/src/modules/live`, the commands in `src-tauri/src/host/live.rs`, and the page in `frontend/src/sections/live`.

## Rules

- Record your own streams, or those whose maker allows clips. The terms of Twitch and YouTube restrict saving streams without permission; Cutline cannot check this for you.
- Videos, VODs and past broadcasts are never downloaded.
- Only the user can start a recording. Agents cannot, and nothing is uploaded.
- Twitch chat is read without an account. Cutline never writes in it.

## Known limits

- Twitch was tried on real streams with the page in a headless browser: live, offline and VOD pages were told apart, and 1080p60 clips were recorded and saved. In 25 minutes of one stream five moments were found and one was strong enough to be saved by itself; a calm one of five minutes had none. One stream was followed until its maker ended it. Claude Code watched another with real chat for 12 minutes, kept one of five moments and gave its reasons for the others. With speech to text on, it found and kept a story that neither sound nor chat had marked. Recording from YouTube and the packaged Mac app were not tried yet.
- YouTube may ask for proof that you are not a robot, mostly on servers and VPNs. Streamlink cannot record then.
- A site can change its page or block recording tools. An updated Streamlink usually helps: `brew upgrade streamlink`.
- Streams only for members or subscribers cannot be recorded, as Cutline never signs in.
- The stream is loaded twice, once to watch and once to record.
- Twitch adverts are left out, which can leave a jump in the recording.
- A recording begins when you press **Record**. What was streamed before cannot be recorded.
- A whole stream is at most a day long. If a stream stays away for more than two minutes, the recording ends and has to be started again.
- A beat of more than about 160 a minute can be reported at half its pace.
