import React, { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Heart, ChatCircle, Play } from "@phosphor-icons/react";
import { motion } from "framer-motion";
import { api } from "@/lib/api";

/**
 * Latest — an infinite-scroll global feed of Moments from every model.
 * Fan-side "explore" page that replaced the First Impressions match
 * feature on the bottom nav. Kept intentionally lightweight: one card
 * per post, tapping the model header jumps into her profile.
 */
export default function LatestFeed() {
  const nav = useNavigate();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const sentinelRef = useRef(null);
  const skipRef = useRef(0);

  const loadMore = useCallback(async () => {
    if (loading || done) return;
    setLoading(true);
    try {
      const { data } = await api.get(`/timeline/latest?limit=15&skip=${skipRef.current}`);
      if (!data || data.length === 0) { setDone(true); return; }
      skipRef.current += data.length;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const fresh = data.filter((p) => p && p.id && !seen.has(p.id));
        return [...prev, ...fresh];
      });
    } catch {}
    finally { setLoading(false); }
  }, [loading, done]);

  useEffect(() => { loadMore(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sentinelRef.current) return;
    const io = new IntersectionObserver((ents) => { if (ents[0].isIntersecting) loadMore(); }, { rootMargin: "300px" });
    io.observe(sentinelRef.current);
    return () => io.disconnect();
  }, [loadMore]);

  return (
    <div className="pb-24 max-w-lg mx-auto" data-testid="latest-feed">
      <header className="sticky top-0 z-10 backdrop-blur bg-black/40 border-b border-white/[0.06] px-4 py-3">
        <h1 className="font-display font-black text-3xl text-white">Latest Moments</h1>
        <p className="text-white/50 text-xs">Fresh posts from every model on the platform</p>
      </header>

      <div className="pt-3 space-y-6 px-3">
        {posts.map((p, i) => (
          <motion.div
            key={p.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i * 0.03, 0.3) }}
            data-testid={`latest-post-${p.id}`}
            className="rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden shadow-lg"
          >
            <button
              onClick={() => nav(`/app/model/${p.model_id}`)}
              className="w-full flex items-center gap-3 p-3 text-left hover:bg-white/[0.03]"
            >
              <img
                src={p.model?.photo_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${p.model_id}`}
                alt=""
                className="w-10 h-10 rounded-full ring-2 ring-[#FF2A9D]/50 object-cover"
              />
              <div className="flex-1 min-w-0">
                <div className="text-white font-black text-sm truncate">{p.model?.name || "Model"}</div>
                <div className="text-white/40 text-[10px] uppercase tracking-widest font-bold">
                  {new Date(p.created_at).toLocaleString()}
                </div>
              </div>
            </button>

            {p.media_type === "video" ? (
              <div className="relative bg-black">
                <video src={p.media_url} className="w-full max-h-[560px] object-cover" controls preload="metadata" />
                <Play size={22} weight="fill" className="absolute top-2 right-2 text-white/80 pointer-events-none" />
              </div>
            ) : (
              <img src={p.media_url} alt="" className="w-full max-h-[560px] object-cover bg-black" loading="lazy" />
            )}

            {p.caption && <p className="text-white/90 text-sm px-3 py-2">{p.caption}</p>}
            <div className="px-3 pb-3 flex items-center gap-4 text-white/70 text-xs">
              <span className="inline-flex items-center gap-1"><Heart size={14} weight="fill" className="text-[#FF2A9D]" /> {p.likes_count || 0}</span>
              <span className="inline-flex items-center gap-1"><ChatCircle size={14} weight="fill" /> {p.comment_count || 0}</span>
            </div>
          </motion.div>
        ))}

        <div ref={sentinelRef} className="h-8" />
        {loading && <p className="text-white/40 text-center text-sm py-4">Loading…</p>}
        {done && posts.length === 0 && (
          <p className="text-white/40 text-center text-sm py-8">Nothing posted yet — come back soon!</p>
        )}
      </div>
    </div>
  );
}
