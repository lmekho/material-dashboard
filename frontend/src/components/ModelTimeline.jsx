import React, { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Heart, ChatCircle, Play, DotsThreeVertical, Trash, Flag } from "@phosphor-icons/react";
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
export default function ModelTimeline({ modelId, modelName = "Model", modelPhoto, badge, ownerMode = false }) {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openPost, setOpenPost] = useState(null);

  useEffect(() => {
    setLoading(true);
    api.get(`/models/${modelId}/posts`).then((r) => setPosts(r.data || [])).catch(() => setPosts([])).finally(() => setLoading(false));
  }, [modelId]);

  const removePost = async (id) => {
    if (!window.confirm("Delete this post?")) return;
    try {
      await api.delete(`/model/posts/${id}`);
      setPosts((ps) => ps.filter((p) => p.id !== id));
      toast.success("Post deleted");
    } catch { toast.error("Delete failed"); }
  };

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
      <div className="flex items-center gap-5 mb-3 px-1 border-b border-white/[0.06]">
        <span className="pb-2 border-b-2 border-[#FF2A9D] text-white font-black text-sm">Moments</span>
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
              ownerMode={ownerMode}
              onDelete={() => removePost(p.id)}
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

export function PostCard({ post, modelName, modelPhoto, badge, onLike, onOpen, ownerMode = false, onDelete }) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const reportPost = async () => {
    setMenuOpen(false);
    const reason = window.prompt("Why are you reporting this post? (min 3 chars)");
    if (!reason || reason.trim().length < 3) return;
    try {
      await api.post(`/model/posts/${post.id}/report`, { reason: reason.trim() });
      toast.success("Thanks — an admin will review shortly");
    } catch (e) { toast.error(e?.response?.data?.detail || "Report failed"); }
  };
  const isVideo = post.media_type === "video";
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState(null);
  const [ct, setCt] = useState("");
  const [reactions, setReactions] = useState({});
  const [myReaction, setMyReaction] = useState(null);

  useEffect(() => {
    api.get(`/model/posts/${post.id}/reactions`).then((r) => {
      setReactions(r.data.reactions || {});
      setMyReaction(r.data.my_reaction);
    }).catch(() => {});
  }, [post.id]);

  const loadComments = async () => {
    setShowComments(true);
    if (comments === null) {
      try { const { data } = await api.get(`/model/posts/${post.id}/comments`); setComments(data); }
      catch { setComments([]); }
    }
  };

  const sendComment = async () => {
    const t = ct.trim();
    if (!t) return;
    setCt("");
    try {
      const { data } = await api.post(`/model/posts/${post.id}/comments`, { text: t });
      setComments((cs) => [...(cs || []), data]);
    } catch { toast.error("Comment failed"); }
  };

  const react = async (emoji) => {
    const was = myReaction;
    setMyReaction(was === emoji ? null : emoji);
    try {
      const { data } = await api.post(`/model/posts/${post.id}/react`, { emoji });
      setReactions(data.reactions || {});
      setMyReaction(data.my_reaction);
    } catch { setMyReaction(was); toast.error("React failed"); }
  };

  const reactionEmojis = ["🌹", "❤️", "🔥", "💋", "👑", "😍"];
  const totalReactions = Object.values(reactions).reduce((a, b) => a + b, 0);

  return (
    <article data-testid={`timeline-post-${post.id}`} className="rounded-2xl bg-[#121217] border border-white/[0.05] overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <img src={modelPhoto || `https://api.dicebear.com/7.x/avataaars/svg?seed=${modelName}`} alt="" className="w-8 h-8 rounded-full object-cover ring-1 ring-white/10" />
        <span className="font-black text-white text-sm inline-flex items-center gap-1">
          {modelName} <span aria-hidden>💜</span>
        </span>
        {badge && <span className="text-[10px] font-black text-white bg-[#FF2A9D] rounded-full px-1.5 py-0.5">{badge}</span>}
        {ownerMode ? (
          <button
            data-testid={`timeline-delete-${post.id}`}
            onClick={onDelete}
            className="ml-auto w-7 h-7 rounded-full hover:bg-red-500/10 grid place-items-center text-red-400"
            title="Delete post"
          >
            <Trash size={15} weight="bold" />
          </button>
        ) : (
          <div className="ml-auto relative">
            <button
              data-testid={`timeline-menu-${post.id}`}
              onClick={() => setMenuOpen((v) => !v)}
              className="w-7 h-7 rounded-full hover:bg-white/5 grid place-items-center text-white/40"
            ><DotsThreeVertical size={16} weight="bold" /></button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-8 z-20 bg-[#1a1a22] border border-white/10 rounded-xl overflow-hidden shadow-2xl w-44">
                  <button
                    data-testid={`timeline-report-${post.id}`}
                    onClick={reportPost}
                    className="w-full flex items-center gap-2 px-3 py-2.5 text-red-400 text-xs font-semibold hover:bg-red-500/10"
                  >
                    <Flag size={14} weight="bold" /> Report post
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {post.caption && <p className="px-3 pb-2 text-white/90 text-sm whitespace-pre-wrap">{post.caption}</p>}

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

      {/* Quick-reaction bar */}
      <div className="flex items-center gap-1 px-3 pt-2">
        {reactionEmojis.map((e) => (
          <button
            key={e}
            data-testid={`timeline-react-${post.id}-${e}`}
            onClick={() => react(e)}
            className={`text-lg leading-none px-1.5 py-1 rounded-full transition-transform active:scale-125 ${myReaction === e ? "bg-[#FF2A9D]/25 ring-1 ring-[#FF2A9D]/50" : "hover:bg-white/5"}`}
          >
            {e}{reactions[e] ? <span className="ml-1 text-[10px] font-black text-white/70">{reactions[e]}</span> : null}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-white/40">{totalReactions ? `${totalReactions} reactions` : ""}</span>
      </div>

      <div className="flex items-center gap-4 px-3 py-2 text-white/60 text-xs">
        <button data-testid={`timeline-like-${post.id}`} onClick={onLike} className="inline-flex items-center gap-1 hover:text-white">
          <Heart size={16} weight={post._liked ? "fill" : "regular"} className={post._liked ? "text-[#FF2A9D]" : ""} />
          <span>{post.likes_count || 0}</span>
        </button>
        <button data-testid={`timeline-comments-btn-${post.id}`} onClick={loadComments} className="inline-flex items-center gap-1 hover:text-white">
          <ChatCircle size={16} weight="regular" />
          <span>{post.comments_count || (comments?.length ?? 0)}</span>
        </button>
        <span className="ml-auto text-[10px] text-[#FF2A9D] font-black tracking-wide">✨ Say Hi</span>
      </div>

      {/* Inline comments thread */}
      {showComments && (
        <div className="border-t border-white/[0.05] p-3 space-y-2" data-testid={`timeline-comments-${post.id}`}>
          {(comments || []).length === 0 && <p className="text-white/40 text-xs text-center py-2">Be the first to comment.</p>}
          {(comments || []).map((c) => (
            <div key={c.id} className="flex items-start gap-2">
              <img src={c.user_avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${c.user_id}`} alt="" className="w-6 h-6 rounded-full object-cover" />
              <div className="flex-1 min-w-0 rounded-2xl bg-black/40 px-3 py-1.5">
                <p className="text-white/90 text-xs"><span className="font-black">{c.user_name}</span> {c.text}</p>
              </div>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-1">
            <input
              data-testid={`timeline-comment-input-${post.id}`}
              value={ct}
              onChange={(e) => setCt(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendComment()}
              placeholder="Say something…"
              className="flex-1 h-9 bg-black/40 border border-white/10 rounded-full px-3 text-white text-sm outline-none focus:border-[#FF2A9D]"
            />
            <button data-testid={`timeline-comment-send-${post.id}`} onClick={sendComment} className="h-9 px-3 rounded-full brand-gradient text-white text-xs font-black">Post</button>
          </div>
        </div>
      )}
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
