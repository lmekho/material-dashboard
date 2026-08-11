import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  House, User, ChatCircleDots, Wallet, DotsThreeCircle,
  Bell, Gift, Prohibit, ClockCounterClockwise, Camera, Ticket, SignOut, X,
} from "@phosphor-icons/react";

/**
 * Bottom navigation shell for the Model Dashboard. Matches the shape of
 * the user-side BottomNav so switching between the two experiences feels
 * consistent. Five primary tabs (Overview, Profile, Messages, Payouts,
 * More) — the "More" tab opens a bottom sheet that holds the secondary
 * destinations (Notices, Gifts, Blocked, History, Studio, Support, Sign out).
 *
 * Props
 *   tab           — currently active tab id
 *   setTab        — setter (matches the ModelDashboard state signature)
 *   unreadMsgs    — for the Messages badge
 *   unreadNotices — for the Notices badge inside the More sheet
 *   blockedCount  — for the Blocked badge inside the More sheet
 *   onStudio      — navigate to /model/studio
 *   onSupport     — navigate to /model/support
 *   onLogout      — sign the model out
 */
const PRIMARY = [
  { id: "overview", icon: House,           label: "Home" },
  { id: "profile",  icon: User,            label: "Profile" },
  { id: "messages", icon: ChatCircleDots,  label: "Chat" },
  { id: "payouts",  icon: Wallet,          label: "Payouts" },
  { id: "__more__", icon: DotsThreeCircle, label: "More" },
];

export default function ModelBottomNav({
  tab, setTab,
  unreadMsgs = 0, unreadNotices = 0, blockedCount = 0,
  onStudio, onSupport, onLogout,
}) {
  const [sheetOpen, setSheetOpen] = useState(false);

  const pick = (id) => {
    if (id === "__more__") { setSheetOpen(true); return; }
    setTab(id);
    setSheetOpen(false);
  };

  return (
    <>
      <nav
        data-testid="model-bottom-nav"
        className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-40 glass border-t border-white/10 px-2 pb-safe"
      >
        <ul className="flex justify-around items-center h-16">
          {PRIMARY.map(({ id, icon: Icon, label }) => {
            const active = id === "__more__" ? sheetOpen : tab === id;
            const badge =
              id === "messages" ? unreadMsgs :
              id === "__more__" ? (unreadNotices + blockedCount) : 0;
            return (
              <li key={id}>
                <button
                  data-testid={`model-nav-${id === "__more__" ? "more" : id}`}
                  onClick={() => pick(id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 w-14 h-14 rounded-2xl transition-colors ${
                    active ? "text-[#FF2A9D]" : "text-white/50 hover:text-white/80"
                  }`}
                >
                  <Icon size={24} weight={active ? "duotone" : "regular"} />
                  <span className="text-[10px] font-semibold tracking-wide">{label}</span>
                  {badge > 0 && (
                    <span
                      data-testid={`model-nav-badge-${id === "__more__" ? "more" : id}`}
                      className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2A9D] text-[10px] font-black text-white grid place-items-center shadow-lg"
                    >{badge > 9 ? "9+" : badge}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <AnimatePresence>
        {sheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            data-testid="model-more-sheet"
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
            onClick={() => setSheetOpen(false)}
          >
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 26, stiffness: 260 }}
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] rounded-t-3xl bg-[#0d0d13] border-t border-white/10 pb-8 pt-3 px-4"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="w-10 h-1 rounded-full bg-white/20 mx-auto absolute left-1/2 top-2 -translate-x-1/2" />
                <p className="text-white font-black">More</p>
                <button
                  data-testid="model-more-close"
                  onClick={() => setSheetOpen(false)}
                  className="w-8 h-8 grid place-items-center rounded-full bg-white/5 text-white/70"
                >
                  <X size={16} weight="bold" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5 mt-2">
                <SheetItem tid="model-more-notices" icon={Bell} label="Notices" badge={unreadNotices}
                          onClick={() => pick("notices")} />
                <SheetItem tid="model-more-gifts" icon={Gift} label="Gifts"
                          onClick={() => pick("gifts")} />
                <SheetItem tid="model-more-blocked" icon={Prohibit} label="Blocked" badge={blockedCount}
                          onClick={() => pick("blocked")} />
                <SheetItem tid="model-more-history" icon={ClockCounterClockwise} label="History"
                          onClick={() => pick("history")} />
                <SheetItem tid="model-more-studio" icon={Camera} label="Studio"
                          onClick={() => { setSheetOpen(false); onStudio?.(); }} />
                <SheetItem tid="model-more-support" icon={Ticket} label="Support"
                          onClick={() => { setSheetOpen(false); onSupport?.(); }} />
              </div>

              <button
                data-testid="model-more-logout"
                onClick={() => { setSheetOpen(false); onLogout?.(); }}
                className="mt-4 w-full h-12 rounded-full bg-red-600/20 border border-red-500/30 text-red-400 font-black text-sm inline-flex items-center justify-center gap-2 hover:bg-red-600/30"
              >
                <SignOut size={18} weight="bold" /> Sign out
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function SheetItem({ tid, icon: Icon, label, badge = 0, onClick }) {
  return (
    <button
      data-testid={tid}
      onClick={onClick}
      className="relative flex flex-col items-center justify-center gap-1 h-20 rounded-2xl bg-[#161623] border border-white/[0.06] hover:border-[#FF2A9D]/40 transition-colors"
    >
      <Icon size={22} weight="duotone" className="text-white/80" />
      <span className="text-[11px] text-white/70 font-bold">{label}</span>
      {badge > 0 && (
        <span className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2A9D] text-[10px] font-black text-white grid place-items-center">
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </button>
  );
}
