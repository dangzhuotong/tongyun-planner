// 在播放器的主文档内运行。初始加载和媒体替换时都沿用手帐滑块的音量。
((initial) => {
  if (window.top !== window || location.protocol !== "https:") return;
  const youtube =
    ["www.youtube-nocookie.com", "www.youtube.com"].includes(location.hostname) &&
    location.pathname.startsWith("/embed/");
  const bilibili = location.hostname === "player.bilibili.com" && location.pathname === "/player.html";
  if (!youtube && !bilibili) return;

  let percent = initial;
  function apply() {
    for (const media of document.querySelectorAll("video, audio")) {
      media.volume = percent / 100;
      media.muted = percent === 0;
    }
  }
  window.addEventListener("planner-volume", ({ detail }) => {
    if (!Number.isInteger(detail) || detail < 0 || detail > 100) return;
    percent = detail;
    apply();
  });
  document.addEventListener("loadedmetadata", apply, true);
  document.addEventListener("playing", apply, true);
  apply();
})(__INITIAL_PERCENT__);
