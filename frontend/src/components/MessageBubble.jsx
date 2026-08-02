import React, { useState } from "react";
import { Translate } from "@phosphor-icons/react";

const LANG_LABELS = {
  en: "English", es: "Spanish", pt: "Portuguese", fr: "French", de: "German",
  it: "Italian", ru: "Russian", tr: "Turkish", ar: "Arabic", hi: "Hindi",
  id: "Indonesian", zh: "Chinese", ja: "Japanese", ko: "Korean", nl: "Dutch",
  pl: "Polish", uk: "Ukrainian", vi: "Vietnamese", th: "Thai", fa: "Persian",
  he: "Hebrew", sv: "Swedish", no: "Norwegian", da: "Danish", fi: "Finnish",
  ro: "Romanian", el: "Greek", cs: "Czech", hu: "Hungarian", bg: "Bulgarian",
};

/**
 * A chat text bubble that shows the translated version by default and lets the reader
 * tap the little globe to reveal the original text. If a message wasn't translated
 * (same-language or LLM off), we render the raw text — no extra UI.
 *
 * `perspective` = "user" | "model" — controls whose language we're reading in.
 * For sender's own messages we always show the original — they wrote it.
 */
export default function MessageBubble({ m, isMine, perspective = "user" }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const hasTranslation = !!m.translated_text && m.translated_text !== m.text;
  // If it's my own message, always show my original text (I don't need to read my own translation)
  const showTranslated = hasTranslation && !isMine && !showOriginal;
  const display = showTranslated ? m.translated_text : m.text;
  const langLabel = LANG_LABELS[showTranslated ? m.source_lang : m.target_lang] || (m.source_lang || m.target_lang || "");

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
