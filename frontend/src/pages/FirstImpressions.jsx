import React, { useEffect, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { api } from "@/lib/api";
import { Heart, X, Sparkle } from "@phosphor-icons/react";
import { toast } from "sonner";

export default function FirstImpressions() {
  const [current, setCurrent] = useState(null);
  const [seconds, setSeconds] = useState(10);
  const [started, setStarted] = useState(false);
  const timerRef = useRef(null);

  const loadNext = async () => {
    setSeconds(10);
    const { data } = await api.get("/match/next");
    setCurrent(data);
  };

  useEffect(() => {
    if (!started || !current) return;
    timerRef.current = setInterval(() => {
      setSeconds((s) => {
        if (s <= 1) {
          decide(false);
          return 10;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, started]);

  const decide = async (liked) => {
    clearInterval(timerRef.current);
    if (current) {
      await api.post("/match/decide", { target_model_id: current.id, liked });
      if (liked) toast.success(`💫 It's a match with ${current.name}!`);
    }
    loadNext();
  };

  const startMatching = async () => {
    setStarted(true);
    await loadNext();
  };

  return (
    <div className="pb-24 px-4 pt-6">
      <h1 className="font-display text-3xl font-black text-white text-center">First Impressions</h1>
      <p className="text-white/60 text-center text-sm mt-1 mb-4">
        10 seconds to decide. Tap the heart if you like.
      </p>

      {!started ? (
        <div className="mt-8 text-center">
          <div className="relative w-64 h-64 mx-auto mb-6">
            <div className="absolute inset-0 rounded-full bg-gradient-to-br from-[#FF2A9D]/30 to-[#7C3AED]/30 blur-3xl" />
            <div className="relative w-full h-full rounded-full brand-gradient grid place-items-center shadow-2xl">
              <Sparkle size={80} weight="duotone" className="text-white" />
            </div>
          </div>
          <button
            data-testid="btn-start-matching"
            onClick={startMatching}
            className="h-14 px-10 rounded-full brand-gradient text-white font-black text-lg shadow-xl active:scale-95 transition-transform"
          >
            Start Matching
          </button>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          {current && (
            <motion.div
              key={current.id}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, x: 100, rotate: 10 }}
              className="relative rounded-3xl overflow-hidden bg-[#121217] border border-white/10 shadow-2xl"
              style={{ height: "72vh" }}
              data-testid="match-card"
            >
              <img src={current.photo_url} alt={current.name} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/20 to-transparent" />
              <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
                <div className="glass px-3 py-1.5 rounded-full">
                  <span className="text-xs font-bold text-white/80">{current.country}</span>
                </div>
                <div className="glass px-4 py-2 rounded-full font-mono font-black text-2xl text-[#FF2A9D]">
                  {seconds}s
                </div>
              </div>
              <div className="absolute bottom-24 left-4 right-4">
                <h2 className="font-display text-4xl font-black text-white">{current.name}</h2>
                <p className="text-white/80 text-sm mt-1">{current.bio}</p>
              </div>
              <div className="absolute bottom-4 left-0 right-0 flex justify-center gap-6">
                <button
                  data-testid="btn-pass"
                  onClick={() => decide(false)}
                  className="w-16 h-16 rounded-full bg-white/10 border border-white/20 grid place-items-center active:scale-90 transition-transform"
                >
                  <X size={28} weight="bold" className="text-white" />
                </button>
                <button
                  data-testid="btn-like"
                  onClick={() => decide(true)}
                  className="w-16 h-16 rounded-full brand-gradient grid place-items-center shadow-xl active:scale-90 transition-transform"
                >
                  <Heart size={28} weight="fill" className="text-white" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
}
