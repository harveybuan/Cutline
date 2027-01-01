use crate::{
    modules::{discovery::domain::valid_id, media::profile},
    shared::{Outcome, Project},
};
use std::collections::HashSet;
const ARRIVE: [&str; 6] = [
    "",
    "slide_up",
    "slide_down",
    "slide_left",
    "slide_right",
    "pop",
];
const DRIFT: [&str; 5] = ["", "zoom_in", "zoom_out", "pan_left", "pan_right"];
pub fn validate(p: &Project, render: bool) -> Outcome<()> {
    if p.id.is_empty()
        || p.name.trim().is_empty()
        || p.name.len() > 512
        || p.clips.len() > 1000
        || p.assets.len() > 1000
        || ![p.width, p.height]
            .iter()
            .all(|n| (2..=4096).contains(n) && n % 2 == 0)
    {
        return Err("Check the project name, resolution or clip count.".into());
    }
    let mut ids = HashSet::new();
    for asset in &p.assets {
        if !ids.insert(&asset.id)
            || asset.duration <= 0.
            || asset.duration > 86400.
            || asset.peaks.len() > 50000
            || !asset.shift.is_finite()
            || !profile::valid(&asset.profile)
            || !(asset.youtube.is_empty() || valid_id(&asset.youtube))
        {
            return Err("Invalid source media.".into());
        }
    }
    ids.clear();
    let mut end = 0f64;
    for c in &p.clips {
        if !ids.insert(&c.id)
            || c.start < 0.
            || c.duration <= 0.
            || c.offset < 0.
            || c.track > 15
            || c.start + c.duration > 86400.
            || !(0.01..=10.).contains(&c.scale)
            || !(0.0..=2.).contains(&c.volume)
            || c.fade_in < 0.
            || c.fade_out < 0.
            || !(0.0..=1.).contains(&c.x)
            || !(0.0..=1.).contains(&c.y)
            || c.font_size > 1024
            || c.text.len() > 2000
            || ![&c.enter, &c.exit]
                .iter()
                .all(|m| ARRIVE.contains(&m.as_str()))
            || !DRIFT.contains(&c.drift.as_str())
            || !["", "video", "audio"].contains(&c.part.as_str())
            || c.link.len() > 64
        {
            return Err("Check clip timing, position, track or audio levels.".into());
        }
        if c.asset_id.is_empty() {
            if c.color.len() != 7
                || !c.color.starts_with('#')
                || !c.color[1..].bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Err("Invalid title color".into());
            }
        } else {
            let a = p
                .assets
                .iter()
                .find(|a| a.id == c.asset_id)
                .ok_or("Missing media reference")?;
            if render && !a.exportable() {
                return Err(format!("Link your original of {} first.", a.name));
            }
            if c.offset + c.duration > a.duration + 0.002 {
                return Err(format!("Clip exceeds the duration of {}.", a.name));
            }
        }
        end = end.max(c.start + c.duration);
    }
    if render
        && (end == 0.
            || p.start < 0.
            || p.start >= end
            || p.end < 0.
            || (p.end > 0. && (p.end <= p.start || p.end > end + 0.002)))
    {
        return Err("Select a nonempty range inside the timeline.".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::validate;
    use crate::shared::Project;
    #[test]
    fn never_exports_a_youtube_clip_before_its_original_is_confirmed() {
        let project = |linked: bool| -> Project {
            serde_json::from_value(serde_json::json!({
                "Id":"p","Name":"n","Width":1920,"Height":1080,"In":0,"Out":0,
                "Assets":[{"Id":"a","Name":"Talk","Duration":100,"Width":1920,"Height":1080,
                    "HasAudio":true,"Peaks":[],"YouTube":"abcdefghij1","Shift":0,"Linked":linked}],
                "Clips":[{"Id":"c","AssetId":"a","Track":1,"Start":0,"Offset":5,"Duration":5,
                    "Volume":1,"FadeIn":0,"FadeOut":0,"X":0.5,"Y":0.5,"Scale":1,"Text":"",
                    "Color":"#ffffff","FontSize":64}]
            }))
            .unwrap()
        };
        assert!(validate(&project(false), false).is_ok());
        assert!(validate(&project(false), true)
            .unwrap_err()
            .contains("Talk"));
        assert!(validate(&project(true), true).is_ok());
    }
}
