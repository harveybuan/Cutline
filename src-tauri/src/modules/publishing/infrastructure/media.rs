use super::super::domain::{check_cancel, Artifact};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::{Read, Seek, SeekFrom},
    os::unix::fs::MetadataExt,
    path::Path,
    sync::atomic::AtomicBool,
};

// YouTube requires fixed multiples of 256 KiB except on the final PUT.
const CHUNK: usize = 2 * 1024 * 1024;
const MP4_ONLY: &str = "Choose an exported MP4 video. MP3 files stay on your Mac.";
const CHANGED: &str =
    "The MP4 changed or became unavailable. Check the file and review the export again.";

pub(crate) struct Mp4<'a> {
    path: &'a Path,
    file: File,
    initial: Metadata,
    digest: [u8; 32],
    blocks: Vec<[u8; 32]>,
}

impl<'a> Mp4<'a> {
    pub(crate) fn open(path: &'a Path, cancel: &AtomicBool) -> Result<Self, String> {
        check_cancel(cancel)?;
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mp4"))
        {
            return Err(MP4_ONLY.into());
        }
        let mut file = File::open(path).map_err(|_| CHANGED)?;
        let initial = file.metadata().map_err(|_| CHANGED)?;
        if !initial.is_file() || initial.len() < 12 {
            return Err(MP4_ONLY.into());
        }
        if initial.len() > 256 * 1024 * 1024 * 1024 {
            return Err("Choose an MP4 no larger than 256 GiB.".into());
        }
        let mut blocks = Vec::new();
        let mut digest = Sha256::new();
        let mut buf = vec![0; CHUNK];
        let mut remaining = initial.len();
        while remaining > 0 {
            check_cancel(cancel)?;
            let n = remaining.min(CHUNK as u64) as usize;
            let bytes = &mut buf[..n];
            file.read_exact(bytes).map_err(|_| CHANGED)?;
            if blocks.is_empty() && &bytes[4..8] != b"ftyp" {
                return Err(MP4_ONLY.into());
            }
            digest.update(&*bytes);
            blocks.push(Sha256::digest(bytes).into());
            remaining -= n as u64;
        }
        let mp4 = Self {
            path,
            file,
            initial,
            digest: digest.finalize().into(),
            blocks,
        };
        mp4.check_identity()?;
        Ok(mp4)
    }
    pub(crate) fn verify(&self, expected: &str) -> Result<(), String> {
        let digest = sha2::digest::Output::<Sha256>::from(self.digest);
        if format!("{digest:x}") != expected {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    fn check_identity(&self) -> Result<(), String> {
        let now = self.path.metadata().map_err(|_| CHANGED)?;
        if self.initial.dev() != now.dev()
            || self.initial.ino() != now.ino()
            || self.initial.len() != now.len()
            || self.initial.modified().ok() != now.modified().ok()
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

impl Artifact for Mp4<'_> {
    fn size(&self) -> u64 {
        self.initial.len()
    }
    fn fingerprint(&self) -> &[u8; 32] {
        &self.digest
    }

    // A resumed transfer can start between block boundaries. Verify every
    // contributing block against its approved bytes before releasing a chunk.
    fn chunk(&mut self, offset: u64) -> Result<Vec<u8>, String> {
        self.check_identity()?;
        if offset >= self.size() {
            return Err(CHANGED.into());
        }
        let mut next = offset;
        let end = (offset + CHUNK as u64).min(self.size());
        let mut out = Vec::with_capacity((end - offset) as usize);
        while next < end {
            let index = next as usize / CHUNK;
            let block = (index * CHUNK) as u64;
            let mut buf = vec![0; (self.size() - block).min(CHUNK as u64) as usize];
            self.file
                .seek(SeekFrom::Start(block))
                .map_err(|_| CHANGED)?;
            self.file.read_exact(&mut buf).map_err(|_| CHANGED)?;
            if Sha256::digest(&buf)[..] != self.blocks[index] {
                return Err(CHANGED.into());
            }
            let from = (next - block) as usize;
            let to = ((end - block) as usize).min(buf.len());
            out.extend_from_slice(&buf[from..to]);
            next = block + to as u64;
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;
    const HEADER: &[u8] = b"\x00\x00\x00\x18ftypisom0000isommp42";

    #[test]
    fn resume_verifies_bytes_across_unaligned_block_boundaries() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("clip.mp4");
        let mut data = vec![65; CHUNK + 8];
        data[..HEADER.len()].copy_from_slice(HEADER);
        data[CHUNK..].fill(66);
        fs::write(&path, &data).unwrap();
        let mut mp4 = Mp4::open(&path, &AtomicBool::new(false)).unwrap();
        assert_eq!(mp4.chunk((CHUNK - 2) as u64).unwrap(), b"AABBBBBBBB");
        assert_eq!(mp4.chunk(7).unwrap(), data[7..CHUNK + 7]);
        data[CHUNK] = 67;
        fs::write(&path, data).unwrap();
        assert!(mp4.chunk(CHUNK as u64).is_err());
    }

    #[test]
    fn rejects_mp3_and_cancelled_or_malformed_files() {
        let dir = tempdir().unwrap();
        for (name, bytes, cancelled) in [
            ("clip.mp3", HEADER, false),
            ("clip.mp4", b"ID3", false),
            ("clip.mp4", HEADER, true),
        ] {
            let path = dir.path().join(name);
            fs::write(&path, bytes).unwrap();
            let err = Mp4::open(&path, &AtomicBool::new(cancelled)).err().unwrap();
            assert!(err
                .to_lowercase()
                .contains(if cancelled { "cancel" } else { "mp4" }));
        }
    }

    #[test]
    fn verifies_the_reviewed_digest_on_the_same_open_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip.mp4");
        std::fs::write(&path, b"\x00\x00\x00\x18ftypisom0000isommp42").unwrap();
        let digest = format!("{:x}", Sha256::digest(std::fs::read(&path).unwrap()));
        let file = Mp4::open(&path, &AtomicBool::new(false)).unwrap();
        assert!(file.verify(&digest).is_ok());
        std::fs::write(&path, b"\x00\x00\x00\x18ftypisom0001isommp42").unwrap();
        let replacement = Mp4::open(&path, &AtomicBool::new(false)).unwrap();
        assert!(replacement.verify(&digest).is_err());
    }
}
