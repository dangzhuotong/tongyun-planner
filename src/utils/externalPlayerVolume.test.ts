import { describe, expect, it } from "vitest";
import script from "../../src-tauri/src/external_player_volume.js?raw";

// 直接执行播放器注入的原始脚本，替换 DOM 事件和媒体元素，不访问远端网站。
function player(url: string, subframe = false) {
  const window = Object.assign(new EventTarget(), { top: {} });
  if (!subframe) window.top = window;
  const media = { volume: 1, muted: false };
  const document = Object.assign(new EventTarget(), {
    querySelectorAll: (selector: string) => (selector === "video, audio" ? [media] : []),
  });
  const run = new Function("window", "document", "location", script.replace("__INITIAL_PERCENT__", "35"));
  run(window, document, new URL(url));
  const adjust = (detail: unknown) =>
    window.dispatchEvent(new CustomEvent("planner-volume", { detail }));
  return { media, document, adjust };
}

describe("独立播放器音量", () => {
  it.each([
    "https://www.youtube-nocookie.com/embed/xliiGJNlnal",
    "https://www.youtube.com/embed/xliiGJNlnal",
    "https://player.bilibili.com/player.html?bvid=BV1ue4y167SD",
  ])("初始加载、静音、恢复以及媒体重新加载都使用当前滑块值 %s", (url) => {
    const { media, document, adjust } = player(url);
    expect(media.volume).toBe(0.35);
    adjust(0);
    expect(media).toEqual({ volume: 0, muted: true });
    adjust(83);
    expect(media).toEqual({ volume: 0.83, muted: false });
    for (const event of ["loadedmetadata", "playing"]) {
      media.volume = 1;
      document.dispatchEvent(new Event(event));
      expect(media.volume).toBe(0.83);
    }
    for (const bad of [-1, 101, NaN, "5"]) adjust(bad);
    expect(media.volume).toBe(0.83);
  });

  it("不控制无关网页", () => {
    for (const { adjust, media } of [
      player("https://example.com/embed/xliiGJNlnal"),
      player("https://example.com/embed/xliiGJNlnal", true),
      player("https://www.youtube.com/watch?v=xliiGJNlnal"),
      player("https://planner-noise.localhost/", false),
    ]) {
      adjust(0);
      expect(media).toEqual({ volume: 1, muted: false });
    }
  });

  it("Windows 包装页里的 YouTube 子框架同样跟随滑块音量", () => {
    for (const url of [
      "https://www.youtube-nocookie.com/embed/xliiGJNlnal",
      "https://www.youtube.com/embed/xliiGJNlnal?rel=0&autoplay=1",
    ]) {
      const { media, adjust } = player(url, true);
      expect(media.volume).toBe(0.35);
      adjust(0);
      expect(media).toEqual({ volume: 0, muted: true });
      adjust(60);
      expect(media).toEqual({ volume: 0.6, muted: false });
    }
  });
});
