import { useEffect, useRef, useState } from 'react'
import { Flag, SkipForward, Undo2 } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playStepTick } from '@/lib/sound'

interface WeiqiMove {
  row: number
  col: number
  pass: boolean
  stone: number
  seat: number
  captured: number
}

interface ScoreSummary {
  blackStones: number
  blackTerritory: number
  blackTotal: number
  whiteStones: number
  whiteTerritory: number
  whiteKomi: number
  whiteTotal: number
  winnerSeat: number
  margin: number
}

interface WeiqiState {
  boardSize: number
  board: number[][]
  turn: number
  captures: [number, number]
  moveCount: number
  consecutivePass: number
  lastMove?: WeiqiMove
  komi: number
  estimate: ScoreSummary
  territory?: number[][]
  finished: boolean
  winnerSeat: number
  undoRequester: number
}

function starPointsFor(size: number): Array<[number, number]> {
  if (size === 9) {
    return [
      [2, 2], [2, 6], [4, 4], [6, 2], [6, 6],
    ]
  }
  if (size === 13) {
    return [
      [3, 3], [3, 9], [6, 6], [9, 3], [9, 9],
    ]
  }
  return [
    [3, 3], [3, 9], [3, 15],
    [9, 3], [9, 9], [9, 15],
    [15, 3], [15, 9], [15, 15],
  ]
}

const COL_LETTERS = 'ABCDEFGHJKLMNOPQRST'.split('')

export default function WeiqiGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as WeiqiState | undefined
  const [hover, setHover] = useState<[number, number] | null>(null)
  const prevMovesRef = useRef<number>(0)

  useEffect(() => {
    if (!state) return
    if (state.moveCount > prevMovesRef.current) {
      if (state.lastMove?.captured && state.lastMove.captured > 0) {
        playCapturePop()
      } else {
        playStepTick()
      }
    }
    prevMovesRef.current = state.moveCount
  }, [state?.moveCount])

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在同步围棋棋盘...</CardContent>
      </Card>
    )
  }

  const size = state.boardSize || 9
  const isMyTurn = !room.isSpectator && !state.finished && room.yourSeat === state.turn
  const pad = size === 19 ? 24 : 30
  const step = size === 9 ? 54 : size === 13 ? 38 : 28
  const stoneRadius = step * 0.44
  const viewSize = pad * 2 + step * (size - 1)
  const stars = starPointsFor(size)

  const blackSeat = room.seats[0]
  const whiteSeat = room.seats[1]

  const hasIncomingUndo =
    !room.isSpectator &&
    !state.finished &&
    state.undoRequester !== -1 &&
    state.undoRequester !== room.yourSeat

  const handlePlace = (r: number, c: number) => {
    if (!isMyTurn || state.board[r][c] !== 0) return
    sendAction('place', { row: r, col: c })
  }

  const totalArea = Math.max(1, state.estimate.blackTotal + state.estimate.whiteTotal)
  const blackPct = Math.round((state.estimate.blackTotal / totalArea) * 100)

  const boardElement = (
    <svg
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className="aspect-square h-full max-h-[calc(100vh-88px)] w-auto max-w-full select-none rounded-xl border border-amber-900/20 shadow-md"
      onMouseLeave={() => setHover(null)}
    >
      <defs>
        <linearGradient id="wq-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ebd09b" />
          <stop offset="100%" stopColor="#d5a664" />
        </linearGradient>
        <radialGradient id="wq-black" cx="32%" cy="28%" r="68%">
          <stop offset="0%" stopColor="#52525b" />
          <stop offset="45%" stopColor="#18181b" />
          <stop offset="100%" stopColor="#09090b" />
        </radialGradient>
        <radialGradient id="wq-white" cx="32%" cy="28%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="70%" stopColor="#f4f4f5" />
          <stop offset="100%" stopColor="#d4d4d8" />
        </radialGradient>
        <filter id="wq-shadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0.8" dy="1.8" stdDeviation="1.4" floodColor="#000000" floodOpacity="0.32" />
        </filter>
      </defs>

      <rect x={0} y={0} width={viewSize} height={viewSize} fill="url(#wq-wood)" />

      {Array.from({ length: size }, (_, i) => {
        const pos = pad + i * step
        return (
          <g key={i}>
            <line
              x1={pad}
              y1={pos}
              x2={viewSize - pad}
              y2={pos}
              stroke="#5c3f1c"
              strokeWidth={i === 0 || i === size - 1 ? 1.8 : 1}
            />
            <line
              x1={pos}
              y1={pad}
              x2={pos}
              y2={viewSize - pad}
              stroke="#5c3f1c"
              strokeWidth={i === 0 || i === size - 1 ? 1.8 : 1}
            />
            <text x={pos} y={13} textAnchor="middle" fontSize={size === 19 ? 8.5 : 10} fill="#5c3f1c" fontFamily="monospace">
              {COL_LETTERS[i]}
            </text>
            <text x={10} y={pos + 3} textAnchor="middle" fontSize={size === 19 ? 8.5 : 10} fill="#5c3f1c" fontFamily="monospace">
              {size - i}
            </text>
          </g>
        )
      })}

      {stars.map(([r, c]) => (
        <circle key={`${r}-${c}`} cx={pad + c * step} cy={pad + r * step} r={size === 19 ? 3.2 : 4.2} fill="#4a3114" />
      ))}

      {state.board.map((row, r) =>
        row.map((val, c) => {
          const cx = pad + c * step
          const cy = pad + r * step
          const isLast =
            state.lastMove &&
            !state.lastMove.pass &&
            state.lastMove.row === r &&
            state.lastMove.col === c
          const terr = state.territory?.[r]?.[c] ?? 0
          const isHover = hover && hover[0] === r && hover[1] === c && val === 0 && isMyTurn

          return (
            <g key={`${r}-${c}`}>
              {val === 1 && (
                <circle cx={cx} cy={cy} r={stoneRadius} fill="url(#wq-black)" stroke="#09090b" strokeWidth={0.8} filter="url(#wq-shadow)" />
              )}
              {val === 2 && (
                <circle cx={cx} cy={cy} r={stoneRadius} fill="url(#wq-white)" stroke="#a1a1aa" strokeWidth={1} filter="url(#wq-shadow)" />
              )}
              {isLast && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={stoneRadius * 0.36}
                  fill="none"
                  stroke={val === 1 ? '#fb923c' : '#dc2626'}
                  strokeWidth={2.2}
                  className="cp-ring-pulse"
                />
              )}
              {val === 0 && terr !== 0 && (
                <rect
                  x={cx - stoneRadius * 0.36}
                  y={cy - stoneRadius * 0.36}
                  width={stoneRadius * 0.72}
                  height={stoneRadius * 0.72}
                  rx={2}
                  fill={terr === 1 ? '#18181b' : '#ffffff'}
                  stroke="#71717a"
                  strokeWidth={1}
                  fillOpacity={0.88}
                />
              )}
              {isHover && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={stoneRadius}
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
        gameName="围棋"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        urgent={isMyTurn && state.consecutivePass === 1}
        urgentLabel="对方已停一手！可继续落子或停一手数子"
        myActionPrompt={
          state.consecutivePass === 1
            ? '点击下方「停一手 (Pass)」将立即中国规则数子结算，或继续落子。'
            : `你执${room.yourSeat === 0 ? '黑棋' : '白棋'}（${size}×${size}），请点击棋盘交叉点落子！`
        }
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

      {/* Captures + Visual Territory Gauge + Controls */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div
            className={`rounded-lg border px-2.5 py-1.5 ${
              state.turn === 0 && !state.finished ? 'border-foreground bg-secondary font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate">● {blackSeat?.nickname ?? '黑方'}</span>
              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                提 {state.captures[0]}
              </Badge>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              估值 {state.estimate.blackTotal.toFixed(1)}
            </div>
          </div>

          <div
            className={`rounded-lg border px-2.5 py-1.5 ${
              state.turn === 1 && !state.finished ? 'border-foreground bg-secondary font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate">○ {whiteSeat?.nickname ?? '白方'}</span>
              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                提 {state.captures[1]}
              </Badge>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              估值 {state.estimate.whiteTotal.toFixed(1)} (贴{state.komi})
            </div>
          </div>
        </div>

        {/* Visual Black vs White area balance bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>{size}×{size} · 第 {state.moveCount} 手</span>
            <span className="font-semibold text-foreground">
              {state.estimate.winnerSeat === 0 ? '黑领先' : '白领先'} {state.estimate.margin.toFixed(1)} 目
            </span>
          </div>
          <div className="flex h-2 w-full overflow-hidden rounded-full border bg-zinc-100">
            <div className="bg-zinc-900 transition-all duration-300" style={{ width: `${blackPct}%` }} />
          </div>
        </div>

        {!room.isSpectator && !state.finished && (
          <div className="space-y-2">
            <Button
              size="sm"
              className="w-full font-semibold"
              variant={state.consecutivePass === 1 ? 'default' : 'secondary'}
              disabled={!isMyTurn}
              onClick={() => sendAction('pass')}
            >
              <SkipForward className="mr-1.5 h-4 w-4" />
              {state.consecutivePass === 1 ? '停一手并立即数子终局' : '停一手 (Pass)'}
            </Button>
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
      urgentTurn={isMyTurn && state.consecutivePass === 1}
    />
  )
}
