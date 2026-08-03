import { useEffect, useRef } from "react";
import { useAppWebSocket } from "@/lib/useAppWebSocket";

/**
 * Global "gift sound" player. Mounted once in the ProtectedShell so any WS
 * event announcing a gift (chat, call, live-room) triggers a short chime.
 * Big gifts (cost >= 500 coins) get a longer sparkle sound. Silent-fails when
 * the browser blocks autoplay (users need one interaction first — which they
 * always have on this app).
 */
const CHIME_URL = "https://cdn.pixabay.com/download/audio/2022/03/24/audio_d0b30dae2b.mp3?filename=coin-recieved-230517.mp3";
const SPARKLE_URL = "https://cdn.pixabay.com/download/audio/2022/03/15/audio_3f3d9b16dd.mp3?filename=fairy-glissando-3-27290.mp3";

export default function GiftSoundPlayer() {
  const chimeRef = useRef(null);
  const sparkleRef = useRef(null);

  useEffect(() => {
    chimeRef.current = new Audio(CHIME_URL);
    chimeRef.current.volume = 0.55;
    sparkleRef.current = new Audio(SPARKLE_URL);
    sparkleRef.current.volume = 0.7;
    // Preload
    try { chimeRef.current.load(); sparkleRef.current.load(); } catch {}
  }, []);

  useAppWebSocket((event) => {
    if (!event) return;
    // Live-room gift, in-call gift, or chat gift
    const cost = event?.gift?.cost || event?.coins || 0;
    const isGift =
      (event.type === "live_message" && event.gift) ||
      event.type === "gift" ||
      event.type === "gift_sent" ||
      (event.type === "new_message" && /gift/i.test(event.text || ""));
    if (!isGift) return;
    const el = cost >= 500 ? sparkleRef.current : chimeRef.current;
    try {
      if (el) { el.currentTime = 0; el.play().catch(() => {}); }
    } catch {}
  });

  return null;
}
