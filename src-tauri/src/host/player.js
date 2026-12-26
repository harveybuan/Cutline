// Runs in the YouTube page that plays behind the edit. It fills the view with the
// video and lets the timeline steer YouTube's own player. Ads are left alone.
(() => {
  if (window.top !== window) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    html, body { overflow: hidden !important; background: #000 !important; }
    #movie_player { position: fixed !important; inset: 0 !important; width: 100vw !important;
      height: 100vh !important; z-index: 2147483647 !important; background: #000 !important; }
    #movie_player .html5-video-container, #movie_player video { left: 0 !important; top: 0 !important;
      width: 100% !important; height: 100% !important; }
    #movie_player video { object-fit: contain !important; }
    #movie_player:not(.ad-showing) > *:not(.html5-video-container):not(.ytp-caption-window-container) {
      opacity: 0 !important; }`);
  const dress = () => {
    if (!document.adoptedStyleSheets.includes(sheet))
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  let want = null, started = false, waited = 0;
  const player = () => document.getElementById('movie_player');
  const video = () => player()?.querySelector('video');
  const ad = () => !!player()?.classList.contains('ad-showing');
  const skip = () => [...document.querySelectorAll('.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button')]
    .find((b) => b.offsetWidth > 0);
  function apply() {
    const p = player();
    if (!want || !p?.seekTo) return;
    // The player that waits for the next cut stays silent, also during an ad.
    if (!want.volume || !want.play) p.mute();
    if (ad()) return;
    p.setVolume(want.volume * 100);
    if (want.volume && want.play) p.unMute();
    // Pausing or seeking before the first frame leaves the player buffering forever.
    if (!started) { p.playVideo(); return; }
    if (Math.abs(p.getCurrentTime() - want.time) > (want.play ? 0.25 : 0.01)) p.seekTo(want.time, true);
    if (want.play) p.playVideo(); else p.pauseVideo();
  }
  setInterval(() => {
    dress();
    const p = player();
    if (!want || !p?.getPlayerState || ad()) return;
    const status = p.getPlayerState();
    if (status === 1 && !started) { started = true; apply(); return; }
    if (status === 1 && !want.play) p.pauseVideo();
    // WebKit can stop on one exact spot with the video already loaded. A slightly
    // later one starts it again.
    waited = status === 3 || status === -1 ? waited + 1 : 0;
    if (waited && waited % 4 === 0) {
      p.seekTo(want.time + 0.07 * (1 + (waited / 4) % 4), true);
      p.playVideo();
    }
  }, 250);
  window.__cutline = {
    cue(time, play, volume) { want = { time, play, volume }; apply(); },
    skip() { skip()?.click(); },
    state() {
      const p = player(), v = video();
      const time = p?.getCurrentTime?.() || 0;
      return {
        Cued: !!want,
        Started: started,
        Time: time,
        Playing: !ad() && p?.getPlayerState?.() === 1,
        Ready: started && !ad() && !!v && v.readyState >= 2 && Math.abs(time - (want?.time ?? 0)) < 1.5,
        Ad: ad(),
        Skip: !!skip(),
      };
    },
  };
  dress();
})();
