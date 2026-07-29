import React, { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Trash, Plus, Users, VideoCamera, Coins, SignOut } from "@phosphor-icons/react";

export default function AdminPanel() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [stats, setStats] = useState(null);
  const [models, setModels] = useState([]);
  const [users, setUsers] = useState([]);
  const [tab, setTab] = useState("models");
  const [form, setForm] = useState({ name: "", country: "", country_code: "us", bio: "", photo_url: "", private_price_per_min: 240, languages: "English" });

  useEffect(() => {
    if (!user || user.role !== "admin") { nav("/login"); return; }
    api.get("/admin/stats").then((r) => setStats(r.data));
    api.get("/models").then((r) => setModels(r.data));
    api.get("/admin/users").then((r) => setUsers(r.data));
  }, [user, nav]);

  const createModel = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        ...form,
        languages: form.languages.split(",").map((s) => s.trim()).filter(Boolean),
        gallery: [form.photo_url],
      };
      await api.post("/admin/models", payload);
      const { data } = await api.get("/models"); setModels(data);
      toast.success("Model added");
      setForm({ name: "", country: "", country_code: "us", bio: "", photo_url: "", private_price_per_min: 240, languages: "English" });
    } catch (e) { toast.error("Failed to add model"); }
  };

  const deleteModel = async (id) => {
    if (!window.confirm("Delete this model?")) return;
    await api.delete(`/admin/models/${id}`);
    setModels((m) => m.filter((x) => x.id !== id));
    toast.success("Deleted");
  };

  return (
    <div className="min-h-screen bg-[#050507] text-white">
      <header className="glass px-6 py-4 flex items-center justify-between sticky top-0 z-10">
        <div>
          <h1 className="font-display text-2xl font-black">GoMeet Admin</h1>
          <p className="text-white/50 text-xs">{user?.email}</p>
        </div>
        <Button data-testid="admin-logout" onClick={() => { logout(); nav("/login"); }} className="bg-white/10 border border-white/20 hover:bg-white/20">
          <SignOut size={18} className="mr-2" /> Logout
        </Button>
      </header>

      <div className="max-w-5xl mx-auto p-6">
        {/* Stats bento */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {stats && (
            <>
              <StatCard icon={Users} label="Users" value={stats.users} tid="stat-users" />
              <StatCard icon={VideoCamera} label="Models" value={stats.models} tid="stat-models" />
              <StatCard icon={VideoCamera} label="Calls" value={stats.calls} tid="stat-calls" />
              <StatCard icon={Coins} label="Coins Billed" value={stats.coins_billed_total} tid="stat-coins" />
            </>
          )}
        </div>

        {/* Tabs */}
        <div className="flex gap-2 mb-4">
          {["models", "users"].map((t) => (
            <button
              key={t}
              data-testid={`admin-tab-${t}`}
              onClick={() => setTab(t)}
              className={`px-4 h-10 rounded-full font-bold text-sm ${tab === t ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"}`}
            >{t}</button>
          ))}
        </div>

        {tab === "models" && (
          <>
            <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-5 mb-6">
              <h3 className="font-display font-bold text-lg mb-3 flex items-center gap-2"><Plus size={20} /> Add Model</h3>
              <form onSubmit={createModel} className="grid grid-cols-2 gap-3">
                <Input data-testid="model-name" required placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Country" value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Country code (us, tr, br…)" value={form.country_code} onChange={(e) => setForm({ ...form, country_code: e.target.value.toLowerCase() })} className="bg-black/40 border-white/10" />
                <Input required placeholder="Photo URL" value={form.photo_url} onChange={(e) => setForm({ ...form, photo_url: e.target.value })} className="bg-black/40 border-white/10" />
                <Input placeholder="Languages (comma sep)" value={form.languages} onChange={(e) => setForm({ ...form, languages: e.target.value })} className="bg-black/40 border-white/10" />
                <Input type="number" placeholder="Private price/min" value={form.private_price_per_min} onChange={(e) => setForm({ ...form, private_price_per_min: parseInt(e.target.value) || 240 })} className="bg-black/40 border-white/10" />
                <Textarea placeholder="Bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} className="col-span-2 bg-black/40 border-white/10" />
                <Button data-testid="model-submit" type="submit" className="col-span-2 h-11 rounded-full brand-gradient text-white font-bold">
                  Create Model
                </Button>
              </form>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {models.map((m) => (
                <div key={m.id} className="rounded-2xl overflow-hidden bg-[#121217] border border-white/[0.06]">
                  <img src={m.photo_url} className="w-full aspect-square object-cover" alt="" />
                  <div className="p-3">
                    <p className="font-bold">{m.name}</p>
                    <p className="text-white/50 text-xs">{m.country} · {m.total_earnings_coins || 0} 🪙</p>
                    <button
                      data-testid={`del-model-${m.id}`}
                      onClick={() => deleteModel(m.id)}
                      className="mt-2 w-full h-8 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <Trash size={14} /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === "users" && (
          <div className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-white/50 text-xs uppercase tracking-widest border-b border-white/10">
                  <th className="text-left py-2">Email</th>
                  <th className="text-left">Role</th>
                  <th className="text-right">Coins</th>
                  <th className="text-left">Provider</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-white/[0.03]">
                    <td className="py-2">{u.email}</td>
                    <td>{u.role}</td>
                    <td className="text-right font-mono font-bold text-[#F59E0B]">{u.coins ?? 0}</td>
                    <td>{u.provider || "email"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, tid }) {
  return (
    <div data-testid={tid} className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4">
      <div className="flex items-center gap-2 text-white/50 text-xs uppercase tracking-widest">
        <Icon size={16} weight="duotone" /> {label}
      </div>
      <p className="font-mono font-black text-3xl mt-1">{value}</p>
    </div>
  );
}
