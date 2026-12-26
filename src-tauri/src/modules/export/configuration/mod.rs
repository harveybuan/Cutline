use super::{domain::Encoder, infrastructure::Ffmpeg};

pub(super) fn encoder() -> impl Encoder {
    Ffmpeg
}
