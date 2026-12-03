import type {
  BlindCardPosition,
  BotDifficulty,
  Card,
  EmoteKey,
  GameState,
  HandResult,
  PlayerMatchStats,
  Rank,
  RevokeInfo,
  SeatIndex,
  Suit,
  TargetScoreOption,
  TeamId,
  TrickPlay,
} from "./types";

export const SUITS: readonly Suit[] = ["S", "H", "D", "C"] as const;

export const RANKS: readonly Rank[] = [
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
  "A",
] as const;

export const RANK_VALUE: Record<Rank, number> = {
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

export const SUIT_ORDER: Record<Suit, number> = {
  S: 0,
  H: 1,
  C: 2,
  D: 3,
};

export const TARGET_TOKENS: TargetScoreOption = 10;
export const TOTAL_KETA_TOKENS = 20;
export const REVOKE_PENALTY_TOKENS = 2;

export function createEmptyPlayerStats(): Record<string, PlayerMatchStats> {
  return {
    "0": { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    "1": { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    "2": { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    "3": { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
  };
}

/**
 * Team A: Seats 0 & 2 (partners across the table)
 * Team B: Seats 1 & 3 (partners across the table)
 */
export function getTeam(seat: SeatIndex): TeamId {
  return seat === 0 || seat === 2 ? "A" : "B";
}

export function getOpposingTeam(team: TeamId): TeamId {
  return team === "A" ? "B" : "A";
}

export function getPartnerSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 2) % 4) as SeatIndex;
}

/**
 * Counter-clockwise (anti-clockwise) turn & dealing direction:
 * Seat 0 (Bottom) -> Seat 1 (Right) -> Seat 2 (Top) -> Seat 3 (Left) -> Seat 0
 */
export function nextSeatCCW(seat: SeatIndex): SeatIndex {
  return ((seat + 1) % 4) as SeatIndex;
}

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: `${rank}${suit}`, suit, rank });
    }
  }
  return deck;
}

export function shuffleDeck(cards: Card[]): Card[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function sortHand(cards: Card[], trumpSuit: Suit | null = null): Card[] {
  return [...cards].sort((a, b) => {
    if (trumpSuit) {
      const aIsTrump = a.suit === trumpSuit;
      const bIsTrump = b.suit === trumpSuit;
      if (aIsTrump && !bIsTrump) return -1;
      if (!aIsTrump && bIsTrump) return 1;
    }
    if (a.suit !== b.suit) {
      return SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
    }
    return RANK_VALUE[b.rank] - RANK_VALUE[a.rank];
  });
}

/**
 * Fair-Play Trump Strength Rule:
 * A player's trump hand is considered too weak to play if:
 * - They have 0 trump cards, OR
 * - They have 2 or fewer trump cards AND all of them are strictly below Jack (10, 9, 8, 7).
 */
export function isPlayerTrumpWeak(hand: Card[], trumpSuit: Suit): boolean {
  const trumps = hand.filter((c) => c.suit === trumpSuit);
  if (trumps.length === 0) return true;
  if (trumps.length <= 2) {
    return trumps.every((c) => RANK_VALUE[c.rank] < RANK_VALUE["J"]);
  }
  return false;
}

export function isTeamPlayableForTrump(
  seat1Hand: Card[],
  seat2Hand: Card[],
  trumpSuit: Suit
): boolean {
  return (
    !isPlayerTrumpWeak(seat1Hand, trumpSuit) ||
    !isPlayerTrumpWeak(seat2Hand, trumpSuit)
  );
}

function dealRemainingHandsFairly(
  fixedHands: Record<string, Card[]>,
  unseenPool: Card[],
  trumpSuit: Suit
): Record<string, Card[]> {
  const buildFromPool = (pool: Card[]): Record<string, Card[]> => {
    const result: Record<string, Card[]> = {};
    let idx = 0;
    for (const s of ["0", "1", "2", "3"]) {
      const fixed = fixedHands[s] ?? [];
      const need = Math.max(0, 8 - fixed.length);
      result[s] = sortHand(
        [...fixed, ...pool.slice(idx, idx + need)],
        trumpSuit
      );
      idx += need;
    }
    return result;
  };

  let candidate = buildFromPool(shuffleDeck(unseenPool));
  for (let attempt = 0; attempt < 80; attempt++) {
    const teamAOk = isTeamPlayableForTrump(
      candidate["0"],
      candidate["2"],
      trumpSuit
    );
    const teamBOk = isTeamPlayableForTrump(
      candidate["1"],
      candidate["3"],
      trumpSuit
    );
    if (teamAOk && teamBOk) {
      return candidate;
    }
    candidate = buildFromPool(shuffleDeck(unseenPool));
  }

  return candidate;
}

export function createHandState(params: {
  handNumber: number;
  dealerSeat: SeatIndex;
  scores: Record<TeamId, number>;
  carryOverBonus: number;
  actionSeq: number;
  targetScore?: TargetScoreOption;
  playerStats?: Record<string, PlayerMatchStats>;
  now?: number;
}): GameState {
  const deck = shuffleDeck(createDeck());
  const trumpCaller = nextSeatCCW(params.dealerSeat);

  const stage1Hands: Record<string, Card[]> = {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
  };
  const pending: Record<string, Card[]> = {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
  };

  stage1Hands[String(trumpCaller)] = sortHand(deck.slice(0, 4));
  pending[String(trumpCaller)] = deck.slice(4, 8);

  let idx = 8;
  let seat = nextSeatCCW(trumpCaller);
  for (let p = 0; p < 3; p++) {
    pending[String(seat)] = deck.slice(idx, idx + 8);
    idx += 8;
    seat = nextSeatCCW(seat);
  }

  return {
    phase: "SELECT_TRUMP",
    handNumber: params.handNumber,
    targetScore: params.targetScore ?? TARGET_TOKENS,
    dealerSeat: params.dealerSeat,
    trumpCaller,
    trumpSuit: null,
    revealedTrumpCard: null,
    revealedTrumpCardPosition: null,
    currentTurn: trumpCaller,
    turnStartedAt: params.now ?? Date.now(),
    trickNumber: 1,
    trickLeader: trumpCaller,
    currentTrick: [],
    lastTrickWinner: null,
    lastTrickWinningCardId: null,
    lastTrickCut: false,
    lastTrickHighCut: false,
    hands: stage1Hands,
    pendingSecondDeal: pending,
    wonTricksBySeat: { "0": [], "1": [], "2": [], "3": [] },
    playedCardIds: [],
    knownVoidSuits: { "0": [], "1": [], "2": [], "3": [] },
    playerStats: params.playerStats ?? createEmptyPlayerStats(),
    tricksWon: { A: 0, B: 0 },
    scores: { ...params.scores },
    carryOverBonus: params.carryOverBonus,
    lastHandResult: null,
    matchWinner: null,
    actionSeq: params.actionSeq + 1,
  };
}

export function applyTrumpSelection(
  state: GameState,
  seat: SeatIndex,
  suit: Suit,
  now = Date.now()
): GameState {
  if (state.phase !== "SELECT_TRUMP") {
    throw new Error("Cannot select trump outside SELECT_TRUMP phase.");
  }
  if (seat !== state.trumpCaller) {
    throw new Error("Only the trump caller may choose the trump suit.");
  }

  const fixedHands: Record<string, Card[]> = {
    "0": [...(state.hands?.["0"] ?? [])],
    "1": [...(state.hands?.["1"] ?? [])],
    "2": [...(state.hands?.["2"] ?? [])],
    "3": [...(state.hands?.["3"] ?? [])],
  };
  const unseenPool: Card[] = [];
  for (const s of ["0", "1", "2", "3"]) {
    unseenPool.push(...(state.pendingSecondDeal?.[s] ?? []));
  }

  const mergedHands = dealRemainingHandsFairly(fixedHands, unseenPool, suit);

  return {
    ...state,
    phase: "PLAYING",
    trumpSuit: suit,
    revealedTrumpCard: null,
    revealedTrumpCardPosition: null,
    hands: mergedHands,
    pendingSecondDeal: null,
    currentTurn: state.trumpCaller,
    trickLeader: state.trumpCaller,
    turnStartedAt: now,
    actionSeq: state.actionSeq + 1,
  };
}

export function applyBlindTrumpCardSelection(
  state: GameState,
  seat: SeatIndex,
  position: BlindCardPosition,
  now = Date.now()
): GameState {
  if (state.phase !== "SELECT_TRUMP") {
    throw new Error(
      "Cannot pick a blind trump card outside SELECT_TRUMP phase."
    );
  }
  if (seat !== state.trumpCaller) {
    throw new Error("Only the trump caller may choose a blind trump card.");
  }

  const selectorPending = state.pendingSecondDeal?.[String(seat)] ?? [];
  const cardIndex = position - 5;
  const selectedCard = selectorPending[cardIndex];
  if (!selectedCard) {
    throw new Error("Selected blind card position is unavailable.");
  }

  return {
    ...state,
    phase: "REVEAL_TRUMP_CARD",
    trumpSuit: selectedCard.suit,
    revealedTrumpCard: selectedCard,
    revealedTrumpCardPosition: position,
    turnStartedAt: now,
    actionSeq: state.actionSeq + 1,
  };
}

export function finalizeBlindTrumpDeal(
  state: GameState,
  now = Date.now()
): GameState {
  if (state.phase !== "REVEAL_TRUMP_CARD" || !state.trumpSuit) {
    return state;
  }

  const callerKey = String(state.trumpCaller);
  const revealed = state.revealedTrumpCard;

  const fixedHands: Record<string, Card[]> = {
    "0": [...(state.hands?.["0"] ?? [])],
    "1": [...(state.hands?.["1"] ?? [])],
    "2": [...(state.hands?.["2"] ?? [])],
    "3": [...(state.hands?.["3"] ?? [])],
  };

  if (revealed && !fixedHands[callerKey].some((c) => c.id === revealed.id)) {
    fixedHands[callerKey].push(revealed);
  }

  const unseenPool: Card[] = [];
  for (const s of ["0", "1", "2", "3"]) {
    const rest = state.pendingSecondDeal?.[s] ?? [];
    for (const c of rest) {
      if (revealed && c.id === revealed.id) continue;
      unseenPool.push(c);
    }
  }

  const mergedHands = dealRemainingHandsFairly(
    fixedHands,
    unseenPool,
    state.trumpSuit
  );

  return {
    ...state,
    phase: "PLAYING",
    hands: mergedHands,
    pendingSecondDeal: null,
    currentTurn: state.trumpCaller,
    trickLeader: state.trumpCaller,
    turnStartedAt: now,
    actionSeq: state.actionSeq + 1,
  };
}

export function getLegalCards(hand: Card[], currentTrick: TrickPlay[]): Card[] {
  if (!hand || hand.length === 0) return [];
  if (!currentTrick || currentTrick.length === 0) return hand;

  const ledSuit = currentTrick[0].card.suit;
  const matching = hand.filter((c) => c.suit === ledSuit);
  return matching.length > 0 ? matching : hand;
}

export function isLegalPlay(
  hand: Card[],
  cardId: string,
  currentTrick: TrickPlay[]
): boolean {
  return getLegalCards(hand, currentTrick).some((c) => c.id === cardId);
}

export function determineTrickWinner(
  trick: TrickPlay[],
  trumpSuit: Suit
): TrickPlay {
  if (!trick || trick.length === 0) {
    throw new Error("Cannot determine winner of an empty trick.");
  }

  const ledSuit = trick[0].card.suit;
  let winner = trick[0];

  for (let i = 1; i < trick.length; i++) {
    const play = trick[i];
    const playIsTrump = play.card.suit === trumpSuit;
    const winnerIsTrump = winner.card.suit === trumpSuit;

    if (playIsTrump && !winnerIsTrump) {
      winner = play;
    } else if (playIsTrump && winnerIsTrump) {
      if (RANK_VALUE[play.card.rank] > RANK_VALUE[winner.card.rank]) {
        winner = play;
      }
    } else if (!playIsTrump && !winnerIsTrump) {
      if (
        play.card.suit === ledSuit &&
        RANK_VALUE[play.card.rank] > RANK_VALUE[winner.card.rank]
      ) {
        winner = play;
      }
    }
  }

  return winner;
}

export function applyCardPlay(
  state: GameState,
  seat: SeatIndex,
  cardId: string,
  now = Date.now()
): GameState {
  if (state.phase !== "PLAYING") {
    throw new Error("Cards can only be played during PLAYING phase.");
  }
  if (seat !== state.currentTurn) {
    throw new Error("Not this player's turn.");
  }
  if (!state.trumpSuit) {
    throw new Error("Trump suit not set.");
  }

  const targetScore = state.targetScore ?? TARGET_TOKENS;
  const seatKey = String(seat);
  const hand = state.hands?.[seatKey] ?? [];
  const trick = state.currentTrick ?? [];

  const playedCard = hand.find((c) => c.id === cardId);
  if (!playedCard) {
    throw new Error("Card is not in this player's hand.");
  }

  const remainingHand = hand.filter((c) => c.id !== cardId);
  const ledSuit = trick.length > 0 ? trick[0].card.suit : null;

  // Check for Revoke (failing to follow led suit while holding a card of that suit)
  if (ledSuit !== null && playedCard.suit !== ledSuit) {
    const heldMatchingCard = hand.find((c) => c.suit === ledSuit);
    if (heldMatchingCard) {
      const offendingTeam = getTeam(seat);
      const winningTeam = getOpposingTeam(offendingTeam);
      const trumpTeam = getTeam(state.trumpCaller);
      const baseTokens = REVOKE_PENALTY_TOKENS;
      const bonusTokensApplied = state.carryOverBonus;
      const totalTokensAwarded = baseTokens + bonusTokensApplied;

      const revokeInfo: RevokeInfo = {
        offendingSeat: seat,
        offendingTeam,
        winningTeam,
        ledSuit,
        playedCard,
        heldMatchingCard,
      };

      const result: HandResult = {
        handNumber: state.handNumber,
        trumpSuit: state.trumpSuit,
        trumpCaller: state.trumpCaller,
        trumpTeam,
        tricksWon: { ...state.tricksWon },
        winnerTeam: winningTeam,
        outcomeType: "REVOKE",
        baseTokens,
        bonusTokensApplied,
        totalTokensAwarded,
        nextCarryOverBonus: 0,
        revokeInfo,
      };

      const updatedScores: Record<TeamId, number> = {
        A: state.scores.A + (winningTeam === "A" ? totalTokensAwarded : 0),
        B: state.scores.B + (winningTeam === "B" ? totalTokensAwarded : 0),
      };

      let matchWinner: TeamId | null = null;
      if (updatedScores.A >= targetScore) {
        matchWinner = "A";
      } else if (updatedScores.B >= targetScore) {
        matchWinner = "B";
      }

      const updatedTrick: TrickPlay[] = [
        ...trick,
        {
          seat,
          card: playedCard,
          isCut:
            playedCard.suit === state.trumpSuit && ledSuit !== state.trumpSuit,
        },
      ];

      return {
        ...state,
        phase: matchWinner ? "GAME_OVER" : "HAND_SUMMARY",
        hands: {
          ...state.hands,
          [seatKey]: remainingHand,
        },
        currentTrick: updatedTrick,
        scores: updatedScores,
        carryOverBonus: 0,
        lastHandResult: result,
        matchWinner,
        turnStartedAt: now,
        actionSeq: state.actionSeq + 1,
      };
    }
  }

  const isCut =
    ledSuit !== null &&
    ledSuit !== state.trumpSuit &&
    playedCard.suit === state.trumpSuit;

  const trickHasHighHonor = trick.some(
    (p) => p.card.rank === "A" || p.card.rank === "K"
  );
  const isHighCut = isCut && trickHasHighHonor;

  // Record confirmed void suit for Pro Card-Counting AI
  const currentVoids = state.knownVoidSuits ?? {
    "0": [],
    "1": [],
    "2": [],
    "3": [],
  };
  const seatVoids = currentVoids[seatKey] ?? [];
  const updatedVoids: Record<string, Suit[]> = {
    ...currentVoids,
    [seatKey]:
      ledSuit !== null &&
      playedCard.suit !== ledSuit &&
      !seatVoids.includes(ledSuit)
        ? [...seatVoids, ledSuit]
        : seatVoids,
  };

  // Update cumulative match stats for this player (cuts & aces)
  const baseStats = state.playerStats ?? createEmptyPlayerStats();
  const prevSeatStat = baseStats[seatKey] ?? {
    tricksWon: 0,
    cutsMade: 0,
    acesPlayed: 0,
  };
  const updatedStats: Record<string, PlayerMatchStats> = {
    ...baseStats,
    [seatKey]: {
      tricksWon: prevSeatStat.tricksWon,
      cutsMade: prevSeatStat.cutsMade + (isCut ? 1 : 0),
      acesPlayed:
        prevSeatStat.acesPlayed + (playedCard.rank === "A" ? 1 : 0),
    },
  };

  const updatedTrick: TrickPlay[] = [
    ...trick,
    { seat, card: playedCard, isCut },
  ];

  const updatedHands: Record<string, Card[]> = {
    ...state.hands,
    [seatKey]: remainingHand,
  };

  if (updatedTrick.length < 4) {
    return {
      ...state,
      hands: updatedHands,
      currentTrick: updatedTrick,
      currentTurn: nextSeatCCW(seat),
      turnStartedAt: now,
      lastTrickCut: isCut,
      lastTrickHighCut: isHighCut,
      knownVoidSuits: updatedVoids,
      playerStats: updatedStats,
      actionSeq: state.actionSeq + 1,
    };
  }

  // Trick complete (4 cards played)
  const winningPlay = determineTrickWinner(updatedTrick, state.trumpSuit);
  const anyCut = updatedTrick.some((p) => p.isCut);
  const anyHighHonorInTrick = updatedTrick.some(
    (p) =>
      p.card.suit === ledSuit &&
      (p.card.rank === "A" || p.card.rank === "K")
  );

  return {
    ...state,
    phase: "TRICK_COMPLETE",
    hands: updatedHands,
    currentTrick: updatedTrick,
    lastTrickWinner: winningPlay.seat,
    lastTrickWinningCardId: winningPlay.card.id,
    lastTrickCut: anyCut,
    lastTrickHighCut: anyCut && anyHighHonorInTrick,
    knownVoidSuits: updatedVoids,
    playerStats: updatedStats,
    turnStartedAt: now,
    actionSeq: state.actionSeq + 1,
  };
}

export function scoreCompletedHand(params: {
  handNumber: number;
  trumpSuit: Suit;
  trumpCaller: SeatIndex;
  tricksWon: Record<TeamId, number>;
  carryOverBonus: number;
}): HandResult {
  const { handNumber, trumpSuit, trumpCaller, tricksWon, carryOverBonus } =
    params;
  const trumpTeam = getTeam(trumpCaller);

  if (tricksWon.A === 4 && tricksWon.B === 4) {
    return {
      handNumber,
      trumpSuit,
      trumpCaller,
      trumpTeam,
      tricksWon: { ...tricksWon },
      winnerTeam: "TIE",
      outcomeType: "SEPORU",
      baseTokens: 0,
      bonusTokensApplied: 0,
      totalTokensAwarded: 0,
      nextCarryOverBonus: carryOverBonus + 1,
    };
  }

  const winnerTeam: TeamId = tricksWon.A > tricksWon.B ? "A" : "B";
  const winnerTricks = tricksWon[winnerTeam];

  let baseTokens: number;
  let outcomeType: HandResult["outcomeType"];

  if (winnerTricks === 8) {
    baseTokens = 3;
    outcomeType = "KAPOTHI";
  } else if (winnerTeam === trumpTeam) {
    baseTokens = 1;
    outcomeType = "NORMAL_TRUMP";
  } else {
    baseTokens = 2;
    outcomeType = "NORMAL_NON_TRUMP";
  }

  const totalTokensAwarded = baseTokens + carryOverBonus;

  return {
    handNumber,
    trumpSuit,
    trumpCaller,
    trumpTeam,
    tricksWon: { ...tricksWon },
    winnerTeam,
    outcomeType,
    baseTokens,
    bonusTokensApplied: carryOverBonus,
    totalTokensAwarded,
    nextCarryOverBonus: 0,
  };
}

export function advanceAfterTrick(
  state: GameState,
  now = Date.now()
): GameState {
  if (state.phase !== "TRICK_COMPLETE" || state.lastTrickWinner === null) {
    return state;
  }

  const targetScore = state.targetScore ?? TARGET_TOKENS;
  const winnerSeat = state.lastTrickWinner;
  const winnerTeam = getTeam(winnerSeat);
  const newTricksWon: Record<TeamId, number> = {
    A: state.tricksWon.A + (winnerTeam === "A" ? 1 : 0),
    B: state.tricksWon.B + (winnerTeam === "B" ? 1 : 0),
  };

  const winnerKey = String(winnerSeat);
  const wonCards = state.currentTrick.map((p) => p.card);
  const updatedWonTricks: Record<string, Card[][]> = {
    "0": [...(state.wonTricksBySeat?.["0"] ?? [])],
    "1": [...(state.wonTricksBySeat?.["1"] ?? [])],
    "2": [...(state.wonTricksBySeat?.["2"] ?? [])],
    "3": [...(state.wonTricksBySeat?.["3"] ?? [])],
  };
  if (wonCards.length > 0) {
    updatedWonTricks[winnerKey] = [...updatedWonTricks[winnerKey], wonCards];
  }

  // Record played card IDs for Pro Card-Counting AI
  const updatedPlayedIds = [
    ...(state.playedCardIds ?? []),
    ...wonCards.map((c) => c.id),
  ];

  // Increment tricksWon stat for the trick winner
  const baseStats = state.playerStats ?? createEmptyPlayerStats();
  const prevWinnerStat = baseStats[winnerKey] ?? {
    tricksWon: 0,
    cutsMade: 0,
    acesPlayed: 0,
  };
  const updatedStats: Record<string, PlayerMatchStats> = {
    ...baseStats,
    [winnerKey]: {
      ...prevWinnerStat,
      tricksWon: prevWinnerStat.tricksWon + 1,
    },
  };

  const totalTricksPlayed = newTricksWon.A + newTricksWon.B;

  if (totalTricksPlayed < 8) {
    return {
      ...state,
      phase: "PLAYING",
      trickNumber: totalTricksPlayed + 1,
      trickLeader: winnerSeat,
      currentTurn: winnerSeat,
      turnStartedAt: now,
      currentTrick: [],
      lastTrickWinner: null,
      lastTrickWinningCardId: null,
      lastTrickCut: false,
      lastTrickHighCut: false,
      wonTricksBySeat: updatedWonTricks,
      playedCardIds: updatedPlayedIds,
      playerStats: updatedStats,
      tricksWon: newTricksWon,
      actionSeq: state.actionSeq + 1,
    };
  }

  const result = scoreCompletedHand({
    handNumber: state.handNumber,
    trumpSuit: state.trumpSuit!,
    trumpCaller: state.trumpCaller,
    tricksWon: newTricksWon,
    carryOverBonus: state.carryOverBonus,
  });

  const updatedScores: Record<TeamId, number> = {
    A:
      state.scores.A +
      (result.winnerTeam === "A" ? result.totalTokensAwarded : 0),
    B:
      state.scores.B +
      (result.winnerTeam === "B" ? result.totalTokensAwarded : 0),
  };

  let matchWinner: TeamId | null = null;
  if (updatedScores.A >= targetScore) {
    matchWinner = "A";
  } else if (updatedScores.B >= targetScore) {
    matchWinner = "B";
  }

  return {
    ...state,
    phase: matchWinner ? "GAME_OVER" : "HAND_SUMMARY",
    currentTrick: [],
    lastTrickWinner: null,
    lastTrickWinningCardId: null,
    lastTrickCut: false,
    lastTrickHighCut: false,
    wonTricksBySeat: updatedWonTricks,
    playedCardIds: updatedPlayedIds,
    playerStats: updatedStats,
    tricksWon: newTricksWon,
    scores: updatedScores,
    carryOverBonus: result.nextCarryOverBonus,
    lastHandResult: result,
    matchWinner,
    turnStartedAt: now,
    actionSeq: state.actionSeq + 1,
  };
}

export function startNextHand(state: GameState, now = Date.now()): GameState {
  const nextDealer = nextSeatCCW(state.dealerSeat);
  return createHandState({
    handNumber: state.handNumber + 1,
    dealerSeat: nextDealer,
    scores: state.scores,
    carryOverBonus: state.carryOverBonus,
    actionSeq: state.actionSeq,
    targetScore: state.targetScore ?? TARGET_TOKENS,
    playerStats: state.playerStats ?? createEmptyPlayerStats(),
    now,
  });
}

/**
 * Computes the End-of-Match MVP and top stat leaders across all 4 seats.
 */
export function computeMatchMvp(state: GameState): {
  mvpSeat: SeatIndex;
  statsBySeat: Record<SeatIndex, PlayerMatchStats>;
} {
  const raw = state.playerStats ?? createEmptyPlayerStats();
  const statsBySeat: Record<SeatIndex, PlayerMatchStats> = {
    0: raw["0"] ?? { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    1: raw["1"] ?? { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    2: raw["2"] ?? { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
    3: raw["3"] ?? { tricksWon: 0, cutsMade: 0, acesPlayed: 0 },
  };

  let mvpSeat: SeatIndex = 0;
  let bestScore = -1;

  for (const s of [0, 1, 2, 3] as SeatIndex[]) {
    const st = statsBySeat[s];
    const teamWinBonus =
      state.matchWinner && getTeam(s) === state.matchWinner ? 4 : 0;
    const score =
      st.tricksWon * 2.2 + st.cutsMade * 3.0 + st.acesPlayed * 1.2 + teamWinBonus;
    if (score > bestScore) {
      bestScore = score;
      mvpSeat = s;
    }
  }

  return { mvpSeat, statsBySeat };
}

// ============================================================================
// Smart Legal AI Bot Heuristics (Casual vs. Pro Card-Counting Master)
// ============================================================================

export type BotTrumpDecision =
  | { type: "SUIT"; suit: Suit }
  | { type: "BLIND"; position: BlindCardPosition };

export function chooseBotTrumpDecision(
  initialFourCards: Card[]
): BotTrumpDecision {
  const suitScores: Record<Suit, number> = { S: 0, H: 0, D: 0, C: 0 };
  const rankBonus: Record<Rank, number> = {
    A: 5.5,
    K: 3.8,
    Q: 2.6,
    J: 1.8,
    "10": 1.3,
    "9": 0.9,
    "8": 0.6,
    "7": 0.4,
  };

  for (const card of initialFourCards) {
    suitScores[card.suit] += 2.2 + rankBonus[card.rank];
  }

  let bestSuit: Suit = initialFourCards[0]?.suit ?? "S";
  let bestScore = -1;
  for (const suit of SUITS) {
    if (suitScores[suit] > bestScore) {
      bestScore = suitScores[suit];
      bestSuit = suit;
    }
  }

  if (bestScore < 7.2) {
    const positions: BlindCardPosition[] = [5, 6, 7, 8];
    const picked = positions[Math.floor(Math.random() * positions.length)];
    return { type: "BLIND", position: picked };
  }

  return { type: "SUIT", suit: bestSuit };
}

export function chooseBotTrumpSuit(initialFourCards: Card[]): Suit {
  const decision = chooseBotTrumpDecision(initialFourCards);
  if (decision.type === "SUIT") return decision.suit;
  return initialFourCards[0]?.suit ?? "S";
}

export function chooseBotCard(
  hand: Card[],
  currentTrick: TrickPlay[],
  trumpSuit: Suit,
  botSeat: SeatIndex,
  trickNumber = 1,
  options?: {
    difficulty?: BotDifficulty;
    playedCardIds?: string[];
    knownVoidSuits?: Record<string, Suit[]>;
  }
): Card {
  const legal = getLegalCards(hand, currentTrick);
  if (legal.length === 1) return legal[0];

  const difficulty = options?.difficulty ?? "pro";
  const byRankAsc = [...legal].sort(
    (a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]
  );
  const byRankDesc = [...byRankAsc].reverse();

  // Casual AI: relaxed play with occasional non-optimal variety
  if (difficulty === "casual" && Math.random() < 0.32) {
    const nonTrumps = byRankAsc.filter((c) => c.suit !== trumpSuit);
    if (nonTrumps.length > 0) {
      return nonTrumps[Math.floor(Math.random() * nonTrumps.length)];
    }
  }

  // Card-Counting Knowledge Base for Pro AI
  const isPro = difficulty === "pro";
  const seenIds = new Set<string>(options?.playedCardIds ?? []);
  for (const c of hand) seenIds.add(c.id);
  for (const p of currentTrick) seenIds.add(p.card.id);

  // A card in hand is a "Master/Boss Card" if NO higher card of that suit remains unseen!
  const isBossInSuit = (card: Card): boolean => {
    if (!isPro) return card.rank === "A";
    for (const r of RANKS) {
      if (RANK_VALUE[r] > RANK_VALUE[card.rank]) {
        if (!seenIds.has(`${r}${card.suit}`)) return false;
      }
    }
    return true;
  };

  const unseenTrumpCount = isPro
    ? RANKS.filter((r) => !seenIds.has(`${r}${trumpSuit}`)).length
    : 4;

  const partnerSeat = getPartnerSeat(botSeat);
  const opp1 = nextSeatCCW(botSeat);
  const opp2 = nextSeatCCW(partnerSeat);
  const voids = options?.knownVoidSuits ?? {};
  const opp1Voids = voids[String(opp1)] ?? [];
  const opp2Voids = voids[String(opp2)] ?? [];
  const partnerVoids = voids[String(partnerSeat)] ?? [];

  const opponentKnownVoidIn = (suit: Suit) =>
    isPro &&
    unseenTrumpCount > 0 &&
    (opp1Voids.includes(suit) || opp2Voids.includes(suit));

  // -------------------------------------------------------------------------
  // LEADING A TRICK — Suspense, Card Counting & Partner Void Feeding!
  // -------------------------------------------------------------------------
  if (!currentTrick || currentTrick.length === 0) {
    const nonTrumpsAsc = byRankAsc.filter((c) => c.suit !== trumpSuit);
    const nonTrumpsDesc = byRankDesc.filter((c) => c.suit !== trumpSuit);
    const trumpsDesc = byRankDesc.filter((c) => c.suit === trumpSuit);

    // Pro AI Move 1: Feed partner a void suit so partner can cut (Kapanawa)!
    if (isPro && nonTrumpsAsc.length > 0 && unseenTrumpCount > 0) {
      const feedPartnerCard = nonTrumpsAsc.find(
        (c) =>
          partnerVoids.includes(c.suit) &&
          !partnerVoids.includes(trumpSuit) &&
          !opponentKnownVoidIn(c.suit) &&
          !isBossInSuit(c)
      );
      if (feedPartnerCard) return feedPartnerCard;
    }

    // Early & mid-game (Tricks 1-5): NEVER lead a trump if any non-trump exists!
    if (nonTrumpsAsc.length > 0 && trickNumber <= 5) {
      // Cash a safe Boss card (Ace, or King/Queen promoted to Boss after higher cards fell!)
      // where neither opponent is known to be void!
      const safeBoss = nonTrumpsDesc.find(
        (c) => isBossInSuit(c) && !opponentKnownVoidIn(c.suit)
      );
      if (safeBoss) return safeBoss;

      // Probe a short side suit to set up our own future cut
      const bySuit = new Map<Suit, Card[]>();
      for (const c of nonTrumpsAsc) {
        const arr = bySuit.get(c.suit) ?? [];
        arr.push(c);
        bySuit.set(c.suit, arr);
      }

      if (trickNumber <= 3) {
        const shortSuitLow = nonTrumpsAsc.find((c) => {
          const cnt = bySuit.get(c.suit)?.length ?? 0;
          return (
            cnt <= 2 &&
            RANK_VALUE[c.rank] <= RANK_VALUE["Q"] &&
            !opponentKnownVoidIn(c.suit)
          );
        });
        if (shortSuitLow && Math.random() < 0.6) {
          return shortSuitLow;
        }
      }

      const safeLow = nonTrumpsAsc.find((c) => !opponentKnownVoidIn(c.suit));
      return safeLow ?? nonTrumpsAsc[0];
    }

    // Late game (Tricks 6-8): Cash safe non-trump Bosses, or unleash Boss Trumps!
    const safeLateBoss = nonTrumpsDesc.find(
      (c) => isBossInSuit(c) && !opponentKnownVoidIn(c.suit)
    );
    if (safeLateBoss) return safeLateBoss;

    if (
      trumpsDesc.length >= 1 &&
      unseenTrumpCount > 0 &&
      isBossInSuit(trumpsDesc[0])
    ) {
      return trumpsDesc[0];
    }

    if (nonTrumpsAsc.length > 0) return nonTrumpsAsc[0];
    return byRankAsc[0];
  }

  // -------------------------------------------------------------------------
  // FOLLOWING SUIT OR VOID
  // -------------------------------------------------------------------------
  const currentWinner = determineTrickWinner(currentTrick, trumpSuit);
  const partnerWinning = currentWinner.seat === partnerSeat;
  const isLastToPlay = currentTrick.length === 3;
  const ledSuit = currentTrick[0].card.suit;
  const isVoidInLedSuit = !hand.some((c) => c.suit === ledSuit);

  const partnerWinningWithBoss =
    isPro && isBossInSuit(currentWinner.card) && !opponentKnownVoidIn(ledSuit);

  const partnerLikelySafe =
    partnerWinning &&
    (isLastToPlay ||
      partnerWinningWithBoss ||
      (currentWinner.card.suit === trumpSuit &&
        RANK_VALUE[currentWinner.card.rank] >= RANK_VALUE["Q"]) ||
      (currentWinner.card.suit === ledSuit &&
        RANK_VALUE[currentWinner.card.rank] >= RANK_VALUE["K"]));

  if (partnerLikelySafe) {
    const nonTrumps = byRankAsc.filter((c) => c.suit !== trumpSuit);
    return nonTrumps.length > 0 ? nonTrumps[0] : byRankAsc[0];
  }

  const winningCandidates = byRankAsc.filter((card) => {
    const simulated: TrickPlay[] = [
      ...currentTrick,
      { seat: botSeat, card },
    ];
    return determineTrickWinner(simulated, trumpSuit).seat === botSeat;
  });

  if (winningCandidates.length > 0) {
    const nonTrumpWinners = winningCandidates.filter(
      (c) => c.suit !== trumpSuit
    );
    if (nonTrumpWinners.length > 0) {
      if (isLastToPlay) return nonTrumpWinners[0];
      // Play our highest Boss in suit if mid-trick so 4th seat can't cheaply overtake
      const bossWinner = nonTrumpWinners.find((c) => isBossInSuit(c));
      return bossWinner ?? nonTrumpWinners[nonTrumpWinners.length - 1];
    }

    if (isVoidInLedSuit && trickNumber <= 2) {
      const cheapestCut = winningCandidates[0];
      const tableHasHighCard = currentTrick.some(
        (p) => RANK_VALUE[p.card.rank] >= RANK_VALUE["Q"]
      );
      const nonTrumps = byRankAsc.filter((c) => c.suit !== trumpSuit);
      if (
        !tableHasHighCard &&
        RANK_VALUE[cheapestCut.rank] >= RANK_VALUE["K"] &&
        nonTrumps.length > 0
      ) {
        return nonTrumps[0];
      }
    }

    return winningCandidates[0];
  }

  const nonTrumps = byRankAsc.filter((c) => c.suit !== trumpSuit);
  return nonTrumps.length > 0 ? nonTrumps[0] : byRankAsc[0];
}

export function pickBotChatReaction(params: {
  playedCard: Card;
  isCut: boolean;
  handAfterPlay: Card[];
  trumpSuit: Suit;
  trickNumber: number;
  myTeamTricks: number;
  oppTeamTricks: number;
}): EmoteKey | null {
  const {
    playedCard,
    isCut,
    handAfterPlay,
    trumpSuit,
    trickNumber,
    myTeamTricks,
    oppTeamTricks,
  } = params;

  if (isCut && Math.random() < 0.65) {
    const pool: EmoteKey[] = ["niceCut", "haha", "bigBrain"];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  if (playedCard.rank === "A" && Math.random() < 0.42) {
    return Math.random() < 0.7 ? "aceComing" : "trustMe";
  }

  if (myTeamTricks >= 5 && oppTeamTricks === 0 && Math.random() < 0.55) {
    return "kapothiIncoming";
  }

  if (
    trickNumber >= 6 &&
    myTeamTricks === oppTeamTricks &&
    Math.random() < 0.35
  ) {
    return Math.random() < 0.5 ? "seporu" : "danger";
  }

  const trumpsLeft = handAfterPlay.filter((c) => c.suit === trumpSuit).length;
  if (
    playedCard.suit === trumpSuit &&
    trumpsLeft === 0 &&
    trickNumber >= 4 &&
    trickNumber <= 7 &&
    Math.random() < 0.35
  ) {
    return "noTrumps";
  }

  if (Math.random() < 0.1) {
    const casual: EmoteKey[] = [
      "wellPlayed",
      "trustMe",
      "bigBrain",
      "goodGame",
    ];
    return casual[Math.floor(Math.random() * casual.length)];
  }

  return null;
}
