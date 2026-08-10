import React, { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Heart, Play } from "@phosphor-icons/react";
import { toast } from "sonner";

/**
 * Instagram-style feed of a model's timeline posts (pics + videos).
 * Viewers can tap a post to fullscreen it and like it.
 */
export default function ModelTimeline({ modelId }) {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openPost, setOpenPost] = useState(null);

  useEffect(() => {
    setLoading(true);
    api.get(`/models/${modelId}/posts`).then((r) => setPosts(r.data || [])).catch(() => setPosts([])).finally(() => setLoading(false));
  }, [modelId]);

  const toggleLike = async (post) => {
    // Optimistic UI
    setPosts((ps) => ps.map((p) => p.id === post.id ? { ...p, _liked: !p._liked, likes_count: (p.likes_count || 0) + (p._liked ? -1 : 1) } : p));
    try {
      const { data } = await api.post(`/model/posts/${post.id}/like`);
      setPosts((ps) => ps.map((p) => p.id === post.id ? { ...p, _liked: data.liked, likes_count: data.likes_count } : p));
    } catch { toast.error("Couldn't like"); }
  };

  if (loading) return null;
  if (!posts.length) return null;

  return (
    <div className="mt-6" data-testid="model-timeline">
      <h3 className="font-black text-white/90 text-sm mb-2 px-1">Posts · {posts.length}</h3>
      <div className="grid grid-cols-3 gap-0.5">
        {posts.map((p) => (
          <button
            key={p.id}
            data-testid={`timeline-post-${p.id}`}
            onClick={() => setOpenPost(p)}
            className="aspect-square bg-black relative overflow-hidden group"
          >
            {p.media_type === "video" ? (
              <>
                <video src={p.media_url} className="w-full h-full object-cover" muted playsInline preload="metadata" />
                <div className="absolute inset-0 grid place-items-center pointer-events-none">
                  <Play size={28} weight="fill" className="text-white drop-shadow-lg" />
                </div>
              </>
            ) : (
              <img src={p.media_url} alt="" className="w-full h-full object-cover" loading="lazy" />
            )}
            {p.likes_count > 0 && (
              <div className="absolute bottom-1 left-1 inline-flex items-center gap-1 text-white text-[10px] font-black bg-black/50 rounded-full px-1.5 py-0.5">
                <Heart size={10} weight="fill" className="text-[#FF2A9D]" />{p.likes_count}
              </div>
            )}
          </button>
        ))}
      </div>

      {openPost && (
        <PostViewer post={openPost} onClose={() => setOpenPost(null)} onLike={() => toggleLike(openPost)} />
      )}
    </div>
  );
}

function PostViewer({ post, onClose, onLike }) {
  const [liked, setLiked] = useState(!!post._liked);
  const [count, setCount] = useState(post.likes_count || 0);
  const tapRef = useRef(0);
  const doubleTap = () => {
    const now = Date.now();
    if (now - tapRef.current < 300) {
      if (!liked) { setLiked(true); setCount(c => c + 1); onLike?.(); }
    }
    tapRef.current = now;
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/95 grid place-items-center" onClick={onClose} data-testid="post-viewer">
      <div className="max-w-md w-full" onClick={(e) => e.stopPropagation()}>
        <div className="relative" onClick={doubleTap}>
          {post.media_type === "video" ? (
            <video src={post.media_url} controls autoPlay playsInline className="w-full max-h-[70vh] object-contain bg-black" />
          ) : (
            <img src={post.media_url} alt="" className="w-full max-h-[70vh] object-contain bg-black" />
          )}
        </div>
        {post.caption && <p className="text-white/90 text-sm p-3">{post.caption}</p>}
        <div className="flex items-center gap-3 p-3">
          <button
            data-testid="post-like"
            onClick={() => { setLiked(!liked); setCount(c => liked ? c - 1 : c + 1); onLike?.(); }}
            className="inline-flex items-center gap-1"
          >
            <Heart size={22} weight={liked ? "fill" : "regular"} className={liked ? "text-[#FF2A9D]" : "text-white"} />
            <span className="text-white font-black text-sm">{count}</span>
          </button>
          <button data-testid="post-close" onClick={onClose} className="ml-auto text-white/60 text-sm">Close</button>
        </div>
      </div>
    </div>
  );
}
