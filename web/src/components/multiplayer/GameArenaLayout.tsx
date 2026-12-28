import React from 'react'

interface GameArenaLayoutProps {
  /** Main visual board / canvas area (fills left side cleanly within 16:9 viewport) */
  board: React.ReactNode
  /** Compact right-side command dock (TurnBanner, Controls, Scores, Chat) */
  sidebar: React.ReactNode
  /** Highlights the board frame subtly when it's the player's turn */
  activeTurn?: boolean
  /** Highlights with urgent crimson border (e.g. Check in Xiangqi) */
  urgentTurn?: boolean
}

/**
 * 16:9 zero-scroll split stage for all solo & multiplayer games.
 * Fits cleanly inside 1366x768, 1600x900, and 1920x1080 lab monitors without vertical scrolling.
 */
export function GameArenaLayout({
  board,
  sidebar,
  activeTurn = false,
  urgentTurn = false,
}: GameArenaLayoutProps) {
  const frameClass = urgentTurn
    ? 'border-red-400 ring-2 ring-red-400/40'
    : activeTurn
      ? 'border-emerald-400 ring-2 ring-emerald-400/35'
      : 'border-border'

  return (
    <div className="grid h-full min-h-0 w-full grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_376px]">
      {/* Left/Center Main Stage */}
      <div
        className={`relative flex min-h-[380px] min-w-0 items-center justify-center overflow-hidden rounded-xl border bg-card p-2 shadow-sm transition-all sm:p-3 lg:h-full lg:min-h-0 ${frameClass}`}
      >
        {board}
      </div>

      {/* Right Command Dock */}
      <div className="flex min-h-0 flex-col gap-2.5 lg:h-full lg:overflow-hidden">
        {sidebar}
      </div>
    </div>
  )
}
