import React, { useState } from "react";
import { Translate, VideoCamera, PhoneDisconnect } from "@phosphor-icons/react";

const LANG_LABELS = {
  en: "English", es: "Spanish", pt: "Portuguese", fr: "French", de: "German",
  it: "Italian", ru: "Russian", tr: "Turkish", ar: "Arabic", hi: "Hindi",
  id: "Indonesian", zh: "Chinese", ja: "Japanese", ko: "Korean", nl: "Dutch",
  pl: "Polish", uk: "Ukrainian", vi: "Vietnamese", th: "Thai", fa: "Persian",
  he: "Hebrew", sv: "Swedish", no: "Norwegian", da: "Danish", fi: "Finnish",
  ro: "Romanian", el: "Greek", cs: "Czech", hu: "Hungarian", bg: "Bulgarian",
};

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

/**
 * A chat text bubble that shows the translated version by default and lets the reader
 * tap the little globe to reveal the original text. Also renders a "call chip" if
 * the message is a system-generated call summary (m.is_call === true).
 */
export default function MessageBubble({ m, isMine }) {
  const [showOriginal, setShowOriginal] = useState(false);

  // Call summary chip
  if (m.is_call || m.sender === "system") {
    const declined = m.call_status === "declined";
    const dur = fmtDuration(m.duration_seconds);
    return (
      <div className="w-full flex justify-center my-1" data-testid={`call-chip-${m.id}`}>
        <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-semibold ${
          declined
            ? "bg-red-500/15 border border-red-500/30 text-red-300"
            : "bg-[#7C3AED]/20 border border-[#7C3AED]/40 text-[#B794F4]"
        }`}>
          {declined ? <PhoneDisconnect size={12} weight="fill" /> : <VideoCamera size={12} weight="fill" />}
          <span>{declined ? "Video call declined" : `Video call · ${dur}`}</span>
          {m.coins_billed > 0 && !declined && (
            <span className="text-white/60">· {m.coins_billed} 🪙</span>
          )}
        </div>
      </div>
    );
  }

  const hasTranslation = !!m.translated_text && m.translated_text !== m.text;
  const showTranslated = hasTranslation && !isMine && !showOriginal;
  const display = showTranslated ? m.translated_text : m.text;
  const langLabel = LANG_LABELS[showTranslated ? m.source_lang : m.target_lang] || (m.source_lang || m.target_lang || "");

  // Image message (photo the user or model sent through the DM composer).
  if (m.image_url && !m.text) {
    return (
      <div
        data-testid={`msg-image-${m.id}`}
        className={`max-w-[70%] rounded-2xl overflow-hidden shadow-lg ${isMine ? "rounded-tr-sm" : "rounded-tl-sm"}`}
      >
        <img src={m.image_url} alt="attachment" className="w-full max-h-[320px] object-cover bg-black" />
      </div>
    );
  }

  return (
    <div
      data-testid={`msg-bubble-${m.id}`}
      className={`max-w-[78%] px-4 py-2.5 rounded-2xl relative ${
        isMine
          ? "bg-gradient-to-br from-[#FF2A9D] to-[#7C3AED] text-white rounded-tr-sm"
          : "bg-[#1a1a22] border border-white/[0.06] text-white rounded-tl-sm"
      }`}
    >
      <span className="whitespace-pre-wrap break-words">{display}</span>
      {hasTranslation && !isMine && (
        <button
          data-testid={`translate-toggle-${m.id}`}
          onClick={() => setShowOriginal((s) => !s)}
          className={`mt-1 flex items-center gap-1 text-[10px] font-semibold ${
            isMine ? "text-white/70" : "text-white/50"
          } hover:text-white transition-colors`}
          title={showOriginal ? "Show translation" : `See original (${langLabel})`}
        >
          <Translate size={11} weight="bold" />
          {showOriginal
            ? "Show translation"
            : `Translated from ${langLabel} · Tap for original`}
        </button>
      )}
    </div>
  );
}
