import type React from "react";

export type StampType = "done" | "great" | "pass" | "fast" | "super";

export const STAMP_PRESETS: Record<
  StampType,
  { label: string; sub: string; rotate: number; color: string }
> = {
  done: { label: "完工", sub: "DONE", rotate: -8, color: "#A33A2C" },
  great: { label: "大吉", sub: "GREAT", rotate: 6, color: "#C0392B" },
  pass: { label: "及格", sub: "PASS", rotate: -12, color: "#962D22" },
  fast: { label: "神速", sub: "FAST", rotate: 10, color: "#B03A2E" },
  super: { label: "行云", sub: "FLOW", rotate: -5, color: "#78281F" },
};

export type WashiTapeType = "bamboo" | "sakura" | "kraft" | "cloud";

export const WASHI_TAPE_PRESETS: Record<
  WashiTapeType,
  { name: string; style: React.CSSProperties }
> = {
  bamboo: {
    name: "青竹格纹",
    style: {
      backgroundColor: "rgba(120, 168, 135, 0.4)",
      backgroundImage:
        "repeating-linear-gradient(45deg, transparent, transparent 6px, rgba(255,255,255,0.4) 6px, rgba(255,255,255,0.4) 12px)",
    },
  },
  sakura: {
    name: "和风落樱",
    style: {
      backgroundColor: "rgba(235, 140, 155, 0.35)",
      backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.6) 1.5px, transparent 1.5px)",
      backgroundSize: "10px 10px",
    },
  },
  kraft: {
    name: "复古牛皮",
    style: {
      backgroundColor: "rgba(196, 154, 108, 0.45)",
      backgroundImage:
        "linear-gradient(90deg, rgba(255,255,255,0.2) 0%, transparent 50%, rgba(0,0,0,0.05) 100%)",
    },
  },
  cloud: {
    name: "暮云青灰",
    style: {
      backgroundColor: "rgba(140, 155, 175, 0.35)",
      backgroundImage:
        "repeating-linear-gradient(-45deg, transparent, transparent 8px, rgba(255,255,255,0.3) 8px, rgba(255,255,255,0.3) 14px)",
    },
  },
};

export const JOURNAL_STICKER_EMOJIS = [
  "☕",
  "🌱",
  "🌧️",
  "🏮",
  "✨",
  "🐱",
  "🌸",
  "🏆",
  "💡",
  "🍵",
  "🌙",
  "🌊",
];
