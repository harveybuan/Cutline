//! Finds the moments people reacted to: laughter, cheers and shouts, chat suddenly busier, or
//! sound suddenly louder, than in the ten minutes before.
use super::yamnet::{Reactions, KINDS};
use serde::Serialize;
/// Seconds that are judged together.
const BIN: f64 = 5.;
const BEFORE: usize = 120;
/// Without a minute to compare with, everything would look special.
const ENOUGH: usize = 12;
const REMARKABLE: f64 = 3.;
/// People type after they have seen something, so a clip begins well before the peak.
const LEAD: f64 = 20.;
const TAIL: f64 = 10.;
const APART: f64 = 40.;

/// One stretch of the recording and how loud it is, in decibels.
#[derive(Clone, Copy)]
pub struct Sound {
    pub start: f64,
    pub end: f64,
    pub db: f64,
}
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "PascalCase")]
pub struct Moment {
    pub time: f64,
    pub start: f64,
    pub end: f64,
    /// 3 is remarkable, 6 is strong.
    pub score: f64,
    /// Chat messages in five seconds, and how many are usual.
    pub chat: usize,
    pub usual: f64,
    /// Decibels above the usual level.
    pub louder: f64,
    /// Kinds of `KINDS` that are heard here and are not usual.
    pub sounds: Vec<&'static str>,
}
fn median(values: &mut [f64]) -> f64 {
    values.sort_by(f64::total_cmp);
    values.get(values.len() / 2).copied().unwrap_or(0.)
}
/// How far `value` is from what is usual, in steps of the usual change. `least` keeps a very even
/// stretch from making every little change look big.
fn unusual(before: &[f64], value: f64, least: impl Fn(f64) -> f64) -> (f64, f64) {
    let usual = median(&mut before.to_vec());
    let spread = median(&mut before.iter().map(|v| (v - usual).abs()).collect::<Vec<_>>());
    (
        ((value - usual) / (spread * 1.48).max(least(usual))).clamp(0., 8.),
        usual,
    )
}
/// The moments of a recording in the order they happened. `chat` holds the time of every message,
/// and `heard` what was recognised when.
/// Only moments whose clip is recorded to its end are told.
pub fn find(sound: &[Sound], chat: &[f64], heard: &[(f64, Reactions)]) -> Vec<Moment> {
    let (Some(first), Some(last)) = (sound.first(), sound.last()) else {
        return vec![];
    };
    // Bins count from zero, so a recording that drops its beginning keeps its moments in place.
    let from = (first.start / BIN).ceil() as usize;
    let to = (last.end / BIN).floor() as usize;
    if to <= from {
        return vec![];
    }
    let mut count = vec![0f64; to - from];
    for t in chat {
        let n = (t / BIN).floor() as usize;
        if (from..to).contains(&n) {
            count[n - from] += 1.;
        }
    }
    let mut kinds = vec![vec![0f64; to - from]; KINDS.len()];
    for (time, sure) in heard {
        let n = (time / BIN).floor() as usize;
        if (from..to).contains(&n) {
            for (all, v) in kinds.iter_mut().zip(sure) {
                all[n - from] = all[n - from].max(f64::from(*v));
            }
        }
    }
    // The loudest second counts. In an average, a short shout would be lost.
    let mut at = 0;
    let level: Vec<f64> = (from..to)
        .map(|n| {
            let (a, b) = (n as f64 * BIN, (n + 1) as f64 * BIN);
            while at + 1 < sound.len() && sound[at].end <= a {
                at += 1;
            }
            sound[at..]
                .iter()
                .take_while(|s| s.start < b)
                .map(|s| s.db)
                .fold(super::sound::SILENCE, f64::max)
        })
        .collect();
    let mut found: Vec<Moment> = vec![];
    for i in ENOUGH..count.len() {
        let since = i.saturating_sub(BEFORE);
        let (busy, usual) = unusual(&count[since..i], count[i], |usual| 1.5 + usual.sqrt());
        // The shout comes before the messages about it.
        let loudest = level[i.saturating_sub(2)..=i]
            .iter()
            .copied()
            .fold(f64::MIN, f64::max);
        let (loud, quiet) = unusual(&level[since..i], loudest, |_| 2.);
        let mut sounds = vec![];
        let mut reaction = 0f64;
        for (all, (name, _, weight)) in kinds.iter().zip(KINDS) {
            // People laugh or cheer during the peak or just before the chat does.
            let sure = all[i.saturating_sub(1)..=i]
                .iter()
                .copied()
                .fold(0., f64::max);
            let (rare, _) = unusual(&all[since..i.saturating_sub(1)], sure, |_| 0.12);
            if sure >= 0.25 && rare >= 1.5 {
                sounds.push(name);
                reaction = reaction.max(rare * weight);
            }
        }
        let score = busy + loud * 0.75 + reaction;
        let time = (i + from) as f64 * BIN;
        let end = time + BIN + TAIL;
        if score < REMARKABLE || end > last.end {
            continue;
        }
        let moment = Moment {
            time,
            start: (time - LEAD).max(first.start),
            end,
            score: (score * 10.).round() / 10.,
            chat: count[i] as usize,
            usual,
            louder: (loudest - quiet).max(0.).round(),
            sounds,
        };
        match found.last_mut() {
            Some(old) if time - old.time < APART => {
                // Clearly more, or the first one stays: the seconds after a peak score alike.
                if moment.score > old.score + 1. {
                    *old = moment;
                }
            }
            _ => found.push(moment),
        }
    }
    found
}
