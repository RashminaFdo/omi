"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BookOpen,
  Globe2,
  KeyRound,
  PlusCircle,
  QrCode,
  RotateCcw,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react";
import { QrScannerModal } from "@/components/QrScannerModal";
import { TableBackdrop } from "@/components/TableBackdrop";
import { TopBar } from "@/components/TopBar";
import {
  PLAYER_AVATARS,
  resetCareerStats,
  useCareerStats,
} from "@/lib/playerStats";
import {
  checkRoomExists,
  createRoom,
  findOrCreatePublicRoom,
  normalizeCode,
} from "@/lib/roomService";
import { useSettings } from "@/lib/settings";
import { soundEngine } from "@/lib/sound";

export default function HomePage() {
  const router = useRouter();
  const { prefs, dict, hydrated, setNickname, setAvatar, setRulesOpen } =
    useSettings();
  const career = useCareerStats();

  const [draftName, setDraftName] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [matchmaking, setMatchmaking] = useState(false);
  const [joining, setJoining] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"name" | "room" | null>(null);

  const nameInput = draftName ?? prefs.nickname;
  const currentAvatar = prefs.avatar || "🦁";

  const validateName = () => {
    const clean = nameInput.trim();
    if (!clean) {
      setError(
        prefs.language === "si"
          ? "කරුණාකර ඔයාගේ නම ඇතුළත් කරන්න."
          : "Please enter your nickname first."
      );
      setErrorField("name");
      return null;
    }
    setNickname(clean);
    return clean;
  };

  const handleCreateRoom = async () => {
    setError(null);
    setErrorField(null);
    const cleanName = validateName();
    if (!cleanName || creating || matchmaking || joining) return;

    setCreating(true);
    try {
      soundEngine.playClick();
      const code = await createRoom(cleanName, currentAvatar, false);
      router.push(`/room/${code}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create room. Try again."
      );
      setCreating(false);
    }
  };

  const handleQuickPlay = async () => {
    setError(null);
    setErrorField(null);
    const cleanName = validateName();
    if (!cleanName || creating || matchmaking || joining) return;

    setMatchmaking(true);
    try {
      soundEngine.playClick();
      const code = await findOrCreatePublicRoom(cleanName, currentAvatar);
      router.push(`/room/${code}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to find open table."
      );
      setMatchmaking(false);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorField(null);
    const cleanName = validateName();
    if (!cleanName || joining || creating || matchmaking) return;

    const cleanCode = normalizeCode(joinCode);
    if (cleanCode.length !== 6) {
      setError(dict.roomNotFound);
      setErrorField("room");
      return;
    }

    setJoining(true);
    try {
      soundEngine.playClick();
      const exists = await checkRoomExists(cleanCode);
      if (!exists) {
        setError(dict.roomNotFound);
        setErrorField("room");
        setJoining(false);
        return;
      }
      router.push(`/room/${cleanCode}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not connect to room."
      );
      setJoining(false);
    }
  };

  const handleQrDetected = async (scannedCode: string) => {
    setScannerOpen(false);
    setError(null);
    setErrorField(null);
    setJoinCode(scannedCode);

    const cleanName = nameInput.trim();
    if (cleanName) {
      setNickname(cleanName);
    }

    setJoining(true);
    try {
      const exists = await checkRoomExists(scannedCode);
      if (!exists) {
        setError(dict.roomNotFound);
        setErrorField("room");
        setJoining(false);
        return;
      }
      router.push(`/room/${scannedCode}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not connect to room."
      );
      setJoining(false);
    }
  };

  const winRate =
    career.matchesPlayed > 0
      ? Math.round((career.matchesWon / career.matchesPlayed) * 100)
      : 0;

  const isBusy = creating || joining || matchmaking;

  return (
    <TableBackdrop>
      <TopBar />

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-6 sm:py-10">
        <div className="w-full max-w-2xl space-y-5">
          {/* Hero Logo & Title */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="text-center space-y-2.5"
          >
            <div className="relative mx-auto w-28 h-28 sm:w-36 sm:h-36 flex items-center justify-center">
              <div className="absolute inset-2 rounded-full bg-amber-400/20 blur-2xl" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/omi-logo.png"
                alt="Omi — The Sri Lankan Card Game"
                className="relative w-full h-full object-contain drop-shadow-[0_10px_28px_rgba(0,0,0,0.6)]"
              />
            </div>

            <div>
              <h1 className="text-3xl sm:text-5xl font-black tracking-tight bg-gradient-to-r from-amber-200 via-yellow-100 to-amber-300 bg-clip-text text-transparent">
                {prefs.language === "si" ? "ඕමි • OMI" : "OMI • ඕමි"}
              </h1>
              <p className="mt-1 text-sm sm:text-base text-white/75 font-medium">
                {dict.tagline}
              </p>
            </div>
          </motion.div>

          {/* Main Card: Avatar + Nickname + Create / Matchmake / Join */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.06 }}
            className="glass-panel rounded-3xl border border-white/15 p-5 sm:p-6 shadow-2xl space-y-5"
          >
            {/* Nickname + Avatar Picker */}
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="nickname"
                  className="block text-xs font-bold uppercase tracking-wider text-amber-200/90 mb-1.5"
                >
                  {dict.nicknameLabel}
                </label>
                <div className="flex items-center gap-2.5">
                  <span className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-2xl shrink-0 shadow-inner">
                    {currentAvatar}
                  </span>
                  <input
                    id="nickname"
                    type="text"
                    maxLength={20}
                    value={nameInput}
                    onChange={(e) => {
                      setDraftName(e.target.value);
                      setError(null);
                      setErrorField(null);
                    }}
                    aria-invalid={errorField === "name"}
                    aria-describedby={
                      errorField === "name" && error ? "home-error" : undefined
                    }
                    placeholder={dict.nicknamePlaceholder}
                    className="w-full rounded-2xl border border-white/15 bg-black/40 px-4 py-3 text-base font-semibold text-white placeholder:text-white/35 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/25 transition"
                  />
                </div>
              </div>

              {/* Avatar Selector Strip */}
              <div>
                <span className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                  {dict.chooseAvatar}
                </span>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {PLAYER_AVATARS.map((av) => {
                    const active = currentAvatar === av;
                    return (
                      <button
                        key={av}
                        type="button"
                        onClick={() => {
                          setAvatar(av);
                          soundEngine.playClick();
                        }}
                        className={`w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0 border transition ${
                          active
                            ? "bg-amber-400/25 border-amber-400 scale-105 shadow-[0_0_12px_rgba(251,191,36,0.35)]"
                            : "bg-white/[0.04] border-white/10 hover:bg-white/10"
                        }`}
                        aria-label={`Avatar ${av}`}
                      >
                        {av}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {error ? (
              <div
                id="home-error"
                role="alert"
                className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-rose-200"
              >
                {error}
              </div>
            ) : null}

            {/* Action Grid: Create Private / Quick Public + Join Code / QR */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Create Room & Quick Public Matchmaking Card */}
              <div className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-amber-300 text-xs font-bold uppercase tracking-wider">
                    <Sparkles className="w-3.5 h-3.5" />
                    {dict.createRoom}
                  </div>
                  <p className="text-xs text-white/70 leading-relaxed">
                    {prefs.language === "si"
                      ? "පුද්ගලික කාමරයක් හදන්න හෝ විවෘත මේසයකට කෙළින්ම එක්වෙන්න."
                      : "Host a private room for friends, or hop straight into an open public table."}
                  </p>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleCreateRoom}
                    className="min-h-11 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-400 hover:brightness-110 disabled:opacity-50 py-2.5 px-4 text-sm font-black text-slate-950 shadow-lg shadow-amber-500/20 transition"
                  >
                    <PlusCircle className="w-4 h-4" />
                    {creating ? dict.creating : dict.createRoom}
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleQuickPlay}
                    className="min-h-10 w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 py-2 px-3 text-xs font-bold text-sky-100 transition"
                  >
                    <Globe2 className="w-3.5 h-3.5 text-sky-300" />
                    {matchmaking ? dict.findingMatch : dict.quickPlay}
                  </button>
                </div>
              </div>

              {/* Join Room Card */}
              <form
                onSubmit={handleJoinRoom}
                className="rounded-2xl border border-white/15 bg-white/[0.04] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-emerald-300 text-xs font-bold uppercase tracking-wider">
                    <KeyRound className="w-3.5 h-3.5" />
                    {dict.joinRoom}
                  </div>
                  <label htmlFor="join-code" className="sr-only">
                    {dict.roomCode}
                  </label>
                  <input
                    id="join-code"
                    type="text"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) => {
                      setJoinCode(normalizeCode(e.target.value));
                      setError(null);
                      setErrorField(null);
                    }}
                    aria-invalid={errorField === "room"}
                    aria-describedby={
                      errorField === "room" && error ? "home-error" : undefined
                    }
                    placeholder={dict.roomCodePlaceholder}
                    className="w-full rounded-xl border border-white/15 bg-black/45 px-3.5 py-2.5 text-center font-mono text-lg font-black tracking-[0.25em] text-amber-200 placeholder:text-white/55 placeholder:tracking-widest focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/25 transition uppercase"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={isBusy || joinCode.length < 6}
                    aria-busy={joining}
                    className="min-h-11 flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/45 bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 py-2.5 px-3 text-sm font-bold text-emerald-100 transition"
                  >
                    {joining ? dict.joining : dict.enterTable}
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      soundEngine.playClick();
                      setError(null);
                      setScannerOpen(true);
                    }}
                    title={dict.scanQrCode}
                    aria-label={dict.scanQrCode}
                    className="min-h-11 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-40 py-2.5 px-3 text-xs sm:text-sm font-bold text-amber-200 transition"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>{dict.scanQrCode}</span>
                  </button>
                </div>
              </form>
            </div>

            {/* Personal Player Career Stats (Stored 100% locally on device!) */}
            {hydrated ? (
              <div className="rounded-2xl border border-white/10 bg-black/25 px-4 py-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-200/85">
                    <Trophy className="w-3.5 h-3.5 text-amber-300" />
                    {dict.careerStatsTitle}
                  </span>
                  {career.matchesPlayed > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        resetCareerStats();
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-white/45 hover:text-rose-300 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {dict.resetStats}
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="rounded-xl bg-white/[0.04] py-1.5 px-1">
                    <div className="text-base sm:text-lg font-black text-white tabular-nums">
                      {career.matchesPlayed}
                    </div>
                    <div className="text-[10px] text-white/55 font-medium">
                      {dict.statMatches}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] py-1.5 px-1">
                    <div className="text-base sm:text-lg font-black text-emerald-300 tabular-nums">
                      {career.matchesWon}
                    </div>
                    <div className="text-[10px] text-white/55 font-medium">
                      {dict.statWins}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] py-1.5 px-1">
                    <div className="text-base sm:text-lg font-black text-amber-300 tabular-nums">
                      {winRate}%
                    </div>
                    <div className="text-[10px] text-white/55 font-medium">
                      {dict.statWinRate}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] py-1.5 px-1">
                    <div className="text-base sm:text-lg font-black text-rose-300 tabular-nums">
                      {career.kapothiWins}
                    </div>
                    <div className="text-[10px] text-white/55 font-medium">
                      {dict.statSweeps}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Footer Quick Help */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10 text-xs text-white/55">
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-300/80" />
                {dict.footerNote}
              </span>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  setRulesOpen(true);
                }}
                className="min-h-9 inline-flex items-center justify-center gap-1 rounded-lg px-2 font-bold text-amber-300 hover:text-amber-200 transition"
              >
                <BookOpen className="w-3.5 h-3.5" />
                {dict.howToPlay}
              </button>
            </div>
          </motion.div>

          {/* Clean SEO Attribution Footer */}
          <footer className="text-center space-y-1 pt-0.5 pb-2 text-[11px] sm:text-xs text-white/45">
            <p>
              Omi (ඕමි) — Classic Sri Lankan 4-Player Card Game •{" "}
              <a
                href="https://rashmina.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="text-amber-300/80 hover:text-amber-200 font-semibold transition"
              >
                Built by Rashmina Fernando
              </a>
            </p>
            <p className="text-[10px] text-white/30">
              Free online multiplayer Omi • Thurumpu, Kapothi, Basthe, Seporu &amp; Keta
            </p>
          </footer>
        </div>
      </main>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetectedCode={handleQrDetected}
      />
    </TableBackdrop>
  );
}
