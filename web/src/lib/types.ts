export type GameKind = 'solo' | 'multiplayer'
export type ScoreMode = 'max' | 'min' | 'wins'

export interface OptionChoice {
  label: string
  value: string | number | boolean
}

export interface GameOptionSpec {
  key: string
  label: string
  type: 'select' | 'boolean'
  default: string | number | boolean
  choices?: OptionChoice[]
}

export interface GameMeta {
  id: string
  name: string
  subtitle: string
  description: string
  category: string
  kind: GameKind
  scoreMode: ScoreMode
  scoreUnit: string
  minPlayers: number
  maxPlayers: number
  supportsBot: boolean
  tags: string[]
  options?: GameOptionSpec[]
}

export interface LANAddress {
  interface: string
  ip: string
  url: string
  preferred: boolean
}

export interface ServerInfo {
  title: string
  version: string
  port: number
  dataDir: string
  lanAddresses: LANAddress[]
  onlineCount: number
  games: GameMeta[]
  paused: boolean
  pauseMessage: string
  announcement: string
  adminInitialized: boolean
}

export interface ControlState {
  title: string
  paused: boolean
  pauseMessage: string
  announcement: string
  allowSpectators: boolean
  games: GameMeta[]
}

export interface AdminStatus {
  initialized: boolean
  authenticated: boolean
  username: string
}

export interface AdminGameInfo {
  meta: GameMeta
  enabled: boolean
}

export interface AdminDashboard {
  username: string
  dataDir: string
  onlineCount: number
  stats: {
    players: number
    scores: number
    matches: number
  }
  settings: {
    title: string
    allowSpectators: boolean
    paused: boolean
    pauseMessage: string
    announcement: string
  }
  games: AdminGameInfo[]
  rooms: RoomSummary[]
  queueCounts: Record<string, number>
}

export interface PlayerSession {
  id: string
  nickname: string
  seat: string
  token: string
}

export interface LeaderboardEntry {
  rank: number
  playerId: string
  nickname: string
  seat: string
  score: number
  plays: number
  meta?: Record<string, unknown>
  achievedAt: string
}

export interface MatchPlayer {
  seat: number
  playerId: string
  nickname: string
  isBot: boolean
}

export interface MatchRecord {
  id: string
  gameId: string
  roomCode: string
  players: MatchPlayer[]
  winnerId: string
  winnerName: string
  summary: string
  durationSec: number
  createdAt: string
}

export interface SeatPlayer {
  seat: number
  playerId: string
  nickname: string
  seatTag?: string
  isBot: boolean
  ready: boolean
  online: boolean
  left?: boolean
}

export interface SpectatorInfo {
  playerId: string
  nickname: string
}

export interface ChatMessage {
  id: string
  playerId?: string
  nickname: string
  text: string
  system?: boolean
  timestamp: string
}

export type RoomStatus = 'waiting' | 'playing' | 'finished'

export interface RoomSummary {
  code: string
  gameId: string
  gameName: string
  hostId: string
  hostName: string
  status: RoomStatus
  isPublic: boolean
  playerCount: number
  maxPlayers: number
  spectatorCount: number
  options?: Record<string, unknown>
  createdAt: string
}

export interface RoomSnapshot<T = unknown> {
  code: string
  gameId: string
  gameName: string
  hostId: string
  status: RoomStatus
  isPublic: boolean
  minPlayers: number
  maxPlayers: number
  supportsBot: boolean
  options?: Record<string, unknown>
  seats: SeatPlayer[]
  spectators: SpectatorInfo[]
  yourSeat: number
  isSpectator: boolean
  winnerSeat: number
  isDraw: boolean
  summary?: string
  chat: ChatMessage[]
  gameState?: T
  startedAt?: string
  rematchVotes?: string[]
}

export interface LobbySnapshot {
  onlineCount: number
  rooms: RoomSummary[]
  queueCounts: Record<string, number>
  control?: ControlState
}
