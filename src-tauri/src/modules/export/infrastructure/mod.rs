mod graph;
mod title;

use super::domain::{Encoder, Plan};
use crate::shared::tool;
use std::{
    fs::File,
    io::{BufRead, BufReader, Read},
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

/// One line of text as a picture, for the captions of live clips.
pub(crate) fn draw_title(
    path: &Path,
    text: &str,
    rgb: u32,
    size: u32,
    canvas: (u32, u32),
    center: (f64, f64),
) -> Result<()> {
    title::draw(path, text, rgb, size, canvas, center)
}
pub(super) struct Ffmpeg;
type Result<T> = std::result::Result<T, String>;
fn io_error(e: std::io::Error) -> String {
    format!("Export I/O failed: {e}")
}

impl Encoder for Ffmpeg {
    fn encode(
        &self,
        plan: &Plan<'_>,
        dest: &Path,
        cancel: &AtomicBool,
        progress: &dyn Fn(f64),
    ) -> Result<()> {
        let temp = tempfile::tempdir().map_err(io_error)?;
        let mut cmd = Command::new(tool("ffmpeg"));
        cmd.args([
            "-hide_banner",
            "-nostdin",
            "-n",
            "-loglevel",
            "error",
            "-xerror",
            "-nostats",
            "-stats_period",
            "0.2",
            "-progress",
            "pipe:1",
            "-filter_complex_threads",
            "4",
        ]);
        graph::compose(&mut cmd, plan, temp.path(), cancel)?;
        if cancel.load(Ordering::Relaxed) {
            return Err("Export cancelled.".into());
        }
        let log = temp.path().join("errors");
        let mut child = cmd
            .arg(dest)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(File::create(&log).map_err(io_error)?)
            .spawn()
            .map_err(|e| format!("Could not start FFmpeg: {e}"))?;
        let stdout = child.stdout.take().expect("FFmpeg stdout was piped");
        let (tx, rx) = mpsc::channel();
        // Never block cancellation on a progress line. The encoder can be
        // silent for several seconds while seeking or finalizing a large MP4.
        let reader = thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if let Some(us) = line
                    .strip_prefix("out_time_us=")
                    .and_then(|s| s.parse::<u64>().ok())
                {
                    if tx.send(us).is_err() {
                        break;
                    }
                }
            }
        });
        let mut last = 0.;
        let status = loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err("Export cancelled.".into());
            }
            if let Some(status) = child.try_wait().map_err(io_error)? {
                break status;
            }
            if let Some(us) = rx.try_iter().max() {
                let current = (us as f64 / 1_000_000. / plan.duration).min(0.99);
                if current > last {
                    progress(current);
                    last = current;
                }
            }
            thread::sleep(Duration::from_millis(60));
        };
        let _ = reader.join();
        if !status.success() {
            let mut message = Vec::new();
            File::open(log)
                .map_err(io_error)?
                .take(1500)
                .read_to_end(&mut message)
                .map_err(io_error)?;
            return Err(format!(
                "FFmpeg failed ({status}). {}",
                String::from_utf8_lossy(&message).trim()
            ));
        }
        verify(plan, dest)
    }
}

fn verify(plan: &Plan<'_>, dest: &Path) -> Result<()> {
    let probe = Command::new(tool("ffprobe"))
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,duration",
            "-of",
            "json",
            "-i",
        ])
        .arg(dest)
        .output()
        .map_err(|e| format!("Could not start FFprobe: {e}"))?;
    let invalid = "The encoded file has an incomplete stream or an unexpected format.";
    if !probe.status.success() {
        return Err(invalid.into());
    }
    let data: serde_json::Value = serde_json::from_slice(&probe.stdout).map_err(|_| invalid)?;
    let streams = data["streams"].as_array().ok_or(invalid)?;
    let matches = |codec: &str| {
        streams.iter().find(|s| {
            s["codec_name"] == codec
                && s["duration"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .is_some_and(|d| d > 0. && (d - plan.duration).abs() <= 0.06)
        })
    };
    if let Some((w, h)) = plan.canvas {
        let video = matches("h264").ok_or(invalid)?;
        if video["width"] != w || video["height"] != h || matches("aac").is_none() {
            return Err(invalid.into());
        }
    } else if matches("mp3").is_none() || streams.len() != 1 {
        return Err(invalid.into());
    }
    Ok(())
}
