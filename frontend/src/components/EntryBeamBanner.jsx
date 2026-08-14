import React from "react";
import { motion } from "framer-motion";

/**
 * Full-width "Visitor-XXXXX joined" beam banner — that shiny horizontal
 * comet-trail seen on TikTok / livegirl-style apps when a user with a
 * legendary entry effect walks into the room.
 *
 * Props:
 *   userName  — display name (e.g. "Visitor-987578" or "Halo Live")
 *   emoji     — the effect emoji (falls back to ✨)
 *   assetKey  — from backend (crown | firework | petals | hearts | lightning | confetti)
 *              picks the beam color scheme; unknown keys use the default pink/gold
 */
export default function EntryBeamBanner({ userName, emoji = "✨", assetKey = null, avatarUrl }) {
  const scheme = COLORS[assetKey] || COLORS._default;
  return (
    <motion.div
      key={`${userName}-${Date.now()}`}
      initial={{ x: "-110%", opacity: 0 }}
      animate={{ x: "0%", opacity: 1 }}
      exit={{ x: "110%", opacity: 0 }}
      transition={{ type: "spring", stiffness: 35, damping: 16, mass: 1.1 }}
      className="fixed left-0 right-0 z-40 pointer-events-none flex justify-center px-3"
      style={{ top: "35%" }}
      data-testid="entry-beam-banner"
    >
      <div
        className="relative flex items-center gap-3 rounded-full px-4 py-2 max-w-[90vw]"
        style={{
          background: `linear-gradient(90deg, ${scheme.a} 0%, ${scheme.b} 50%, ${scheme.a} 100%)`,
          backgroundSize: "200% 100%",
          animation: "goalShine 2.4s linear infinite",
          boxShadow: `0 0 30px ${scheme.b}, 0 0 60px ${scheme.a}`,
          border: `1.5px solid ${scheme.border}`,
        }}
      >
        {/* Avatar circle */}
        <span
          className="w-9 h-9 rounded-full grid place-items-center overflow-hidden shrink-0 relative"
          style={{ boxShadow: `0 0 12px ${scheme.b}` }}
        >
          {avatarUrl ? (
            <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-xl">{emoji}</span>
          )}
        </span>
        <span className="font-black text-white text-sm truncate drop-shadow">
          {userName} <span className="opacity-80 font-bold">joined</span>
        </span>
        {/* Sparkles trailing */}
        <span className="absolute -right-4 -top-1 text-lg animate-pulse">✨</span>
      </div>
    </motion.div>
  );
}

const COLORS = {
  crown:      { a: "#4A0E7A", b: "#FF2A9D", border: "#FFD700" },   // legendary
  firework:   { a: "#7C3AED", b: "#F59E0B", border: "#FFD700" },   // epic
  lightning:  { a: "#1E3A8A", b: "#00E5FF", border: "#FFFFFF" },   // epic
  petals:     { a: "#7C3AED", b: "#FF69B4", border: "#FFB6C1" },   // rare
  hearts:     { a: "#EC4899", b: "#F87171", border: "#FFFFFF" },   // rare
  confetti:   { a: "#7C3AED", b: "#00E676", border: "#FFFFFF" },   // common
  _default:   { a: "#4A0E7A", b: "#FF2A9D", border: "#FFFFFF" },
};
