import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import defaultsRaw from "../../src-tauri/capabilities/default.json?raw";
import { setExternalPlayerUrl, setExternalPlayerVolume } from "./externalPlayer";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const video = "https://www.youtube-nocookie.com/embed/xliiGJNlnal?rel=0&autoplay=1";
const rain = "https://player.bilibili.com/player.html?bvid=BV1ue4y167SD";
const stop = vi.fn();
const onClosed = vi.fn();

function requestId(index: number): number {
  return (vi.mocked(invoke).mock.calls[index][1] as { requestId: number }).requestId;
}

function emitClosed(listener: number, requestId: number, failed = false) {
  vi.mocked(listen).mock.calls[listener][1]({
    event: "external-player-closed",
    id: listener,
    payload: { requestId, failed },
  });
}

describe("external player", () => {
  beforeEach(() => {
    vi.stubGlobal("isTauri", true);
    vi.mocked(listen).mockResolvedValue(stop);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it("先订阅再打开，启动时立即退出也只通知一次", async () => {
    vi.mocked(invoke).mockImplementationOnce(async () => {
      emitClosed(0, requestId(0));
    });
    await setExternalPlayerUrl(video, onClosed);
    expect(listen).toHaveBeenCalledWith("external-player-closed", expect.any(Function));
    expect(invoke).toHaveBeenCalledWith("set_external_player", {
      url: video,
      requestId: expect.any(Number),
    });
    emitClosed(0, requestId(0));
    expect(onClosed).toHaveBeenCalledWith("manual");
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("切换音源后，旧回调和新监听收到的旧关闭都不能停止新音源", async () => {
    await setExternalPlayerUrl(video, onClosed);
    await setExternalPlayerUrl(rain, onClosed);
    expect(requestId(1)).toBeGreaterThan(requestId(0));
    expect(stop).toHaveBeenCalledTimes(1);
    emitClosed(0, requestId(0));
    emitClosed(1, requestId(0));
    expect(onClosed).not.toHaveBeenCalled();
    emitClosed(1, requestId(1));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("订阅尚未完成就停止或改播直链，不补开旧小窗，也不回调停止", async () => {
    let subscribed!: (stop: () => void) => void;
    vi.mocked(listen).mockReturnValueOnce(
      new Promise((resolve) => {
        subscribed = resolve;
      }),
    );
    const opening = setExternalPlayerUrl(video, onClosed);
    await setExternalPlayerUrl(null, onClosed);
    subscribed(stop);
    await opening;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("set_external_player", {
      url: null,
      requestId: expect.any(Number),
    });
    expect(onClosed).not.toHaveBeenCalled();
  });

  it("旧请求的延迟失败不会停止新音源", async () => {
    let rejectOpen!: (error: Error) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectOpen = reject;
      }),
    );
    const opening = setExternalPlayerUrl(video, onClosed);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    await setExternalPlayerUrl(rain, onClosed);
    rejectOpen(new Error("late failure"));
    await opening;
    expect(onClosed).not.toHaveBeenCalled();
    emitClosed(1, requestId(1));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("只有当前打开失败才重置播放状态，停止失败不触发循环", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("IPC unavailable"));
    await setExternalPlayerUrl(video, onClosed);
    expect(stop).toHaveBeenCalledTimes(1);
    await setExternalPlayerUrl(null, onClosed);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("监听失败不打开无法同步的小窗", async () => {
    vi.mocked(listen).mockRejectedValueOnce(new Error("listen failed"));
    await setExternalPlayerUrl(video, onClosed);
    expect(invoke).not.toHaveBeenCalled();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("主窗口和挂件保留标题权限", () => {
    const defaults = JSON.parse(defaultsRaw);
    expect(defaults.permissions).toContain("core:window:allow-set-title");
    expect(defaults.windows).toEqual(expect.arrayContaining(["main", "widget"]));
  });

  it("异常退出提示重试，普通关闭记为手动停止", async () => {
    await setExternalPlayerUrl(video, onClosed);
    emitClosed(0, requestId(0), true);
    expect(onClosed).toHaveBeenCalledWith("auto");
  });

  it("调音量不重开播放器，过滤非数值且限制上下界", async () => {
    for (const volume of [0.25, -1, 2, NaN]) await setExternalPlayerVolume(volume);
    expect(vi.mocked(invoke).mock.calls).toEqual(
      [0.25, 0, 1].map((volume) => ["set_external_player_volume", { volume }]),
    );
  });

  it("浏览器预览保持原来的无操作行为", async () => {
    vi.stubGlobal("isTauri", false);
    await setExternalPlayerUrl(video, onClosed);
    expect(listen).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();
  });
});
