import { describe, expect, it } from "vitest";
import volumeScriptTemplate from "./externalPlayerVolume.js?raw";
import { applyHtmlMediaVolume, clampUnitVolume, externalVolumeTarget } from "./externalVolume";

const VOLUME_SCRIPT = volumeScriptTemplate;

function volumeScript(level: number, percent: number): string {
  return VOLUME_SCRIPT.replace("__LEVEL__", level.toFixed(6)).replace(
    "__PERCENT__",
    String(percent),
  );
}

interface FakeMedia {
  kind: "media";
  volume: number;
  muted: boolean;
}

interface FakeFrame {
  kind: "frame";
  contentDocument: FakeDoc | null;
  throwOnContent: boolean;
}

interface FakePlayer {
  kind: "player";
  setVolume?: (value: number) => void;
  volumes: number[];
}

type FakeNode = FakeMedia | FakeFrame | FakePlayer;

interface FakeDoc {
  nodes: FakeNode[];
  querySelectorAll: (selector: string) => FakeNode[];
  querySelector: (selector: string) => FakeNode | null;
}

function doc(nodes: FakeNode[]): FakeDoc {
  const self: FakeDoc = {
    nodes,
    querySelectorAll(selector: string) {
      if (selector === "video,audio") return nodes.filter((node) => node.kind === "media");
      if (selector === "iframe") return nodes.filter((node) => node.kind === "frame");
      return [];
    },
    querySelector(selector: string) {
      if (selector === ".html5-video-player") {
        return nodes.find((node) => node.kind === "player") ?? null;
      }
      return null;
    },
  };
  return self;
}

function runScript(source: string, page: FakeDoc) {
  const timeouts: Array<() => void> = [];
  const sandbox = {
    document: page,
    setTimeout(fn: () => void) {
      timeouts.push(fn);
      return timeouts.length;
    },
  };
  const run = new Function(
    "document",
    "window",
    "setTimeout",
    source,
  ) as (document: FakeDoc, window: typeof sandbox, setTimeout: typeof sandbox.setTimeout) => void;
  run(page, sandbox, sandbox.setTimeout);
  return { timeouts };
}

describe("external volume", () => {
  it("clamps the slider into the media element range and mutes at zero", () => {
    expect(clampUnitVolume(-0.2)).toBe(0);
    expect(clampUnitVolume(Number.NaN)).toBe(0);
    expect(clampUnitVolume(1.4)).toBe(1);
    const media = { volume: 1, muted: false };
    applyHtmlMediaVolume(media, 0.15);
    expect(media).toEqual({ volume: 0.15, muted: false });
    applyHtmlMediaVolume(media, 0);
    expect(media).toEqual({ volume: 0, muted: true });
  });

  it("sends direct files to the element and embeds to the external window", () => {
    expect(externalVolumeTarget("media")).toBe("element");
    expect(externalVolumeTarget("youtube")).toBe("window");
    expect(externalVolumeTarget("bilibili")).toBe("window");
    expect(externalVolumeTarget(null)).toBe("none");
  });

  it("writes the slider level onto media elements inside the external page", () => {
    const childVideo: FakeMedia = { kind: "media", volume: 1, muted: false };
    const child = doc([childVideo]);
    const topVideo: FakeMedia = { kind: "media", volume: 1, muted: false };
    const topAudio: FakeMedia = { kind: "media", volume: 1, muted: false };
    const lateVideo: FakeMedia = { kind: "media", volume: 1, muted: false };
    const player: FakePlayer = {
      kind: "player",
      volumes: [],
      setVolume(value: number) {
        this.volumes.push(value);
      },
    };
    const blocked: FakeFrame = {
      kind: "frame",
      contentDocument: null,
      throwOnContent: true,
    };
    Object.defineProperty(blocked, "contentDocument", {
      get() {
        throw new Error("cross-origin");
      },
    });
    const page = doc([
      topVideo,
      topAudio,
      { kind: "frame", contentDocument: child, throwOnContent: false },
      blocked,
      player,
    ]);

    const { timeouts } = runScript(volumeScript(0.25, 25), page);
    expect(topVideo).toMatchObject({ volume: 0.25, muted: false });
    expect(topAudio).toMatchObject({ volume: 0.25, muted: false });
    expect(childVideo).toMatchObject({ volume: 0.25, muted: false });
    expect(player.volumes).toEqual([25]);

    page.nodes.push(lateVideo);
    timeouts.forEach((retry) => retry());
    expect(lateVideo).toMatchObject({ volume: 0.25, muted: false });
    expect(player.volumes.length).toBe(1 + timeouts.length);
  });

  it("mutes the external page when the slider is at zero", () => {
    const video: FakeMedia = { kind: "media", volume: 1, muted: false };
    const player: FakePlayer = {
      kind: "player",
      volumes: [],
      setVolume(value: number) {
        this.volumes.push(value);
      },
    };
    runScript(volumeScript(0, 0), doc([video, player]));
    expect(video).toMatchObject({ volume: 0, muted: true });
    expect(player.volumes).toEqual([0]);
  });
});
