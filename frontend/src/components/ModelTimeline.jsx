import React, { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Heart, ChatCircle, Play, DotsThreeVertical } from "@phosphor-icons/react";
import { toast } from "sonner";

/**
 * "Moments" timeline — a vertical scroll of full-width post cards on the
 * model's profile. Matches the reference design: model chip on top, caption
 * text, big media, then a footer with like/comment/tip counters.
 *
 * Props:
 *   modelId    — model's id
 *   modelName  — model's display name (for the chip on each card)
 *   modelPhoto — model's avatar (for the chip)
 *   badge      — small pill next to the name (e.g. "P25")
 */
export default function ModelTimeline({ modelId, modelName = "Model", modelPhoto, badge }) {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openPost, setOpenPost] = useState(null);

  useEffect(() => {
    setLoading(true);
    api.get(`/models/${modelId}/posts`).then((r) => setPosts(r.data || [])).catch(() => setPosts([])).finally(() => setLoading(false));
  }, [modelId]);

  const toggleLike = async (post) => {
    setPosts((ps) => ps.map((p) => p.id === post.id ? { ...p, _liked: !p._liked, likes_count: (p.likes_count || 0) + (p._liked ? -1 : 1) } : p));
    try {
      const { data } = await api.post(`/model/posts/${post.id}/like`);
      setPosts((ps) => ps.map((p) => p.id === post.id ? { ...p, _liked: data.liked, likes_count: data.likes_count } : p));
    } catch { toast.error("Couldn't like"); }
  };

  if (loading) return null;

  return (
    <div className="mt-6" data-testid="model-timeline">
      {/* "Moments / Honor" section header — matches reference */}
      <div className="flex items-center gap-5 mb-3 px-1 border-b border-white/[0.06]">
        <button className="pb-2 border-b-2 border-[#FF2A9D] text-white font-black text-sm">Moments</button>
        <button className="pb-2 border-b-2 border-transparent text-white/50 font-bold text-sm">Honor</button>
      </div>

      {posts.length === 0 ? (
        <p className="text-white/40 text-sm text-center py-8">No moments yet.</p>
      ) : (
        <div className="space-y-4">
          {posts.map((p) => (
            <PostCard
              key={p.id}
              post={p}
              modelName={modelName}
              modelPhoto={modelPhoto}
              badge={badge}
              onLike={() => toggleLike(p)}
              onOpen={() => setOpenPost(p)}
            />
          ))}
        </div>
      )}

      {openPost && <PostViewer post={openPost} onClose={() => setOpenPost(null)} onLike={() => toggleLike(openPost)} />}
    </div>
  );
}

function PostCard({ post, modelName, modelPhoto, badge, onLike, onOpen }) {
  const isVideo = post.media_type === "video";
  return (
    <article data-testid={`timeline-post-${post.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.05] overflow-hidden">
      {/* Header chip */}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <img src={modelPhoto || `https://api.dicebear.com/7.x/avataaars/svg?seed=${modelName}`} alt="" className="w-8 h-8 rounded-full object-cover ring-1 ring-white/10" />
        <span className="font-black text-white text-sm inline-flex items-center gap-1">
          {modelName} <span aria-hidden>💜</span>
        </span>
        {badge && (
          <span className="text-[10px] font-black text-white bg-[#FF2A9D] rounded-full px-1.5 py-0.5">{badge}</span>
        )}
        <button className="ml-auto w-7 h-7 rounded-full hover:bg-white/5 grid place-items-center text-white/40" aria-label="More">
          <DotsThreeVertical size={16} weight="bold" />
        </button>
      </div>

      {/* Caption */}
      {post.caption && (
        <p className="px-3 pb-2 text-white/90 text-sm whitespace-pre-wrap">{post.caption}</p>
      )}

      {/* Media */}
      <button onClick={onOpen} className="relative w-full bg-black block" data-testid={`timeline-media-${post.id}`}>
        {isVideo ? (
          <>
            <video src={post.media_url} className="w-full aspect-square object-cover" muted playsInline preload="metadata" />
            <div className="absolute inset-0 grid place-items-center pointer-events-none">
              <span className="w-14 h-14 rounded-full bg-black/50 backdrop-blur-md grid place-items-center">
                <Play size={26} weight="fill" className="text-white ml-1" />
              </span>
            </div>
          </>
        ) : (
          <img src={post.media_url} alt="" className="w-full aspect-square object-cover" loading="lazy" />
        )}
      </button>

      {/* Footer counters */}
      <div className="flex items-center gap-4 px-3 py-2 text-white/60 text-xs">
        <button
          data-testid={`timeline-like-${post.id}`}
          onClick={onLike}
          className="inline-flex items-center gap-1 hover:text-white"
        >
          <Heart size={16} weight={post._liked ? "fill" : "regular"} className={post._liked ? "text-[#FF2A9D]" : ""} />
          <span>{post.likes_count || 0}</span>
        </button>
        <button className="inline-flex items-center gap-1 hover:text-white">
          <ChatCircle size={16} weight="regular" />
          <span>0</span>
        </button>
        <span className="ml-auto text-[10px] text-[#FF2A9D] font-black tracking-wide">✨ Say Hi</span>
      </div>
    </article>
  );
}

function PostViewer({ post, onClose, onLike }) {
  const [liked, setLiked] = useState(!!post._liked);
  const [count, setCount] = useState(post.likes_count || 0);
  const tapRef = useRef(0);
  const doubleTap = () => {
    const now = Date.now();
    if (now - tapRef.current < 300 && !liked) { setLiked(true); setCount(c => c + 1); onLike?.(); }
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
