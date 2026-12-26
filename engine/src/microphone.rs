//! The Mac's microphone for voice recordings. Without one a recording is refused, because the
//! engine's own stand-in would put made-up sound in the edit.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use filmcraft_engine::voiceover::{AudioInput, InputFormat};
use std::collections::VecDeque;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

#[derive(Default)]
struct Heard {
    /// Interleaved, as the device delivers it.
    samples: VecDeque<f32>,
    channels: usize,
    /// The loudest of each channel since the meter last asked.
    peaks: Vec<f32>,
    error: Option<String>,
}
impl Heard {
    fn take(&mut self, data: &[f32]) {
        let channels = self.channels.max(1);
        self.peaks.resize(channels, 0.);
        for (i, sample) in data.iter().enumerate() {
            let peak = &mut self.peaks[i % channels];
            *peak = peak.max(sample.abs());
        }
        if self.samples.len() < MOST {
            self.samples.extend(data);
        }
    }
}
#[derive(Default)]
pub struct Microphone {
    heard: Arc<Mutex<Heard>>,
    /// Dropping it ends the thread that owns the device.
    running: Option<Sender<()>>,
}
impl Microphone {
    fn heard(&self) -> MutexGuard<'_, Heard> {
        self.heard.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
fn name(device: &cpal::Device) -> Option<String> {
    device.description().ok().map(|d| d.name().to_owned())
}
fn find(wanted: &str) -> Option<cpal::Device> {
    let host = cpal::default_host();
    if wanted.is_empty() {
        return host.default_input_device();
    }
    host.input_devices()
        .ok()?
        .find(|d| name(d).as_deref() == Some(wanted))
}
impl AudioInput for Microphone {
    fn devices(&self) -> Vec<String> {
        cpal::default_host()
            .input_devices()
            .map(|all| all.filter_map(|d| name(&d)).collect())
            .unwrap_or_default()
    }
    fn channels(&self, device: &str) -> u16 {
        find(device)
            .and_then(|d| d.default_input_config().ok())
            .map_or(0, |c| c.channels())
    }
    fn start(&mut self, device: &str, _sample_rate: u32) -> Result<InputFormat, String> {
        self.running = None;
        *self.heard() = Heard::default();
        let (device, heard) = (device.to_owned(), self.heard.clone());
        let (tell, told) = channel();
        let (stop, stopped) = channel::<()>();
        // A stream has to stay on the thread that opened it.
        std::thread::spawn(move || {
            let opened = open(&device, heard);
            let _ = tell.send(opened.as_ref().map(|(_, f)| *f).map_err(Clone::clone));
            if opened.is_ok() {
                let _ = stopped.recv();
            }
        });
        let format = told
            .recv()
            .map_err(|_| "The microphone did not start.".to_owned())??;
        self.running = Some(stop);
        Ok(format)
    }
    fn read(&mut self, frames: usize) -> Vec<Vec<f32>> {
        let mut heard = self.heard();
        let channels = heard.channels.max(1);
        let n = frames.min(heard.samples.len() / channels);
        let mut out = vec![Vec::with_capacity(n); channels];
        for (i, sample) in heard.samples.drain(..n * channels).enumerate() {
            out[i % channels].push(sample);
        }
        out
    }
    fn error(&self) -> Option<String> {
        self.heard().error.clone()
    }
    fn take_peaks(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.heard().peaks)
    }
    fn discard(&mut self) {
        self.heard().samples.clear();
    }
    fn stop(&mut self) {
        self.running = None;
    }
}
/// Three hours of stereo. A forgotten recording must not fill the memory.
const MOST: usize = 48_000 * 2 * 3600 * 3;
fn open(device: &str, heard: Arc<Mutex<Heard>>) -> Result<(cpal::Stream, InputFormat), String> {
    let device = find(device).ok_or(
        "No microphone was found. Connect one, or allow Cutline to use it in System Settings.",
    )?;
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    if config.sample_format() != cpal::SampleFormat::F32 {
        return Err("This microphone delivers sound in a format Cutline cannot read.".into());
    }
    let format = InputFormat {
        sample_rate: config.sample_rate(),
        channels: config.channels(),
    };
    heard
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .channels = usize::from(format.channels);
    let failed = heard.clone();
    let stream = device
        .build_input_stream(
            config.into(),
            move |data: &[f32], _: &_| {
                heard
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .take(data);
            },
            move |e| {
                failed.lock().unwrap_or_else(PoisonError::into_inner).error = Some(e.to_string())
            },
            None,
        )
        .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((stream, format))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn channels_come_apart_and_nothing_is_read_twice() {
        let mut mic = Microphone::default();
        *mic.heard() = Heard {
            samples: (0..10).map(|n| n as f32).collect(),
            channels: 2,
            ..Heard::default()
        };
        assert_eq!(mic.read(3), [[0., 2., 4.], [1., 3., 5.]]);
        assert_eq!(mic.read(9), [[6., 8.], [7., 9.]]);
        assert_eq!(mic.read(1), [[0f32; 0], [0f32; 0]]);
    }
    #[test]
    fn the_meter_hears_each_channel_without_using_up_the_recording() {
        let mut mic = Microphone::default();
        mic.heard().channels = 2;
        assert!(mic.take_peaks().is_empty());
        mic.heard().take(&[0.1, -0.5, -0.3, 0.2]);
        assert_eq!(mic.take_peaks(), [0.3, 0.5]);
        assert!(mic.take_peaks().is_empty());
        assert_eq!(mic.read(9), [[0.1, -0.3], [-0.5, 0.2]]);
    }
}
