import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";
import { Coin, DiceFive, Sparkle, ArrowsClockwise, Trophy } from "@phosphor-icons/react";

/**
 * Games hub — three coin-based games sharing the user's wallet.
 * Each game debits the wager atomically on the backend, then returns the outcome.
 */
const bets = [50, 100, 250, 500, 1000];

function BetPicker({ value, onChange }) {
  return (
    <div className="flex gap-1.5 flex-wrap justify-center">
      {bets.map((b) => (
        <button
          key={b}
          data-testid={`bet-${b}`}
          onClick={() => onChange(b)}
          className={`h-9 px-3 rounded-full text-xs font-black transition-all ${
            value === b ? "bg-[#F59E0B] text-black" : "bg-white/5 border border-white/10 text-white/70"
          }`}
        >{b} 🪙</button>
      ))}
    </div>
  );
}

function Card({ title, subtitle, children, testid }) {
  return (
    <motion.div
      data-testid={testid}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-3xl bg-gradient-to-b from-[#121217] to-[#0e0e14] border border-white/[0.06] p-5 shadow-xl"
    >
      <div className="flex items-baseline justify-between mb-2">
        <h2 className="font-display font-black text-white text-xl">{title}</h2>
        <p className="text-white/40 text-[10px]">{subtitle}</p>
      </div>
      {children}
    </motion.div>
  );
}

function CoinFlipGame({ onBalance }) {
  const [bet, setBet] = useState(100);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const play = async (side) => {
    setBusy(true); setResult(null);
    try {
      const { data } = await api.post("/games/flip", { bet, side });
      setResult(data);
      onBalance?.(data.coins);
      if (data.won) toast.success(`+${data.payout} 🪙 — you called it!`);
      else toast.info(`Landed ${data.landed}. Try again 🎯`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    } finally { setBusy(false); }
  };
  return (
    <Card testid="game-flip" title="Coin Flip" subtitle="1.9× · RTP 95%">
      <div className="flex items-center justify-center py-4">
        <motion.div
          key={result?.landed}
          animate={{ rotateY: busy ? 3600 : 0 }}
          transition={{ duration: 0.8 }}
          className="w-24 h-24 rounded-full grid place-items-center text-4xl bg-gradient-to-br from-[#F59E0B] to-[#B45309] shadow-2xl"
        >
          {result?.landed === "tails" ? "🥇" : "🪙"}
        </motion.div>
      </div>
      <BetPicker value={bet} onChange={setBet} />
      <div className="grid grid-cols-2 gap-2 mt-4">
        <button
          data-testid="flip-heads"
          disabled={busy}
          onClick={() => play("heads")}
          className="h-11 rounded-full bg-white/10 border border-white/20 text-white font-black disabled:opacity-40"
        >Heads</button>
        <button
          data-testid="flip-tails"
          disabled={busy}
          onClick={() => play("tails")}
          className="h-11 rounded-full brand-gradient text-white font-black disabled:opacity-40"
        >Tails</button>
      </div>
    </Card>
  );
}

function DiceGame({ onBalance }) {
  const [bet, setBet] = useState(100);
  const [busy, setBusy] = useState(false);
  const [guess, setGuess] = useState(6);
  const [result, setResult] = useState(null);
  const dieFaces = { 1: "⚀", 2: "⚁", 3: "⚂", 4: "⚃", 5: "⚄", 6: "⚅" };
  const play = async (mode) => {
    setBusy(true); setResult(null);
    try {
      const { data } = await api.post("/games/dice", { bet, mode, guess });
      setResult(data);
      onBalance?.(data.coins);
      if (data.won) toast.success(`Rolled ${data.roll} · +${data.payout} 🪙`);
      else toast.info(`Rolled ${data.roll}. Not this time 🎲`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
    } finally { setBusy(false); }
  };
  return (
    <Card testid="game-dice" title="Dice Roll" subtitle="Hi/Lo 1.9× · Exact 5.5×">
      <div className="flex items-center justify-center py-4">
        <motion.div
          key={result?.roll}
          animate={{ rotate: busy ? 720 : 0 }}
          transition={{ duration: 0.6 }}
          className="w-24 h-24 rounded-3xl grid place-items-center text-6xl bg-white text-black shadow-2xl"
        >
          {result?.roll ? dieFaces[result.roll] : "🎲"}
        </motion.div>
      </div>
      <BetPicker value={bet} onChange={setBet} />
      <div className="grid grid-cols-2 gap-2 mt-4">
        <button
          data-testid="dice-low"
          disabled={busy}
          onClick={() => play("low")}
          className="h-11 rounded-full bg-white/10 border border-white/20 text-white font-black disabled:opacity-40"
        >Low · 1-3</button>
        <button
          data-testid="dice-high"
          disabled={busy}
          onClick={() => play("high")}
          className="h-11 rounded-full bg-white/10 border border-white/20 text-white font-black disabled:opacity-40"
        >High · 4-6</button>
      </div>
      <div className="mt-3">
        <p className="text-white/60 text-xs mb-1.5">Exact roll (5.5×)</p>
        <div className="flex gap-1.5 justify-center">
          {[1,2,3,4,5,6].map((n) => (
            <button
              key={n}
              data-testid={`dice-exact-${n}`}
              disabled={busy}
              onClick={() => { setGuess(n); play("exact"); }}
              className={`w-10 h-10 rounded-full font-black text-lg ${guess === n ? "bg-[#F59E0B] text-black" : "bg-white/5 border border-white/10 text-white/70"}`}
            >{n}</button>
          ))}
        </div>
      </div>
    </Card>
  );
}

function SlotsGame({ onBalance }) {
  const [bet, setBet] = useState(100);
  const [busy, setBusy] = useState(false);
  const [reels, setReels] = useState(["🍒", "🍋", "🔔"]);
  const [tier, setTier] = useState(null);
  const play = async () => {
    setBusy(true); setTier(null);
    try {
      // Small spinning animation with random symbols
      const startedAt = Date.now();
      const int = setInterval(() => {
        setReels((r) => r.map(() => ["🍒","🍋","🍇","🔔","⭐","7️⃣"][Math.floor(Math.random()*6)]));
      }, 60);
      const { data } = await api.post("/games/slots", { bet });
      // Ensure animation runs at least 700ms
      const gap = Math.max(0, 700 - (Date.now() - startedAt));
      setTimeout(() => {
        clearInterval(int);
        setReels(data.reels);
        setTier(data.tier);
        onBalance?.(data.coins);
        if (data.won) {
          const label = data.tier === "jackpot" ? "🎰 JACKPOT!" : data.tier === "triple" ? "TRIPLE!" : data.tier === "any_seven" ? "Lucky 7 ⭐" : "match!";
          toast.success(`${label}  +${data.payout} 🪙`);
        } else {
          toast.info(`No match — spin again ✨`);
        }
        setBusy(false);
      }, gap);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Failed");
      setBusy(false);
    }
  };
  return (
    <Card testid="game-slots" title="Lucky Slots" subtitle="Triple 8× · 777 120× · Any 7️⃣ 3×">
      <div className="flex items-center justify-center py-4 gap-2">
        {reels.map((s, i) => (
          <motion.div
            key={`${i}-${s}`}
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            className={`w-20 h-24 rounded-2xl grid place-items-center text-5xl bg-white shadow-lg ${tier === "jackpot" ? "ring-4 ring-[#F59E0B] animate-pulse" : ""}`}
          >{s}</motion.div>
        ))}
      </div>
      <BetPicker value={bet} onChange={setBet} />
      <button
        data-testid="slots-spin"
        disabled={busy}
        onClick={play}
        className="w-full mt-4 h-12 rounded-full brand-gradient text-white font-black text-base disabled:opacity-40 shadow-2xl"
      >
        <ArrowsClockwise size={18} weight="bold" className="inline mr-2" />
        {busy ? "Spinning…" : `Spin · ${bet} 🪙`}
      </button>
    </Card>
  );
}

export default function Games() {
  const { user, setUser } = useAuth();
  const [balance, setBalance] = useState(user?.coins ?? 0);
  const [history, setHistory] = useState([]);
  useEffect(() => { loadHistory(); }, []);
  const loadHistory = async () => {
    try {
      const { data } = await api.get("/games/history?limit=10");
      setHistory(data || []);
    } catch {}
  };
  const onBalance = (b) => {
    setBalance(b);
    if (setUser && user) setUser({ ...user, coins: b });
    loadHistory();
  };

  return (
    <div className="pb-24 pt-3 px-4 max-w-lg mx-auto">
      <div className="flex items-center justify-between mb-3">
        <h1 className="font-display font-black text-white text-3xl">Games</h1>
        <div data-testid="games-balance" className="px-3 h-10 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/30 flex items-center gap-1.5">
          <Coin size={16} weight="fill" className="text-[#F59E0B]" />
          <span className="text-white font-black text-sm">{balance}</span>
        </div>
      </div>
      <p className="text-white/50 text-xs mb-5">Play with your coins. All games are provably random on the server. House edge 5-9%.</p>

      <div className="grid grid-cols-1 gap-4">
        <CoinFlipGame onBalance={onBalance} />
        <DiceGame onBalance={onBalance} />
        <SlotsGame onBalance={onBalance} />
      </div>

      {history.length > 0 && (
        <div className="mt-6 rounded-3xl bg-[#121217] border border-white/[0.06] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Trophy size={18} weight="duotone" className="text-[#F59E0B]" />
            <h3 className="font-display font-black text-white text-lg">Your last 10 rounds</h3>
          </div>
          <div className="space-y-1.5">
            {history.map((r) => (
              <div key={r.id} className="flex items-center justify-between text-xs">
                <span className="text-white/60 capitalize">{r.game}</span>
                <span className="text-white/50">bet {r.bet} 🪙</span>
                <span className={`font-black ${r.net > 0 ? "text-[#00E676]" : r.net < 0 ? "text-red-400" : "text-white/50"}`}>
                  {r.net > 0 ? `+${r.net}` : r.net} 🪙
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
