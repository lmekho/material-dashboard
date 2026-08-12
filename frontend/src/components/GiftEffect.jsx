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

  // ── MONEY RAIN ─────────────────────────────────────────────────────────
  if (name.includes("money") || name.includes("cash") || emoji === "💸" || emoji === "💵") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 overflow-hidden" data-testid="gift-effect-money">
        {Array.from({ length: 24 }).map((_, i) => {
          const startX = Math.random() * 100;
          const drift = -6 + Math.random() * 12;
          const delay = Math.random() * 0.5;
          const size = 24 + Math.random() * 28;
          const bill = Math.random() < 0.5 ? "💵" : "💸";
          return (
            <motion.div
              key={i}
              initial={{ x: `${startX}vw`, y: "-15vh", rotate: -20 + Math.random() * 40, opacity: 0 }}
              animate={{ y: "115vh", x: `${startX + drift}vw`, rotate: 360 + Math.random() * 720, opacity: [0, 1, 1, 0] }}
              transition={{ duration: 2 + Math.random(), delay, ease: "linear" }}
              style={{ position: "absolute", fontSize: size }}
            >{bill}</motion.div>
          );
        })}
      </div>
    );
  }

  // ── ROCKET LAUNCH ──────────────────────────────────────────────────────
  if (name.includes("rocket") || emoji === "🚀") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-rocket">
        <motion.div
          initial={{ y: "60vh", scale: 0.6, opacity: 0, rotate: -8 }}
          animate={{ y: "-70vh", scale: [null, 2, 1.4], opacity: [null, 1, 1, 0], rotate: [null, 0, -6, 0] }}
          transition={{ duration: 2, ease: "easeIn" }}
          className="text-8xl"
          style={{ filter: "drop-shadow(0 0 20px #FF2A9D)" }}
        >🚀</motion.div>
        {/* Flame trail */}
        {Array.from({ length: 12 }).map((_, i) => (
          <motion.div
            key={i}
            initial={{ y: "50vh", opacity: 0 }}
            animate={{ y: `${45 - i * 6}vh`, opacity: [0, 1, 0], scale: [0.6, 1.2, 0.4] }}
            transition={{ duration: 2, delay: 0.05 * i, ease: "easeIn" }}
            className="absolute text-3xl"
          >🔥</motion.div>
        ))}
      </div>
    );
  }

  // ── BIG CAT PROWL (Tiger / Panther / Lion) — TikTok-style w/ butterflies + flash ─
  if (name.includes("tiger") || name.includes("panther") || name.includes("lion") || emoji === "🐅" || emoji === "🐆" || emoji === "🦁") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-bigcat">
        {/* Screen flash */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 0.55, 0] }}
          transition={{ duration: 0.9, times: [0, 0.35, 1] }}
          className="absolute inset-0"
          style={{ background: "radial-gradient(ellipse at center, #FFB800 0%, #FF2A9D 40%, transparent 70%)" }}
        />
        {/* Camera-shake wrapper */}
        <motion.div
          initial={{ x: 0, y: 0 }}
          animate={{ x: [0, -8, 8, -6, 6, 0], y: [0, 4, -4, 2, -2, 0] }}
          transition={{ duration: 0.9, delay: 0.4, ease: "easeInOut" }}
          className="absolute inset-0"
        >
          <motion.div
            initial={{ x: "-115vw", scale: 1.4, opacity: 0, rotate: 0 }}
            animate={{ x: "115vw", scale: [null, 2.2, 1.8], opacity: [null, 1, 1, 0], rotate: [null, 6, -6, 0] }}
            transition={{ duration: 2.2, ease: "easeInOut" }}
            className="absolute top-1/2 left-0 -translate-y-1/2 text-[240px] leading-none"
            style={{ filter: "drop-shadow(0 0 40px #F59E0B) drop-shadow(0 0 80px #FF2A9D)" }}
          >{emoji}</motion.div>
        </motion.div>
        {/* Dust trail */}
        {Array.from({ length: 16 }).map((_, i) => (
          <motion.div
            key={`dust-${i}`}
            initial={{ x: "-110vw", y: 0, opacity: 0, scale: 0.6 }}
            animate={{
              x: `${-90 + i * 12}vw`,
              y: 40 + Math.random() * 60,
              opacity: [0, 0.7, 0],
              scale: [null, 1.4, 0.7],
            }}
            transition={{ duration: 1.6, delay: 0.15 + i * 0.05, ease: "easeOut" }}
            className="absolute text-3xl"
            style={{ top: `${55 + (i % 3) * 5}%` }}
          >💨</motion.div>
        ))}
        {/* Paw prints */}
        {Array.from({ length: 6 }).map((_, i) => (
          <motion.div
            key={`paw-${i}`}
            initial={{ x: "-110vw", opacity: 0 }}
            animate={{ x: `${-90 + i * 40}vw`, opacity: [0, 0.8, 0] }}
            transition={{ duration: 2, delay: 0.1 * i }}
            className="absolute text-4xl"
            style={{ top: `${60 + (i % 2) * 6}%` }}
          >🐾</motion.div>
        ))}
        {/* Pink butterflies floating up (matches TikTok pink-butterfly overlay) */}
        {Array.from({ length: 22 }).map((_, i) => {
          const startX = Math.random() * 100;
          const drift = -12 + Math.random() * 24;
          const size = 20 + Math.random() * 22;
          const emojiPick = Math.random() < 0.6 ? "🦋" : Math.random() < 0.5 ? "💗" : "✨";
          return (
            <motion.div
              key={`bfly-${i}`}
              initial={{ x: `${startX}vw`, y: "110vh", rotate: 0, opacity: 0 }}
              animate={{
                y: "-20vh",
                x: [`${startX}vw`, `${startX + drift / 2}vw`, `${startX + drift}vw`],
                rotate: [0, 10, -10, 0],
                opacity: [0, 1, 1, 0],
              }}
              transition={{ duration: 2.4 + Math.random(), delay: Math.random() * 0.6, ease: "easeOut" }}
              style={{
                position: "absolute",
                fontSize: size,
                filter: "drop-shadow(0 0 10px #FF2A9D)",
              }}
            >{emojiPick}</motion.div>
          );
        })}
      </div>
    );
  }

  // ── GUARDIAN WINGS ─────────────────────────────────────────────────────
  if (name.includes("wings") || name.includes("guardian") || emoji === "🕊️" || emoji === "😇") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-wings">
        <motion.div
          initial={{ scale: 0, opacity: 0, y: -100 }}
          animate={{ scale: [null, 2, 1.6], opacity: [null, 1, 1, 0], y: [null, 0, 20] }}
          transition={{ duration: 2, ease: "easeOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 40px #E0FFFF)" }}
        >🕊️</motion.div>
        {/* Feather trail */}
        {Array.from({ length: 14 }).map((_, i) => (
          <motion.div
            key={i}
            initial={{ x: 0, y: 0, opacity: 0, rotate: 0 }}
            animate={{
              x: (-100 + Math.random() * 200),
              y: 80 + Math.random() * 200,
              opacity: [0, 1, 0],
              rotate: 180 + Math.random() * 360,
            }}
            transition={{ duration: 2.2, delay: 0.05 * i, ease: "easeOut" }}
            className="absolute text-2xl"
          >🪶</motion.div>
        ))}
      </div>
    );
  }

  // ── BIRTHDAY BURST ─────────────────────────────────────────────────────
  if (name.includes("birthday") || name.includes("cake") || emoji === "🎂" || emoji === "🎈") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-birthday">
        <motion.div
          initial={{ scale: 0.4, opacity: 0, rotate: -20 }}
          animate={{ scale: [null, 1.8, 1.4], opacity: [null, 1, 1, 0], rotate: [null, 0, -8, 8, 0] }}
          transition={{ duration: 2, ease: "backOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 30px #FF2A9D)" }}
        >🎂</motion.div>
        {/* Balloon rise */}
        {Array.from({ length: 10 }).map((_, i) => (
          <motion.div
            key={i}
            initial={{ x: `${-40 + i * 8}vw`, y: "110vh", opacity: 0 }}
            animate={{ y: "-15vh", opacity: [0, 1, 1, 0], x: `${-40 + i * 8 + Math.sin(i)}vw` }}
            transition={{ duration: 2.5, delay: 0.05 * i, ease: "linear" }}
            className="absolute text-3xl"
          >🎈</motion.div>
        ))}
      </div>
    );
  }

  // ── CHAMPAGNE POP ──────────────────────────────────────────────────────
  if (name.includes("champagne") || emoji === "🍾") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center" data-testid="gift-effect-champagne">
        <motion.div
          initial={{ scale: 0.6, opacity: 0, rotate: -30 }}
          animate={{ scale: [null, 1.6, 1.3], opacity: [null, 1, 1, 0], rotate: [null, 0, -10, 0] }}
          transition={{ duration: 2, ease: "backOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 24px #FFD700)" }}
        >🍾</motion.div>
        {/* Bubble spray */}
        {Array.from({ length: 20 }).map((_, i) => {
          const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.4;
          const r = 220 + Math.random() * 80;
          return (
            <motion.div
              key={i}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
              animate={{ x: Math.cos(angle) * r, y: Math.sin(angle) * r, opacity: [0, 1, 0], scale: 1 }}
              transition={{ duration: 1.6, delay: 0.4 + i * 0.03, ease: "easeOut" }}
              className="absolute text-2xl"
            >🫧</motion.div>
          );
        })}
      </div>
    );
  }

  // ── SPORTS CAR DASH ────────────────────────────────────────────────────
  if (name.includes("car") || emoji === "🏎️" || emoji === "🚗") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-car">
        <motion.div
          initial={{ x: "-110vw", scale: 0.8, opacity: 0, rotate: 0 }}
          animate={{ x: "110vw", scale: [null, 1.8, 1.4], opacity: [null, 1, 1, 0] }}
          transition={{ duration: 1.8, ease: "easeInOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 32px #FF4500)" }}
        >🏎️</motion.div>
        {/* Speed lines */}
        {Array.from({ length: 8 }).map((_, i) => (
          <motion.div
            key={i}
            initial={{ x: "-110vw", opacity: 0 }}
            animate={{ x: "110vw", opacity: [0, 0.8, 0] }}
            transition={{ duration: 1.4, delay: 0.03 * i, ease: "linear" }}
            className="absolute h-1 bg-gradient-to-r from-transparent via-[#FF2A9D] to-transparent"
            style={{ top: `${40 + i * 3}%`, width: "50vw" }}
          />
        ))}
      </div>
    );
  }

  // ── CASTLE / MEGA REVEAL ───────────────────────────────────────────────
  if (name.includes("castle") || name.includes("mansion") || emoji === "🏰") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-castle">
        {/* Aura pulse */}
        <motion.div
          initial={{ scale: 0.2, opacity: 0 }}
          animate={{ scale: [null, 3, 2.5], opacity: [null, 0.6, 0] }}
          transition={{ duration: 2, ease: "easeOut" }}
          className="absolute w-64 h-64 rounded-full"
          style={{ background: "radial-gradient(circle, #FF2A9D 0%, #F59E0B 40%, transparent 70%)" }}
        />
        <motion.div
          initial={{ scale: 0.3, opacity: 0, y: 60 }}
          animate={{ scale: [null, 2.4, 1.9], opacity: [null, 1, 1, 0], y: [null, 0, -10] }}
          transition={{ duration: 2, ease: "backOut" }}
          className="text-9xl relative"
          style={{ filter: "drop-shadow(0 0 40px #FFD700)" }}
        >🏰</motion.div>
        {/* Radial burst emojis */}
        {Array.from({ length: 16 }).map((_, i) => {
          const angle = (i / 16) * Math.PI * 2;
          return (
            <motion.div
              key={i}
              initial={{ x: 0, y: 0, opacity: 1, scale: 0.4 }}
              animate={{ x: Math.cos(angle) * 300, y: Math.sin(angle) * 300, opacity: 0, scale: 1.2 }}
              transition={{ duration: 1.8, delay: 0.3, ease: "easeOut" }}
              className="absolute text-3xl"
            >⭐</motion.div>
          );
        })}
      </div>
    );
  }

  // ── YACHT SAIL ─────────────────────────────────────────────────────────
  if (name.includes("yacht") || name.includes("boat") || emoji === "🛥️" || emoji === "⛵") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-yacht">
        <motion.div
          initial={{ x: "-110vw", scale: 0.9, opacity: 0, y: 0 }}
          animate={{ x: "110vw", scale: [null, 1.6, 1.2], opacity: [null, 1, 1, 0], y: [null, -8, 8, -8, 0] }}
          transition={{ duration: 2.5, ease: "easeInOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 24px #00E5FF)" }}
        >🛥️</motion.div>
      </div>
    );
  }

  // ── UNICORN RAINBOW ────────────────────────────────────────────────────
  if (name.includes("unicorn") || emoji === "🦄") {
    return (
      <div className="fixed inset-0 pointer-events-none z-40 grid place-items-center overflow-hidden" data-testid="gift-effect-unicorn">
        {/* Rainbow arc */}
        <motion.div
          initial={{ scale: 0, opacity: 0 }}
          animate={{ scale: [null, 1.4, 1.2], opacity: [null, 1, 0] }}
          transition={{ duration: 2, ease: "easeOut" }}
          className="absolute w-[80vw] h-[80vw] rounded-full border-[14px]"
          style={{ borderImage: "conic-gradient(from 180deg, #FF2A9D, #F59E0B, #00E676, #06B6D4, #A855F7, #FF2A9D) 1" }}
        />
        <motion.div
          initial={{ x: "-100vw", scale: 0.6, opacity: 0, rotate: -10 }}
          animate={{ x: "100vw", scale: [null, 1.8, 1.4], opacity: [null, 1, 1, 0], rotate: [null, 0, 6, 0] }}
          transition={{ duration: 2.2, ease: "easeInOut" }}
          className="text-9xl"
          style={{ filter: "drop-shadow(0 0 30px #FF2A9D)" }}
        >🦄</motion.div>
      </div>
    );
  }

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
