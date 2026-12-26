//! Plays the edit. The sound card is the clock and the picture follows it. Without a sound card,
//! or at speeds with no sound, the wall clock takes over.
use crate::play_ahead::{self, AudioStats};
use crate::screen::{Screen, Shot, View};
use crate::{shuttle, wire};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use filmcraft_audio_dsp::channels::{Layout, Mixdown};
use filmcraft_audio_dsp::loudness::LoudnessMeter;
use filmcraft_audio_dsp::resample::StreamResampler;
use filmcraft_engine::previews::{MixOutput, PreviewStore};
use filmcraft_engine::{Services, Session};
use filmcraft_time::{FrameRate, Tick};
use serde_json::json;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How long the sound card may stand still before the picture goes on without it.
const STALL: Duration = Duration::from_secs(1);
/// Long enough to recognise a word or a beat while dragging.
const GRAIN: Duration = Duration::from_millis(110);

#[derive(Default)]
pub struct Player {
    stop: Option<Arc<AtomicBool>>,
    pub scale: Arc<Mutex<f32>>,
    scrubbing: Arc<AtomicBool>,
    /// How many playbacks have not come to rest yet.
    pub rolling: Arc<AtomicUsize>,
}
/// Counts one playback, however it ends.
struct Rolling(Arc<AtomicUsize>);
impl Rolling {
    fn new(count: &Arc<AtomicUsize>) -> Self {
        count.fetch_add(1, Ordering::AcqRel);
        Self(count.clone())
    }
}
impl Drop for Rolling {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}
pub struct Run {
    pub from: Tick,
    pub until: Tick,
    pub repeat: bool,
    pub speed: f64,
}
impl Player {
    pub fn playing(&self) -> bool {
        self.stop
            .as_ref()
            .is_some_and(|stop| !stop.load(Ordering::Acquire))
    }
    pub fn stop(&mut self) {
        if let Some(stop) = self.stop.take() {
            stop.store(true, Ordering::Release);
        }
    }
    /// A moment of sound at a place the user is dragging to.
    pub fn scrub(&self, session: &Session, at: Tick) {
        let Some(sound) = Sound::of(session) else {
            return;
        };
        if self.scrubbing.swap(true, Ordering::AcqRel) {
            return;
        }
        let busy = self.scrubbing.clone();
        std::thread::spawn(move || {
            let speaker = sound.start(at, 1., Arc::default());
            std::thread::sleep(GRAIN);
            drop(speaker);
            busy.store(false, Ordering::Release);
        });
    }
    pub fn play(
        &mut self,
        session: &Session,
        shared: Arc<Mutex<Session>>,
        screen: Arc<Screen>,
        run: Run,
    ) {
        self.stop();
        let stop = Arc::new(AtomicBool::new(false));
        self.stop = Some(stop.clone());
        let scale = self.scale.clone();
        let rate = session.sequence_rate();
        let sound = Sound::of(session);
        let rolling = Rolling::new(&self.rolling);
        std::thread::spawn(move || {
            let _rolling = rolling;
            let mut from = run.from;
            loop {
                let end = roll(&stop, &shared, &screen, &scale, &sound, rate, &run, from);
                if run.repeat {
                    if stop.load(Ordering::Acquire) {
                        return;
                    }
                } else {
                    let session = shared.lock();
                    // Whoever plays or records next has set this before taking the session. Then
                    // neither the take nor the news of the end is this one's any more.
                    if stop.swap(true, Ordering::AcqRel) {
                        return;
                    }
                    if let Ok(mut s) = session {
                        s.set_playhead(end);
                        finish_take(&mut s);
                        wire::json(&json!({"event": "stopped", "seconds": end.seconds()}));
                    }
                    return;
                }
                from = run.from;
            }
        });
    }
}
/// Where the recording has to end: the engine refuses a take of more samples than this.
pub fn take_limit(s: &Session) -> Tick {
    const MOST: i64 = 268_435_456;
    s.voiceover.rec.as_ref().map_or(Tick::ZERO, |rec| {
        let frames = MOST / i64::from(rec.format.channels.max(1));
        let rate = i64::from(rec.format.sample_rate.max(1));
        // A second less leaves room for rounding.
        rec.capture_start
            .saturating_add(Tick::from_seconds_f64((frames / rate - 1) as f64))
    })
}
/// Put a voice recording on its track when playback ends.
pub fn finish_take(s: &mut Session) {
    if !s.voiceover.recording() {
        return;
    }
    let time = s.playhead().min(take_limit(s));
    let done = s.execute("audio.voiceover.stop", json!({"time": time.0}));
    // The engine can refuse before it gets to the microphone, which is never left on.
    if let Some(input) = &mut s.voiceover.input {
        input.stop();
    }
    if let Err(e) = done {
        wire::json(&json!({"event": "notice", "error": true, "message": e.to_string()}));
    }
}
#[allow(clippy::too_many_arguments)]
fn roll(
    stop: &AtomicBool,
    shared: &Mutex<Session>,
    screen: &Screen,
    scale: &Mutex<f32>,
    sound: &Option<Sound>,
    rate: FrameRate,
    run: &Run,
    from: Tick,
) -> Tick {
    // Sound and picture begin together.
    let first = shared.lock().ok().and_then(|mut s| {
        s.set_playhead(from);
        Some((View::of(&s)?, s.prefs.playback.start_wait()))
    });
    if let Some((view, wait)) = first {
        let shot = Shot {
            view,
            at: rate.snap(from),
            scale: scale.lock().map_or(0.5, |s| *s),
            playing: true,
        };
        screen.show_and_wait(shot, Duration::from_secs_f64(wait));
    }
    // It may have been stopped meanwhile, and another playback or recording begun.
    if stop.load(Ordering::Acquire) {
        return from;
    }
    let played = Arc::new(AtomicU64::new(0));
    let speaker = sound
        .as_ref()
        .and_then(|s| s.start(from, run.speed, played.clone()));
    // What was heard before the edit began to play is not part of a recording.
    // Whoever begins a recording stops this first, so with the session in hand the two cannot mix.
    if let Ok(mut s) = shared.lock()
        && !stop.load(Ordering::Acquire)
        && s.voiceover.recording()
        && let Err(e) = s.execute("audio.voiceover.sync", json!({"time": from.0}))
    {
        log::warn!("recording: {e}");
    }
    let mut base = (Instant::now(), 0f64);
    let mut heard = (0u64, Instant::now());
    let mut shown = i64::MIN;
    loop {
        if stop.load(Ordering::Acquire) {
            return from;
        }
        let wall = base.1 + base.0.elapsed().as_secs_f64();
        let elapsed = match &speaker {
            Some((_, device)) => {
                let now = played.load(Ordering::Acquire);
                if now != heard.0 {
                    heard = (now, Instant::now());
                }
                if heard.1.elapsed() < STALL {
                    let t = now as f64 / f64::from(*device);
                    base = (Instant::now(), t);
                    t
                } else {
                    wall
                }
            }
            None => wall,
        };
        let at = Tick::from_seconds_f64(from.seconds() + elapsed * run.speed);
        let done = if run.speed < 0. {
            at <= run.until
        } else {
            at >= run.until
        };
        if done {
            return run.until;
        }
        let frame = rate.frame_at(at);
        if frame != shown {
            shown = frame;
            let at = rate.tick_of(frame);
            // Edits made while playing are seen at once.
            let view = shared.lock().ok().and_then(|mut s| {
                s.set_playhead(at);
                // How loud the microphone is, while it records.
                filmcraft_engine::voiceover::post_input_meter(&mut s);
                View::of(&s)
            });
            if let Some(sound) = sound {
                sound.tell_levels();
            }
            if let Some(view) = view {
                let scale = scale.lock().map_or(0.5, |s| *s);
                screen.show(Shot {
                    view,
                    at,
                    scale,
                    playing: true,
                });
            }
        }
        std::thread::sleep(Duration::from_millis(3));
    }
}

/// What the mixer needs, apart from the session.
struct Sound {
    project: Arc<filmcraft_project::Project>,
    sequence: filmcraft_project::ItemId,
    media: Arc<filmcraft_engine::media_pool::MediaPool>,
    services: Arc<dyn Services>,
    previews: Arc<PreviewStore>,
    /// When the countdown to a voice recording beeps.
    cues: Vec<Tick>,
    /// The sound card, its outputs and what else the user set for hearing the edit.
    hardware: filmcraft_engine::settings::AudioHardwarePrefs,
    keep_pitch: bool,
    mixdown: Mixdown,
    /// Everything heard since playback began.
    loudness: Arc<Mutex<Option<LoudnessMeter>>>,
}
impl Sound {
    fn of(s: &Session) -> Option<Self> {
        Some(Self {
            project: s.project.clone(),
            sequence: s.state.active_sequence?,
            media: s.media.clone(),
            services: s.services.clone(),
            previews: s.previews.clone(),
            cues: countdown(s),
            hardware: s.prefs.audio_hardware.clone(),
            keep_pitch: s.prefs.audio.maintain_pitch_shuttling,
            mixdown: Mixdown::from_id(&s.prefs.audio.mixdown_type).unwrap_or_default(),
            loudness: Arc::default(),
        })
    }
    fn start(&self, from: Tick, speed: f64, played: Arc<AtomicU64>) -> Option<(cpal::Stream, u32)> {
        let device = self.device()?;
        let config = device.default_output_config().ok()?;
        if config.sample_format() != cpal::SampleFormat::F32 || config.channels() == 0 {
            return None;
        }
        let config = self.at_own_rate(&device, &config).unwrap_or(config);
        let (rate, channels) = (config.sample_rate(), usize::from(config.channels()));
        let (mixed, fill) = shuttle::mix(rate, speed, self.keep_pitch, |rate| {
            Box::new(self.mix(rate))
        })?;
        let first = (from.seconds() * f64::from(mixed)).round() as i64;
        let mut fill =
            play_ahead::spawn(fill, first, rate, channels, Arc::new(AudioStats::default()));
        let limits = config.buffer_size().clone();
        let mut config: cpal::StreamConfig = config.into();
        if let cpal::SupportedBufferSize::Range { min, max } = limits {
            let wanted = self.hardware.buffer_size.clamp(min, max);
            config.buffer_size = cpal::BufferSize::Fixed(wanted);
        }
        let stream = device
            .build_output_stream(
                config,
                move |buf: &mut [f32], _| {
                    fill(buf, channels);
                    played.fetch_add((buf.len() / channels) as u64, Ordering::Release);
                },
                |e| log::warn!("sound output: {e}"),
                None,
            )
            .ok()?;
        stream.play().ok()?;
        Some((stream, rate))
    }
    /// The sound card the user chose, or the one macOS uses when it is not there.
    fn device(&self) -> Option<cpal::Device> {
        let host = cpal::default_host();
        let wanted = self.hardware.default_output.as_str();
        let own = |d: &cpal::Device| d.description().is_ok_and(|n| n.name() == wanted);
        let chosen = (!wanted.is_empty())
            .then(|| host.output_devices().ok()?.find(own))
            .flatten();
        chosen.or_else(|| host.default_output_device())
    }
    /// The same setting of the card at the sequence's own rate, if the user wants that.
    fn at_own_rate(
        &self,
        device: &cpal::Device,
        config: &cpal::SupportedStreamConfig,
    ) -> Option<cpal::SupportedStreamConfig> {
        if !self.hardware.force_document_rate {
            return None;
        }
        let rate = self.project.sequence(self.sequence)?.settings.sample_rate;
        device.supported_output_configs().ok()?.find_map(|c| {
            (c.channels() == config.channels() && c.sample_format() == config.sample_format())
                .then(|| c.try_with_sample_rate(rate))
                .flatten()
        })
    }
    /// How loud each track is now, and the whole mix since playback began.
    fn tell_levels(&self) {
        let db = |peak: &f32| 20. * peak.max(1e-5).log10();
        let input = self.previews.live.take_input_meter();
        let input: Vec<f32> = input.iter().map(db).collect();
        let strips: serde_json::Map<_, _> = self
            .previews
            .live
            .take_meters()
            .iter()
            .map(|(track, peaks)| {
                (
                    track.0.to_string(),
                    json!(peaks.iter().map(db).collect::<Vec<_>>()),
                )
            })
            .collect();
        let loudness = self.loudness.lock().ok().and_then(|m| {
            let m = m.as_ref()?;
            // Silence measures as minus infinity, which JSON cannot hold.
            let number = |v: f64| if v.is_finite() { json!(v) } else { json!(null) };
            Some(
                json!({"momentary": number(m.momentary()), "shortTerm": number(m.short_term()),
                "integrated": number(m.integrated()), "truePeak": number(m.true_peak_dbtp())}),
            )
        });
        wire::json(&json!({
            "event": "levels", "strips": strips, "loudness": loudness, "input": input,
        }));
    }
    /// After FilmCraft's `playback_mix` (crates/ui-egui/src/audio.rs), in stereo.
    fn mix(&self, rate: u32) -> impl FnMut(i64, &mut [f32], usize) + Send + 'static {
        let (project, sequence, previews) =
            (self.project.clone(), self.sequence, self.previews.clone());
        let mut provider = self.media.provider(project.clone(), self.services.clone());
        previews.live.publish_project(project.clone());
        let loudness = self.loudness.clone();
        if let Ok(mut m) = loudness.lock() {
            *m = Some(LoudnessMeter::new(f64::from(rate), 2));
        }
        let mut resampler: Option<((u32, Layout), StreamResampler)> = None;
        let (mixdown, map) = (
            self.mixdown,
            [self.hardware.map_left, self.hardware.map_right],
        );
        let beeps: Vec<i64> = self
            .cues
            .iter()
            .map(|at| at.to_units_floor(i64::from(rate)))
            .collect();
        let tone = filmcraft_engine::voiceover::cue_tone(rate);
        move |cursor, buf, channels| {
            let project = previews
                .live
                .project()
                .filter(|p| p.sequence(sequence).is_some())
                .unwrap_or_else(|| project.clone());
            let Some(seq) = project.sequence(sequence) else {
                buf.fill(0.);
                return;
            };
            if !Arc::ptr_eq(&project, &provider.project) {
                provider.project = project.clone();
            }
            let frames = buf.len() / channels.max(1);
            let own = seq.settings.sample_rate;
            // A 5.1 edit is heard as such on a card with six outputs.
            let layout = if channels >= 6
                && seq.settings.audio_master == filmcraft_project::AudioChannels::Surround51
            {
                Layout::Surround51
            } else {
                Layout::Stereo
            };
            let take = |start: i64, n: usize| {
                previews
                    .mix_layout(
                        &project,
                        sequence,
                        start,
                        n,
                        &provider,
                        MixOutput { layout, mixdown },
                    )
                    .channels
            };
            let mixed = if own == rate {
                take(cursor, frames)
            } else {
                let key = (own, layout);
                if resampler.as_ref().is_none_or(|(k, _)| *k != key) {
                    resampler = Some((key, StreamResampler::new(own, rate)));
                }
                match resampler.as_mut() {
                    Some((_, r)) => r.process(cursor, frames, take),
                    None => return buf.fill(0.),
                }
            };
            if let (Ok(mut m), Some(left)) = (loudness.lock(), mixed.first())
                && let Some(m) = m.as_mut()
            {
                m.process(&[left, mixed.get(1).unwrap_or(left)]);
            }
            buf.fill(0.);
            if layout == Layout::Surround51 {
                for (i, frame) in buf.chunks_mut(channels.max(1)).enumerate() {
                    for (out, heard) in frame.iter_mut().zip(&mixed) {
                        *out = heard.get(i).copied().unwrap_or(0.);
                    }
                }
            } else if let Some(left) = mixed.first() {
                let right = mixed.get(1).unwrap_or(left);
                filmcraft_engine::settings::map_output(left, right, buf, channels, map);
            }
            beep(buf, channels, cursor, &beeps, &tone);
        }
    }
}
/// The seconds before a recording begins are counted down aloud, unless the user turned that off.
fn countdown(s: &Session) -> Vec<Tick> {
    match &s.voiceover.rec {
        Some(rec) if s.prefs.voice_over.countdown_sound_cues => {
            filmcraft_engine::voiceover::cue_times(rec.capture_start, rec.record_start)
        }
        _ => Vec::new(),
    }
}
/// Add the beeps that fall into this piece of sound, which starts at sample `cursor`.
fn beep(buf: &mut [f32], channels: usize, cursor: i64, beeps: &[i64], tone: &[f32]) {
    for (i, frame) in buf.chunks_mut(channels.max(1)).enumerate() {
        let now = cursor + i as i64;
        for start in beeps {
            let heard = usize::try_from(now - start).ok().and_then(|n| tone.get(n));
            if let Some(sample) = heard {
                frame.iter_mut().for_each(|out| *out += sample);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_beep_is_heard_once_across_pieces_of_sound() {
        let tone = [1., 2., 3.];
        let mut heard = vec![0.; 16];
        for (n, piece) in heard.chunks_mut(4).enumerate() {
            // Two samples of two channels in each piece.
            beep(piece, 2, n as i64 * 2, &[1, 6], &tone);
        }
        let left: Vec<f32> = heard.iter().step_by(2).copied().collect();
        assert_eq!(left, [0., 1., 2., 3., 0., 0., 1., 2.]);
        assert!(heard.chunks(2).all(|f| f[0] == f[1]));
        let mut before = vec![0.; 4];
        beep(&mut before, 2, -5, &[1], &tone);
        assert_eq!(before, [0.; 4]);
    }
}
