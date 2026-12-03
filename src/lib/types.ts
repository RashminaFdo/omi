export type Suit = "S" | "H" | "D" | "C";

export type Rank = "7" | "8" | "9" | "10" | "J" | "Q" | "K" | "A";

export interface Card {
  id: string; // e.g., "AS", "10H"
  suit: Suit;
  rank: Rank;
}

export type SeatIndex = 0 | 1 | 2 | 3;

export type TeamId = "A" | "B";

export type KapothiLabel = "kapothi" | "basthe";

export type TurnTimerOption = 0 | 15 | 30 | 45;

export type TargetScoreOption = 5 | 10 | 15;

export type BotDifficulty = "casual" | "pro";

export type BlindCardPosition = 5 | 6 | 7 | 8;

export interface SeatPlayer {
  uid: string;
  name: string;
  avatar?: string;
  isBot: boolean;
  online: boolean;
  joinedAt: number;
  deviceId?: string | null;
  disconnectedAt?: number | null;
  botTakeover?: boolean;
}

export interface SpectatorPlayer {
  uid: string;
  name: string;
  avatar?: string;
  joinedAt: number;
}

export interface RoomSettings {
  turnTimer: TurnTimerOption; // seconds, 0 = off
  kapothiLabel: KapothiLabel;
  targetScore: TargetScoreOption; // 5, 10, or 15 Keta
  botDifficulty: BotDifficulty; // "casual" | "pro"
  isPublic: boolean; // open to quick matchmaking while in lobby
}

export interface TrickPlay {
  seat: SeatIndex;
  card: Card;
  isCut?: boolean;
}

export interface RevokeInfo {
  offendingSeat: SeatIndex;
  offendingTeam: TeamId;
  winningTeam: TeamId;
  ledSuit: Suit;
  playedCard: Card;
  heldMatchingCard: Card;
}

export interface PlayerMatchStats {
  tricksWon: number;
  cutsMade: number;
  acesPlayed: number;
}

export interface HandResult {
  handNumber: number;
  trumpSuit: Suit;
  trumpCaller: SeatIndex;
  trumpTeam: TeamId;
  tricksWon: Record<TeamId, number>;
  winnerTeam: TeamId | "TIE";
  outcomeType:
    | "NORMAL_TRUMP"
    | "NORMAL_NON_TRUMP"
    | "KAPOTHI"
    | "SEPORU"
    | "REVOKE";
  baseTokens: number;
  bonusTokensApplied: number;
  totalTokensAwarded: number;
  nextCarryOverBonus: number;
  revokeInfo?: RevokeInfo;
}

export type GamePhase =
  | "SELECT_TRUMP"
  | "REVEAL_TRUMP_CARD"
  | "PLAYING"
  | "TRICK_COMPLETE"
  | "HAND_SUMMARY"
  | "GAME_OVER";

export interface GameState {
  phase: GamePhase;
  handNumber: number;
  targetScore: TargetScoreOption;
  dealerSeat: SeatIndex;
  trumpCaller: SeatIndex;
  trumpSuit: Suit | null;
  revealedTrumpCard: Card | null;
  revealedTrumpCardPosition: BlindCardPosition | null;
  currentTurn: SeatIndex;
  turnStartedAt: number;
  trickNumber: number; // 1..8
  trickLeader: SeatIndex;
  currentTrick: TrickPlay[];
  lastTrickWinner: SeatIndex | null;
  lastTrickWinningCardId: string | null;
  lastTrickCut: boolean;
  lastTrickHighCut: boolean; // true when cutting an Ace or King!
  hands: Record<string, Card[]>;
  pendingSecondDeal: Record<string, Card[]> | null;
  wonTricksBySeat: Record<string, Card[][]>;
  playedCardIds: string[]; // tracked per hand for Pro Card-Counting AI
  knownVoidSuits: Record<string, Suit[]>; // seat -> suits confirmed void in this hand
  playerStats: Record<string, PlayerMatchStats>; // cumulative across match for MVP
  tricksWon: Record<TeamId, number>;
  scores: Record<TeamId, number>;
  carryOverBonus: number;
  lastHandResult: HandResult | null;
  matchWinner: TeamId | null;
  actionSeq: number;
}

export interface EmoteEvent {
  id: string;
  seat: SeatIndex;
  emoteKey?: EmoteKey;
  customText?: string;
  timestamp: number;
}

export type EmoteKey =
  | "niceCut"
  | "kapothiIncoming"
  | "seporu"
  | "wellPlayed"
  | "hurryUp"
  | "goodGame"
  | "trustMe"
  | "noTrumps"
  | "aceComing"
  | "oops"
  | "haha"
  | "danger"
  | "bigBrain"
  | "rematch";

export type MemeId =
  | "asiyath"
  | "ado"
  | "ammatahudu"
  | "heyyy"
  | "kanawa"
  | "kaputu";

export interface MemeEvent {
  id: string;
  seat: SeatIndex;
  senderName: string;
  memeId: MemeId;
  timestamp: number;
}

export interface RoomData {
  code: string;
  hostUid: string;
  status: "lobby" | "playing" | "finished";
  createdAt: number;
  updatedAt: number;
  finishedAt?: number | null;
  settings: RoomSettings;
  seats: Record<string, SeatPlayer | null>; // keys "0", "1", "2", "3"
  spectators?: Record<string, SpectatorPlayer>;
  game: GameState | null;
  emotes?: Record<string, EmoteEvent>;
  activeMeme?: MemeEvent | null;
}

export type Language = "en" | "si";
export type AnimationSpeed = "normal" | "fast";
export type FeltTheme = "emerald" | "navy" | "slate";
export type CardBackDesign = "crimson" | "gold" | "sapphire";

export interface UserPreferences {
  language: Language;
  soundEnabled: boolean;
  volume: number; // 0..1
  keepScreenAwake: boolean;
  animationSpeed: AnimationSpeed;
  feltTheme: FeltTheme;
  cardBack: CardBackDesign;
  nickname: string;
  avatar: string;
}

export interface LocalCareerStats {
  matchesPlayed: number;
  matchesWon: number;
  tricksWon: number;
  cutsMade: number;
  kapothiWins: number;
  lastRecordedMatchKey: string | null;
}
