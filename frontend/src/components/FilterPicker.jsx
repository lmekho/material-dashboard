import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Sparkle } from "@phosphor-icons/react";

/**
 * CSS filters applied to the local self-view <video> element.
 * These are visible to the model themselves; remote party sees the raw feed
 * (a canvas-track replacement to publish filtered video is a future upgrade).
 */
export const CSS_FILTERS = [
  { key: "none", label: "Off", css: "none", preview: "linear-gradient(135deg,#333,#666)" },
  { key: "vintage", label: "Vintage", css: "sepia(0.55) contrast(1.1) saturate(1.2)", preview: "linear-gradient(135deg,#c9a26a,#e8d8b0)" },
  { key: "bw", label: "B&W", css: "grayscale(1) contrast(1.15)", preview: "linear-gradient(135deg,#111,#eee)" },
  { key: "warm", label: "Warm", css: "saturate(1.6) hue-rotate(-10deg) brightness(1.08)", preview: "linear-gradient(135deg,#ff9257,#ffd28c)" },
  { key: "cool", label: "Cool", css: "saturate(1.3) hue-rotate(15deg) brightness(1.05) contrast(1.05)", preview: "linear-gradient(135deg,#3ea9ff,#a4d8ff)" },
  { key: "glow", label: "Pink Glow", css: "saturate(1.5) contrast(1.05) brightness(1.05) hue-rotate(-25deg) drop-shadow(0 0 10px #ff2a9d)", preview: "linear-gradient(135deg,#ff2a9d,#ffb3d9)" },
  { key: "smooth", label: "Smooth", css: "blur(0.6px) saturate(1.15) brightness(1.06) contrast(0.98)", preview: "linear-gradient(135deg,#f6d4c4,#f9e9e0)" },
  { key: "cyber", label: "Cyber", css: "saturate(2) contrast(1.3) hue-rotate(210deg) brightness(0.95)", preview: "linear-gradient(135deg,#7c3aed,#00e6ff)" },
];

export default function FilterPicker({ open, active, onClose, onPick }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[99] bg-black/50 backdrop-blur-sm"
          />
          <motion.div
            data-testid="filter-picker"
            initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-[100] glass rounded-t-3xl p-5 shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-xl font-black text-white flex items-center gap-2">
                <Sparkle size={22} weight="fill" className="text-[#FF2A9D]" />
                Face filters
              </h3>
              <button data-testid="filter-picker-close" onClick={onClose} className="w-9 h-9 grid place-items-center rounded-full bg-white/10">
                <X size={18} className="text-white" />
              </button>
            </div>
            <p className="text-white/50 text-xs mb-4">
              Tap a preset to instantly restyle your self-view.
            </p>
            <div className="grid grid-cols-4 gap-2.5">
              {CSS_FILTERS.map((f) => {
                const isActive = active === f.key;
                return (
                  <button
                    key={f.key}
                    data-testid={`filter-${f.key}`}
                    onClick={() => onPick(f.key)}
                    className={`flex flex-col items-center gap-1.5 group active:scale-95 transition-transform`}
                  >
                    <div
                      className={`w-full aspect-square rounded-2xl overflow-hidden ring-2 ${
                        isActive ? "ring-[#FF2A9D]" : "ring-white/10 group-hover:ring-white/30"
                      }`}
                      style={{ background: f.preview }}
                    >
                      <div className="w-full h-full grid place-items-center text-2xl">
                        {f.key === "none" ? "🚫" : "✨"}
                      </div>
                    </div>
                    <span className={`text-[10px] font-bold ${isActive ? "text-[#FF2A9D]" : "text-white/80"}`}>{f.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-white/40 text-[10px] mt-4 text-center">
              Filters appear on your preview. Publishing filtered video to your caller is coming next.
            </p>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
