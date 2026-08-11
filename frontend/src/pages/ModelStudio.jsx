import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, Trash, Play } from "@phosphor-icons/react";
import { api, API } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";

/**
 * Model-side Studio for managing her timeline (public Moments feed).
 *
 * Paid photo / video content is now composed inline from the Chat DM using
 * `<LockedMediaComposer>` — that flow felt more natural for creators than
 * a separate "Paid Posts" tab, and the tab was removed on Feb-11-2026 per
 * user request.
 */
export default function ModelStudio() {
  const nav = useNavigate();
  const { user: currentUser } = useAuth();
  const user = currentUser;
  const [posts, setPosts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [caption, setCaption] = useState("");
  const fileRef = useRef(null);

  const load = async () => {
    if (!user?.id) return;
    try {
      const { data } = await api.get(`/models/${user.id}/posts`);
      setPosts(data || []);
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
      const { data: uploaded } = await api.post("/upload/image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const media_url = `${API}/files/${uploaded.path}`;
      const media_type = isVideo ? "video" : "image";
      await api.post("/model/posts", { media_url, media_type, caption });
      toast.success("Post published!");
      setCaption("");
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Failed to publish");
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
        <h1 className="font-black text-lg flex-1">My Timeline</h1>
      </header>

      <div className="px-4 pt-4">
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
          onClick={() => fileRef.current?.click()}
          className="flex-1 h-11 rounded-full brand-gradient text-white font-black text-sm inline-flex items-center justify-center gap-1 disabled:opacity-50"
        >
          <Camera size={14} weight="fill" /> Add Photo / Video
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          className="hidden"
          onChange={(e) => uploadAndCreate(e.target.files?.[0])}
        />
      </div>

      <div className="px-4 pt-4 grid grid-cols-3 gap-0.5">
        {posts.map((p) => (
          <div key={p.id} className="relative aspect-square bg-black">
            {p.media_type === "video" ? (
              <>
                <video src={p.media_url || ""} className="w-full h-full object-cover" muted preload="metadata" />
                <Play size={22} weight="fill" className="absolute inset-0 m-auto text-white drop-shadow" />
              </>
            ) : (
              <img src={p.media_url || ""} alt="" className="w-full h-full object-cover" loading="lazy" />
            )}
            <button
              onClick={() => removePost(p.id)}
              className="absolute top-1 right-1 w-6 h-6 rounded-full bg-black/70 text-red-400 grid place-items-center"
              data-testid={`studio-delete-${p.id}`}
            ><Trash size={12} weight="fill" /></button>
          </div>
        ))}
        {posts.length === 0 && (
          <p className="col-span-3 text-white/50 text-sm text-center py-8">Nothing here yet. Add your first photo or video above ↑</p>
        )}
      </div>
    </div>
  );
}
