import React, { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { PostCard } from "@/components/ModelTimeline";

/**
 * Latest — infinite-scroll global feed of Moments from every model.
 * Uses the same `PostCard` rendered on model profiles so users can like,
 * comment, and react identically here.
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
    const io = new IntersectionObserver(
      (ents) => { if (ents[0].isIntersecting) loadMore(); },
      { rootMargin: "300px" }
    );
    io.observe(sentinelRef.current);
    return () => io.disconnect();
  }, [loadMore]);

  const onLike = async (post) => {
    setPosts((ps) =>
      ps.map((p) =>
        p.id === post.id
          ? { ...p, _liked: !p._liked, likes_count: (p.likes_count || 0) + (p._liked ? -1 : 1) }
          : p
      )
    );
    try {
      const { data } = await api.post(`/model/posts/${post.id}/like`);
      setPosts((ps) =>
        ps.map((p) =>
          p.id === post.id ? { ...p, _liked: data.liked, likes_count: data.likes_count } : p
        )
      );
    } catch { toast.error("Couldn't like"); }
  };

  return (
    <div className="pb-24 max-w-lg mx-auto" data-testid="latest-feed">
      <header className="sticky top-0 z-10 backdrop-blur bg-black/40 border-b border-white/[0.06] px-4 py-3">
        <h1 className="font-display font-black text-3xl text-white">Latest Moments</h1>
        <p className="text-white/50 text-xs">Fresh posts from every model on the platform</p>
      </header>

      <div className="pt-3 space-y-4 px-3">
        {posts.map((p, i) => (
          <motion.div
            key={p.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i * 0.03, 0.3) }}
            data-testid={`latest-post-${p.id}`}
          >
            <PostCard
              post={p}
              modelName={p.model?.name || "Model"}
              modelPhoto={p.model?.photo_url}
              onLike={() => onLike(p)}
              onOpen={() => nav(`/app/model/${p.model_id}`)}
            />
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
