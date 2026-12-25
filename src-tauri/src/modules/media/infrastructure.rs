use crate::shared::{msg, own_trouble, tool, Asset, Outcome, CANCELLED};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{BufReader, Read, Write},
    net::ToSocketAddrs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError},
    },
    time::{Duration, Instant},
};
use url::Url;
use uuid::Uuid;

pub fn fingerprint(path: &Path) -> Outcome<String> {
    fingerprint_unless(path, &AtomicBool::new(false))
}
/// Originals can be many gigabytes, so the user can give up while one is read.
pub fn fingerprint_unless(path: &Path, cancel: &AtomicBool) -> Outcome<String> {
    let mut hash = Sha256::new();
    let mut file = File::open(path).map_err(msg)?;
    let mut block = vec![0; 1 << 20];
    loop {
        check(cancel)?;
        let n = file.read(&mut block).map_err(msg)?;
        if n == 0 {
            break;
        }
        hash.update(&block[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub fn source_url(input: &str) -> Outcome<Url> {
    let u = Url::parse(input.trim()).map_err(msg)?;
    let host = u.host_str().ok_or("Missing host")?.trim_end_matches('.');
    let restricted = [
        "youtube.com",
        "youtube-nocookie.com",
        "youtu.be",
        "googlevideo.com",
        "ytimg.com",
        "localhost",
        "local",
    ];
    if u.scheme() != "https"
        || u.port().is_some()
        || !u.username().is_empty()
        || u.password().is_some()
        || !matches!(u.host(), Some(url::Host::Domain(_)))
        || restricted
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
    {
        return Err(
            "Use an authorized direct HTTPS file URL. Use Discover for YouTube links.".into(),
        );
    }
    Ok(u)
}
fn check(cancel: &AtomicBool) -> Outcome<()> {
    if cancel.load(Ordering::Relaxed) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}
pub fn download(
    root: &Path,
    input: &str,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Outcome<(PathBuf, String)> {
    let url = source_url(input)?;
    let host = url.host_str().ok_or("Missing host")?;
    let addr = (host, 443)
        .to_socket_addrs()
        .map_err(msg)?
        .find(|a| match a.ip() {
            std::net::IpAddr::V4(ip) => {
                !ip.is_private()
                    && !ip.is_loopback()
                    && !ip.is_link_local()
                    && !ip.is_multicast()
                    && !ip.is_unspecified()
                    && ip.octets()[0] != 0
                    && !(ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1]))
            }
            std::net::IpAddr::V6(ip) => ip.segments()[0] & 0xe000 == 0x2000,
        })
        .ok_or("Choose a public HTTPS source.")?;
    receive(
        client().resolve(host, addr).build().map_err(msg)?.get(url),
        root,
        SILENCE,
        cancel,
        progress,
    )
}
/// How long a source may send nothing. A slow one can take as long as it needs.
const SILENCE: Duration = Duration::from_secs(60);
pub(super) fn client() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(12))
        // For each wait, not the whole transfer. It only ends a thread that was left
        // behind, so it comes after `receive` has given up.
        .timeout(SILENCE + Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
}
const INTERRUPTED: &str = "Download interrupted. Check your connection and retry.";
/// What the network thread has for the thread that writes the file.
enum Piece {
    Start {
        status: reqwest::StatusCode,
        length: Option<u64>,
        mime: String,
        name: String,
    },
    Body(Vec<u8>),
    End,
}
/// A blocking request cannot be called off while the source is silent, so it runs
/// on a thread that nothing waits for. It stops once nobody is listening.
fn network(request: reqwest::blocking::RequestBuilder) -> Receiver<Outcome<Piece>> {
    let (tx, rx) = mpsc::sync_channel(4);
    std::thread::spawn(move || {
        let mut response = match request.send() {
            Ok(response) => response,
            Err(_) => {
                let _ = tx.send(Err(
                    "Unable to download this source. Check its URL and your connection.".into(),
                ));
                return;
            }
        };
        let start = Piece::Start {
            status: response.status(),
            length: response.content_length(),
            mime: response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .split(';')
                .next()
                .unwrap_or("")
                .into(),
            name: response
                .url()
                .path_segments()
                .and_then(|mut s| s.next_back())
                .filter(|s| !s.is_empty())
                .unwrap_or("Original.mp4")
                .into(),
        };
        if tx.send(Ok(start)).is_err() {
            return;
        }
        let mut buf = [0; 65536];
        loop {
            let piece = match response.read(&mut buf) {
                Ok(0) => Ok(Piece::End),
                Ok(n) => Ok(Piece::Body(buf[..n].to_vec())),
                Err(_) => Err(INTERRUPTED.into()),
            };
            let more = matches!(piece, Ok(Piece::Body(_)));
            if tx.send(piece).is_err() || !more {
                return;
            }
        }
    });
    rx
}
/// Wait for the next piece, looking often for a cancel.
fn next(rx: &Receiver<Outcome<Piece>>, silence: Duration, cancel: &AtomicBool) -> Outcome<Piece> {
    let since = Instant::now();
    loop {
        check(cancel)?;
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(piece) => return piece,
            Err(RecvTimeoutError::Timeout) if since.elapsed() < silence => {}
            Err(_) => return Err(INTERRUPTED.into()),
        }
    }
}
/// Keep what one request answers with in the Originals folder. `download` has
/// already decided that the address may be asked.
pub(super) fn receive(
    request: reqwest::blocking::RequestBuilder,
    root: &Path,
    silence: Duration,
    cancel: &AtomicBool,
    progress: impl Fn(f64),
) -> Outcome<(PathBuf, String)> {
    let rx = network(request);
    let Piece::Start {
        status,
        length,
        mime,
        name,
    } = next(&rx, silence, cancel)?
    else {
        return Err(INTERRUPTED.into());
    };
    // No range is ever asked for, so anything but the whole file is not wanted.
    if status != reqwest::StatusCode::OK {
        return Err(format!(
            "Source returned {status}. Use a direct file link without redirects."
        ));
    }
    let ext = match mime.as_str() {
        "video/mp4" => "mp4",
        "video/quicktime" => "mov",
        "audio/mpeg" => "mp3",
        "audio/mp4" => "m4a",
        "audio/wav" | "audio/x-wav" => "wav",
        _ => name.rsplit('.').next().unwrap_or(""),
    }
    .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "mp4" | "m4v" | "mov" | "mp3" | "m4a" | "wav" | "webm" | "mkv" | "aac"
    ) {
        return Err("The link must point directly to media.".into());
    }
    let dir = root.join("Originals");
    fs::create_dir_all(&dir).map_err(own_trouble)?;
    let mut file = tempfile::NamedTempFile::new_in(&dir).map_err(own_trouble)?;
    let mut size = 0u64;
    loop {
        match next(&rx, silence, cancel)? {
            Piece::Body(bytes) => {
                file.write_all(&bytes).map_err(own_trouble)?;
                size += bytes.len() as u64;
                if let Some(length) = length.filter(|v| *v > 0) {
                    progress(size as f64 / length as f64);
                }
            }
            Piece::End => break,
            Piece::Start { .. } => return Err(INTERRUPTED.into()),
        }
    }
    if size == 0 || length.is_some_and(|v| v != size) {
        return Err("The download was incomplete.".into());
    }
    let final_path = dir.join(format!("{}.{ext}", Uuid::new_v4()));
    file.persist_noclobber(&final_path)
        .map_err(|e| own_trouble(e.error))?;
    Ok((final_path, name))
}
// Do not let demuxers open playlists, remote references or capture devices.
use crate::shared::{MEDIA_FORMATS as FORMATS, PICTURE_FORMATS, STILL_SECONDS};
const PICTURES: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
fn decode() -> Command {
    let mut cmd = Command::new(tool("ffmpeg"));
    cmd.args([
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-format_whitelist",
        FORMATS,
    ]);
    cmd
}
fn waveform(path: &Path, duration: f64, cancel: &AtomicBool) -> Outcome<Vec<f64>> {
    let mut child = decode()
        .arg("-i")
        .arg(path)
        .args([
            "-vn",
            "-map",
            "0:a:0",
            "-ac",
            "1",
            "-af",
            "aresample=8000:async=1:first_pts=0",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(msg)?;
    let bins = (duration * 100.).ceil().clamp(64., 30000.) as usize;
    let mut peaks = vec![0f64; bins];
    let mut stream = BufReader::new(child.stdout.take().unwrap());
    let mut bytes = [0u8; 16384];
    let mut sample = 0usize;
    let result = (|| -> Outcome<()> {
        loop {
            check(cancel)?;
            let mut n = stream.read(&mut bytes).map_err(msg)?;
            if n == 0 {
                break;
            }
            if n % 2 != 0 {
                stream.read_exact(&mut bytes[n..n + 1]).map_err(msg)?;
                n += 1
            }
            for pair in bytes[..n].chunks_exact(2) {
                let pos =
                    ((sample as f64 * bins as f64 / (duration * 8000.)) as usize).min(bins - 1);
                let v = f64::from(i16::from_le_bytes([pair[0], pair[1]])).abs() / 32768.;
                peaks[pos] = peaks[pos].max(v);
                sample += 1;
            }
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(msg)?;
    result?;
    if !status.success() {
        return Err("Cannot decode the original audio.".into());
    }
    let max = peaks.iter().copied().fold(0.01, f64::max);
    for v in &mut peaks {
        *v = (*v / max * 1000.).round() / 1000.;
    }
    Ok(peaks)
}
pub fn probe(path: &Path, cancel: &AtomicBool) -> Outcome<Asset> {
    check(cancel)?;
    if !path.is_file() {
        return Err("Source file is missing.".into());
    }
    let still = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| PICTURES.contains(&e.to_ascii_lowercase().as_str()));
    let output = Command::new(tool("ffprobe"))
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-format_whitelist",
            if still { PICTURE_FORMATS } else { FORMATS },
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            "-i",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("Cannot run ffprobe: {e}"))?;
    if !output.status.success() {
        return Err("Choose a supported video or audio file.".into());
    }
    let data: Value = serde_json::from_slice(&output.stdout).map_err(msg)?;
    let streams = data["streams"].as_array().ok_or("No playable streams.")?;
    if still {
        let size = |k: &str| streams[0][k].as_u64().unwrap_or(0) as u32;
        let (width, height) = (size("width"), size("height"));
        if !(2..=8192).contains(&width) || !(2..=8192).contains(&height) {
            return Err("Choose a picture between 2 and 8192 pixels on each side.".into());
        }
        return Ok(Asset {
            id: Uuid::new_v4().to_string(),
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string(),
            duration: STILL_SECONDS,
            width,
            height,
            has_audio: false,
            peaks: vec![],
            youtube: String::new(),
            shift: 0.,
            linked: false,
            still: true,
        });
    }
    let duration = data["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|s| *s > 0. && *s <= 86400.)
        .ok_or("The source must be between zero and 24 hours long.")?;
    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");
    let mut width = 0;
    let mut height = 0;
    if let Some(v) = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1)
    {
        width = v["width"].as_u64().unwrap_or(0) as u32;
        height = v["height"].as_u64().unwrap_or(0) as u32;
        if v["side_data_list"].as_array().is_some_and(|l| {
            l.iter()
                .any(|s| s["rotation"].as_i64().unwrap_or(0) % 180 != 0)
        }) {
            std::mem::swap(&mut width, &mut height);
        }
    }
    if !has_audio && width == 0 {
        return Err("No audio or video stream.".into());
    }
    let peaks = if has_audio {
        waveform(path, duration, cancel)?
    } else {
        vec![]
    };
    Ok(Asset {
        id: Uuid::new_v4().to_string(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        duration,
        width,
        height,
        has_audio,
        peaks,
        youtube: String::new(),
        shift: 0.,
        linked: false,
        still: false,
    })
}
