//! A small real disk, so that running out of room is the system's own doing.
use std::{
    fs::File,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};

pub struct Volume {
    mount: PathBuf,
    // Holds the image and the mountpoint. Removed after the image is detached.
    _dir: tempfile::TempDir,
}

fn hdiutil(args: &[&str], paths: &[&Path]) -> bool {
    Command::new("/usr/bin/hdiutil")
        .args(args)
        .args(paths)
        .output()
        .is_ok_and(|o| o.status.success())
}

impl Volume {
    pub fn new() -> Self {
        // Not TMPDIR: macOS refuses to mount onto a folder of a removable drive.
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let image = dir.path().join("disk.dmg");
        let create = [
            "create", "-size", "8m", "-fs", "HFS+", "-volname", "Cutline",
        ];
        assert!(hdiutil(&create, &[&image]));
        let mount = dir.path().join("mount");
        std::fs::create_dir(&mount).unwrap();
        // Made first, so that a failed attach is cleared up too.
        let volume = Self { mount, _dir: dir };
        let attach = ["attach", "-nobrowse", "-mountpoint"];
        assert!(hdiutil(&attach, &[&volume.mount, &image]));
        volume
    }

    pub fn path(&self) -> &Path {
        &self.mount
    }

    /// Fill the disk, then give back about `room` bytes.
    pub fn fill(&self, room: u64) {
        let path = self.mount.join("filler");
        let mut file = File::create(path).unwrap();
        for size in [1 << 16, 1 << 9] {
            while file.write_all(&vec![1; size]).is_ok() {}
        }
        let length = file.metadata().unwrap().len();
        file.set_len(length - room).unwrap();
        file.sync_all().unwrap();
    }
}

impl Drop for Volume {
    fn drop(&mut self) {
        // The system can still be busy with the disk for a moment.
        for _ in 0..5 {
            if hdiutil(&["detach", "-force"], &[&self.mount]) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        // A second panic would stop the whole test run.
        if !std::thread::panicking() {
            panic!("A test disk is still attached at {}", self.mount.display());
        }
    }
}
