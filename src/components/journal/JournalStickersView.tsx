import React from "react";
import { motion } from "framer-motion";
import {
  STAMP_PRESETS,
  WASHI_TAPE_PRESETS,
  type StampType,
  type WashiTapeType,
} from "./stickerPresets";

export const VintageStamp: React.FC<{
  type?: StampType | string;
  size?: "sm" | "md" | "lg";
  className?: string;
  animated?: boolean;
}> = ({ type = "done", size = "md", className = "", animated = false }) => {
  const preset = STAMP_PRESETS[type as StampType] || STAMP_PRESETS.done;

  const sizeClasses = {
    sm: "px-2 py-0.5 text-[9px] border-1.5 rounded-md",
    md: "px-3 py-1 text-xs border-2 rounded-lg",
    lg: "px-4.5 py-1.5 text-sm border-2.5 rounded-xl",
  };

  const content = (
    <div
      className={`inline-flex items-center gap-1 font-serif font-black tracking-widest border border-dashed select-none shadow-sm ${sizeClasses[size]} ${className}`}
      style={{
        borderColor: preset.color,
        color: preset.color,
        backgroundColor: `${preset.color}08`,
        transform: `rotate(${preset.rotate}deg)`,
        textShadow: `0 0 1px ${preset.color}60`,
      }}
    >
      <span className="text-[9px] opacity-70">印</span>
      <span>{preset.label}</span>
      <span className="text-[8px] font-mono tracking-tighter opacity-80 uppercase">
        {preset.sub}
      </span>
    </div>
  );

  if (animated) {
    return (
      <motion.div
        initial={{ scale: 2.2, opacity: 0, rotate: preset.rotate - 15 }}
        animate={{ scale: 1, opacity: 1, rotate: preset.rotate }}
        transition={{ type: "spring", stiffness: 450, damping: 20 }}
      >
        {content}
      </motion.div>
    );
  }

  return content;
};

export const WashiTape: React.FC<{
  type?: WashiTapeType | string;
  width?: string;
  className?: string;
}> = ({ type = "bamboo", width = "96px", className = "" }) => {
  const preset = WASHI_TAPE_PRESETS[type as WashiTapeType] || WASHI_TAPE_PRESETS.bamboo;

  return (
    <div
      className={`h-4 shadow-sm select-none pointer-events-none relative ${className}`}
      style={{
        width,
        ...preset.style,
        clipPath: "polygon(0% 15%, 4% 0%, 96% 0%, 100% 20%, 98% 85%, 94% 100%, 6% 100%, 0% 80%)",
        opacity: 0.85,
      }}
    />
  );
};
