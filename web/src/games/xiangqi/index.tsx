import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Flag, Undo2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'

interface XiangqiMove {
  fromRow: number
  fromCol: number
  toRow: number
  toCol: number
  piece: number
  captured: number
  seat: number
}

interface XiangqiState {
  board: number[][]
  turn: number
  moveCount: number
  inCheck: boolean
  lastMove?: XiangqiMove
  legalMoves?: Record<string, Array<[number, number]>>
  capturedByRed: number[]
  capturedByBlack: number[]
  finished: boolean
  winnerSeat: number
  isDraw: boolean
  undoRequester: number
}

const RED_CHARS: Record<number, string> = {
  1: '帅',
  2: '仕',
  3: '相',
  4: '马',
  5: '车',
  6: '炮',
  7: '兵',
}

const BLACK_CHARS: Record<number, string> = {
  1: '将',
  2: '士',
  3: '象',
  4: '馬',
  5: '車',
  6: '砲',
  7: '卒',
}

function pieceLabel(piece: number): string {
  const abs = Math.abs(piece)
  return piece > 0 ? RED_CHARS[abs] ?? '' : BLACK_CHARS[abs] ?? ''
}

// Star crosshairs for cannon and soldier initial positions (board coordinates).
const CROSSHAIRS: Array<[number, number]> = [
  [2, 1], [2, 7],
  [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
  [6, 0], [6, 2], [6, 4], [6, 6], [6, 8],
  [7, 1], [7, 7],
]

const PAD = 38
const STEP = 54
const VIEW_W = PAD * 2 + STEP * 8
const VIEW_H = PAD * 2 + STEP * 9

export default function XiangqiGame({ room, sendAction, onResign }: MultiplayerGameProps) {
  const state = room.gameState as XiangqiState | undefined
  const [selected, setSelected] = useState<[number, number] | null>(null)

  const flipped = !room.isSpectator && room.yourSeat === 1
  const isMyTurn = !room.isSpectator && Boolean(state) && !state?.finished && room.yourSeat === state?.turn

  useEffect(() => {
    setSelected(null)
  }, [state?.moveCount, state?.turn, state?.finished])

  const selectedTargets = useMemo(() => {
    const map = new Set<string>()
    if (!selected || !state?.legalMoves) return map
    const key = `${selected[0]},${selected[1]}`
    for (const [tr, tc] of state.legalMoves[key] ?? []) {
      map.add(`${tr},${tc}`)
    }
    return map
  }, [selected, state?.legalMoves])

  if (!state) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">正在同步象棋棋盘...</CardContent>
      </Card>
    )
  }

  const toScreen = (r: number, c: number): [number, number] => {
    const dr = flipped ? 9 - r : r
    const dc = flipped ? 8 - c : c
    return [PAD + dc * STEP, PAD + dr * STEP]
  }

  const belongsToMe = (piece: number) =>
    room.yourSeat === 0 ? piece > 0 : room.yourSeat === 1 ? piece < 0 : false

  const handleCellClick = (r: number, c: number) => {
    if (!isMyTurn) return
    const piece = state.board[r][c]

    if (selected) {
      const [sr, sc] = selected
      if (sr === r && sc === c) {
        setSelected(null)
        return
      }
      if (selectedTargets.has(`${r},${c}`)) {
        sendAction('move', { fromRow: sr, fromCol: sc, toRow: r, toCol: c })
        setSelected(null)
        return
      }
    }

    if (belongsToMe(piece)) {
      setSelected([r, c])
    } else {
      setSelected(null)
    }
  }

  const redSeat = room.seats[0]
  const blackSeat = room.seats[1]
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
            <span>中国象棋</span>
            <Badge variant={isMyTurn ? 'default' : 'secondary'}>
              {state.finished
                ? state.isDraw
                  ? '和棋'
                  : `${room.seats[state.winnerSeat]?.nickname ?? ''} 获胜`
                : isMyTurn
                  ? '轮到你走子'
                  : `等待 ${room.seats[state.turn]?.nickname ?? '对手'}`}
            </Badge>
            {state.inCheck && !state.finished && (
              <Badge variant="destructive" className="gap-1">
                <AlertTriangle className="h-3 w-3" />
                将军！
              </Badge>
            )}
          </CardTitle>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={state.turn === 0 && !state.finished ? 'default' : 'outline'}>
              红方（先）：{redSeat?.nickname ?? '等待中'}
            </Badge>
            <Badge variant={state.turn === 1 && !state.finished ? 'default' : 'outline'}>
              黑方（后）：{blackSeat?.nickname ?? '等待中'}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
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

        {/* Traditional 10x9 Chinese Chess SVG Board */}
        <div className="mx-auto w-full max-w-[500px] select-none overflow-hidden rounded-lg border shadow-sm">
          <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="block h-auto w-full">
            {/* Warm wood board surface */}
            <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill="#ecc88f" />
            <rect
              x={PAD - 8}
              y={PAD - 8}
              width={STEP * 8 + 16}
              height={STEP * 9 + 16}
              fill="none"
              stroke="#5c3a18"
              strokeWidth={2.5}
            />

            {/* 10 Horizontal lines */}
            {Array.from({ length: 10 }, (_, r) => (
              <line
                key={`h-${r}`}
                x1={PAD}
                y1={PAD + r * STEP}
                x2={PAD + STEP * 8}
                y2={PAD + r * STEP}
                stroke="#5c3a18"
                strokeWidth={r === 0 || r === 9 ? 1.8 : 1.1}
              />
            ))}

            {/* 9 Vertical lines (outer continuous, inner split at Chu-Han river) */}
            {Array.from({ length: 9 }, (_, c) => {
              const x = PAD + c * STEP
              if (c === 0 || c === 8) {
                return (
                  <line
                    key={`v-${c}`}
                    x1={x}
                    y1={PAD}
                    x2={x}
                    y2={PAD + STEP * 9}
                    stroke="#5c3a18"
                    strokeWidth={1.8}
                  />
                )
              }
              return (
                <g key={`v-${c}`}>
                  <line x1={x} y1={PAD} x2={x} y2={PAD + STEP * 4} stroke="#5c3a18" strokeWidth={1.1} />
                  <line x1={x} y1={PAD + STEP * 5} x2={x} y2={PAD + STEP * 9} stroke="#5c3a18" strokeWidth={1.1} />
                </g>
              )
            })}

            {/* Palace diagonals */}
            <line x1={PAD + 3 * STEP} y1={PAD} x2={PAD + 5 * STEP} y2={PAD + 2 * STEP} stroke="#5c3a18" strokeWidth={1.1} />
            <line x1={PAD + 5 * STEP} y1={PAD} x2={PAD + 3 * STEP} y2={PAD + 2 * STEP} stroke="#5c3a18" strokeWidth={1.1} />
            <line x1={PAD + 3 * STEP} y1={PAD + 7 * STEP} x2={PAD + 5 * STEP} y2={PAD + 9 * STEP} stroke="#5c3a18" strokeWidth={1.1} />
            <line x1={PAD + 5 * STEP} y1={PAD + 7 * STEP} x2={PAD + 3 * STEP} y2={PAD + 9 * STEP} stroke="#5c3a18" strokeWidth={1.1} />

            {/* River inscription */}
            <text
              x={PAD + STEP * 2}
              y={PAD + STEP * 4.5 + 9}
              textAnchor="middle"
              fontSize={24}
              fontWeight="bold"
              fill="#6e471f"
              fontFamily="STKaiti, KaiTi, serif"
              letterSpacing={6}
            >
              {flipped ? '漢界' : '楚河'}
            </text>
            <text
              x={PAD + STEP * 6}
              y={PAD + STEP * 4.5 + 9}
              textAnchor="middle"
              fontSize={24}
              fontWeight="bold"
              fill="#6e471f"
              fontFamily="STKaiti, KaiTi, serif"
              letterSpacing={6}
            >
              {flipped ? '楚河' : '漢界'}
            </text>

            {/* Cannon & Soldier crosshairs */}
            {CROSSHAIRS.map(([r, c]) => {
              const [cx, cy] = toScreen(r, c)
              const gap = 4
              const len = 7
              const dc = flipped ? 8 - c : c
              const drawLeft = dc > 0
              const drawRight = dc < 8
              return (
                <g key={`ch-${r}-${c}`} stroke="#5c3a18" strokeWidth={1.2}>
                  {drawLeft && (
                    <>
                      <path d={`M ${cx - gap - len} ${cy - gap} H ${cx - gap} V ${cy - gap - len}`} fill="none" />
                      <path d={`M ${cx - gap - len} ${cy + gap} H ${cx - gap} V ${cy + gap + len}`} fill="none" />
                    </>
                  )}
                  {drawRight && (
                    <>
                      <path d={`M ${cx + gap + len} ${cy - gap} H ${cx + gap} V ${cy - gap - len}`} fill="none" />
                      <path d={`M ${cx + gap + len} ${cy + gap} H ${cx + gap} V ${cy + gap + len}`} fill="none" />
                    </>
                  )}
                </g>
              )
            })}

            {/* Last move markers */}
            {state.lastMove && (() => {
              const [fx, fy] = toScreen(state.lastMove.fromRow, state.lastMove.fromCol)
              const [tx, ty] = toScreen(state.lastMove.toRow, state.lastMove.toCol)
              return (
                <g>
                  <rect
                    x={fx - 18}
                    y={fy - 18}
                    width={36}
                    height={36}
                    rx={6}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                  <rect
                    x={tx - 23}
                    y={ty - 23}
                    width={46}
                    height={46}
                    rx={23}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={2.2}
                  />
                </g>
              )
            })()}

            {/* Pieces & Interactive Click Grid */}
            {state.board.map((row, r) =>
              row.map((val, c) => {
                const [cx, cy] = toScreen(r, c)
                const isSelected = selected && selected[0] === r && selected[1] === c
                const isTarget = selectedTargets.has(`${r},${c}`)
                const isRedPiece = val > 0
                const clickable = isMyTurn && (isTarget || belongsToMe(val))

                return (
                  <g
                    key={`${r}-${c}`}
                    style={{ cursor: clickable ? 'pointer' : 'default' }}
                    onClick={() => handleCellClick(r, c)}
                  >
                    {val !== 0 && (
                      <g>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={22}
                          fill={isRedPiece ? '#fff9ef' : '#f4f0e8'}
                          stroke={isSelected ? '#d97706' : isRedPiece ? '#b91c1c' : '#27272a'}
                          strokeWidth={isSelected ? 3.5 : 2}
                        />
                        <circle
                          cx={cx}
                          cy={cy}
                          r={18}
                          fill="none"
                          stroke={isRedPiece ? '#dc2626' : '#3f3f46'}
                          strokeWidth={1}
                        />
                        <text
                          x={cx}
                          y={cy + 8}
                          textAnchor="middle"
                          fontSize={22}
                          fontWeight="bold"
                          fill={isRedPiece ? '#b91c1c' : '#18181b'}
                          fontFamily="STKaiti, KaiTi, serif"
                        >
                          {pieceLabel(val)}
                        </text>
                      </g>
                    )}

                    {/* Legal move indicator */}
                    {isTarget && val === 0 && (
                      <circle cx={cx} cy={cy} r={7.5} fill="#16a34a" fillOpacity={0.85} />
                    )}
                    {isTarget && val !== 0 && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={23.5}
                        fill="none"
                        stroke="#dc2626"
                        strokeWidth={3}
                        strokeDasharray="5 3"
                      />
                    )}

                    {/* Transparent hit area */}
                    <rect
                      x={cx - STEP / 2}
                      y={cy - STEP / 2}
                      width={STEP}
                      height={STEP}
                      fill="transparent"
                    />
                  </g>
                )
              }),
            )}
          </svg>
        </div>

        {/* Captured Pieces Summary */}
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <div className="rounded-md border bg-muted/40 px-3 py-1.5">
            <span className="text-muted-foreground">红方吃子：</span>
            <span className="font-medium">
              {state.capturedByRed.length === 0
                ? '暂无'
                : state.capturedByRed.map((p) => BLACK_CHARS[p]).join(' ')}
            </span>
          </div>
          <div className="rounded-md border bg-muted/40 px-3 py-1.5">
            <span className="text-muted-foreground">黑方吃子：</span>
            <span className="font-medium">
              {state.capturedByBlack.length === 0
                ? '暂无'
                : state.capturedByBlack.map((p) => RED_CHARS[p]).join(' ')}
            </span>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground">
            已走 {state.moveCount} 步 · 你执
            {room.isSpectator ? '观战视角' : room.yourSeat === 0 ? '红方（先手）' : '黑方（后手）'}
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
