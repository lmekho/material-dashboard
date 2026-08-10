import React from "react";
import { motion } from "framer-motion";

/**
 * Renders a full-screen animated gift effect for ~2.2 s.
 *
 * The effect is chosen from the gift's `name` (case-insensitive keyword
 * match), falling back to a simple "emoji float" for anything unrecognised.
 * Higher-tier gifts get bespoke choreographies:
 *
 *   • rose         → petals rain down from the top with sway
 *   • firework     → radial burst of sparks from the centre
 *   • crown / king → giant crown drops from above with impact bounce
 *   • heart / love → dozens of tiny hearts float up from the bottom
 *   • kiss         → lipstick emoji swoops in with a floating trail
 *   • sparkle      → shimmering stars spiral outward
 *   • default      → single big emoji floats up (previous behaviour)
 *
 * Props:
 *   gift.name  — human name from the catalog (used for keyword match)
 *   gift.emoji — fallback emoji rendered on top of every variant
 */
export default function GiftEffect({ gift }) {
  if (!gift) return null;
  const name = (gift.name || "").toLowerCase();
  const emoji = gift.emoji || "🎁";

  // ── ROSE PETAL RAIN ────────────────────────────────────────────────────
  if (name.includes("rose") || name.includes("flower") || emoji === "🌹" || emoji === "🌸") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 overflow-hidden" data-testid="gift-effect-roses">
        {Array.from({ length: 18 }).map((_, i) => {
          const startX = 5 + Math.random() * 90;
          const drift = -10 + Math.random() * 20;
          const delay = Math.random() * 0.6;
          const size = 22 + Math.random() * 22;
          return (
            <motion.div
              key={i}
              initial={{ x: `${startX}vw`, y: "-15vh", rotate: -30 + Math.random() * 60, opacity: 0 }}
              animate={{ y: "115vh", x: `${startX + drift}vw`, rotate: 360 + Math.random() * 360, opacity: [0, 1, 1, 0] }}
              transition={{ duration: 2 + Math.random(), delay, ease: "linear" }}
              style={{ position: "absolute", fontSize: size }}
            >🌹</motion.div>
          );
        })}
      </div>
    );
  }

  // ── FIREWORK RADIAL BURST ──────────────────────────────────────────────
  if (name.includes("firework") || name.includes("boom") || name.includes("celebrat") || emoji === "🎆" || emoji === "🎇") {
    const rays = 24;
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-firework">
        {Array.from({ length: rays }).map((_, i) => {
          const angle = (i / rays) * Math.PI * 2;
          const dx = Math.cos(angle) * 280;
          const dy = Math.sin(angle) * 280;
          return (
            <motion.div
              key={i}
              initial={{ x: 0, y: 0, opacity: 1, scale: 0.6 }}
              animate={{ x: dx, y: dy, opacity: 0, scale: 1.4 }}
              transition={{ duration: 1.2, ease: "easeOut" }}
              className="absolute w-2 h-2 rounded-full"
              style={{ background: `hsl(${(i * 360) / rays}, 100%, 65%)`, boxShadow: `0 0 12px hsl(${(i * 360) / rays}, 100%, 65%)` }}
            />
          );
        })}
        <motion.div
          initial={{ scale: 0.3, opacity: 0 }}
          animate={{ scale: [0.3, 1.4, 1.1, 0.9], opacity: [0, 1, 1, 0] }}
          transition={{ duration: 2 }}
          className="text-8xl absolute"
        >🎆</motion.div>
      </div>
    );
  }

  // ── CROWN DROP ─────────────────────────────────────────────────────────
  if (name.includes("crown") || name.includes("king") || name.includes("royal") || emoji === "👑") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-crown">
        <motion.div
          initial={{ y: "-60vh", rotate: -20, scale: 0.6, opacity: 0 }}
          animate={{
            y: [null, "0vh", "-4vh", "0vh"],
            rotate: [null, 0, -6, 0],
            scale: [null, 1.4, 1.1, 1.2],
            opacity: [null, 1, 1, 1],
          }}
          exit={{ opacity: 0, y: "10vh" }}
          transition={{ duration: 1.4, ease: [0.34, 1.56, 0.64, 1] }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 30px gold) drop-shadow(0 0 60px gold)" }}
        >👑</motion.div>
        {/* Golden sparkles around the crown */}
        {Array.from({ length: 12 }).map((_, i) => {
          const angle = (i / 12) * Math.PI * 2;
          return (
            <motion.div
              key={i}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
              animate={{ x: Math.cos(angle) * 160, y: Math.sin(angle) * 160, opacity: [0, 1, 0], scale: 1 }}
              transition={{ duration: 1.5, delay: 0.4 + i * 0.03 }}
              className="absolute text-2xl"
            >✨</motion.div>
          );
        })}
      </div>
    );
  }

  // ── HEART SHOWER ───────────────────────────────────────────────────────
  if (name.includes("heart") || name.includes("love") || emoji === "❤️" || emoji === "💕" || emoji === "💖") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 overflow-hidden" data-testid="gift-effect-hearts">
        {Array.from({ length: 22 }).map((_, i) => {
          const startX = 5 + Math.random() * 90;
          const drift = -8 + Math.random() * 16;
          const delay = Math.random() * 0.4;
          const size = 20 + Math.random() * 28;
          const hue = Math.random() < 0.5 ? "❤️" : Math.random() < 0.5 ? "💖" : "💕";
          return (
            <motion.div
              key={i}
              initial={{ x: `${startX}vw`, y: "110vh", opacity: 0, scale: 0.4 }}
              animate={{ y: "-15vh", x: `${startX + drift}vw`, opacity: [0, 1, 1, 0], scale: 1 }}
              transition={{ duration: 2 + Math.random(), delay, ease: "easeOut" }}
              style={{ position: "absolute", fontSize: size }}
            >{hue}</motion.div>
          );
        })}
      </div>
    );
  }

  // ── KISS BLOW ──────────────────────────────────────────────────────────
  if (name.includes("kiss") || emoji === "💋") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-kiss">
        <motion.div
          initial={{ x: "-40vw", y: "20vh", scale: 0.5, rotate: -20, opacity: 0 }}
          animate={{ x: "0vw", y: "0vh", scale: 2.2, rotate: 10, opacity: [0, 1, 1, 0] }}
          transition={{ duration: 2, ease: "easeOut" }}
          className="text-8xl"
        >💋</motion.div>
        {Array.from({ length: 6 }).map((_, i) => (
          <motion.div
            key={i}
            initial={{ x: "-40vw", y: "20vh", opacity: 0 }}
            animate={{ x: "0vw", y: `${5 + i * 4}vh`, opacity: [0, 1, 0], scale: 0.6 + i * 0.1 }}
            transition={{ duration: 2, delay: i * 0.08, ease: "easeOut" }}
            className="absolute text-4xl"
          >💋</motion.div>
        ))}
      </div>
    );
  }

  // ── SPARKLE SPIRAL ─────────────────────────────────────────────────────
  if (name.includes("sparkle") || name.includes("shine") || name.includes("star") || emoji === "✨" || emoji === "⭐") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-sparkle">
        {Array.from({ length: 18 }).map((_, i) => {
          const angle = (i / 18) * Math.PI * 4;
          const r = 40 + i * 12;
          return (
            <motion.div
              key={i}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.3 }}
              animate={{ x: Math.cos(angle) * r, y: Math.sin(angle) * r, opacity: [0, 1, 0], scale: [0.3, 1.2, 0.7] }}
              transition={{ duration: 2, delay: i * 0.05, ease: "easeOut" }}
              className="absolute text-3xl"
            >✨</motion.div>
          );
        })}
      </div>
    );
  }

  // ── DEFAULT: single emoji float ────────────────────────────────────────
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.5, y: 120 }}
      animate={{ opacity: 1, scale: 2.4, y: -260 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 2.2 }}
      className="fixed left-1/2 top-1/2 -translate-x-1/2 text-7xl pointer-events-none z-40"
      data-testid="gift-effect-default"
    >
      {emoji}
    </motion.div>
  );
}
