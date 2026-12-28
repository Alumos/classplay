import { useEffect, useMemo, useRef, useState } from 'react'
import { Flag, Undo2 } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import { playStepTick } from '@/lib/sound'

interface GomokuMove {
  row: number
  col: number
  stone: number
  seat: number
}

interface GomokuState {
  boardSize: number
  board: number[][]
  turn: number
  moveCount: number
  lastMove?: GomokuMove
  winLine?: Array<[number, number]>
  finished: boolean
  winnerSeat: number
  isDraw: boolean
  undoRequester: number
}

const STAR_POINTS: Array<[number, number]> = [
  [3, 3],
  [3, 11],
  [7, 7],
  [11, 3],
  [11, 11],
]

const COL_LABELS = 'ABCDEFGHIJKLMNO'.split('')

export default function GomokuGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as GomokuState | undefined
  const [hover, setHover] = useState<[number, number] | null>(null)
  const prevMovesRef = useRef<number>(0)

  useEffect(() => {
    if (!state) return
    if (state.moveCount > prevMovesRef.current) {
      playStepTick()
    }
    prevMovesRef.current = state.moveCount
  }, [state?.moveCount])

  const winSet = useMemo(() => {
    const s = new Set<string>()
    for (const pt of state?.winLine ?? []) {
      s.add(`${pt[0]}-${pt[1]}`)
    }
    return s
  }, [state?.winLine])

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在同步棋盘...</CardContent>
      </Card>
    )
  }

  const size = state.boardSize || 15
  const isMyTurn = !room.isSpectator && !state.finished && room.yourSeat === state.turn
  const blackSeat = room.seats[0]
  const whiteSeat = room.seats[1]
  const pad = 28
  const step = 36
  const viewSize = pad * 2 + step * (size - 1)

  const handlePlace = (r: number, c: number) => {
    if (!isMyTurn || state.board[r][c] !== 0) return
    sendAction('place', { row: r, col: c })
  }

  const hasIncomingUndo =
    !room.isSpectator &&
    !state.finished &&
    state.undoRequester !== -1 &&
    state.undoRequester !== room.yourSeat

  const winStart = state.winLine?.[0]
  const winEnd = state.winLine?.[state.winLine.length - 1]

  const boardElement = (
    <svg
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className="aspect-square h-full max-h-[calc(100vh-88px)] w-auto max-w-full select-none rounded-xl border border-amber-900/20 shadow-md"
      onMouseLeave={() => setHover(null)}
    >
      <defs>
        <linearGradient id="gomoku-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f0d099" />
          <stop offset="100%" stopColor="#dcb16e" />
        </linearGradient>
        <radialGradient id="stone-black" cx="32%" cy="28%" r="68%">
          <stop offset="0%" stopColor="#52525b" />
          <stop offset="45%" stopColor="#18181b" />
          <stop offset="100%" stopColor="#09090b" />
        </radialGradient>
        <radialGradient id="stone-white" cx="32%" cy="28%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="70%" stopColor="#f4f4f5" />
          <stop offset="100%" stopColor="#d4d4d8" />
        </radialGradient>
        <filter id="stone-shadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0.8" dy="1.8" stdDeviation="1.4" floodColor="#000000" floodOpacity="0.32" />
        </filter>
      </defs>

      <rect x={0} y={0} width={viewSize} height={viewSize} fill="url(#gomoku-wood)" />

      {/* Grid lines */}
      {Array.from({ length: size }, (_, i) => {
        const pos = pad + i * step
        return (
          <g key={i}>
            <line
              x1={pad}
              y1={pos}
              x2={viewSize - pad}
              y2={pos}
              stroke="#6b4b26"
              strokeWidth={i === 0 || i === size - 1 ? 1.8 : 1}
            />
            <line
              x1={pos}
              y1={pad}
              x2={pos}
              y2={viewSize - pad}
              stroke="#6b4b26"
              strokeWidth={i === 0 || i === size - 1 ? 1.8 : 1}
            />
            <text x={pos} y={14} textAnchor="middle" fontSize={10} fill="#6b4b26" fontFamily="monospace">
              {COL_LABELS[i]}
            </text>
            <text x={11} y={pos + 3.5} textAnchor="middle" fontSize={10} fill="#6b4b26" fontFamily="monospace">
              {size - i}
            </text>
          </g>
        )
      })}

      {/* Star points */}
      {STAR_POINTS.map(([r, c]) => (
        <circle key={`${r}-${c}`} cx={pad + c * step} cy={pad + r * step} r={3.8} fill="#523819" />
      ))}

      {/* Winning 5-in-a-row beam */}
      {winStart && winEnd && (
        <line
          x1={pad + winStart[1] * step}
          y1={pad + winStart[0] * step}
          x2={pad + winEnd[1] * step}
          y2={pad + winEnd[0] * step}
          stroke="#f59e0b"
          strokeWidth={10}
          strokeLinecap="round"
          strokeOpacity={0.55}
        />
      )}

      {/* Stones & interactive intersections */}
      {state.board.map((row, r) =>
        row.map((val, c) => {
          const cx = pad + c * step
          const cy = pad + r * step
          const isLast = state.lastMove?.row === r && state.lastMove?.col === c
          const isWin = winSet.has(`${r}-${c}`)
          const isHover = hover && hover[0] === r && hover[1] === c && val === 0 && isMyTurn

          return (
            <g key={`${r}-${c}`}>
              {val === 1 && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={15}
                  fill="url(#stone-black)"
                  stroke={isWin ? '#f59e0b' : '#09090b'}
                  strokeWidth={isWin ? 3 : 0.8}
                  filter="url(#stone-shadow)"
                />
              )}
              {val === 2 && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={15}
                  fill="url(#stone-white)"
                  stroke={isWin ? '#f59e0b' : '#a1a1aa'}
                  strokeWidth={isWin ? 3 : 1}
                  filter="url(#stone-shadow)"
                />
              )}
              {isLast && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={4.8}
                  fill="none"
                  stroke={val === 1 ? '#fb923c' : '#dc2626'}
                  strokeWidth={2.5}
                  className="cp-ring-pulse"
                />
              )}
              {isHover && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={14.5}
                  fill={room.yourSeat === 0 ? '#18181b' : '#ffffff'}
                  fillOpacity={0.45}
                  stroke="#10b981"
                  strokeWidth={2}
                  strokeDasharray="3 2"
                />
              )}
              <rect
                x={cx - step / 2}
                y={cy - step / 2}
                width={step}
                height={step}
                fill="transparent"
                style={{ cursor: isMyTurn && val === 0 ? 'pointer' : 'default' }}
                onMouseEnter={() => setHover([r, c])}
                onClick={() => handlePlace(r, c)}
              />
            </g>
          )
        }),
      )}
    </svg>
  )

  const sidebarElement = (
    <>
      {dock.roomStrip}

      <TurnBanner
        gameName="五子棋"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        myActionPrompt={`你执${room.yourSeat === 0 ? '黑棋' : '白棋'}，请点击棋盘空交叉点落子！`}
        waitingText={`等待 ${room.seats[state.turn]?.nickname ?? '对手'}（${state.turn === 0 ? '黑棋' : '白棋'}）思考中...`}
        finishedText={room.summary}
        turnKey={`${state.turn}-${state.moveCount}`}
      />

      {dock.rematchBar}

      {hasIncomingUndo && (
        <Alert className="border-amber-400 bg-amber-50 p-3 text-amber-950">
          <AlertTitle className="text-xs font-bold">对方请求悔棋</AlertTitle>
          <AlertDescription className="mt-2 flex items-center justify-between gap-2 text-xs">
            <span>{room.seats[state.undoRequester]?.nickname} 请求撤销上一手</span>
            <div className="flex gap-1.5">
              <Button size="sm" className="h-7 px-2.5 text-xs" onClick={() => sendAction('undo_accept')}>
                同意
              </Button>
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => sendAction('undo_reject')}>
                拒绝
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Compact Player Matchup + Action Controls */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2">
          <div
            className={`rounded-lg border px-2.5 py-2 text-xs ${
              state.turn === 0 && !state.finished ? 'border-foreground bg-secondary font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-zinc-900 ring-1 ring-zinc-500" />
              <span className="truncate">{blackSeat?.nickname ?? '等待中'}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">黑棋（先手）</div>
          </div>
          <div
            className={`rounded-lg border px-2.5 py-2 text-xs ${
              state.turn === 1 && !state.finished ? 'border-foreground bg-secondary font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-white ring-1 ring-zinc-400" />
              <span className="truncate">{whiteSeat?.nickname ?? '等待中'}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">白棋（后手）</div>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <Badge variant="outline" className="font-mono text-[11px]">
            第 {state.moveCount} 手
          </Badge>
          <span>15×15 五子连珠</span>
        </div>

        {!room.isSpectator && !state.finished && (
          <div className="grid grid-cols-2 gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={state.moveCount === 0 || state.undoRequester === room.yourSeat}
              onClick={() => sendAction('undo_request')}
            >
              <Undo2 className="mr-1.5 h-3.5 w-3.5" />
              {state.undoRequester === room.yourSeat ? '等待同意' : '请求悔棋'}
            </Button>
            <Button size="sm" variant="destructive" onClick={onResign}>
              <Flag className="mr-1.5 h-3.5 w-3.5" />
              认输
            </Button>
          </div>
        )}
      </div>

      {dock.chatPanel}
    </>
  )

  return (
    <GameArenaLayout
      board={boardElement}
      sidebar={sidebarElement}
      activeTurn={isMyTurn}
    />
  )
}
