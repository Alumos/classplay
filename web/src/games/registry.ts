import React, { lazy } from 'react'
import {
  CircleDot,
  Crosshair,
  Crown,
  Gamepad2,
  Grid2x2,
  Layers,
  Palette,
  Plane,
  Target,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { GameMeta, PlayerSession, RoomSnapshot } from '@/lib/types'

export interface SoloGameProps {
  game: GameMeta
  session: PlayerSession
  onOpenLeaderboard: () => void
}

export interface MultiplayerDockSlots {
  /** Compact 1-line Room Code + Copy + Leave strip for the top of the right dock */
  roomStrip: React.ReactNode
  /** Rematch CTA bar when room.status === 'finished' */
  rematchBar: React.ReactNode
  /** Flex-1 scrollable seats + quick-phrase chat panel for the bottom of the right dock */
  chatPanel: React.ReactNode
}

export interface MultiplayerGameProps {
  game: GameMeta
  room: RoomSnapshot<any>
  session: PlayerSession
  sendAction: (action: string, data?: unknown) => void
  onResign: () => void
  dock: MultiplayerDockSlots
}

export interface GameVisualEntry {
  icon: LucideIcon
  SoloComponent?: React.LazyExoticComponent<React.ComponentType<SoloGameProps>>
  MultiplayerComponent?: React.LazyExoticComponent<React.ComponentType<MultiplayerGameProps>>
}

const Lazy2048 = lazy(() => import('@/games/g2048'))
const LazyReaction = lazy(() => import('@/games/reaction'))
const LazyGomoku = lazy(() => import('@/games/gomoku'))
const LazyXiangqi = lazy(() => import('@/games/xiangqi'))
const LazyLudo = lazy(() => import('@/games/ludo'))
const LazyWeiqi = lazy(() => import('@/games/weiqi'))
const LazySnooker = lazy(() => import('@/games/snooker'))
const LazyDrawGuess = lazy(() => import('@/games/drawguess'))
const LazyUNO = lazy(() => import('@/games/uno'))

/**
 * Frontend game registry (lazy-loaded per game).
 * To add a new mini-game on the frontend, create web/src/games/<id>/index.tsx
 * and register its visual entry here.
 */
const GAME_VISUALS: Record<string, GameVisualEntry> = {
  snooker: {
    icon: Crosshair,
    MultiplayerComponent: LazySnooker,
  },
  drawguess: {
    icon: Palette,
    MultiplayerComponent: LazyDrawGuess,
  },
  uno: {
    icon: Layers,
    MultiplayerComponent: LazyUNO,
  },
  gomoku: {
    icon: CircleDot,
    MultiplayerComponent: LazyGomoku,
  },
  xiangqi: {
    icon: Crown,
    MultiplayerComponent: LazyXiangqi,
  },
  ludo: {
    icon: Plane,
    MultiplayerComponent: LazyLudo,
  },
  weiqi: {
    icon: Target,
    MultiplayerComponent: LazyWeiqi,
  },
  '2048': {
    icon: Grid2x2,
    SoloComponent: Lazy2048,
  },
  reaction: {
    icon: Zap,
    SoloComponent: LazyReaction,
  },
}

export function getGameVisual(gameId: string): GameVisualEntry {
  return GAME_VISUALS[gameId] ?? { icon: Gamepad2 }
}
