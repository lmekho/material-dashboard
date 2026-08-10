import React, { useEffect, useState } from "react";
import { DeviceMobile, X } from "@phosphor-icons/react";
import { motion, AnimatePresence } from "framer-motion";

const DISMISS_KEY = "pwa_install_dismissed_at";
const DISMISS_HOURS = 48; // Don't re-prompt within 48 hours of dismissal

/**
 * PWA install bottom-sheet. Listens for the `beforeinstallprompt` event
 * (Chrome / Edge / Android WebView) and shows a friendly card that fires
 * the native install dialog when tapped. Falls back to instructions on
 * iOS Safari (which has no programmatic install API).
 */
export default function PwaInstallPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [iosVisible, setIosVisible] = useState(false);

  useEffect(() => {
    // Snooze check
    const last = localStorage.getItem(DISMISS_KEY);
    if (last && Date.now() - parseInt(last, 10) < DISMISS_HOURS * 3600 * 1000) return;

    // Already-installed check
    const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches
      || window.navigator?.standalone === true;
    if (isStandalone) return;

    // iOS Safari — no beforeinstallprompt, show manual instructions
    const ua = window.navigator.userAgent || "";
    const isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua);
    if (isIOS && isSafari) {
      // Delay so we don't fight with app-load spinners
      const t = setTimeout(() => setIosVisible(true), 3500);
      return () => clearTimeout(t);
    }

    // Chrome / Edge / Android: capture the event
    const onBeforeInstall = (e) => { e.preventDefault(); setDeferred(e); };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  const install = async () => {
    if (!deferred) return;
    try {
      deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === "dismissed") localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setDeferred(null);
  };

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setDeferred(null); setIosVisible(false);
  };

  const visible = !!deferred || iosVisible;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          data-testid="pwa-install-prompt"
          initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }}
          transition={{ type: "spring", stiffness: 320, damping: 30 }}
          className="fixed bottom-20 left-3 right-3 max-w-md mx-auto z-40"
        >
          <div className="rounded-2xl bg-gradient-to-br from-[#FF2A9D]/25 via-[#7C3AED]/25 to-[#F59E0B]/25 backdrop-blur-xl border border-[#FF2A9D]/40 p-3 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-white/10 grid place-items-center">
                <DeviceMobile size={22} weight="fill" className="text-white" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-black text-white text-sm">Install this app</p>
                <p className="text-white/70 text-xs">
                  {iosVisible ? "Tap Share → “Add to Home Screen”" : "Open faster & get notifications"}
                </p>
              </div>
              {deferred && (
                <button
                  data-testid="pwa-install-btn"
                  onClick={install}
                  className="h-9 px-3 rounded-full brand-gradient text-white text-[11px] font-black shrink-0"
                >Install</button>
              )}
              <button
                data-testid="pwa-install-dismiss"
                onClick={dismiss}
                className="w-8 h-8 rounded-full bg-white/10 grid place-items-center shrink-0"
                aria-label="Dismiss"
              ><X size={14} weight="bold" /></button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
