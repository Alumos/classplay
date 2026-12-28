import { useMemo } from 'react'
import { Dices, Flag, Plane } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'

interface LudoPlayerState {
  seat: number
  colorIndex: number
  colorKey: string
  colorName: string
  pieces: number[]
  finished: number
  resigned: boolean
}

interface LudoState {
  players: LudoPlayerState[]
  turn: number
  phase: 'roll' | 'choose' | 'finished'
  dice: number
  consecutiveSix: number
  movablePieces: number[]
  lastAction: string
  takeoffOn5: boolean
  finished: boolean
  winnerSeat: number
}

// 52-cell clockwise outer track matching internal/games/ludo/game.go exactly.
const OUTER_TRACK: Array<[number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
]

const START_OFFSETS = [0, 13, 26, 39]
const SAFE_OUTER = new Set([0, 13, 26, 39])

const HOME_RUNWAY: Array<Array<[number, number]>> = [
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]], // Red (0)
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]], // Green (1)
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]], // Yellow (2)
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Blue (3)
]

const HANGAR_SLOTS: Array<Array<[number, number]>> = [
  [[1.8, 1.8], [4.2, 1.8], [1.8, 4.2], [4.2, 4.2]], // Red top-left
  [[10.8, 1.8], [13.2, 1.8], [10.8, 4.2], [13.2, 4.2]], // Green top-right
  [[10.8, 10.8], [13.2, 10.8], [10.8, 13.2], [13.2, 13.2]], // Yellow bottom-right
  [[1.8, 10.8], [4.2, 10.8], [1.8, 13.2], [4.2, 13.2]], // Blue bottom-left
]

const FINISH_ANCHORS: Array<[number, number]> = [
  [6.55, 7.5], // Red
  [7.5, 6.55], // Green
  [8.45, 7.5], // Yellow
  [7.5, 8.45], // Blue
]

const COLORS = [
  { main: '#ef4444', soft: '#fee2e2', dark: '#991b1b', label: '红方' },
  { main: '#22c55e', soft: '#dcfce7', dark: '#166534', label: '绿方' },
  { main: '#eab308', soft: '#fef9c3', dark: '#854d0e', label: '黄方' },
  { main: '#3b82f6', soft: '#dbeafe', dark: '#1e40af', label: '蓝方' },
]

function pieceGridCoord(colorIndex: number, pieceIdx: number, relPos: number): [number, number] {
  if (relPos < 0) {
    return HANGAR_SLOTS[colorIndex][pieceIdx]
  }
  if (relPos <= 50) {
    const idx = (START_OFFSETS[colorIndex] + relPos) % 52
    const [r, c] = OUTER_TRACK[idx]
    return [c + 0.5, r + 0.5]
  }
  if (relPos <= 55) {
    const [r, c] = HOME_RUNWAY[colorIndex][relPos - 51]
    return [c + 0.5, r + 0.5]
  }
  return FINISH_ANCHORS[colorIndex]
}

const CELL = 36
const BOARD_PX = CELL * 15

export default function LudoGame({ room, sendAction, onResign }: MultiplayerGameProps) {
  const state = room.gameState as LudoState | undefined

  // Compute rendered piece tokens with gentle stack offsets when sharing a cell.
  const tokens = useMemo(() => {
    if (!state) return []
    const raw: Array<{
      seat: number
      colorIndex: number
      pieceIdx: number
      relPos: number
      gx: number
      gy: number
      key: string
    }> = []

    for (const p of state.players) {
      p.pieces.forEach((relPos, pieceIdx) => {
        const [gx, gy] = pieceGridCoord(p.colorIndex, pieceIdx, relPos)
        raw.push({
          seat: p.seat,
          colorIndex: p.colorIndex,
          pieceIdx,
          relPos,
          gx,
          gy,
          key: `${Math.round(gx * 10)}_${Math.round(gy * 10)}`,
        })
      })
    }

    const groups = new Map<string, typeof raw>()
    for (const item of raw) {
      const list = groups.get(item.key) ?? []
      list.push(item)
      groups.set(item.key, list)
    }

    const offsets: Array<[number, number]> = [
      [-6, -6],
      [6, -6],
      [-6, 6],
      [6, 6],
    ]

    return raw.map((item) => {
      const grp = groups.get(item.key) ?? [item]
      const idxInGrp = grp.indexOf(item)
      const [ox, oy] = grp.length > 1 ? offsets[idxInGrp % offsets.length] : [0, 0]
      return {
        ...item,
        cx: item.gx * CELL + ox,
        cy: item.gy * CELL + oy,
      }
    })
  }, [state])

  if (!state) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">正在同步飞行棋盘...</CardContent>
      </Card>
    )
  }

  const isMyTurn = !room.isSpectator && !state.finished && room.yourSeat === state.turn
  const turnPlayer = state.players[state.turn]
  const turnSeatInfo = room.seats[state.turn]
  const movableSet = new Set(state.movablePieces)
  const myPlayerState = state.players.find((p) => p.seat === room.yourSeat)

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Plane className="h-4 w-4" />
            <span>飞行棋</span>
            <Badge variant={isMyTurn ? 'default' : 'secondary'}>
              {state.finished
                ? `${room.seats[state.winnerSeat]?.nickname ?? ''} 获胜`
                : isMyTurn
                  ? state.phase === 'roll'
                    ? '轮到你掷骰子'
                    : '请选择要移动的飞机'
                  : `轮到 ${turnSeatInfo?.nickname ?? ''} (${turnPlayer?.colorName ?? ''})`}
            </Badge>
          </CardTitle>

          <div className="flex flex-wrap gap-1.5">
            {state.players.map((p) => (
              <Badge
                key={p.seat}
                variant={p.seat === state.turn && !state.finished ? 'default' : 'outline'}
                className="gap-1.5 text-xs"
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: COLORS[p.colorIndex].main }}
                />
                {room.seats[p.seat]?.nickname} ({p.finished}/4)
              </Badge>
            ))}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <Alert>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{state.lastAction}</span>
            <span className="text-xs text-muted-foreground">
              {state.takeoffOn5 ? '5/6 起飞 · 掷 6 再掷 · 同色 +4 跳飞' : '仅 6 起飞 · 掷 6 再掷 · 同色 +4 跳飞'}
            </span>
          </AlertDescription>
        </Alert>

        {/* Action & Dice Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border-2 bg-background font-mono text-2xl font-extrabold shadow-sm">
              {state.dice > 0 ? state.dice : '-'}
            </div>
            <div>
              <div className="text-sm font-medium">
                {state.dice > 0 ? `当前骰子点数：${state.dice}` : '等待开局掷骰子'}
              </div>
              <div className="text-xs text-muted-foreground">
                {myPlayerState
                  ? `你的阵营：${myPlayerState.colorName} · 已抵达终点 ${myPlayerState.finished}/4 架`
                  : '观战视角'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isMyTurn && state.phase === 'roll' && (
              <Button size="lg" onClick={() => sendAction('roll')}>
                <Dices className="mr-2 h-5 w-5" />
                掷骰子
              </Button>
            )}
            {isMyTurn && state.phase === 'choose' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {state.movablePieces.map((pIdx) => {
                  const pos = myPlayerState?.pieces[pIdx] ?? -1
                  return (
                    <Button
                      key={pIdx}
                      size="sm"
                      onClick={() => sendAction('move', { piece: pIdx })}
                    >
                      移动 {pIdx + 1} 号{pos === -1 ? '（起飞）' : ''}
                    </Button>
                  )
                })}
              </div>
            )}
            {!room.isSpectator && !state.finished && (
              <Button size="sm" variant="outline" onClick={onResign}>
                <Flag className="mr-1 h-3.5 w-3.5" />
                退出本局
              </Button>
            )}
          </div>
        </div>

        {/* Classic 15x15 Ludo SVG Board */}
        <div className="mx-auto w-full max-w-[540px] select-none overflow-hidden rounded-xl border bg-white shadow-sm">
          <svg viewBox={`0 0 ${BOARD_PX} ${BOARD_PX}`} className="block h-auto w-full">
            <rect x={0} y={0} width={BOARD_PX} height={BOARD_PX} fill="#ffffff" />

            {/* 4 Corner Hangars (6x6 cells each) */}
            {[
              { x: 0, y: 0, ci: 0 },
              { x: 9 * CELL, y: 0, ci: 1 },
              { x: 9 * CELL, y: 9 * CELL, ci: 2 },
              { x: 0, y: 9 * CELL, ci: 3 },
            ].map((h) => (
              <g key={h.ci}>
                <rect
                  x={h.x}
                  y={h.y}
                  width={6 * CELL}
                  height={6 * CELL}
                  fill={COLORS[h.ci].soft}
                  stroke={COLORS[h.ci].main}
                  strokeWidth={2}
                />
                <rect
                  x={h.x + CELL * 0.8}
                  y={h.y + CELL * 0.8}
                  width={4.4 * CELL}
                  height={4.4 * CELL}
                  rx={12}
                  fill="#ffffff"
                  stroke={COLORS[h.ci].main}
                  strokeWidth={1.5}
                />
                {HANGAR_SLOTS[h.ci].map(([gx, gy], sIdx) => (
                  <circle
                    key={sIdx}
                    cx={gx * CELL}
                    cy={gy * CELL}
                    r={13}
                    fill={COLORS[h.ci].soft}
                    stroke={COLORS[h.ci].main}
                    strokeWidth={1.5}
                  />
                ))}
              </g>
            ))}

            {/* 52 Outer Track Cells */}
            {OUTER_TRACK.map(([r, c], idx) => {
              const colorIdx = idx % 4
              const isSafe = SAFE_OUTER.has(idx)
              return (
                <g key={idx}>
                  <rect
                    x={c * CELL}
                    y={r * CELL}
                    width={CELL}
                    height={CELL}
                    fill={isSafe ? COLORS[colorIdx].main : COLORS[colorIdx].soft}
                    fillOpacity={isSafe ? 0.35 : 0.75}
                    stroke="#d4d4d8"
                    strokeWidth={1}
                  />
                  {isSafe && (
                    <text
                      x={c * CELL + CELL / 2}
                      y={r * CELL + CELL / 2 + 5}
                      textAnchor="middle"
                      fontSize={14}
                      fill={COLORS[colorIdx].dark}
                    >
                      ★
                    </text>
                  )}
                </g>
              )
            })}

            {/* 4 Colored Home Runways */}
            {HOME_RUNWAY.map((cells, ci) =>
              cells.map(([r, c], idx) => (
                <rect
                  key={`${ci}-${idx}`}
                  x={c * CELL}
                  y={r * CELL}
                  width={CELL}
                  height={CELL}
                  fill={COLORS[ci].main}
                  fillOpacity={0.35}
                  stroke={COLORS[ci].main}
                  strokeWidth={1}
                />
              )),
            )}

            {/* Center Finish Goal (4 colored triangles) */}
            <g>
              <polygon
                points={`${6 * CELL},${6 * CELL} ${7.5 * CELL},${7.5 * CELL} ${6 * CELL},${9 * CELL}`}
                fill={COLORS[0].main}
                fillOpacity={0.7}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <polygon
                points={`${6 * CELL},${6 * CELL} ${9 * CELL},${6 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
                fill={COLORS[1].main}
                fillOpacity={0.7}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <polygon
                points={`${9 * CELL},${6 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
                fill={COLORS[2].main}
                fillOpacity={0.7}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <polygon
                points={`${6 * CELL},${9 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
                fill={COLORS[3].main}
                fillOpacity={0.7}
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <circle
                cx={7.5 * CELL}
                cy={7.5 * CELL}
                r={11}
                fill="#ffffff"
                stroke="#71717a"
                strokeWidth={1}
              />
              <text
                x={7.5 * CELL}
                y={7.5 * CELL + 4}
                textAnchor="middle"
                fontSize={10}
                fontWeight="bold"
                fill="#27272a"
              >
                终
              </text>
            </g>

            {/* Plane Tokens */}
            {tokens.map((t) => {
              const canClick =
                isMyTurn &&
                state.phase === 'choose' &&
                t.seat === room.yourSeat &&
                movableSet.has(t.pieceIdx)
              const col = COLORS[t.colorIndex]
              return (
                <g
                  key={`${t.seat}-${t.pieceIdx}`}
                  style={{ cursor: canClick ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (canClick) sendAction('move', { piece: t.pieceIdx })
                  }}
                >
                  {canClick && (
                    <circle
                      cx={t.cx}
                      cy={t.cy}
                      r={16}
                      fill="none"
                      stroke="#18181b"
                      strokeWidth={2.5}
                      strokeDasharray="4 2"
                    />
                  )}
                  <circle
                    cx={t.cx}
                    cy={t.cy}
                    r={11.5}
                    fill={col.main}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <text
                    x={t.cx}
                    y={t.cy + 4}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight="bold"
                    fill="#ffffff"
                  >
                    {t.pieceIdx + 1}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>
      </CardContent>
    </Card>
  )
}
