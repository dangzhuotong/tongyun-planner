import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { recordDiagnostic } from "./diagnosticLog";
import { isDesktopRuntime } from "./tauriRuntime";

interface PlayerClosed {
  requestId: number;
  failed: boolean;
}

export async function setExternalPlayerVolume(volume: number): Promise<void> {
  if (!isDesktopRuntime() || !Number.isFinite(volume)) return;
  try {
    await invoke("set_external_player_volume", { volume: Math.min(1, Math.max(0, volume)) });
  } catch (error) {
    recordDiagnostic(`external player: volume failed ${String(error)}`);
  }
}

let latestRequestId = Date.now();
let unlisten: UnlistenFn | undefined;

// Tauri 的 UnlistenFn 声明返回 void，但运行时会异步注销监听器。
async function unsubscribe(stop?: UnlistenFn) {
  try {
    await stop?.();
  } catch {
    recordDiagnostic("external player: unlisten failed");
  }
}

/** 全局只有一个外部播放器。切换、停止和卸载都使上一次请求失效。 */
export async function setExternalPlayerUrl(
  url: string | null,
  onClosed?: (reason: "manual" | "auto") => void,
): Promise<void> {
  if (!isDesktopRuntime()) return;
  const requestId = ++latestRequestId;
  void unsubscribe(unlisten);
  unlisten = undefined;

  let closed = false;
  const finish = (reason: "manual" | "auto") => {
    if (requestId !== latestRequestId || closed || url === null) return;
    closed = true;
    void unsubscribe(unlisten);
    unlisten = undefined;
    onClosed?.(reason);
  };

  try {
    if (url !== null) {
      // 必须先订阅，子进程可能在打开命令返回前就已退出。
      const stop = await listen<PlayerClosed>("external-player-closed", ({ payload }) => {
        if (payload.requestId === requestId) finish(payload.failed ? "auto" : "manual");
      });
      if (requestId !== latestRequestId || closed) return unsubscribe(stop);
      unlisten = stop;
    }
    await invoke("set_external_player", { url, requestId });
  } catch (error) {
    if (requestId !== latestRequestId || closed) return;
    recordDiagnostic(`external player: ${url === null ? "stop" : "open"} failed ${String(error)}`);
    finish("auto");
  }
}
