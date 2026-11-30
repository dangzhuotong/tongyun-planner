(function () {
  var v = __LEVEL__;
  var pct = __PERCENT__;
  window.__tongyunNoiseVolume = v;
  window.__tongyunNoiseVolumePercent = pct;
  function tongyunApplyNoiseVolume(root) {
    if (!root || !root.querySelectorAll) return;
    var nodes = root.querySelectorAll("video,audio");
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].volume = window.__tongyunNoiseVolume;
      nodes[i].muted = window.__tongyunNoiseVolume === 0;
    }
    var frames = root.querySelectorAll("iframe");
    for (var j = 0; j < frames.length; j++) {
      try {
        tongyunApplyNoiseVolume(frames[j].contentDocument);
      } catch (e) {}
    }
  }
  function tongyunTickNoiseVolume() {
    tongyunApplyNoiseVolume(document);
    var player = document.querySelector(".html5-video-player");
    if (player && typeof player.setVolume === "function") {
      try {
        player.setVolume(window.__tongyunNoiseVolumePercent);
      } catch (e) {}
    }
  }
  tongyunTickNoiseVolume();
  [300, 1000, 2000, 4000].forEach(function (ms) {
    setTimeout(tongyunTickNoiseVolume, ms);
  });
})();
