import { describe, expect, it, vi } from "vitest";
import type { CustomNoiseLink } from "../utils/customNoise";
import { resolveNoisePlayback, syncNoiseMedia } from "./customNoisePlayback";

const youtube: CustomNoiseLink = {
  id: "second",
  kind: "youtube",
  title: "YouTube",
  url: "https://youtu.be/xliiGJNlnal",
  embedUrl: "https://www.youtube-nocookie.com/embed/xliiGJNlnal?rel=0&autoplay=1",
};
const rain: CustomNoiseLink = {
  id: "rain",
  kind: "media",
  title: "Rain",
  url: "https://example.org/rain.mp3",
  embedUrl: "https://example.org/rain.mp3",
};

describe("外部音源选择", () => {
  it("打开收藏和暂停都不自动播放，恢复时仍播之前选的第二条", () => {
    const links = [rain, youtube];
    expect(resolveNoisePlayback(links, youtube.id, false)).toEqual({
      selected: youtube,
      activeId: null,
      externalUrl: null,
    });
    expect(resolveNoisePlayback(links, youtube.id, true).externalUrl).toBe(youtube.embedUrl);
  });

  it("删除原选择后仅在下一次要求播放时回退，直链不打开小窗", () => {
    expect(resolveNoisePlayback([rain], youtube.id, false).selected).toBeNull();
    expect(resolveNoisePlayback([rain], youtube.id, true)).toEqual({
      selected: rain,
      activeId: rain.id,
      externalUrl: null,
    });
    expect(resolveNoisePlayback([], youtube.id, true).activeId).toBeNull();
  });
});

class TestMedia extends EventTarget {
  paused = true;
  ended = false;
  error: object | null = null;
  currentTime = 15;
  load = vi.fn(() => {
    this.error = null;
  });
  play = vi.fn(async () => {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  });
}

function mediaFixture() {
  const media = new TestMedia();
  const resume = vi.fn();
  const stop = vi.fn();
  const sync = (playing: boolean) =>
    syncNoiseMedia(media as unknown as HTMLMediaElement, playing, resume, stop);
  return { media, resume, stop, sync };
}

describe("直链播放器", () => {
  it("原生暂停、恢复各通知一次，保留播放进度", async () => {
    const { media, resume, stop, sync } = mediaFixture();
    const unbind = sync(true);
    expect(resume).not.toHaveBeenCalled();
    media.pause();
    expect(stop).toHaveBeenCalledExactlyOnceWith("manual", false);
    unbind();
    const paused = sync(false);
    await media.play();
    expect(resume).toHaveBeenCalledTimes(1);
    paused();
    expect(media.paused).toBe(false);
    expect(media.currentTime).toBe(15);
  });

  it("换源或卸载先移除监听再暂停，不误停新音源", () => {
    const { media, stop, sync } = mediaFixture();
    const unbind = sync(true);
    unbind();
    expect(media.paused).toBe(true);
    media.dispatchEvent(new Event("error"));
    expect(stop).not.toHaveBeenCalled();
  });

  it("自然结束不当成手动静音", () => {
    const { media, stop, sync } = mediaFixture();
    sync(true);
    media.ended = true;
    media.pause();
    media.dispatchEvent(new Event("ended"));
    expect(stop).toHaveBeenCalledExactlyOnceWith("auto", false);
  });

  it("播放被拒绝和媒体报错只上报一次，重试会重新加载", async () => {
    const { media, stop, sync } = mediaFixture();
    media.play.mockRejectedValueOnce(new Error("cannot play"));
    const unbind = sync(true);
    await Promise.resolve();
    expect(stop).toHaveBeenCalledExactlyOnceWith("auto", true);
    media.error = {};
    media.dispatchEvent(new Event("error"));
    expect(stop).toHaveBeenCalledTimes(1);
    unbind();
    sync(true);
    expect(media.load).toHaveBeenCalledTimes(1);
    expect(media.paused).toBe(false);
  });
});
