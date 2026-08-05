import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, API } from "@/lib/api";
import { motion } from "framer-motion";
import { ArrowLeft, PaperPlaneRight, Plus, Ticket, CheckCircle, Clock, ChatCircleDots, X } from "@phosphor-icons/react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";

const CATEGORIES = [
  { id: "general", label: "General" },
  { id: "billing", label: "Billing" },
  { id: "technical", label: "Technical" },
  { id: "model_report", label: "Report a model" },
  { id: "abuse", label: "Abuse" },
];

const MODEL_CATEGORIES = [
  { id: "general", label: "General" },
  { id: "payout", label: "Payout" },
  { id: "technical", label: "Technical" },
  { id: "kyc", label: "KYC / verification" },
  { id: "user_report", label: "Report a user" },
];

export default function Support() {
  const nav = useNavigate();
  const { user } = useAuth();
  const isModel = user?.role === "model";
  const base = isModel ? "/model/tickets" : "/tickets";
  const cats = isModel ? MODEL_CATEGORIES : CATEGORIES;
  const [tickets, setTickets] = useState([]);
  const [active, setActive] = useState(null);
  const [newSubject, setNewSubject] = useState("");
  const [newBody, setNewBody] = useState("");
  const [newCategory, setNewCategory] = useState("general");
  const [creating, setCreating] = useState(false);
  const [reply, setReply] = useState("");

  const load = async () => {
    const { data } = await api.get(base);
    setTickets(data);
    if (active) {
      const fresh = data.find((t) => t.id === active.id);
      if (fresh) setActive(fresh);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);

  const createTicket = async () => {
    if (!newSubject.trim() || !newBody.trim()) {
      toast.error("Fill in both subject and message");
      return;
    }
    setCreating(false);
    const { data } = await api.post(base, {
      subject: newSubject, body: newBody, category: newCategory,
    });
    toast.success("Ticket created");
    setNewSubject(""); setNewBody(""); setNewCategory("general");
    await load();
    setActive(data);
  };

  const send = async () => {
    if (!reply.trim() || !active) return;
    await api.post(`${base}/${active.id}/reply`, { message: reply });
    setReply("");
    await load();
  };

  if (active) {
    return (
      <div className="fixed inset-0 max-w-[480px] mx-auto flex flex-col bg-[#050507]">
        <header className="glass px-4 py-3 flex items-center gap-3 z-10">
          <button data-testid="ticket-back" onClick={() => setActive(null)} className="w-9 h-9 grid place-items-center rounded-full hover:bg-white/10">
            <ArrowLeft size={20} className="text-white" />
          </button>
          <div className="flex-1 min-w-0">
            <p className="font-display font-bold text-white truncate">{active.subject}</p>
            <p className="text-[10px] text-white/60 flex items-center gap-1">
              <span className={`w-1.5 h-1.5 rounded-full ${
                active.status === "open" ? "bg-[#F59E0B]"
                : active.status === "pending_user" ? "bg-[#7C3AED]"
                : active.status === "resolved" ? "bg-[#00E676]" : "bg-white/40"
              }`} />
              {active.status.replace("_", " ")} · {active.category}
            </p>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
          {active.messages.map((m) => (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              className={`flex ${m.sender === "user" ? "justify-end" : "justify-start"}`}
            >
              <div className={`max-w-[75%] px-4 py-2.5 rounded-2xl ${
                m.sender === "user"
                  ? "bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED] text-white rounded-tr-sm"
                  : "bg-[#1a1a22] border border-white/[0.06] text-white rounded-tl-sm"
              }`}>
                {m.sender === "admin" && (
                  <p className="text-[10px] font-bold text-[#F59E0B] mb-1 uppercase tracking-widest">Support</p>
                )}
                <p className="text-sm whitespace-pre-wrap">{m.text}</p>
                <p className="text-[10px] mt-1 opacity-60">{new Date(m.created_at).toLocaleString()}</p>
              </div>
            </motion.div>
          ))}
        </div>
        {active.status !== "closed" && active.status !== "resolved" && (
          <div className="glass px-3 py-3 flex items-center gap-2">
            <input
              data-testid="ticket-reply-input"
              value={reply} onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && send()}
              placeholder="Type a reply…"
              className="flex-1 h-11 bg-[#1a1a22] border border-white/10 rounded-full px-4 text-white outline-none focus:border-[#FF2A9D]"
            />
            <button data-testid="ticket-reply-send" onClick={send} className="w-11 h-11 rounded-full brand-gradient grid place-items-center">
              <PaperPlaneRight size={18} weight="fill" className="text-white" />
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pb-24 px-4 pt-4">
      <div className="flex items-center justify-between mb-4">
        <h1 className="font-display text-3xl font-black text-white">Support</h1>
        <button
          data-testid="btn-new-ticket"
          onClick={() => setCreating((v) => !v)}
          className="h-10 px-4 rounded-full brand-gradient text-white font-bold text-sm flex items-center gap-1 shadow-lg"
        >
          {creating ? <><X size={14} weight="bold" /> Cancel</> : <><Plus size={14} weight="bold" /> New ticket</>}
        </button>
      </div>

      {creating && (
        <motion.div
          initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl bg-[#121217] border border-white/[0.06] p-4 mb-4 space-y-3"
        >
          <div>
            <label className="text-white/50 text-[11px] uppercase tracking-widest font-bold">Category</label>
            <div className="flex gap-2 flex-wrap mt-1">
              {cats.map((c) => (
                <button
                  key={c.id}
                  data-testid={`cat-${c.id}`}
                  onClick={() => setNewCategory(c.id)}
                  className={`h-8 px-3 rounded-full text-xs font-bold ${
                    newCategory === c.id ? "bg-white text-black" : "bg-white/5 border border-white/10 text-white/70"
                  }`}
                >{c.label}</button>
              ))}
            </div>
          </div>
          <Input
            data-testid="ticket-subject"
            placeholder="Short subject"
            value={newSubject} onChange={(e) => setNewSubject(e.target.value)}
            className="h-11 bg-black/40 border-white/10 text-white"
          />
          <Textarea
            data-testid="ticket-body"
            placeholder="Describe your issue…" rows={4}
            value={newBody} onChange={(e) => setNewBody(e.target.value)}
            className="bg-black/40 border-white/10 text-white"
          />
          <Button
            data-testid="ticket-submit"
            onClick={createTicket}
            className="w-full h-11 rounded-full brand-gradient text-white font-bold shadow-lg"
          >Submit ticket</Button>
        </motion.div>
      )}

      {tickets.length === 0 && !creating && (
        <div className="text-center py-14">
          <Ticket size={48} weight="duotone" className="mx-auto text-white/20" />
          <p className="text-white/50 mt-3">No tickets yet</p>
          <p className="text-white/40 text-sm mt-1">Have a problem? Open a ticket and our team will help within 24 hours.</p>
        </div>
      )}

      <div className="space-y-2">
        {tickets.map((t) => (
          <motion.button
            key={t.id}
            initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
            onClick={() => setActive(t)}
            data-testid={`ticket-${t.id}`}
            className="w-full text-left rounded-2xl bg-[#121217] border border-white/[0.06] p-4 hover:border-white/20 transition-colors"
          >
            <div className="flex items-start justify-between">
              <div className="flex-1 min-w-0">
                <p className="font-bold text-white truncate">{t.subject}</p>
                <p className="text-white/50 text-xs mt-0.5">
                  {t.category} · {t.messages.length} message{t.messages.length !== 1 ? "s" : ""}
                </p>
              </div>
              <StatusBadge status={t.status} />
            </div>
            <p className="text-white/60 text-xs mt-2 line-clamp-2">
              {t.messages[t.messages.length - 1]?.text}
            </p>
            <p className="text-white/30 text-[10px] mt-2">{new Date(t.updated_at).toLocaleString()}</p>
          </motion.button>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status }) {
  const map = {
    open: { label: "Open", color: "bg-[#F59E0B]/20 text-[#F59E0B]", icon: Clock },
    pending_user: { label: "Reply needed", color: "bg-[#7C3AED]/20 text-[#B794F4]", icon: ChatCircleDots },
    resolved: { label: "Resolved", color: "bg-[#00E676]/20 text-[#00E676]", icon: CheckCircle },
    closed: { label: "Closed", color: "bg-white/10 text-white/50", icon: CheckCircle },
  };
  const { label, color, icon: Icon } = map[status] || map.open;
  return (
    <span className={`shrink-0 text-[10px] font-bold px-2 py-1 rounded-full flex items-center gap-1 ${color}`}>
      <Icon size={10} weight="fill" /> {label}
    </span>
  );
}
