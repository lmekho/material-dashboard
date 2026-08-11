import React, { useState } from "react";
import { Translate, Check } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/lib/i18n";

const LANGS = [
  ["en", "English"], ["es", "Spanish"], ["pt", "Portuguese"], ["fr", "French"],
  ["de", "German"], ["it", "Italian"], ["ru", "Russian"], ["tr", "Turkish"],
  ["ar", "Arabic"], ["hi", "Hindi"], ["id", "Indonesian"], ["zh", "Chinese"],
  ["ja", "Japanese"], ["ko", "Korean"], ["nl", "Dutch"], ["pl", "Polish"],
];

/**
 * User-facing language picker. Writes `user.language` on the server so
 * incoming chat / bio auto-translations target the user's preferred tongue.
 * Uses `/model/me/language` when the caller is a model, `/auth/me/language`
 * otherwise. Persists selection in localStorage so the picker feels instant.
 */
export default function LanguagePicker({ isModel = false }) {
  const { user, setUser } = useAuth();
  const { setLang, t } = useT();
  const current = user?.language || localStorage.getItem("preferred_lang") || "en";
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const pick = async (code) => {
    if (busy || code === current) { setOpen(false); return; }
    setBusy(true);
    try {
      const endpoint = isModel ? "/model/me/language" : "/auth/me/language";
      await api.patch(endpoint, { language: code });
      setLang(code); // updates localStorage + broadcasts to i18n context
      setUser?.((u) => u ? { ...u, language: code } : u);
      toast.success("Language updated");
      setOpen(false);
    } catch (e) { toast.error(e?.response?.data?.detail || "Update failed"); }
    finally { setBusy(false); }
  };

  const label = LANGS.find(([c]) => c === current)?.[1] || "English";

  return (
    <div className="rounded-2xl bg-[#121217] border border-white/[0.06] overflow-hidden" data-testid="language-picker">
      <button
        data-testid="language-picker-toggle"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-3 p-4 w-full text-left hover:bg-white/5"
      >
        <Translate size={22} weight="duotone" className="text-[#00E5FF]" />
        <span className="text-white font-semibold flex-1">{t("profile.language", "Language")}</span>
        <span className="text-white/60 text-sm">{label}</span>
        <span className="text-white/40">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="grid grid-cols-2 gap-1 p-2 border-t border-white/10 max-h-72 overflow-y-auto">
          {LANGS.map(([code, name]) => (
            <button
              key={code}
              data-testid={`language-option-${code}`}
              disabled={busy}
              onClick={() => pick(code)}
              className={`text-left p-2 rounded-lg text-sm inline-flex items-center gap-2 ${current === code ? "bg-[#FF2A9D]/15 text-white border border-[#FF2A9D]/40" : "hover:bg-white/5 text-white/80"}`}
            >
              {current === code && <Check size={12} weight="bold" className="text-[#00E676]" />}
              <span className={current === code ? "font-black" : "font-medium"}>{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
