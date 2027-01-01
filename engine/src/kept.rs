//! Pictures of the edit that were drawn before, so going back to a moment shows it at once. How
//! much memory they may take is the user's choice, in the settings under Memory.
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

/// What a picture was drawn from: the revision, sequence, moment, scale, whether it leaves YouTube
/// videos out, is a draft and has its grades from a table, and where it is split from the edit without its grades.
pub type Key = (u64, u64, i64, u32, (bool, bool, bool, Option<Split>));
/// Ten-thousandths from the left, or from the top when `across` is false.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Split {
    pub at: u16,
    pub across: bool,
}
#[derive(Clone)]
pub struct Picture {
    pub width: usize,
    pub height: usize,
    pub rgba: Arc<Vec<u8>>,
}
#[derive(Default)]
pub struct Kept {
    pictures: HashMap<Key, Picture>,
    oldest: VecDeque<Key>,
    bytes: usize,
    /// Moves on when everything is forgotten, so a picture begun before that is not kept.
    pub turn: u64,
}
impl Kept {
    pub fn get(&self, key: &Key) -> Option<Picture> {
        self.pictures.get(key).cloned()
    }
    pub fn put(&mut self, turn: u64, key: Key, picture: Picture, limit: usize) {
        if turn != self.turn || self.pictures.contains_key(&key) {
            return;
        }
        // Pictures of an earlier edit are of no use any more.
        if self.oldest.back().is_some_and(|last| last.0 != key.0) {
            self.clear();
        }
        self.bytes += picture.rgba.len();
        self.pictures.insert(key, picture);
        self.oldest.push_back(key);
        while self.bytes > limit {
            let Some(gone) = self.oldest.pop_front() else {
                break;
            };
            if let Some(picture) = self.pictures.remove(&gone) {
                self.bytes -= picture.rgba.len();
            }
        }
    }
    pub fn forget(&mut self) {
        self.turn += 1;
        self.clear();
    }
    fn clear(&mut self) {
        self.pictures.clear();
        self.oldest.clear();
        self.bytes = 0;
    }
    /// How many there are, and how many bytes they take.
    pub fn size(&self) -> (usize, usize) {
        (self.pictures.len(), self.bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(revision: u64, at: i64) -> Key {
        (revision, 1, at, 0, (false, false, false, None))
    }
    fn picture() -> Picture {
        Picture {
            width: 5,
            height: 5,
            rgba: Arc::new(vec![0; 100]),
        }
    }
    #[test]
    fn the_oldest_go_when_the_memory_is_used_up() {
        let mut kept = Kept::default();
        for at in 0..5 {
            kept.put(0, key(1, at), picture(), 300);
        }
        assert_eq!(kept.size(), (3, 300));
        assert!(kept.get(&key(1, 1)).is_none());
        assert!(kept.get(&key(1, 4)).is_some());
        kept.put(0, key(1, 9), picture(), 50);
        assert_eq!(kept.size(), (0, 0));
    }
    #[test]
    fn a_change_forgets_what_was_drawn_before_it() {
        let mut kept = Kept::default();
        kept.put(0, key(1, 0), picture(), 1000);
        kept.put(0, key(2, 0), picture(), 1000);
        assert_eq!(kept.size(), (1, 100));
        kept.forget();
        assert_eq!(kept.size(), (0, 0));
        // It was begun before the change.
        kept.put(0, key(2, 0), picture(), 1000);
        assert_eq!(kept.size(), (0, 0));
    }
}
