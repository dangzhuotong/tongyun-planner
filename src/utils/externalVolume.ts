import type { CustomNoiseKind } from "./customNoise";

/** 0 到 1。非数字按静音处理，避免把 NaN 写进播放器。 */
export function clampUnitVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0;
  return Math.min(1, Math.max(0, volume));
}

/** 主窗口里的音频/视频直链。音量 0 时同时静音，避免有的浏览器把 0 仍播出残响。 */
export function applyHtmlMediaVolume(
  media: { volume: number; muted: boolean },
  volume: number,
): void {
  const level = clampUnitVolume(volume);
  media.volume = level;
  media.muted = level === 0;
}

/**
 * 直链写在本页的媒体元素上。
 * YouTube / B 站在独立窗口里，音量要写进那个窗口的播放器。
 */
export function externalVolumeTarget(kind: CustomNoiseKind | null): "element" | "window" | "none" {
  if (kind === "media") return "element";
  if (kind === "youtube" || kind === "bilibili") return "window";
  return "none";
}
