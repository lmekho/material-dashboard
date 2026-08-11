import React, { useState } from "react";
import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { VideoCamera, Broadcast } from "@phosphor-icons/react";
import StoryViewer from "@/components/StoryViewer";

const flag = (code) => `https://flagcdn.com/w40/${code}.png`;

export default function ModelCard({ model, idx = 0 }) {
  const nav = useNavigate();
  const [storyOpen, setStoryOpen] = useState(false);
  const hasStory = !!model.has_recent_post;

  const onOpen = () => {
    if (hasStory) setStoryOpen(true);       // Tap ringed avatar → story viewer
    else nav(`/app/model/${model.id}`);      // otherwise straight to profile
  };

  return (
    <>
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(idx * 0.03, 0.3), duration: 0.35 }}
      whileHover={{ y: -4 }}
      data-testid={`model-card-${model.id}`}
      onClick={onOpen}
      className={`relative rounded-2xl overflow-hidden bg-[#121217] border ${hasStory ? "border-transparent story-ring" : "border-white/[0.05]"} shadow-lg cursor-pointer aspect-[3/4] group`}
    >
      <img
        src={model.photo_url}
        alt={model.name}
        loading="lazy"
        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />

      {/* Online badge */}
      {model.is_online && !model.is_busy && (
        <div className="absolute top-2 right-2 glass px-2 py-1 rounded-full flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#00E676] pulse-dot" />
          <span className="text-[10px] font-bold text-white">Online</span>
        </div>
      )}
      {model.is_busy && (
        <div data-testid={`busy-badge-${model.id}`} className="absolute top-2 right-2 bg-red-600 px-2 py-1 rounded-full flex items-center gap-1.5 shadow-lg">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span className="text-[10px] font-black text-white uppercase">Busy</span>
        </div>
      )}
      {!model.is_online && !model.is_busy && (
        <div className="absolute top-2 right-2 bg-white/10 border border-white/20 px-2 py-1 rounded-full flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-white/40" />
          <span className="text-[10px] font-bold text-white/60">Offline</span>
        </div>
      )}
      {model.is_live && (
        <div className="absolute top-2 left-2 px-2 py-1 rounded-full bg-[#FF2A9D] flex items-center gap-1 shadow-lg">
          <Broadcast size={12} weight="fill" className="text-white" />
          <span className="text-[10px] font-black text-white uppercase tracking-wider">Live</span>
        </div>
      )}

      {/* Name + country — bottom-left so the top row is free for status badges */}
      <div className="absolute bottom-3 left-3 pr-16">
        <h3 className="font-display font-bold text-white text-lg leading-tight drop-shadow-lg truncate">
          {model.name}
        </h3>
        <div className="flex items-center gap-1.5 mt-1">
          <img src={flag(model.country_code)} alt={model.country} className="w-4 h-3 rounded-sm object-cover" />
          <span className="text-white/90 text-xs font-medium">{model.country}</span>
        </div>
      </div>

      {/* Call button */}
      <button
        data-testid={`model-card-call-${model.id}`}
        onClick={(e) => {
          e.stopPropagation();
          if (model.is_busy) return;
          nav(`/app/call/new/${model.id}`);
        }}
        disabled={model.is_busy}
        className={`absolute bottom-3 right-3 w-11 h-11 rounded-full grid place-items-center shadow-xl active:scale-95 transition-transform ${
          model.is_busy ? "bg-white/20 text-white/50" : "bg-[#00E676] text-black"
        }`}
      >
        <VideoCamera size={22} weight="fill" />
      </button>
    </motion.div>
    {storyOpen && (
      <StoryViewer
        modelId={model.id}
        modelName={model.name}
        modelPhoto={model.photo_url}
        onClose={() => setStoryOpen(false)}
      />
    )}
    </>
  );
}
