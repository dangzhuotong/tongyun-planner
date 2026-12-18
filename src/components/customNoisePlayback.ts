import type { CustomNoiseLink } from "../utils/customNoise";

export type StopReason = "manual" | "auto";

/** 保存的 id 只代表上次选择。只有在用户或番茄钟要求播放时才回退到第一条。 */
export function resolveNoisePlayback(
  links: CustomNoiseLink[],
  selectedId: string | null,
  playing: boolean,
) {
  const selected =
    links.find((item) => item.id === selectedId) ?? (playing ? links[0] : null) ?? null;
  const active = playing ? selected : null;
  return {
    selected,
    activeId: active?.id ?? null,
    externalUrl: active && active.kind !== "media" ? active.embedUrl : null,
  };
}

/** 保留媒体元素和暂停位置；切换或卸载时先解绑旧事件，再停掉旧音源。 */
export function syncNoiseMedia(
  media: HTMLMediaElement,
  playing: boolean,
  resume: () => void,
  stop: (reason: StopReason, failed: boolean) => void,
) {
  let live = true;
  function finish(reason: StopReason, failed = false) {
    if (!live || !playing) return;
    live = false;
    stop(reason, failed);
  }
  function onPlay() {
    if (!live || playing || media.paused) return;
    live = false;
    resume();
  }
  function onPause() {
    if (media.paused && !media.ended && !media.error) finish("manual");
  }
  const onEnd = () => finish("auto");
  const onError = () => finish("auto", true);

  media.addEventListener("play", onPlay);
  media.addEventListener("pause", onPause);
  media.addEventListener("ended", onEnd);
  media.addEventListener("error", onError);
  if (playing && media.paused) {
    if (media.error) media.load();
    void media.play().catch(onError);
  } else if (!playing && !media.paused) {
    media.pause();
  }

  return () => {
    live = false;
    media.removeEventListener("play", onPlay);
    media.removeEventListener("pause", onPause);
    media.removeEventListener("ended", onEnd);
    media.removeEventListener("error", onError);
    if (playing && !media.paused) media.pause();
  };
}
