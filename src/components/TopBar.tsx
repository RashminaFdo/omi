"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Download,
  Eye,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Settings,
} from "lucide-react";
import { useSettings } from "@/lib/settings";
import { soundEngine } from "@/lib/sound";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface TopBarProps {
  roomCode?: string;
  spectatorCount?: number;
  voiceActive?: boolean;
  voiceMuted?: boolean;
  voiceMode?: "toggle" | "ptt";
  voicePeerCount?: number;
  voiceError?: string | null;
  onToggleVoice?: () => void;
  onToggleVoiceMute?: () => void;
  onChangeVoiceMode?: (mode: "toggle" | "ptt") => void;
  onPttDown?: () => void;
  onPttUp?: () => void;
  onLeave?: () => void;
}

export function TopBar({
  roomCode,
  spectatorCount = 0,
  voiceActive = false,
  voiceMuted = false,
  voiceMode = "toggle",
  voicePeerCount = 0,
  voiceError = null,
  onToggleVoice,
  onToggleVoiceMute,
  onChangeVoiceMode,
  onPttDown,
  onPttUp,
  onLeave,
}: TopBarProps) {
  const { prefs, dict, toggleLanguage, setSettingsOpen, setRulesOpen } =
    useSettings();

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  // Track Fullscreen API state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Capture PWA Install prompt on Android/Chrome/Edge/Desktop
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () =>
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  const handleToggleFullscreen = async () => {
    soundEngine.playClick();
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore unsupported iOS Safari fullscreen restrictions
    }
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    soundEngine.playClick();
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  return (
    <header className="relative z-30 shrink-0 flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-5 py-1.5 sm:py-2 border-b border-white/10 bg-black/40 backdrop-blur-md">
      {/* Left: Brand + Room Code + Spectator Count */}
      <div className="flex items-center gap-2 min-w-0">
        <Link
          href="/"
          className="flex items-center gap-2 group shrink-0"
          onClick={() => soundEngine.playClick()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/omi-logo.png"
            alt="Omi Logo"
            className="w-7 h-7 sm:w-9 sm:h-9 object-contain drop-shadow-[0_2px_8px_rgba(251,191,36,0.35)] group-hover:scale-105 transition-transform"
          />
          <div className="leading-tight hidden sm:block">
            <span className="font-extrabold tracking-tight text-base text-amber-200">
              {dict.appName}
            </span>
            <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-widest text-white/45">
              {prefs.language === "en" ? "ඕමි" : "OMI"}
            </span>
          </div>
        </Link>

        {roomCode ? (
          <div className="flex items-center gap-1 rounded-full bg-white/[0.07] border border-amber-400/30 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[11px] sm:text-xs">
            <span className="text-white/55 hidden md:inline">
              {dict.roomCode}:
            </span>
            <span className="font-mono font-extrabold tracking-widest text-amber-300">
              {roomCode}
            </span>
          </div>
        ) : null}

        {spectatorCount > 0 ? (
          <div
            title={dict.spectatorsCount(spectatorCount)}
            className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-400/35 px-2 py-0.5 text-[10px] sm:text-xs font-bold text-sky-200"
          >
            <Eye className="w-3 h-3" />
            <span>{spectatorCount}</span>
          </div>
        ) : null}
      </div>

      {/* Right: Voice Chat + PWA Install + Fullscreen + Language + Rules + Settings + Leave */}
      <div className="flex items-center gap-1 sm:gap-1.5">
        {/* Live Voice Chat Controls (in room) */}
        {onToggleVoice ? (
          voiceActive ? (
            <div className="inline-flex items-center rounded-full border border-emerald-400/45 bg-emerald-500/15 p-0.5 gap-0.5 select-none">
              {/* Toggle vs PTT Mode Switch */}
              {onChangeVoiceMode ? (
                <button
                  type="button"
                  onClick={() =>
                    onChangeVoiceMode(voiceMode === "toggle" ? "ptt" : "toggle")
                  }
                  title={
                    voiceMode === "toggle"
                      ? "Switch to Push-to-Talk"
                      : "Switch to Toggle Mic"
                  }
                  className="rounded-full bg-white/10 hover:bg-white/20 px-1.5 py-1 text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-amber-200 transition"
                >
                  {voiceMode === "toggle" ? "MIC" : "PTT"}
                </button>
              ) : null}

              {voiceMode === "ptt" ? (
                <button
                  type="button"
                  onPointerDown={onPttDown}
                  onPointerUp={onPttUp}
                  onPointerLeave={onPttUp}
                  onPointerCancel={onPttUp}
                  title="Hold to Talk (or hold Spacebar)"
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold touch-none transition ${
                    !voiceMuted
                      ? "bg-emerald-400 text-slate-950 shadow-[0_0_12px_rgba(52,211,153,0.7)] scale-105"
                      : "bg-white/10 text-white/85 hover:bg-white/20"
                  }`}
                >
                  <Mic className={`w-3.5 h-3.5 ${!voiceMuted ? "animate-pulse" : ""}`} />
                  <span className="hidden sm:inline">
                    {!voiceMuted ? "Talking..." : "Hold"}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onToggleVoiceMute}
                  title={voiceMuted ? dict.voiceMuted : dict.voiceLive}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold transition ${
                    voiceMuted
                      ? "bg-rose-500/30 text-rose-200"
                      : "bg-emerald-500/30 text-emerald-100"
                  }`}
                >
                  {voiceMuted ? (
                    <MicOff className="w-3.5 h-3.5" />
                  ) : (
                    <Mic className="w-3.5 h-3.5 animate-pulse" />
                  )}
                  <span className="hidden lg:inline">
                    {voiceMuted
                      ? dict.voiceMuted
                      : `${dict.voiceLive} (${voicePeerCount + 1})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleVoice}
                title={dict.voiceLeave}
                aria-label={dict.voiceLeave}
                className="rounded-full p-1 text-rose-300 hover:bg-rose-500/25 transition"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onToggleVoice}
              title={voiceError ?? dict.voiceJoin}
              className={`inline-flex items-center gap-1 rounded-full border px-2 sm:px-2.5 py-1.5 text-xs font-bold transition ${
                voiceError
                  ? "border-rose-400/50 bg-rose-500/20 text-rose-200"
                  : "border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200"
              }`}
            >
              {voiceError ? (
                <MicOff className="w-3.5 h-3.5" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
              <span className="hidden lg:inline">
                {voiceError ? "Mic Blocked" : dict.voiceJoin}
              </span>
            </button>
          )
        ) : null}

        {/* One-Tap PWA Install App Button */}
        {installPrompt ? (
          <button
            type="button"
            onClick={handleInstallPwa}
            title={dict.installApp}
            className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-400/20 hover:bg-amber-400/30 px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-amber-200 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{dict.installApp}</span>
          </button>
        ) : null}

        {/* One-Tap Fullscreen Toggle */}
        <button
          type="button"
          onClick={handleToggleFullscreen}
          title={isFullscreen ? dict.exitFullscreen : dict.fullscreen}
          aria-label={isFullscreen ? dict.exitFullscreen : dict.fullscreen}
          className="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/15 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-white/90 transition"
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5 text-amber-300" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5 text-amber-300" />
          )}
        </button>

        {/* Instant Language Switcher */}
        <button
          type="button"
          onClick={() => {
            toggleLanguage();
            soundEngine.playClick();
          }}
          className="rounded-full border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 px-2 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs font-bold text-amber-200 transition"
          title="Switch English / සිංහල"
        >
          {prefs.language === "en" ? "සිංහල" : "EN"}
        </button>

        {/* How to Play */}
        <button
          type="button"
          onClick={() => {
            setRulesOpen(true);
            soundEngine.playClick();
          }}
          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/15 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-white/90 transition"
          title={dict.howToPlay}
        >
          <BookOpen className="w-3.5 h-3.5 text-amber-300" />
          <span className="hidden xl:inline">{dict.howToPlay}</span>
        </button>

        {/* Settings */}
        <button
          type="button"
          onClick={() => {
            setSettingsOpen(true);
            soundEngine.playClick();
          }}
          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/15 p-1.5 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-white/90 transition"
          title={dict.settings}
        >
          <Settings className="w-3.5 h-3.5 text-amber-300" />
          <span className="hidden xl:inline">{dict.settings}</span>
        </button>

        {onLeave ? (
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              onLeave();
            }}
            className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-500/15 hover:bg-rose-500/25 px-2 sm:px-2.5 py-1 sm:py-1.5 text-xs font-semibold text-rose-200 transition"
            title={dict.leaveRoom}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{dict.leaveRoom}</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
