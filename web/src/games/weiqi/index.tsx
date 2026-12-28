import { useState } from 'react'
import { Flag, SkipForward, Undo2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'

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
      [2, 2],
      [2, 6],
      [4, 4],
      [6, 2],
      [6, 6],
    ]
  }
  if (size === 13) {
    return [
      [3, 3],
      [3, 9],
      [6, 6],
      [9, 3],
      [9, 9],
    ]
  }
  return [
    [3, 3],
    [3, 9],
    [3, 15],
    [9, 3],
    [9, 9],
    [9, 15],
    [15, 3],
    [15, 9],
    [15, 15],
  ]
}

const COL_LETTERS = 'ABCDEFGHJKLMNOPQRST'.split('') // Standard Go omits 'I'

export default function WeiqiGame({ room, sendAction, onResign }: MultiplayerGameProps) {
  const state = room.gameState as WeiqiState | undefined
  const [hover, setHover] = useState<[number, number] | null>(null)

  if (!state) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">正在同步围棋棋盘...</CardContent>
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
    if (!isMyTurn) return
    if (state.board[r][c] !== 0) return
    sendAction('place', { row: r, col: c })
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <span>围棋 · {size}×{size}</span>
            <Badge variant={isMyTurn ? 'default' : 'secondary'}>
              {state.finished
                ? `${room.seats[state.winnerSeat]?.nickname ?? ''} 获胜`
                : isMyTurn
                  ? '轮到你落子'
                  : `等待 ${room.seats[state.turn]?.nickname ?? '对手'}`}
            </Badge>
          </CardTitle>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={state.turn === 0 && !state.finished ? 'default' : 'outline'}>
              ● {blackSeat?.nickname ?? '黑方'} · 提子 {state.captures[0]}
            </Badge>
            <Badge variant={state.turn === 1 && !state.finished ? 'default' : 'outline'}>
              ○ {whiteSeat?.nickname ?? '白方'} · 提子 {state.captures[1]} (贴 {state.komi})
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {state.consecutivePass === 1 && !state.finished && (
          <Alert>
            <AlertTitle>对方已选择「停一手 (Pass)」</AlertTitle>
            <AlertDescription>
              如果你也认为棋局已定，点击下方「停一手」将立即按中国规则自动数子结算。
            </AlertDescription>
          </Alert>
        )}

        {hasIncomingUndo && (
          <Alert>
            <AlertTitle>对方请求悔棋</AlertTitle>
            <AlertDescription className="mt-2 flex items-center justify-between gap-2">
              <span>{room.seats[state.undoRequester]?.nickname} 请求撤销上一手，是否同意？</span>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => sendAction('undo_accept')}>
                  同意悔棋
                </Button>
                <Button size="sm" variant="outline" onClick={() => sendAction('undo_reject')}>
                  拒绝
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Live Area Estimate Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
          <span>
            中国规则实时形势：
            <strong className="ml-1">
              黑 {state.estimate.blackTotal.toFixed(1)}
            </strong>
            <span className="mx-1.5 text-muted-foreground">vs</span>
            <strong>
              白 {state.estimate.whiteTotal.toFixed(1)}
            </strong>
            <span className="ml-1 text-muted-foreground">(含白贴目 {state.komi})</span>
          </span>
          <Badge variant="outline">
            {state.estimate.winnerSeat === 0 ? '黑领先' : '白领先'} {state.estimate.margin.toFixed(1)} 目
          </Badge>
        </div>

        {/* SVG Go Board */}
        <div className="mx-auto w-full max-w-[560px] select-none overflow-hidden rounded-lg border shadow-sm">
          <svg
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            className="block h-auto w-full"
            onMouseLeave={() => setHover(null)}
          >
            <rect x={0} y={0} width={viewSize} height={viewSize} fill="#deb87c" />

            {/* Grid & coordinates */}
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
                    strokeWidth={i === 0 || i === size - 1 ? 1.5 : 1}
                  />
                  <line
                    x1={pos}
                    y1={pad}
                    x2={pos}
                    y2={viewSize - pad}
                    stroke="#5c3f1c"
                    strokeWidth={i === 0 || i === size - 1 ? 1.5 : 1}
                  />
                  <text
                    x={pos}
                    y={13}
                    textAnchor="middle"
                    fontSize={size === 19 ? 8.5 : 10}
                    fill="#5c3f1c"
                    fontFamily="monospace"
                  >
                    {COL_LETTERS[i]}
                  </text>
                  <text
                    x={10}
                    y={pos + 3}
                    textAnchor="middle"
                    fontSize={size === 19 ? 8.5 : 10}
                    fill="#5c3f1c"
                    fontFamily="monospace"
                  >
                    {size - i}
                  </text>
                </g>
              )
            })}

            {/* Star Points */}
            {stars.map(([r, c]) => (
              <circle
                key={`${r}-${c}`}
                cx={pad + c * step}
                cy={pad + r * step}
                r={size === 19 ? 3 : 4}
                fill="#4a3114"
              />
            ))}

            {/* Stones, territory markers & interactive points */}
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
                      <circle
                        cx={cx}
                        cy={cy}
                        r={stoneRadius}
                        fill="#18181b"
                        stroke="#09090b"
                        strokeWidth={1}
                      />
                    )}
                    {val === 2 && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={stoneRadius}
                        fill="#fafafa"
                        stroke="#71717a"
                        strokeWidth={1.1}
                      />
                    )}
                    {isLast && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={stoneRadius * 0.35}
                        fill="none"
                        stroke={val === 1 ? '#f97316' : '#dc2626'}
                        strokeWidth={2}
                      />
                    )}
                    {val === 0 && terr !== 0 && (
                      <rect
                        x={cx - stoneRadius * 0.35}
                        y={cy - stoneRadius * 0.35}
                        width={stoneRadius * 0.7}
                        height={stoneRadius * 0.7}
                        fill={terr === 1 ? '#18181b' : '#ffffff'}
                        stroke="#71717a"
                        strokeWidth={1}
                        fillOpacity={0.85}
                      />
                    )}
                    {isHover && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={stoneRadius}
                        fill={room.yourSeat === 0 ? '#18181b' : '#ffffff'}
                        fillOpacity={0.45}
                        stroke="#71717a"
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
        </div>

        {/* Footer Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground">
            第 {state.moveCount} 手 · 你执
            {room.isSpectator ? '观战视角' : room.yourSeat === 0 ? '黑棋（先手）' : '白棋（后手）'}
          </div>

          {!room.isSpectator && !state.finished && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={state.consecutivePass === 1 ? 'default' : 'secondary'}
                disabled={!isMyTurn}
                onClick={() => sendAction('pass')}
              >
                <SkipForward className="mr-1.5 h-3.5 w-3.5" />
                停一手 (Pass)
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={state.moveCount === 0 || state.undoRequester === room.yourSeat}
                onClick={() => sendAction('undo_request')}
              >
                <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                {state.undoRequester === room.yourSeat ? '等待同意...' : '请求悔棋'}
              </Button>
              <Button size="sm" variant="destructive" onClick={onResign}>
                <Flag className="mr-1.5 h-3.5 w-3.5" />
                认输
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
