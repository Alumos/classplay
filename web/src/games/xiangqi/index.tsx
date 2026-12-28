import { useEffect, useMemo, useRef, useState } from 'react'
import { Flag, Undo2 } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playStepTick } from '@/lib/sound'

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

export default function XiangqiGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as XiangqiState | undefined
  const [selected, setSelected] = useState<[number, number] | null>(null)
  const prevMovesRef = useRef<number>(0)

  const flipped = !room.isSpectator && room.yourSeat === 1
  const isMyTurn = !room.isSpectator && Boolean(state) && !state?.finished && room.yourSeat === state?.turn

  useEffect(() => {
    setSelected(null)
    if (!state) return
    if (state.moveCount > prevMovesRef.current) {
      if (state.lastMove?.captured) {
        playCapturePop()
      } else {
        playStepTick()
      }
    }
    prevMovesRef.current = state.moveCount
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
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在同步象棋棋盘...</CardContent>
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

  const boardElement = (
    <svg
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      className="h-full max-h-[calc(100vh-88px)] w-auto max-w-full select-none rounded-xl border border-amber-900/25 shadow-md"
      style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
    >
      <defs>
        <linearGradient id="xq-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f3d49b" />
          <stop offset="100%" stopColor="#deb26e" />
        </linearGradient>
        <radialGradient id="xq-piece-red" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fffdf7" />
          <stop offset="75%" stopColor="#fbe9c7" />
          <stop offset="100%" stopColor="#e5c58e" />
        </radialGradient>
        <radialGradient id="xq-piece-blk" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fafaf9" />
          <stop offset="75%" stopColor="#ece7dc" />
          <stop offset="100%" stopColor="#d2cab9" />
        </radialGradient>
        <filter id="xq-shadow" x="-25%" y="-25%" width="150%" height="150%">
          <feDropShadow dx="0.8" dy="2" stdDeviation="1.6" floodColor="#000000" floodOpacity="0.32" />
        </filter>
      </defs>

      <rect x={0} y={0} width={VIEW_W} height={VIEW_H} fill="url(#xq-wood)" />
      <rect
        x={PAD - 9}
        y={PAD - 9}
        width={STEP * 8 + 18}
        height={STEP * 9 + 18}
        fill="none"
        stroke="#5c3a18"
        strokeWidth={2.6}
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

      {/* 9 Vertical lines */}
      {Array.from({ length: 9 }, (_, c) => {
        const x = PAD + c * STEP
        if (c === 0 || c === 8) {
          return (
            <line key={`v-${c}`} x1={x} y1={PAD} x2={x} y2={PAD + STEP * 9} stroke="#5c3a18" strokeWidth={1.8} />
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

      {/* Chu-Han river inscription */}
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

      {/* Crosshairs */}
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
              rx={7}
              fill="#2563eb"
              fillOpacity={0.12}
              stroke="#2563eb"
              strokeWidth={2}
              strokeDasharray="4 3"
            />
            <circle cx={tx} cy={ty} r={24.5} fill="none" stroke="#2563eb" strokeWidth={2.5} />
          </g>
        )
      })()}

      {/* Pieces & Legal Move Indicators */}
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
                <g
                  style={{
                    transition: 'transform 120ms ease-out',
                    transformOrigin: `${cx}px ${cy}px`,
                    transform: isSelected ? 'scale(1.1)' : 'scale(1)',
                  }}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={22.5}
                    fill={isRedPiece ? 'url(#xq-piece-red)' : 'url(#xq-piece-blk)'}
                    stroke={isSelected ? '#f59e0b' : isRedPiece ? '#b91c1c' : '#27272a'}
                    strokeWidth={isSelected ? 3.5 : 2}
                    filter="url(#xq-shadow)"
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={18.2}
                    fill="none"
                    stroke={isRedPiece ? '#dc2626' : '#3f3f46'}
                    strokeWidth={1.1}
                  />
                  <text
                    x={cx}
                    y={cy + 8.5}
                    textAnchor="middle"
                    fontSize={23}
                    fontWeight="bold"
                    fill={isRedPiece ? '#b91c1c' : '#18181b'}
                    fontFamily="STKaiti, KaiTi, serif"
                  >
                    {pieceLabel(val)}
                  </text>
                </g>
              )}

              {isTarget && val === 0 && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={8}
                  fill="#10b981"
                  fillOpacity={0.9}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
              )}
              {isTarget && val !== 0 && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={24.5}
                  fill="none"
                  stroke="#dc2626"
                  strokeDasharray="5 3"
                  className="cp-ring-pulse"
                />
              )}

              <rect x={cx - STEP / 2} y={cy - STEP / 2} width={STEP} height={STEP} fill="transparent" />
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
        gameName="中国象棋"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        urgent={isMyTurn && state.inCheck}
        urgentLabel="⚠️ 对方将军！请立即应将！"
        myActionPrompt={
          state.inCheck
            ? '你的帅/将正在被攻击，请立即化解将军！'
            : selected
              ? '请点击绿色圆点移动，或点击红圈位置吃子！'
              : `你执${room.yourSeat === 0 ? '红方' : '黑方'}，请点击己方棋子查看可走落点！`
        }
        waitingText={`等待 ${room.seats[state.turn]?.nickname ?? '对手'}（${state.turn === 0 ? '红方' : '黑方'}）思考中...`}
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

      {/* Compact Player & Captured Info + Action Controls */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div
            className={`rounded-lg border px-2.5 py-1.5 ${
              state.turn === 0 && !state.finished ? 'border-red-500 bg-red-50/70 font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate text-red-700">红 · {redSeat?.nickname ?? '等待'}</span>
              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                吃 {state.capturedByRed.length}
              </Badge>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted-foreground">
              {state.capturedByRed.length === 0
                ? '暂无吃子'
                : state.capturedByRed.map((p) => BLACK_CHARS[p]).join(' ')}
            </div>
          </div>

          <div
            className={`rounded-lg border px-2.5 py-1.5 ${
              state.turn === 1 && !state.finished ? 'border-zinc-800 bg-secondary font-semibold' : 'bg-muted/30'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="truncate">黑 · {blackSeat?.nickname ?? '等待'}</span>
              <Badge variant="outline" className="h-4 px-1 text-[10px]">
                吃 {state.capturedByBlack.length}
              </Badge>
            </div>
            <div className="mt-1 truncate text-[11px] text-muted-foreground">
              {state.capturedByBlack.length === 0
                ? '暂无吃子'
                : state.capturedByBlack.map((p) => RED_CHARS[p]).join(' ')}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <Badge variant="outline" className="font-mono text-[11px]">
            第 {state.moveCount} 回合
          </Badge>
          <span>视角已自动翻转</span>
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
      urgentTurn={isMyTurn && state.inCheck}
    />
  )
}
