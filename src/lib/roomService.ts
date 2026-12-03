import {
  get,
  onDisconnect,
  onValue,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  set,
  update,
} from "firebase/database";
import { ensureAnonymousUser, getFirebaseDb } from "./firebase";
import {
  advanceAfterTrick,
  applyBlindTrumpCardSelection,
  applyCardPlay,
  applyTrumpSelection,
  createEmptyPlayerStats,
  createHandState,
  finalizeBlindTrumpDeal,
  startNextHand,
  TARGET_TOKENS,
} from "./omiEngine";
import type {
  BlindCardPosition,
  Card,
  EmoteEvent,
  EmoteKey,
  GameState,
  MemeEvent,
  MemeId,
  PlayerMatchStats,
  RoomData,
  RoomSettings,
  SeatIndex,
  SeatPlayer,
  SpectatorPlayer,
  Suit,
  TrickPlay,
} from "./types";

const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BOT_NAMES = ["Kasun", "Nimali", "Ruwan", "Tharushi", "Dilshan", "Chathuri"];
const BOT_AVATARS = ["🤖", "🐯", "🦚", "🦊", "🦁", "⚡"];
const DEVICE_ID_KEY = "omi_device_id_v1";

export const OFFLINE_TAKEOVER_MS = 15_000;
export const FINISHED_ROOM_TTL_MS = 45_000;

export function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 12) return existing;
    const generated =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function generateRoomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return code;
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function normalizeCards(val: unknown): Card[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean) as Card[];
  if (typeof val === "object") {
    return Object.values(val as Record<string, Card>).filter(Boolean);
  }
  return [];
}

function normalizeStringList<T extends string = string>(val: unknown): T[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean) as T[];
  if (typeof val === "object") {
    return Object.values(val as Record<string, T>).filter(Boolean);
  }
  return [];
}

function normalizeWonTricks(val: unknown): Card[][] {
  if (!val) return [];
  const list = Array.isArray(val)
    ? val
    : typeof val === "object"
    ? Object.values(val as Record<string, unknown>)
    : [];
  return list
    .map((trick) => normalizeCards(trick))
    .filter((cards) => cards.length > 0);
}

function normalizeTrick(val: unknown): TrickPlay[] {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean) as TrickPlay[];
  if (typeof val === "object") {
    return Object.values(val as Record<string, TrickPlay>).filter(Boolean);
  }
  return [];
}

export function normalizeGameState(
  raw: GameState | null | undefined
): GameState | null {
  if (!raw) return null;
  const handsObj = (raw.hands ?? {}) as Record<string, unknown>;
  const pendingObj = raw.pendingSecondDeal as
    | Record<string, unknown>
    | null
    | undefined;
  const wonObj = (raw.wonTricksBySeat ?? {}) as Record<string, unknown>;
  const voidsObj = (raw.knownVoidSuits ?? {}) as Record<string, unknown>;
  const statsObj = (raw.playerStats ?? {}) as Record<
    string,
    Partial<PlayerMatchStats> | undefined
  >;
  const emptyStats = createEmptyPlayerStats();

  return {
    phase: raw.phase,
    handNumber: raw.handNumber ?? 1,
    targetScore: raw.targetScore ?? TARGET_TOKENS,
    dealerSeat: (raw.dealerSeat ?? 3) as SeatIndex,
    trumpCaller: (raw.trumpCaller ?? 0) as SeatIndex,
    trumpSuit: raw.trumpSuit ?? null,
    revealedTrumpCard: raw.revealedTrumpCard ?? null,
    revealedTrumpCardPosition: raw.revealedTrumpCardPosition ?? null,
    currentTurn: (raw.currentTurn ?? 0) as SeatIndex,
    turnStartedAt: raw.turnStartedAt ?? Date.now(),
    trickNumber: raw.trickNumber ?? 1,
    trickLeader: (raw.trickLeader ?? 0) as SeatIndex,
    currentTrick: normalizeTrick(raw.currentTrick),
    lastTrickWinner:
      raw.lastTrickWinner === undefined ? null : raw.lastTrickWinner,
    lastTrickWinningCardId: raw.lastTrickWinningCardId ?? null,
    lastTrickCut: Boolean(raw.lastTrickCut),
    lastTrickHighCut: Boolean(raw.lastTrickHighCut),
    hands: {
      "0": normalizeCards(handsObj["0"]),
      "1": normalizeCards(handsObj["1"]),
      "2": normalizeCards(handsObj["2"]),
      "3": normalizeCards(handsObj["3"]),
    },
    pendingSecondDeal: pendingObj
      ? {
          "0": normalizeCards(pendingObj["0"]),
          "1": normalizeCards(pendingObj["1"]),
          "2": normalizeCards(pendingObj["2"]),
          "3": normalizeCards(pendingObj["3"]),
        }
      : null,
    wonTricksBySeat: {
      "0": normalizeWonTricks(wonObj["0"]),
      "1": normalizeWonTricks(wonObj["1"]),
      "2": normalizeWonTricks(wonObj["2"]),
      "3": normalizeWonTricks(wonObj["3"]),
    },
    playedCardIds: normalizeStringList<string>(raw.playedCardIds),
    knownVoidSuits: {
      "0": normalizeStringList<Suit>(voidsObj["0"]),
      "1": normalizeStringList<Suit>(voidsObj["1"]),
      "2": normalizeStringList<Suit>(voidsObj["2"]),
      "3": normalizeStringList<Suit>(voidsObj["3"]),
    },
    playerStats: {
      "0": { ...emptyStats["0"], ...(statsObj["0"] ?? {}) },
      "1": { ...emptyStats["1"], ...(statsObj["1"] ?? {}) },
      "2": { ...emptyStats["2"], ...(statsObj["2"] ?? {}) },
      "3": { ...emptyStats["3"], ...(statsObj["3"] ?? {}) },
    },
    tricksWon: {
      A: raw.tricksWon?.A ?? 0,
      B: raw.tricksWon?.B ?? 0,
    },
    scores: {
      A: raw.scores?.A ?? 0,
      B: raw.scores?.B ?? 0,
    },
    carryOverBonus: raw.carryOverBonus ?? 0,
    lastHandResult: raw.lastHandResult ?? null,
    matchWinner: raw.matchWinner ?? null,
    actionSeq: raw.actionSeq ?? 0,
  };
}

export function normalizeRoomData(
  raw: RoomData | null | undefined
): RoomData | null {
  if (!raw || !raw.code) return null;
  const seatsRaw = (raw.seats ?? {}) as Record<
    string,
    SeatPlayer | null | undefined
  >;
  return {
    code: raw.code,
    hostUid: raw.hostUid,
    status: raw.status ?? "lobby",
    createdAt: raw.createdAt ?? Date.now(),
    updatedAt: raw.updatedAt ?? Date.now(),
    finishedAt: raw.finishedAt ?? null,
    settings: {
      turnTimer: raw.settings?.turnTimer ?? 30,
      kapothiLabel: raw.settings?.kapothiLabel ?? "kapothi",
      targetScore: raw.settings?.targetScore ?? 10,
      botDifficulty: raw.settings?.botDifficulty ?? "pro",
      isPublic: Boolean(raw.settings?.isPublic),
    },
    seats: {
      "0": seatsRaw["0"] ?? null,
      "1": seatsRaw["1"] ?? null,
      "2": seatsRaw["2"] ?? null,
      "3": seatsRaw["3"] ?? null,
    },
    spectators: raw.spectators ?? {},
    game: normalizeGameState(raw.game),
    emotes: raw.emotes ?? {},
    activeMeme: raw.activeMeme ?? null,
  };
}

export function findPlayerSeat(
  room: RoomData | null,
  uid: string | null,
  deviceId?: string | null
): SeatIndex | null {
  if (!room) return null;
  for (const s of [0, 1, 2, 3] as SeatIndex[]) {
    const p = room.seats[String(s)];
    if (!p || p.isBot) continue;
    if (uid && p.uid === uid) return s;
    if (deviceId && p.deviceId && p.deviceId === deviceId) return s;
  }
  return null;
}

export async function createRoom(
  playerName: string,
  avatar = "🦁",
  isPublic = false
): Promise<string> {
  const user = await ensureAnonymousUser();
  const db = getFirebaseDb();
  const deviceId = getOrCreateDeviceId();
  const cleanName = playerName.trim().slice(0, 20) || "Player";

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode();
    const roomRef = ref(db, `rooms/${code}`);
    const existing = await get(roomRef);
    if (existing.exists()) continue;

    const now = Date.now();
    const initialRoom: RoomData = {
      code,
      hostUid: user.uid,
      status: "lobby",
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      settings: {
        turnTimer: 30,
        kapothiLabel: "kapothi",
        targetScore: 10,
        botDifficulty: "pro",
        isPublic,
      },
      seats: {
        "0": {
          uid: user.uid,
          name: cleanName,
          avatar,
          isBot: false,
          online: true,
          joinedAt: now,
          deviceId,
          disconnectedAt: null,
          botTakeover: false,
        },
        "1": null,
        "2": null,
        "3": null,
      },
      game: null,
    };

    await set(roomRef, initialRoom);

    if (isPublic) {
      const qRef = ref(db, `publicQueue/${code}`);
      await set(qRef, { code, openSeats: 3, updatedAt: now }).catch(() => {});
      onDisconnect(qRef).remove().catch(() => {});
    }

    return code;
  }

  throw new Error("Could not allocate a unique room code. Please try again.");
}

/**
 * Quick Public Matchmaking ("Find Open Table"):
 * Scans `/publicQueue` for an open public lobby (< 4 players, updated recently);
 * if none exists, creates a new public lobby so the next player joins immediately!
 */
export async function findOrCreatePublicRoom(
  playerName: string,
  avatar = "🦁"
): Promise<string> {
  await ensureAnonymousUser();
  const db = getFirebaseDb();
  const snap = await get(ref(db, "publicQueue"));

  if (snap.exists()) {
    const entries = snap.val() as Record<
      string,
      { code: string; openSeats: number; updatedAt: number }
    >;
    const now = Date.now();

    for (const [code, entry] of Object.entries(entries)) {
      if (!entry || now - (entry.updatedAt ?? 0) > 10 * 60 * 1000) {
        remove(ref(db, `publicQueue/${code}`)).catch(() => {});
        continue;
      }

      const roomSnap = await get(ref(db, `rooms/${code}`));
      if (!roomSnap.exists()) {
        remove(ref(db, `publicQueue/${code}`)).catch(() => {});
        continue;
      }

      const room = normalizeRoomData(roomSnap.val() as RoomData);
      if (!room || room.status !== "lobby" || !room.settings.isPublic) {
        remove(ref(db, `publicQueue/${code}`)).catch(() => {});
        continue;
      }

      const openCount = ([0, 1, 2, 3] as SeatIndex[]).filter(
        (s) => room.seats[String(s)] === null
      ).length;

      if (openCount > 0) {
        return code;
      } else {
        remove(ref(db, `publicQueue/${code}`)).catch(() => {});
      }
    }
  }

  return createRoom(playerName, avatar, true);
}

/**
 * Keeps `/publicQueue/{code}` cleanly in sync (and deletes it when private, full, or playing).
 */
export function syncPublicQueueEntry(room: RoomData): void {
  const db = getFirebaseDb();
  const qRef = ref(db, `publicQueue/${room.code}`);
  const openCount = ([0, 1, 2, 3] as SeatIndex[]).filter(
    (s) => room.seats[String(s)] === null
  ).length;

  if (room.status === "lobby" && room.settings.isPublic && openCount > 0) {
    set(qRef, {
      code: room.code,
      openSeats: openCount,
      updatedAt: Date.now(),
    }).catch(() => {});
    onDisconnect(qRef).remove().catch(() => {});
  } else {
    onDisconnect(qRef).cancel().catch(() => {});
    remove(qRef).catch(() => {});
  }
}

export async function checkRoomExists(code: string): Promise<boolean> {
  await ensureAnonymousUser();
  const db = getFirebaseDb();
  const normalized = normalizeCode(code);
  if (normalized.length !== 6) return false;
  const snap = await get(ref(db, `rooms/${normalized}/code`));
  return snap.exists();
}

export function subscribeToRoom(
  code: string,
  callback: (room: RoomData | null) => void
): () => void {
  const db = getFirebaseDb();
  const roomRef = ref(db, `rooms/${code}`);
  return onValue(roomRef, (snap) => {
    const data = snap.val() as RoomData | null;
    callback(normalizeRoomData(data));
  });
}

export async function joinOrReconnectSeat(
  code: string,
  uid: string,
  playerName: string,
  deviceId: string,
  avatar = "🦁"
): Promise<{ seated: boolean; seat: SeatIndex | null }> {
  const db = getFirebaseDb();
  const cleanName = playerName.trim().slice(0, 20) || "Player";
  let assignedSeat: SeatIndex | null = null;

  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room) return current;

    const existingSeat = findPlayerSeat(room, uid, deviceId);
    if (existingSeat !== null) {
      const seatKey = String(existingSeat);
      const seatObj = room.seats[seatKey];
      if (seatObj) {
        const wasHost = room.hostUid === seatObj.uid;
        room.seats[seatKey] = {
          ...seatObj,
          uid,
          deviceId: seatObj.deviceId ?? deviceId,
          name: cleanName || seatObj.name,
          avatar: avatar || seatObj.avatar || "🦁",
          online: true,
          disconnectedAt: null,
          botTakeover: false,
        };
        if (wasHost) {
          room.hostUid = uid;
        }
      }
      assignedSeat = existingSeat;
      room.updatedAt = Date.now();
      return room;
    }

    if (room.status !== "lobby") {
      assignedSeat = null;
      return room;
    }

    for (const s of [0, 1, 2, 3] as SeatIndex[]) {
      if (!room.seats[String(s)]) {
        room.seats[String(s)] = {
          uid,
          name: cleanName,
          avatar,
          isBot: false,
          online: true,
          joinedAt: Date.now(),
          deviceId,
          disconnectedAt: null,
          botTakeover: false,
        };
        assignedSeat = s;
        room.updatedAt = Date.now();
        return room;
      }
    }

    assignedSeat = null;
    return room;
  });

  if (assignedSeat !== null) {
    // Ensure we aren't simultaneously listed as a spectator
    remove(ref(db, `rooms/${code}/spectators/${uid}`)).catch(() => {});
  }

  return { seated: assignedSeat !== null, seat: assignedSeat };
}

export function attachSpectatorPresence(
  code: string,
  uid: string,
  name: string,
  avatar = "👀"
): () => void {
  const db = getFirebaseDb();
  const connectedRef = ref(db, ".info/connected");
  const specRef = ref(db, `rooms/${code}/spectators/${uid}`);

  const unsub = onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      onDisconnect(specRef).remove().catch(() => {});
      const entry: SpectatorPlayer = {
        uid,
        name: name.trim().slice(0, 20) || "Spectator",
        avatar,
        joinedAt: Date.now(),
      };
      set(specRef, entry).catch(() => {});
    }
  });

  return () => {
    unsub();
    remove(specRef).catch(() => {});
  };
}

export async function switchSeat(
  code: string,
  uid: string,
  playerName: string,
  targetSeat: SeatIndex,
  deviceId: string,
  avatar = "🦁"
): Promise<void> {
  const db = getFirebaseDb();
  const cleanName = playerName.trim().slice(0, 20) || "Player";

  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;

    const targetKey = String(targetSeat);
    if (room.seats[targetKey]) return current;

    const currentSeat = findPlayerSeat(room, uid, deviceId);
    const existingAvatar =
      (currentSeat !== null && room.seats[String(currentSeat)]?.avatar) ||
      avatar;
    if (currentSeat !== null) {
      room.seats[String(currentSeat)] = null;
    }

    room.seats[targetKey] = {
      uid,
      name: cleanName,
      avatar: existingAvatar,
      isBot: false,
      online: true,
      joinedAt: Date.now(),
      deviceId,
      disconnectedAt: null,
      botTakeover: false,
    };
    room.updatedAt = Date.now();
    return room;
  });

  remove(ref(db, `rooms/${code}/spectators/${uid}`)).catch(() => {});
}

export async function deleteRoom(code: string): Promise<void> {
  const db = getFirebaseDb();
  await Promise.all([
    remove(ref(db, `rooms/${code}`)).catch(() => {}),
    remove(ref(db, `publicQueue/${code}`)).catch(() => {}),
  ]);
}

export async function leaveLobbySeat(
  code: string,
  uid: string,
  deviceId?: string | null
): Promise<void> {
  const db = getFirebaseDb();
  let shouldDelete = false;

  await remove(ref(db, `rooms/${code}/spectators/${uid}`)).catch(() => {});

  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room) return current;

    const seat = findPlayerSeat(room, uid, deviceId);
    if (seat !== null) {
      if (room.status === "lobby" || room.status === "finished") {
        room.seats[String(seat)] = null;
        if (room.hostUid === uid) {
          const nextHuman = ([0, 1, 2, 3] as SeatIndex[])
            .map((s) => room.seats[String(s)])
            .find((p) => p && !p.isBot);
          if (nextHuman) {
            room.hostUid = nextHuman.uid;
          }
        }
      } else {
        const existing = room.seats[String(seat)];
        if (existing) {
          room.seats[String(seat)] = {
            ...existing,
            online: false,
            disconnectedAt: Date.now(),
          };
        }
      }
    }

    const remainingHumans = ([0, 1, 2, 3] as SeatIndex[])
      .map((s) => room.seats[String(s)])
      .filter((p) => p && !p.isBot);

    const anyOnlineHuman = remainingHumans.some((p) => p?.online);

    if (remainingHumans.length === 0 || !anyOnlineHuman) {
      shouldDelete = true;
      return null;
    }

    room.updatedAt = Date.now();
    return room;
  });

  if (shouldDelete) {
    await deleteRoom(code).catch(() => {});
  }
}

export function syncSoloRoomDisconnectCleanup(
  code: string,
  isSoleOnlineHuman: boolean
): void {
  const db = getFirebaseDb();
  const roomRef = ref(db, `rooms/${code}`);
  const qRef = ref(db, `publicQueue/${code}`);
  if (isSoleOnlineHuman) {
    onDisconnect(roomRef).remove().catch(() => {});
    onDisconnect(qRef).remove().catch(() => {});
  } else {
    onDisconnect(roomRef).cancel().catch(() => {});
  }
}

export function attachPresence(code: string, seat: SeatIndex): () => void {
  const db = getFirebaseDb();
  const connectedRef = ref(db, ".info/connected");
  const seatRef = ref(db, `rooms/${code}/seats/${seat}`);

  const unsub = onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      onDisconnect(seatRef)
        .update({
          online: false,
          disconnectedAt: serverTimestamp(),
        })
        .catch(() => {});

      update(seatRef, {
        online: true,
        disconnectedAt: null,
        botTakeover: false,
      }).catch(() => {});
    }
  });

  return () => {
    unsub();
  };
}

export async function activateBotTakeover(
  code: string,
  seat: SeatIndex
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}/seats/${seat}`), (current) => {
    const player = current as SeatPlayer | null;
    if (!player || player.isBot || player.online || player.botTakeover) {
      return current;
    }
    return {
      ...player,
      botTakeover: true,
    };
  });
}

export async function addBotToSeat(
  code: string,
  seat: SeatIndex
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;
    if (room.seats[String(seat)]) return current;

    const usedNames = new Set(
      Object.values(room.seats)
        .filter(Boolean)
        .map((p) => p!.name)
    );
    const botIdx = BOT_NAMES.findIndex((n) => !usedNames.has(n));
    const botBase = botIdx >= 0 ? BOT_NAMES[botIdx] : `Bot ${seat + 1}`;
    const botAvatar = BOT_AVATARS[(botIdx >= 0 ? botIdx : seat) % BOT_AVATARS.length];

    room.seats[String(seat)] = {
      uid: `bot_${seat}_${Date.now()}`,
      name: botBase,
      avatar: botAvatar,
      isBot: true,
      online: true,
      joinedAt: Date.now(),
      deviceId: null,
      disconnectedAt: null,
      botTakeover: false,
    };
    room.updatedAt = Date.now();
    return room;
  });
}

export async function removeBotFromSeat(
  code: string,
  seat: SeatIndex
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;
    const player = room.seats[String(seat)];
    if (!player || !player.isBot) return current;
    room.seats[String(seat)] = null;
    room.updatedAt = Date.now();
    return room;
  });
}

export async function fillEmptySeatsWithBots(code: string): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;

    const usedNames = new Set(
      Object.values(room.seats)
        .filter(Boolean)
        .map((p) => p!.name)
    );

    for (const s of [0, 1, 2, 3] as SeatIndex[]) {
      if (!room.seats[String(s)]) {
        const botIdx = BOT_NAMES.findIndex((n) => !usedNames.has(n));
        const botBase = botIdx >= 0 ? BOT_NAMES[botIdx] : `Bot ${s + 1}`;
        usedNames.add(botBase);
        room.seats[String(s)] = {
          uid: `bot_${s}_${Date.now()}_${s}`,
          name: botBase,
          avatar: BOT_AVATARS[(botIdx >= 0 ? botIdx : s) % BOT_AVATARS.length],
          isBot: true,
          online: true,
          joinedAt: Date.now(),
          deviceId: null,
          disconnectedAt: null,
          botTakeover: false,
        };
      }
    }
    room.updatedAt = Date.now();
    return room;
  });
}

export async function swapSeats(
  code: string,
  fromSeat: SeatIndex,
  toSeat: SeatIndex
): Promise<void> {
  if (fromSeat === toSeat) return;
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;

    const fromKey = String(fromSeat);
    const toKey = String(toSeat);
    const temp = room.seats[fromKey];
    room.seats[fromKey] = room.seats[toKey];
    room.seats[toKey] = temp;
    room.updatedAt = Date.now();
    return room;
  });
}

export async function shuffleTeams(code: string): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || room.status !== "lobby") return current;

    const seats: (SeatPlayer | null)[] = [
      room.seats["0"],
      room.seats["1"],
      room.seats["2"],
      room.seats["3"],
    ];

    const occupiedCount = seats.filter(Boolean).length;
    if (occupiedCount < 2) return current;

    const beforeSig = seats.map((s) => s?.uid ?? "").join("|");
    let shuffled = [...seats];
    for (let attempt = 0; attempt < 4; attempt++) {
      shuffled = [...seats];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      if (shuffled.map((s) => s?.uid ?? "").join("|") !== beforeSig) break;
    }

    room.seats["0"] = shuffled[0];
    room.seats["1"] = shuffled[1];
    room.seats["2"] = shuffled[2];
    room.seats["3"] = shuffled[3];
    room.updatedAt = Date.now();
    return room;
  });
}

export async function updateRoomSettings(
  code: string,
  partial: Partial<RoomSettings>
): Promise<void> {
  const db = getFirebaseDb();
  await update(ref(db, `rooms/${code}/settings`), partial);
}

export async function startMatch(code: string): Promise<void> {
  const db = getFirebaseDb();
  await remove(ref(db, `publicQueue/${code}`)).catch(() => {});

  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room) return current;
    const allFilled = ([0, 1, 2, 3] as SeatIndex[]).every(
      (s) => room.seats[String(s)] !== null
    );
    if (!allFilled) return current;

    const initialDealer: SeatIndex = 3;
    room.status = "playing";
    room.finishedAt = null;
    room.game = createHandState({
      handNumber: 1,
      dealerSeat: initialDealer,
      scores: { A: 0, B: 0 },
      carryOverBonus: 0,
      actionSeq: 0,
      targetScore: room.settings.targetScore ?? 10,
      playerStats: createEmptyPlayerStats(),
      now: Date.now(),
    });
    room.updatedAt = Date.now();
    return room;
  });
}

export async function submitTrumpChoice(
  code: string,
  seat: SeatIndex,
  suit: Suit
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}/game`), (current) => {
    const game = normalizeGameState(current as GameState | null);
    if (!game || game.phase !== "SELECT_TRUMP" || game.trumpCaller !== seat) {
      return current;
    }
    return applyTrumpSelection(game, seat, suit, Date.now());
  });
}

export async function submitBlindTrumpCard(
  code: string,
  seat: SeatIndex,
  position: BlindCardPosition
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}/game`), (current) => {
    const game = normalizeGameState(current as GameState | null);
    if (!game || game.phase !== "SELECT_TRUMP" || game.trumpCaller !== seat) {
      return current;
    }
    try {
      return applyBlindTrumpCardSelection(game, seat, position, Date.now());
    } catch {
      return current;
    }
  });
}

export async function commitBlindTrumpDeal(
  code: string,
  expectedActionSeq: number
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}/game`), (current) => {
    const game = normalizeGameState(current as GameState | null);
    if (
      !game ||
      game.phase !== "REVEAL_TRUMP_CARD" ||
      game.actionSeq !== expectedActionSeq
    ) {
      return current;
    }
    return finalizeBlindTrumpDeal(game, Date.now());
  });
}

export async function submitCardPlay(
  code: string,
  seat: SeatIndex,
  cardId: string
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (
      !room ||
      !room.game ||
      room.game.phase !== "PLAYING" ||
      room.game.currentTurn !== seat
    ) {
      return current;
    }
    try {
      const nextGame = applyCardPlay(room.game, seat, cardId, Date.now());
      room.game = nextGame;
      if (nextGame.phase === "GAME_OVER") {
        room.status = "finished";
        room.finishedAt = Date.now();
      }
      room.updatedAt = Date.now();
      return room;
    } catch {
      return current;
    }
  });
}

export async function commitTrickAdvance(
  code: string,
  expectedActionSeq: number
): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room || !room.game) return current;
    if (
      room.game.phase !== "TRICK_COMPLETE" ||
      room.game.actionSeq !== expectedActionSeq
    ) {
      return current;
    }
    const nextGame = advanceAfterTrick(room.game, Date.now());
    room.game = nextGame;
    if (nextGame.phase === "GAME_OVER") {
      room.status = "finished";
      room.finishedAt = Date.now();
    }
    room.updatedAt = Date.now();
    return room;
  });
}

export async function dealNextHand(code: string): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}/game`), (current) => {
    const game = normalizeGameState(current as GameState | null);
    if (!game || game.phase !== "HAND_SUMMARY") return current;
    return startNextHand(game, Date.now());
  });
}

export async function returnRoomToLobby(code: string): Promise<void> {
  const db = getFirebaseDb();
  await runTransaction(ref(db, `rooms/${code}`), (current) => {
    const room = normalizeRoomData(current as RoomData | null);
    if (!room) return current;
    room.status = "lobby";
    room.finishedAt = null;
    room.game = null;
    room.updatedAt = Date.now();
    return room;
  });
}

export async function sendTableEmote(
  code: string,
  seat: SeatIndex,
  emoteKey: EmoteKey
): Promise<void> {
  const db = getFirebaseDb();
  const now = Date.now();
  const emote: EmoteEvent = {
    id: `${seat}_${now}`,
    seat,
    emoteKey,
    timestamp: now,
  };
  await set(ref(db, `rooms/${code}/emotes/${seat}`), emote);
}

export async function sendCustomChatMessage(
  code: string,
  seat: SeatIndex,
  rawText: string
): Promise<void> {
  const clean = rawText.trim().slice(0, 60);
  if (!clean) return;
  const db = getFirebaseDb();
  const now = Date.now();
  const emote: EmoteEvent = {
    id: `${seat}_${now}`,
    seat,
    customText: clean,
    timestamp: now,
  };
  await set(ref(db, `rooms/${code}/emotes/${seat}`), emote);
}

export async function sendTableMeme(
  code: string,
  seat: SeatIndex,
  senderName: string,
  memeId: MemeId
): Promise<void> {
  const db = getFirebaseDb();
  const now = Date.now();
  const meme: MemeEvent = {
    id: `meme_${seat}_${now}`,
    seat,
    senderName,
    memeId,
    timestamp: now,
  };
  await set(ref(db, `rooms/${code}/activeMeme`), meme);
}
