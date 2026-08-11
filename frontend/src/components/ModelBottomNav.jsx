import React from "react";
import {
  House, User, ChatCircleDots, Wallet, DotsThreeCircle,
} from "@phosphor-icons/react";

/**
 * Bottom navigation for the Model Dashboard — mirrors the shape of the
 * user-side BottomNav so switching apps feels consistent. Five tabs:
 * Home / Profile / Chat / Payouts / More. Tapping "More" simply flips
 * the dashboard into a list-style page (no drawer/sheet anymore).
 */
const PRIMARY = [
  { id: "overview", icon: House,           label: "Home" },
  { id: "profile",  icon: User,            label: "Profile" },
  { id: "messages", icon: ChatCircleDots,  label: "Chat" },
  { id: "payouts",  icon: Wallet,          label: "Payouts" },
  { id: "more",     icon: DotsThreeCircle, label: "More" },
];

export default function ModelBottomNav({
  tab, setTab,
  unreadMsgs = 0, unreadNotices = 0, blockedCount = 0,
}) {
  return (
    <nav
      data-testid="model-bottom-nav"
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[480px] z-40 glass border-t border-white/10 px-2 pb-safe"
    >
      <ul className="flex justify-around items-center h-16">
        {PRIMARY.map(({ id, icon: Icon, label }) => {
          const active = tab === id;
          const badge =
            id === "messages" ? unreadMsgs :
            id === "more"     ? (unreadNotices + blockedCount) : 0;
          return (
            <li key={id}>
              <button
                data-testid={`model-nav-${id}`}
                onClick={() => setTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 w-14 h-14 rounded-2xl transition-colors ${
                  active ? "text-[#FF2A9D]" : "text-white/50 hover:text-white/80"
                }`}
              >
                <Icon size={24} weight={active ? "duotone" : "regular"} />
                <span className="text-[10px] font-semibold tracking-wide">{label}</span>
                {badge > 0 && (
                  <span
                    data-testid={`model-nav-badge-${id}`}
                    className="absolute top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF2A9D] text-[10px] font-black text-white grid place-items-center shadow-lg"
                  >{badge > 9 ? "9+" : badge}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
