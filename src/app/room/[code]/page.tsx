"use client";

import React, { use, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { GameTable } from "@/components/GameTable";
import { LobbyView } from "@/components/LobbyView";
import { TableBackdrop } from "@/components/TableBackdrop";
import { TopBar } from "@/components/TopBar";
import { ensureAnonymousUser } from "@/lib/firebase";
import { preloadAllMemes } from "@/lib/memes";
import {
  chooseBotCard,
  chooseBotTrumpDecision,
  chooseBotTrumpSuit,
  getTeam,
  pickBotChatReaction,
} from "@/lib/omiEngine";
import {
  activateBotTakeover,
  attachPresence,
  attachSpectatorPresence,
  commitBlindTrumpDeal,
  commitTrickAdvance,
  deleteRoom,
  findPlayerSeat,
  FINISHED_ROOM_TTL_MS,
  getOrCreateDeviceId,
  joinOrReconnectSeat,
  leaveLobbySeat,
  normalizeCode,
  OFFLINE_TAKEOVER_MS,
  sendTableEmote,
  submitBlindTrumpCard,
  submitCardPlay,
  submitTrumpChoice,
  subscribeToRoom,
  syncPublicQueueEntry,
  syncSoloRoomDisconnectCleanup,
} from "@/lib/roomService";
import { recordCompletedMatchStats } from "@/lib/playerStats";
import { useSettings } from "@/lib/settings";
import { soundEngine } from "@/lib/sound";
import { VoiceChatSession } from "@/lib/voiceChat";
import type { RoomData, SeatIndex } from "@/lib/types";

export default function RoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const resolvedParams = use(params);
  const code = normalizeCode(resolvedParams.code);
  const router = useRouter();
  const { prefs, dict, hydrated, setNickname } = useSettings();

  const deviceId = useMemo(() => getOrCreateDeviceId(), []);

  const [uid, setUid] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomData | null>(null);
  const [roomLoaded, setRoomLoaded] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [tempName, setTempName] = useState("");
  const [joiningSeat, setJoiningSeat] = useState(false);
  const hasAttemptedAutoJoin = useRef(false);

  // Live Peer-to-Peer Voice Chat state
  const voiceSessionRef = useRef<VoiceChatSession | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceMode, setVoiceMode] = useState<"toggle" | "ptt">("toggle");
  const [voicePeerCount, setVoicePeerCount] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recordedMatchKeyRef = useRef<string>("");

  // 0. Preload all 6 meme videos into local browser memory Blob URLs for instant 0ms playback!
  useEffect(() => {
    preloadAllMemes();
  }, []);

  // 1. Authenticate anonymously & subscribe to room RTDB state
  useEffect(() => {
    let active = true;
    let unsubRoom: (() => void) | null = null;

    ensureAnonymousUser()
      .then((user) => {
        if (!active) return;
        setUid(user.uid);
        unsubRoom = subscribeToRoom(code, (data) => {
          if (!active) return;
          setRoom(data);
          setRoomLoaded(true);
        });
      })
      .catch((err) => {
        if (!active) return;
        setAuthError(
          err instanceof Error ? err.message : "Authentication failed."
        );
        setRoomLoaded(true);
      });

    return () => {
      active = false;
      if (unsubRoom) unsubRoom();
    };
  }, [code]);

  // Match player's seat by Firebase UID OR persistent Machine/Device ID
  const mySeat = findPlayerSeat(room, uid, deviceId);
  const isHost = Boolean(room && uid && room.hostUid === uid);

  const needsName = Boolean(
    hydrated &&
      roomLoaded &&
      room &&
      uid &&
      mySeat === null &&
      room.status === "lobby" &&
      !prefs.nickname.trim()
  );

  // 2. Auto-join seat in lobby OR reclaim disconnected/bot-subbed seat by Machine/Device ID!
  const mySeatPlayer = mySeat !== null ? room?.seats[String(mySeat)] : null;
  const needsReclaim = Boolean(
    mySeatPlayer &&
      (!mySeatPlayer.online ||
        mySeatPlayer.botTakeover ||
        mySeatPlayer.uid !== uid)
  );

  useEffect(() => {
    if (!hydrated || !roomLoaded || !room || !uid) return;

    // Reclaim own seat immediately if returning after disconnect or bot takeover
    if (mySeat !== null && needsReclaim) {
      joinOrReconnectSeat(
        code,
        uid,
        prefs.nickname || mySeatPlayer?.name || "Player",
        deviceId,
        prefs.avatar || "🦁"
      ).catch(() => {});
      return;
    }

    if (mySeat !== null || hasAttemptedAutoJoin.current) return;

    if (prefs.nickname.trim()) {
      hasAttemptedAutoJoin.current = true;
      joinOrReconnectSeat(
        code,
        uid,
        prefs.nickname,
        deviceId,
        prefs.avatar || "🦁"
      ).catch(() => {});
    }
  }, [
    hydrated,
    roomLoaded,
    room,
    uid,
    mySeat,
    needsReclaim,
    mySeatPlayer?.name,
    prefs.nickname,
    prefs.avatar,
    code,
    deviceId,
  ]);

  // 3. Presence tracking via Firebase onDisconnect (with serverTimestamp for 15s timeout)
  const roomCodePresent = Boolean(room?.code);
  useEffect(() => {
    if (!roomCodePresent || mySeat === null) return;
    return attachPresence(code, mySeat);
  }, [code, roomCodePresent, mySeat]);

  // 3a. Spectator presence for 5th/6th visitors watching a full or in-progress room
  const allSeatsFilled = Boolean(
    room && ([0, 1, 2, 3] as SeatIndex[]).every((s) => Boolean(room.seats[String(s)]))
  );
  const isSpectating = Boolean(
    roomLoaded &&
      room &&
      uid &&
      mySeat === null &&
      (room.status !== "lobby" || allSeatsFilled)
  );
  useEffect(() => {
    if (!isSpectating || !uid) return;
    return attachSpectatorPresence(
      code,
      uid,
      prefs.nickname.trim() || "Spectator"
    );
  }, [isSpectating, code, uid, prefs.nickname]);

  // 3a2. Host syncs public matchmaking queue entry
  useEffect(() => {
    if (!isHost || !room) return;
    syncPublicQueueEntry(room);
  }, [isHost, room]);

  // 3a3. Clean up WebRTC voice session on unmount
  useEffect(() => {
    return () => {
      voiceSessionRef.current?.stop();
      voiceSessionRef.current = null;
    };
  }, []);

  // 3b. Auto-delete entire room on server disconnect if this player is the sole online human!
  const onlineHumanCount = room
    ? ([0, 1, 2, 3] as SeatIndex[]).filter((s) => {
        const p = room.seats[String(s)];
        return p && !p.isBot && p.online;
      }).length
    : 0;
  const isSoleOnlineHuman = Boolean(
    roomCodePresent && mySeat !== null && onlineHumanCount <= 1
  );

  useEffect(() => {
    if (!roomCodePresent || mySeat === null) return;
    syncSoloRoomDisconnectCleanup(code, isSoleOnlineHuman);
    return () => {
      // Cancel room-level onDisconnect if cleanly unmounting without solo abandon
      if (!isSoleOnlineHuman) {
        syncSoloRoomDisconnectCleanup(code, false);
      }
    };
  }, [code, roomCodePresent, mySeat, isSoleOnlineHuman]);

  // Play subtle audio cue when any other human player goes offline or reconnects
  const prevOnlineSigRef = useRef<string>("");
  useEffect(() => {
    if (!room) return;
    const sig = ([0, 1, 2, 3] as SeatIndex[])
      .map((s) => {
        const p = room.seats[String(s)];
        if (!p || p.isBot) return "B";
        return p.online ? "1" : "0";
      })
      .join("");
    if (prevOnlineSigRef.current && prevOnlineSigRef.current !== sig) {
      const prevOnlineCount = (prevOnlineSigRef.current.match(/1/g) ?? []).length;
      const currOnlineCount = (sig.match(/1/g) ?? []).length;
      if (currOnlineCount !== prevOnlineCount) {
        soundEngine.playPlayerStatus(currOnlineCount > prevOnlineCount);
      }
    }
    prevOnlineSigRef.current = sig;
  }, [room]);

  // 4. Orchestrator Election (host if online, otherwise first online human seat)
  const game = room?.game ?? null;
  const gamePhase = game?.phase;
  const actionSeq = game?.actionSeq ?? -1;
  const fast = prefs.animationSpeed === "fast";

  const hostSeatPlayer = room
    ? Object.values(room.seats).find((s) => s && s.uid === room.hostUid)
    : null;
  const firstOnlineHumanUid = room
    ? ([0, 1, 2, 3] as SeatIndex[])
        .map((s) => room.seats[String(s)])
        .find((p) => p && !p.isBot && p.online)?.uid ?? null
    : null;
  const isOrchestrator = Boolean(
    uid &&
      (isHost || (!hostSeatPlayer?.online && firstOnlineHumanUid === uid))
  );

  // 5. Orchestrator: 15-Second Offline Timeout -> AI Bot Takeover
  useEffect(() => {
    if (!isOrchestrator || !room || room.status !== "playing") return;

    const timers: number[] = [];
    for (const s of [0, 1, 2, 3] as SeatIndex[]) {
      const p = room.seats[String(s)];
      if (!p || p.isBot || p.online || p.botTakeover || !p.disconnectedAt) {
        continue;
      }
      const elapsed = Date.now() - p.disconnectedAt;
      const waitMs = Math.max(200, OFFLINE_TAKEOVER_MS - elapsed);
      const t = window.setTimeout(() => {
        activateBotTakeover(code, s).catch(() => {});
      }, waitMs);
      timers.push(t);
    }

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [isOrchestrator, room, code]);

  // 6. Orchestrator: Trick Complete Auto-Advance
  useEffect(() => {
    if (!isOrchestrator || !game || game.phase !== "TRICK_COMPLETE") return;
    const delay = fast ? 850 : 1450;
    const timer = window.setTimeout(() => {
      commitTrickAdvance(code, game.actionSeq).catch(() => {});
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isOrchestrator, code, gamePhase, actionSeq, fast, game]);

  // 7. Orchestrator: Auto-Deal Everyone After Blind 5th-8th Trump Card Reveal
  useEffect(() => {
    if (!isOrchestrator || !game || game.phase !== "REVEAL_TRUMP_CARD") return;
    const delay = fast ? 1400 : 2400;
    const timer = window.setTimeout(() => {
      commitBlindTrumpDeal(code, game.actionSeq).catch(() => {});
    }, delay);
    return () => window.clearTimeout(timer);
  }, [isOrchestrator, code, gamePhase, actionSeq, fast, game]);

  // 8. Orchestrator: Smart AI Bot Moves (for permanent bots AND 15s offline bot takeovers!)
  const actingSeatForBot: SeatIndex | null =
    game && (game.phase === "SELECT_TRUMP" || game.phase === "PLAYING")
      ? game.phase === "SELECT_TRUMP"
        ? game.trumpCaller
        : game.currentTurn
      : null;
  const actingPlayerForBot =
    actingSeatForBot !== null
      ? room?.seats[String(actingSeatForBot)] ?? null
      : null;
  const shouldBotPlayNow = Boolean(
    actingPlayerForBot &&
      (actingPlayerForBot.isBot || actingPlayerForBot.botTakeover)
  );

  useEffect(() => {
    if (
      !isOrchestrator ||
      !room ||
      !game ||
      actingSeatForBot === null ||
      !shouldBotPlayNow
    ) {
      return;
    }

    const delay = fast ? 480 : 850;
    const timer = window.setTimeout(() => {
      const hand = game.hands[String(actingSeatForBot)] ?? [];
      if (hand.length === 0) return;

      if (game.phase === "SELECT_TRUMP") {
        const decision = chooseBotTrumpDecision(hand);
        if (decision.type === "BLIND") {
          submitBlindTrumpCard(code, actingSeatForBot, decision.position).catch(
            () => {}
          );
        } else {
          submitTrumpChoice(code, actingSeatForBot, decision.suit).catch(
            () => {}
          );
        }
      } else if (game.phase === "PLAYING" && game.trumpSuit) {
        const card = chooseBotCard(
          hand,
          game.currentTrick,
          game.trumpSuit,
          actingSeatForBot,
          game.trickNumber,
          {
            difficulty: room.settings.botDifficulty,
            playedCardIds: game.playedCardIds,
            knownVoidSuits: game.knownVoidSuits,
          }
        );
        const ledSuit =
          game.currentTrick.length > 0 ? game.currentTrick[0].card.suit : null;
        const isCut =
          ledSuit !== null &&
          ledSuit !== game.trumpSuit &&
          card.suit === game.trumpSuit;
        const botTeam = getTeam(actingSeatForBot);
        const oppTeam = botTeam === "A" ? "B" : "A";
        const reaction = pickBotChatReaction({
          playedCard: card,
          isCut,
          handAfterPlay: hand.filter((c) => c.id !== card.id),
          trumpSuit: game.trumpSuit,
          trickNumber: game.trickNumber,
          myTeamTricks: game.tricksWon[botTeam],
          oppTeamTricks: game.tricksWon[oppTeam],
        });

        submitCardPlay(code, actingSeatForBot, card.id)
          .then(() => {
            if (reaction) {
              sendTableEmote(code, actingSeatForBot, reaction).catch(() => {});
            }
          })
          .catch(() => {});
      }
    }, delay);

    return () => window.clearTimeout(timer);
  }, [
    isOrchestrator,
    code,
    room,
    game,
    gamePhase,
    actionSeq,
    fast,
    actingSeatForBot,
    shouldBotPlayNow,
  ]);

  // 9. Orchestrator: Turn Timer Auto-Move for Online Human Players
  useEffect(() => {
    if (
      !isOrchestrator ||
      !room ||
      !game ||
      actingSeatForBot === null ||
      shouldBotPlayNow
    ) {
      return;
    }
    const limitSec = room.settings.turnTimer;
    if (limitSec <= 0) return;

    const elapsedMs = Date.now() - game.turnStartedAt;
    const remainingMs = Math.max(400, limitSec * 1000 - elapsedMs + 400);

    const timer = window.setTimeout(() => {
      const hand = game.hands[String(actingSeatForBot)] ?? [];
      if (hand.length === 0) return;
      if (game.phase === "SELECT_TRUMP") {
        const suit = chooseBotTrumpSuit(hand);
        submitTrumpChoice(code, actingSeatForBot, suit).catch(() => {});
      } else if (game.phase === "PLAYING" && game.trumpSuit) {
        const card = chooseBotCard(
          hand,
          game.currentTrick,
          game.trumpSuit,
          actingSeatForBot,
          game.trickNumber,
          {
            difficulty: room.settings.botDifficulty,
            playedCardIds: game.playedCardIds,
            knownVoidSuits: game.knownVoidSuits,
          }
        );
        submitCardPlay(code, actingSeatForBot, card.id).catch(() => {});
      }
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [
    isOrchestrator,
    code,
    room,
    game,
    gamePhase,
    actionSeq,
    actingSeatForBot,
    shouldBotPlayNow,
  ]);

  // 10. Auto-delete Finished Match from Firebase RTDB after grace TTL so DB never fills up
  useEffect(() => {
    if (!isOrchestrator || !room || room.status !== "finished") return;
    const finishedAt = room.finishedAt ?? Date.now();
    const waitMs = Math.max(1000, FINISHED_ROOM_TTL_MS - (Date.now() - finishedAt));
    const timer = window.setTimeout(() => {
      deleteRoom(code).catch(() => {});
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [isOrchestrator, room, code]);

  // 11. Record local Personal Career Stats once when match reaches GAME_OVER
  useEffect(() => {
    if (!room || !game || game.phase !== "GAME_OVER" || !game.matchWinner || mySeat === null) {
      return;
    }
    const matchKey = `${room.code}:${game.handNumber}:${game.scores.A}-${game.scores.B}`;
    if (recordedMatchKeyRef.current === matchKey) return;
    recordedMatchKeyRef.current = matchKey;

    const myTeam = getTeam(mySeat);
    const wonMatch = game.matchWinner === myTeam;
    const hadKapothiWin = Boolean(
      game.lastHandResult?.outcomeType === "KAPOTHI" &&
        game.lastHandResult.winnerTeam === myTeam
    );
    const myStats = game.playerStats?.[String(mySeat)];
    recordCompletedMatchStats({
      matchKey,
      wonMatch,
      myTricksWon: myStats?.tricksWon ?? 0,
      myCutsMade: myStats?.cutsMade ?? 0,
      hadKapothiWin,
    });
  }, [room, game, mySeat]);

  const handleToggleVoice = async () => {
    if (!uid || !room) return;
    setVoiceError(null);
    if (voiceActive) {
      voiceSessionRef.current?.stop();
      voiceSessionRef.current = null;
      setVoiceActive(false);
      setVoiceMuted(false);
      setVoicePeerCount(0);
      return;
    }

    const session = new VoiceChatSession(code, uid, (peerUids) => {
      setVoicePeerCount(peerUids.length);
    });
    voiceSessionRef.current = session;

    try {
      const startMuted = voiceMode === "ptt";
      await session.start(startMuted);
      setVoiceActive(true);
      setVoiceMuted(startMuted);
    } catch (err) {
      voiceSessionRef.current = null;
      setVoiceActive(false);
      setVoiceError(
        err instanceof Error ? err.message : "Microphone access denied."
      );
    }
  };

  const handleToggleVoiceMute = () => {
    const nextMuted = !voiceMuted;
    voiceSessionRef.current?.setMuted(nextMuted);
    setVoiceMuted(nextMuted);
  };

  const handleChangeVoiceMode = (mode: "toggle" | "ptt") => {
    setVoiceMode(mode);
    if (voiceActive) {
      const shouldMute = mode === "ptt";
      voiceSessionRef.current?.setMuted(shouldMute);
      setVoiceMuted(shouldMute);
    }
  };

  const handlePttDown = () => {
    if (!voiceActive || voiceMode !== "ptt") return;
    voiceSessionRef.current?.setMuted(false);
    setVoiceMuted(false);
  };

  const handlePttUp = () => {
    if (!voiceActive || voiceMode !== "ptt") return;
    voiceSessionRef.current?.setMuted(true);
    setVoiceMuted(true);
  };

  // Spacebar Push-to-Talk shortcut when in PTT mode (ignored when typing in inputs)
  useEffect(() => {
    if (!voiceActive || voiceMode !== "ptt") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      voiceSessionRef.current?.setMuted(false);
      setVoiceMuted(false);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      voiceSessionRef.current?.setMuted(true);
      setVoiceMuted(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [voiceActive, voiceMode]);

  const handleConfirmInviteName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tempName.trim();
    if (!clean || !uid || joiningSeat) return;
    setJoiningSeat(true);
    try {
      soundEngine.playClick();
      setNickname(clean);
      hasAttemptedAutoJoin.current = true;
      await joinOrReconnectSeat(
        code,
        uid,
        clean,
        deviceId,
        prefs.avatar || "🦁"
      );
    } finally {
      setJoiningSeat(false);
    }
  };

  const handleLeave = async () => {
    voiceSessionRef.current?.stop();
    voiceSessionRef.current = null;
    if (uid && room) {
      await leaveLobbySeat(code, uid, deviceId).catch(() => {});
    }
    router.push("/");
  };

  const handleRoomClosed = () => {
    voiceSessionRef.current?.stop();
    voiceSessionRef.current = null;
    router.push("/");
  };

  const spectatorCount = Object.keys(room?.spectators ?? {}).length;

  return (
    <TableBackdrop lockViewport>
      <TopBar
        roomCode={code}
        onLeave={handleLeave}
        spectatorCount={spectatorCount}
        voiceActive={voiceActive}
        voiceMuted={voiceMuted}
        voiceMode={voiceMode}
        voicePeerCount={voicePeerCount}
        voiceError={voiceError}
        onToggleVoice={mySeat !== null ? handleToggleVoice : undefined}
        onToggleVoiceMute={voiceActive ? handleToggleVoiceMute : undefined}
        onChangeVoiceMode={voiceActive ? handleChangeVoiceMode : undefined}
        onPttDown={handlePttDown}
        onPttUp={handlePttUp}
      />

      {!roomLoaded ? (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-3 text-amber-200">
          <Loader2 className="w-8 h-8 animate-spin" />
          <p className="text-sm font-semibold">{dict.joining}</p>
        </div>
      ) : authError || !room ? (
        <div className="relative z-10 flex-1 flex items-center justify-center p-4">
          <div className="glass-panel max-w-md w-full rounded-3xl border border-rose-400/35 p-6 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-rose-400 mx-auto" />
            <h1 className="text-lg font-extrabold text-white">
              {authError ?? dict.roomNotFound}
            </h1>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-5 py-2.5 text-sm font-bold text-slate-950 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              {dict.backHome}
            </button>
          </div>
        </div>
      ) : room.game && room.status !== "lobby" ? (
        <GameTable
          room={room}
          game={room.game}
          uid={uid ?? ""}
          mySeat={mySeat}
          onRoomClosed={handleRoomClosed}
        />
      ) : (
        <LobbyView
          room={room}
          uid={uid ?? ""}
          deviceId={deviceId}
          mySeat={mySeat}
          nickname={prefs.nickname || tempName || "Player"}
          onRoomClosed={handleRoomClosed}
        />
      )}

      {/* Nickname Onboarding Modal for Direct Invite Link Visitors */}
      {needsName && room ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <motion.form
            onSubmit={handleConfirmInviteName}
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="invite-name-title"
            className="w-full max-w-sm rounded-3xl border border-amber-400/40 bg-[#0b1512]/95 p-6 text-center text-white shadow-2xl space-y-4"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/omi-logo.png"
              alt="Omi"
              className="w-16 h-16 mx-auto object-contain"
            />
            <div>
              <h2 id="invite-name-title" className="text-xl font-black text-amber-200">
                {dict.welcomeToRoom(room.code)}
              </h2>
              <p className="text-xs text-white/65 mt-1">
                {dict.enterNameToJoin}
              </p>
            </div>
            <input
              id="invite-name"
              type="text"
              autoFocus
              aria-label={dict.nicknameLabel}
              maxLength={20}
              value={tempName}
              onChange={(e) => setTempName(e.target.value)}
              placeholder={dict.nicknamePlaceholder}
              className="w-full rounded-xl border border-white/15 bg-black/45 px-4 py-3 text-center text-base font-bold text-white placeholder:text-white/35 focus:border-amber-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!tempName.trim() || joiningSeat}
              className="w-full rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 py-3 text-sm font-black text-slate-950 transition"
            >
              {dict.joinTable}
            </button>
          </motion.form>
        </div>
      ) : null}
    </TableBackdrop>
  );
}
