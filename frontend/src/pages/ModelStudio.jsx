import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, VideoCamera, Trash, Plus, Play, Lock, Coin } from "@phosphor-icons/react";
import { api, API } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";

/**
 * Model-side page to manage her Timeline posts + Locked Media library.
 *
 * Two tabs:
 *   1. Posts — pics/videos on her public profile feed (free to view)
 *   2. Locked — paid pic/video library. She can broadcast a locked post to
 *      the paid-feed OR send one as a DM (from the Chat page directly).
 */
export default function ModelStudio() {
  const nav = useNavigate();
  const { user: currentUser } = useAuth();
  const user = currentUser;
  const [tab, setTab] = useState("posts");
  const [posts, setPosts] = useState([]);
  const [locked, setLocked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [priceCoins, setPriceCoins] = useState(500);
  const [caption, setCaption] = useState("");
  const fileRef = useRef(null);
  const [pendingKind, setPendingKind] = useState("post"); // "post" | "locked"

  const load = async () => {
    if (!user?.id) return;
    try {
      const [{ data: p }, { data: l }] = await Promise.all([
        api.get(`/models/${user.id}/posts`),
        api.get(`/models/${user.id}/paid_feed`).catch(() => ({ data: [] })),
      ]);
      setPosts(p || []);
      setLocked(l || []);
    } catch {}
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const uploadAndCreate = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const isVideo = (file.type || "").startsWith("video/");
      // Upload via `api` so the axios interceptor attaches the correct
      // model bearer token from localStorage.
      const { data: uploaded } = await api.post("/upload/image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const media_url = `${API}/files/${uploaded.path}`;
      const media_type = isVideo ? "video" : "image";
      if (pendingKind === "post") {
        await api.post("/model/posts", { media_url, media_type, caption });
        toast.success("Post published!");
      } else {
        await api.post("/model/locked_media", {
          media_url, media_type, caption,
          price_coins: Math.max(10, parseInt(priceCoins, 10) || 500),
          target: "broadcast",
        });
        toast.success("Paid post published!");
      }
      setCaption("");
      await load();
    } catch (e) {
      toast.error(e?.message || "Failed to publish");
    } finally { setBusy(false); }
  };

  const removePost = async (id) => {
    if (!window.confirm("Delete this post?")) return;
    try { await api.delete(`/model/posts/${id}`); await load(); toast.success("Deleted"); }
    catch { toast.error("Delete failed"); }
  };

  return (
    <div className="min-h-screen bg-[#0b0b12] text-white pb-24">
      <header className="sticky top-0 z-30 backdrop-blur-md bg-black/40 border-b border-white/10 px-4 py-3 flex items-center gap-3">
        <button data-testid="studio-back" onClick={() => nav(-1)} className="w-9 h-9 rounded-full bg-white/5 grid place-items-center">
          <ArrowLeft size={16} weight="bold" />
        </button>
        <h1 className="font-black text-lg flex-1">My Studio</h1>
      </header>

      <div className="px-4 pt-4 flex gap-2">
        {[
          ["posts", "Timeline"],
          ["locked", "Paid Posts"],
        ].map(([k, label]) => (
          <button
            key={k}
            data-testid={`studio-tab-${k}`}
            onClick={() => setTab(k)}
            className={`flex-1 h-10 rounded-full text-xs font-black ${tab === k ? "brand-gradient text-white" : "bg-white/5 text-white/60"}`}
          >{label}</button>
        ))}
      </div>

      {tab === "locked" && (
        <div className="px-4 pt-4 space-y-2">
          <div className="flex items-center gap-2 rounded-xl bg-black/40 border border-white/10 p-2">
            <Coin size={16} weight="fill" className="text-[#F59E0B]" />
            <input
              data-testid="studio-price-input"
              type="number" min={10} max={100000}
              value={priceCoins}
              onChange={(e) => setPriceCoins(e.target.value)}
              className="flex-1 bg-transparent text-white text-sm outline-none"
              placeholder="Unlock price (coins)"
            />
            <span className="text-white/40 text-xs">coins</span>
          </div>
          <p className="text-white/50 text-[11px]">Users pay this price to unlock. You earn 50%.</p>
        </div>
      )}

      <div className="px-4 pt-3">
        <input
          data-testid="studio-caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Caption (optional)"
          maxLength={400}
          className="w-full h-10 bg-black/40 border border-white/10 rounded-xl px-3 text-white text-sm outline-none focus:border-[#FF2A9D]/60"
        />
      </div>

      <div className="px-4 pt-3 flex gap-2">
        <button
          data-testid="studio-add-image"
          disabled={busy}
          onClick={() => { setPendingKind(tab === "locked" ? "locked" : "post"); fileRef.current?.click(); }}
          className="flex-1 h-11 rounded-full brand-gradient text-white font-black text-sm inline-flex items-center justify-center gap-1 disabled:opacity-50"
        >
          <Camera size={14} weight="fill" /> {tab === "locked" ? "Add Paid" : "Add"} Photo / Video
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => uploadAndCreate(e.target.files?.[0])}
        />
      </div>

      {/* Grid of existing posts */}
      <div className="px-4 pt-4 grid grid-cols-3 gap-0.5">
        {(tab === "posts" ? posts : locked).map((p) => (
          <div key={p.id} className="relative aspect-square bg-black">
            {p.media_type === "video" ? (
              <>
                <video src={p.media_url || ""} className="w-full h-full object-cover" muted preload="metadata" />
                <Play size={22} weight="fill" className="absolute inset-0 m-auto text-white drop-shadow" />
              </>
            ) : (
              <img src={p.media_url || ""} alt="" className="w-full h-full object-cover" loading="lazy" />
            )}
            {tab === "locked" && (
              <div className="absolute top-1 left-1 inline-flex items-center gap-1 text-[10px] font-black text-white bg-black/70 rounded-full px-1.5 py-0.5">
                <Lock size={10} weight="fill" /> {p.price_coins}🪙
              </div>
            )}
            {tab === "posts" && (
              <button
                onClick={() => removePost(p.id)}
                className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/70 text-red-400 grid place-items-center"
                data-testid={`studio-delete-${p.id}`}
              ><Trash size={12} weight="fill" /></button>
            )}
          </div>
        ))}
        {(tab === "posts" ? posts : locked).length === 0 && (
          <p className="col-span-3 text-white/50 text-sm text-center py-8">Nothing here yet. Add your first {tab === "locked" ? "paid" : ""} photo or video above ↑</p>
        )}
      </div>
    </div>
  );
}
