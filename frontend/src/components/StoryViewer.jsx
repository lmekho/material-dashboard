import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ArrowRight } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";

/**
 * StoryViewer — Instagram / TikTok-style fullscreen viewer for a model's
 * last-24h Moments. Auto-cycles every 5 s per post (image) or the video
 * duration for videos. Tap left → prev, tap right → next. Tap the "→"
 * chevron at the end to jump straight into the model's profile.
 *
 * We deliberately don't add any upload flow here — the ring shows only
 * for models who already have a recent post from their timeline.
 */
export default function StoryViewer({ modelId, modelName, modelPhoto, onClose }) {
  const nav = useNavigate();
  const [posts, setPosts] = useState(null); // null = loading, [] = none
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const timerRef = useRef(null);
  const startRef = useRef(0);

  // Load only posts from the last 24h — same filter as the story ring on Discover.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data } = await api.get(`/models/${modelId}/posts`);
        if (!alive) return;
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const recent = (data || []).filter((p) => {
          const t = p.created_at ? new Date(p.created_at).getTime() : 0;
          return t >= cutoff;
        });
        setPosts(recent);
      } catch {
        setPosts([]);
      }
    })();
    return () => { alive = false; };
  }, [modelId]);

  // Auto-advance every 5 s for images (videos advance on ended event below).
  useEffect(() => {
    if (!posts || posts.length === 0) return;
    const p = posts[idx];
    if (!p) return;
    if (p.media_type === "video") return; // videos advance via onEnded
    startRef.current = Date.now();
    setProgress(0);
    timerRef.current = setInterval(() => {
      const elapsed = Date.now() - startRef.current;
      const pct = Math.min(100, (elapsed / 5000) * 100);
      setProgress(pct);
      if (elapsed >= 5000) next();
    }, 50);
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, posts]);

  const next = () => {
    if (!posts) return;
    if (idx < posts.length - 1) setIdx(idx + 1);
    else { onClose?.(); nav(`/app/model/${modelId}`); }
  };
  const prev = () => { if (idx > 0) setIdx(idx - 1); };

  if (!posts) return null;
  if (posts.length === 0) {
    // No recent moments — just bounce straight into the profile
    setTimeout(() => { onClose?.(); nav(`/app/model/${modelId}`); }, 0);
    return null;
  }

  const p = posts[idx];

  return (
    <AnimatePresence>
      <motion.div
        data-testid="story-viewer"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] bg-black flex items-center justify-center"
        onClick={(e) => {
          // Left third = prev, right two-thirds = next. Ignore clicks on controls.
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          if (x < rect.width * 0.35) prev(); else next();
        }}
      >
        {/* Segmented progress bars — one per post */}
        <div className="absolute top-0 left-0 right-0 z-20 flex gap-1 p-2 pointer-events-none">
          {posts.map((_, i) => (
            <div key={i} className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden">
              <div
                className="h-full bg-white transition-[width]"
                style={{ width: i < idx ? "100%" : i === idx ? `${progress}%` : "0%" }}
              />
            </div>
          ))}
        </div>

        {/* Header — avatar + name + close */}
        <div className="absolute top-6 left-3 right-3 z-20 flex items-center gap-2 pointer-events-none">
          <img
            src={modelPhoto || "https://api.dicebear.com/7.x/avataaars/svg?seed=" + modelId}
            alt=""
            className="w-9 h-9 rounded-full object-cover ring-2 ring-white/60"
          />
          <div className="font-black text-white text-sm drop-shadow-lg flex-1">{modelName}</div>
          <button
            data-testid="story-close"
            onClick={(e) => { e.stopPropagation(); onClose?.(); }}
            className="w-9 h-9 rounded-full bg-black/40 backdrop-blur grid place-items-center text-white pointer-events-auto"
          >
            <X size={18} weight="bold" />
          </button>
        </div>

        {/* Media */}
        <div className="relative w-full h-full max-w-[480px] max-h-full grid place-items-center">
          {p.media_type === "video" ? (
            <video
              key={p.id}
              src={p.media_url}
              autoPlay
              playsInline
              muted={false}
              onEnded={next}
              className="w-full h-full object-contain bg-black"
            />
          ) : (
            <img
              key={p.id}
              src={p.media_url}
              alt=""
              className="w-full h-full object-contain bg-black"
            />
          )}

          {/* Caption over the bottom fade */}
          {p.caption && (
            <div className="absolute bottom-24 left-4 right-4 pointer-events-none">
              <p className="text-white/95 text-sm font-medium drop-shadow-lg line-clamp-3">{p.caption}</p>
            </div>
          )}
        </div>

        {/* "See profile" CTA — pinned bottom */}
        <button
          data-testid="story-see-profile"
          onClick={(e) => { e.stopPropagation(); onClose?.(); nav(`/app/model/${modelId}`); }}
          className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 h-11 px-5 rounded-full brand-gradient text-white font-black text-xs inline-flex items-center gap-1.5 shadow-2xl"
        >
          See {modelName}'s profile <ArrowRight size={14} weight="bold" />
        </button>
      </motion.div>
    </AnimatePresence>
  );
}
