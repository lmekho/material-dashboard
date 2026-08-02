import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Flag } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";

const REASONS = [
  "Harassment or abuse",
  "Inappropriate content",
  "Underage / fake account",
  "Scam or fraud",
  "Spam or unwanted contact",
  "Other",
];

export default function ReportDialog({ open, onClose, targetKind, targetId, targetName }) {
  const [reason, setReason] = useState(REASONS[0]);
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!reason) return;
    setSubmitting(true);
    try {
      await api.post("/reports", {
        target_kind: targetKind,
        target_id: targetId,
        reason,
        details,
      });
      toast.success("Report submitted — our team will review it shortly");
      setDetails("");
      setReason(REASONS[0]);
      onClose?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed to submit report");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[99] bg-black/70 backdrop-blur-sm"
          />
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pointer-events-none">
          <motion.div
            data-testid="report-dialog"
            initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
            className="pointer-events-auto w-full max-w-[420px] max-h-[90vh] overflow-y-auto rounded-3xl bg-[#121217] border border-white/10 shadow-2xl p-5"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-lg font-black text-white flex items-center gap-2">
                <Flag size={20} weight="fill" className="text-[#F59E0B]" />
                Report {targetName}
              </h3>
              <button data-testid="report-close" onClick={onClose} className="w-8 h-8 grid place-items-center rounded-full bg-white/10">
                <X size={16} className="text-white" />
              </button>
            </div>
            <p className="text-white/60 text-xs mb-4">
              Reports are private. Our safety team reviews every one and may disable accounts that break our rules.
            </p>
            <label className="text-white/50 text-[11px] uppercase tracking-widest font-bold">Reason</label>
            <div className="mt-2 space-y-1.5">
              {REASONS.map((r) => (
                <button
                  key={r}
                  data-testid={`report-reason-${r.replace(/\s+/g, "-").toLowerCase()}`}
                  onClick={() => setReason(r)}
                  className={`w-full text-left h-10 px-3 rounded-xl text-sm border transition-colors ${
                    reason === r
                      ? "bg-[#FF2A9D]/20 border-[#FF2A9D]/60 text-white"
                      : "bg-white/[0.02] border-white/10 text-white/80 hover:border-white/30"
                  }`}
                >{r}</button>
              ))}
            </div>
            <label className="text-white/50 text-[11px] uppercase tracking-widest font-bold mt-4 block">Details (optional)</label>
            <textarea
              data-testid="report-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              placeholder="Anything else that helps us review this…"
              className="w-full mt-2 rounded-xl bg-black/40 border border-white/10 text-white text-sm p-3 outline-none focus:border-[#FF2A9D]"
            />
            <button
              data-testid="report-submit"
              onClick={submit}
              disabled={submitting}
              className="w-full mt-4 h-12 rounded-full brand-gradient text-white font-bold disabled:opacity-40"
            >
              {submitting ? "Sending…" : "Submit report"}
            </button>
          </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
