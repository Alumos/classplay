import { useMemo, useState } from 'react'
import { Flag, Undo2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'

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

export default function GomokuGame({ room, sendAction, onResign }: MultiplayerGameProps) {
  const state = room.gameState as GomokuState | undefined
  const [hover, setHover] = useState<[number, number] | null>(null)

  const winSet = useMemo(() => {
    const s = new Set<string>()
    for (const pt of state?.winLine ?? []) {
      s.add(`${pt[0]}-${pt[1]}`)
    }
    return s
  }, [state?.winLine])

  if (!state) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">正在同步棋盘...</CardContent>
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
    if (!isMyTurn) return
    if (state.board[r][c] !== 0) return
    sendAction('place', { row: r, col: c })
  }

  const hasIncomingUndo =
    !room.isSpectator &&
    !state.finished &&
    state.undoRequester !== -1 &&
    state.undoRequester !== room.yourSeat

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <span>五子棋 · 15×15</span>
            <Badge variant={isMyTurn ? 'default' : 'secondary'}>
              {state.finished
                ? state.isDraw
                  ? '和棋'
                  : `${room.seats[state.winnerSeat]?.nickname ?? ''} 获胜`
                : isMyTurn
                  ? '轮到你落子'
                  : `等待 ${room.seats[state.turn]?.nickname ?? '对手'} 落子`}
            </Badge>
          </CardTitle>

          <div className="flex items-center gap-2 text-xs">
            <Badge variant={state.turn === 0 && !state.finished ? 'default' : 'outline'}>
              ● 黑棋：{blackSeat?.nickname ?? '等待中'}
            </Badge>
            <Badge variant={state.turn === 1 && !state.finished ? 'default' : 'outline'}>
              ○ 白棋：{whiteSeat?.nickname ?? '等待中'}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {hasIncomingUndo && (
          <Alert>
            <AlertTitle>对方请求悔棋</AlertTitle>
            <AlertDescription className="mt-2 flex items-center justify-between gap-2">
              <span>{room.seats[state.undoRequester]?.nickname} 请求撤销上一手落子，是否同意？</span>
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

        {/* SVG Board */}
        <div className="mx-auto w-full max-w-[560px] select-none overflow-hidden rounded-lg border shadow-sm">
          <svg
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            className="block h-auto w-full"
            onMouseLeave={() => setHover(null)}
          >
            {/* Warm wood background */}
            <rect x={0} y={0} width={viewSize} height={viewSize} fill="#e7c38a" />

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
                    strokeWidth={i === 0 || i === size - 1 ? 1.5 : 1}
                  />
                  <line
                    x1={pos}
                    y1={pad}
                    x2={pos}
                    y2={viewSize - pad}
                    stroke="#6b4b26"
                    strokeWidth={i === 0 || i === size - 1 ? 1.5 : 1}
                  />
                  <text
                    x={pos}
                    y={14}
                    textAnchor="middle"
                    fontSize={10}
                    fill="#6b4b26"
                    fontFamily="monospace"
                  >
                    {COL_LABELS[i]}
                  </text>
                  <text
                    x={11}
                    y={pos + 3.5}
                    textAnchor="middle"
                    fontSize={10}
                    fill="#6b4b26"
                    fontFamily="monospace"
                  >
                    {size - i}
                  </text>
                </g>
              )
            })}

            {/* Star points */}
            {STAR_POINTS.map(([r, c]) => (
              <circle
                key={`${r}-${c}`}
                cx={pad + c * step}
                cy={pad + r * step}
                r={3.5}
                fill="#523819"
              />
            ))}

            {/* Stones + Interactive hit areas */}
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
                        r={14.5}
                        fill="#18181b"
                        stroke={isWin ? '#f59e0b' : '#09090b'}
                        strokeWidth={isWin ? 3 : 1}
                      />
                    )}
                    {val === 2 && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={14.5}
                        fill="#fafafa"
                        stroke={isWin ? '#f59e0b' : '#71717a'}
                        strokeWidth={isWin ? 3 : 1.2}
                      />
                    )}
                    {isLast && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={4}
                        fill={val === 1 ? '#f97316' : '#dc2626'}
                      />
                    )}
                    {isHover && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={14}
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

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground">
            已下 {state.moveCount} 手 · 你执
            {room.isSpectator ? '观战视角' : room.yourSeat === 0 ? '黑棋（先手）' : '白棋（后手）'}
          </div>
          {!room.isSpectator && !state.finished && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={state.moveCount === 0 || state.undoRequester === room.yourSeat}
                onClick={() => sendAction('undo_request')}
              >
                <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                {state.undoRequester === room.yourSeat ? '等待对方同意...' : '请求悔棋'}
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
