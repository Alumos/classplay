import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Dices, Flag, Plane, Sparkles } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playDiceRoll, playStepTick } from '@/lib/sound'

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
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]], // Red (0) -> right
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]], // Green (1) -> down
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]], // Yellow (2) -> left
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Blue (3) -> up
]

const HANGAR_SLOTS: Array<Array<[number, number]>> = [
  [[1.85, 1.85], [4.15, 1.85], [1.85, 4.15], [4.15, 4.15]], // Red top-left
  [[10.85, 1.85], [13.15, 1.85], [10.85, 4.15], [13.15, 4.15]], // Green top-right
  [[10.85, 10.85], [13.15, 10.85], [10.85, 13.15], [13.15, 13.15]], // Yellow bottom-right
  [[1.85, 10.85], [4.15, 10.85], [1.85, 13.15], [4.15, 13.15]], // Blue bottom-left
]

const FINISH_ANCHORS: Array<[number, number]> = [
  [6.55, 7.5], // Red
  [7.5, 6.55], // Green
  [8.45, 7.5], // Yellow
  [7.5, 8.45], // Blue
]

const COLORS = [
  { main: '#ef4444', soft: '#fee2e2', mid: '#fca5a5', dark: '#991b1b', label: '红方' },
  { main: '#22c55e', soft: '#dcfce7', mid: '#86efac', dark: '#166534', label: '绿方' },
  { main: '#eab308', soft: '#fef9c3', mid: '#fde047', dark: '#854d0e', label: '黄方' },
  { main: '#3b82f6', soft: '#dbeafe', mid: '#93c5fd', dark: '#1e40af', label: '蓝方' },
]

// Subtle track direction chevrons for intuitive board reading
const TRACK_ARROWS: Array<{ r: number; c: number; char: string }> = [
  { r: 6, c: 3, char: '→' },
  { r: 3, c: 6, char: '↑' },
  { r: 0, c: 7, char: '↓' },
  { r: 3, c: 8, char: '↓' },
  { r: 6, c: 11, char: '→' },
  { r: 7, c: 14, char: '←' },
  { r: 8, c: 11, char: '←' },
  { r: 11, c: 8, char: '↓' },
  { r: 14, c: 7, char: '↑' },
  { r: 11, c: 6, char: '↑' },
  { r: 8, c: 3, char: '←' },
  { r: 7, c: 0, char: '→' },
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

// Compute heading angle (degrees, 0 = pointing UP) so airplanes face their direction of travel!
function pieceHeadingDeg(colorIndex: number, relPos: number): number {
  if (relPos < 0) {
    return [90, 180, 270, 0][colorIndex] ?? 0
  }
  if (relPos >= 51) {
    return [90, 180, 270, 0][colorIndex] ?? 0
  }
  const curIdx = (START_OFFSETS[colorIndex] + relPos) % 52
  const nextIdx = (curIdx + 1) % 52
  const [r1, c1] = OUTER_TRACK[curIdx]
  const [r2, c2] = OUTER_TRACK[nextIdx]
  const dr = r2 - r1
  const dc = c2 - c1
  if (dc > 0) return 90
  if (dc < 0) return 270
  if (dr > 0) return 180
  return 0
}

function buildStepPath(oldRel: number, newRel: number, dice: number): number[] {
  if (oldRel === -1 && newRel === 0) return [0]
  if (oldRel >= 0 && newRel === -1) return [-1]
  if (oldRel < 0 || newRel < 0) return [newRel]

  const steps: number[] = []
  const count = Math.max(1, Math.min(6, dice || 1))
  let pos = oldRel
  let dir = 1
  for (let i = 0; i < count; i++) {
    pos += dir
    if (pos > 56) {
      pos = 55
      dir = -1
    }
    steps.push(pos)
  }
  const landed = steps[steps.length - 1]
  if (newRel === landed + 4 && landed <= 46) {
    // Same-color +4 jump! Show snappy rapid hop across the 4 cells.
    steps.push(landed + 2, newRel)
  } else if (landed !== newRel) {
    steps.push(newRel)
  }
  return steps
}

// Classic SVG Dice face with real red/dark pip dots (1 & 4 in crimson like traditional Chinese dice!)
function DiceFace({
  value,
  rolling,
  interactive,
  onClick,
}: {
  value: number
  rolling: boolean
  interactive: boolean
  onClick?: () => void
}) {
  const pips: Record<number, Array<[number, number]>> = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
  }
  const dots = pips[value] ?? []
  const isRedPip = value === 1 || value === 4

  return (
    <button
      type="button"
      disabled={!interactive}
      onClick={onClick}
      className={`group relative flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border-2 bg-white shadow-md transition-all ${
        rolling ? 'cp-dice-tumble border-amber-400' : ''
      } ${
        interactive
          ? 'cursor-pointer border-emerald-500 ring-4 ring-emerald-500/20 hover:scale-105 active:scale-95'
          : 'cursor-default border-zinc-200'
      }`}
      title={interactive ? '点击或按空格键掷骰子' : undefined}
    >
      <svg viewBox="0 0 100 100" className="h-16 w-16">
        <defs>
          <linearGradient id="dice-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#f1f5f9" />
          </linearGradient>
        </defs>
        <rect x={4} y={4} width={92} height={92} rx={18} fill="url(#dice-bg)" stroke="#e2e8f0" strokeWidth={2} />
        {value === 0 ? (
          <text x={50} y={62} textAnchor="middle" fontSize={36} fontWeight="bold" fill="#94a3b8">
            ?
          </text>
        ) : (
          dots.map(([x, y], i) => (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={value === 1 ? 13 : 9.5}
              fill={isRedPip ? '#dc2626' : '#18181b'}
            />
          ))
        )}
      </svg>
    </button>
  )
}

const CELL = 36
const BOARD_PX = CELL * 15

export default function LudoGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as LudoState | undefined

  const [displayPieces, setDisplayPieces] = useState<number[][] | null>(null)
  const [hoppingKey, setHoppingKey] = useState<string | null>(null)
  const [trailCells, setTrailCells] = useState<Array<[number, number]>>([])
  const [burstCoord, setBurstCoord] = useState<[number, number] | null>(null)
  const [callout, setCallout] = useState<{ id: number; text: string } | null>(null)
  const [diceAnimVal, setDiceAnimVal] = useState<number | null>(null)
  const [rollingVisual, setRollingVisual] = useState(false)

  const prevPlayersRef = useRef<number[][] | null>(null)
  const prevActionRef = useRef<string>('')
  const animTimersRef = useRef<number[]>([])

  const clearAnimTimers = () => {
    for (const id of animTimersRef.current) {
      window.clearTimeout(id)
    }
    animTimersRef.current = []
  }

  // Trigger snappy dice tumble whenever a new roll occurs
  useEffect(() => {
    if (!state) return
    if (state.lastAction !== prevActionRef.current && state.dice > 0 && state.phase === 'choose') {
      playDiceRoll()
      setRollingVisual(true)
      let ticks = 0
      const interval = window.setInterval(() => {
        ticks++
        setDiceAnimVal(1 + Math.floor(Math.random() * 6))
        if (ticks >= 5) {
          window.clearInterval(interval)
          setRollingVisual(false)
          setDiceAnimVal(null)
        }
      }, 50)
      return () => window.clearInterval(interval)
    }
    return undefined
  }, [state?.dice, state?.phase, state?.lastAction])

  // Animate step-by-step plane hops, +4 jumps, and enemy captures whenever server pieces update
  useEffect(() => {
    if (!state) return
    const nextMatrix = state.players.map((p) => p.pieces.slice())
    const prevMatrix = prevPlayersRef.current

    if (!prevMatrix || prevMatrix.length !== nextMatrix.length) {
      prevPlayersRef.current = nextMatrix
      prevActionRef.current = state.lastAction
      setDisplayPieces(nextMatrix)
      return
    }

    // Detect moved plane and any captured enemy planes
    let moved: { seat: number; colorIndex: number; pieceIdx: number; oldRel: number; newRel: number } | null = null
    const captured: Array<{ seat: number; colorIndex: number; pieceIdx: number; oldRel: number }> = []

    for (let s = 0; s < nextMatrix.length; s++) {
      for (let p = 0; p < nextMatrix[s].length; p++) {
        const oldPos = prevMatrix[s][p]
        const newPos = nextMatrix[s][p]
        if (oldPos !== newPos) {
          if (oldPos >= 0 && newPos === -1) {
            captured.push({ seat: s, colorIndex: state.players[s].colorIndex, pieceIdx: p, oldRel: oldPos })
          } else {
            moved = { seat: s, colorIndex: state.players[s].colorIndex, pieceIdx: p, oldRel: oldPos, newRel: newPos }
          }
        }
      }
    }

    prevPlayersRef.current = nextMatrix
    prevActionRef.current = state.lastAction

    if (!moved) {
      setDisplayPieces(nextMatrix)
      return
    }

    clearAnimTimers()
    const path = buildStepPath(moved.oldRel, moved.newRel, state.dice)
    const working = prevMatrix.map((row) => row.slice())
    setDisplayPieces(working.map((row) => row.slice()))
    setTrailCells([])

    // Friendly callout toast on notable events
    if (moved.oldRel === -1 && moved.newRel === 0) {
      setCallout({ id: Date.now(), text: `✈️ ${moved.pieceIdx + 1} 号飞机起飞！` })
    } else if (moved.newRel === 56) {
      setCallout({ id: Date.now(), text: `🏆 ${moved.pieceIdx + 1} 号飞机抵达终点！` })
    } else if (state.lastAction.includes('同色跳飞')) {
      setCallout({ id: Date.now(), text: '⚡ 同色跳飞 +4 格！' })
    }

    const stepMs = 115
    path.forEach((stepPos, idx) => {
      const t = window.setTimeout(() => {
        working[moved!.seat][moved!.pieceIdx] = stepPos
        setDisplayPieces(working.map((row) => row.slice()))
        setHoppingKey(`${moved!.seat}-${moved!.pieceIdx}`)
        playStepTick()
        const [gx, gy] = pieceGridCoord(moved!.colorIndex, moved!.pieceIdx, stepPos)
        setTrailCells((prev) => [...prev.slice(-4), [gx * CELL, gy * CELL]])
      }, idx * stepMs)
      animTimersRef.current.push(t)
    })

    // Finish animation: apply any captures with burst effect and sync exact server matrix
    const endTimer = window.setTimeout(() => {
      if (captured.length > 0) {
        const first = captured[0]
        const [gx, gy] = pieceGridCoord(first.colorIndex, first.pieceIdx, first.oldRel)
        setBurstCoord([gx * CELL, gy * CELL])
        playCapturePop()
        setCallout({ id: Date.now(), text: '💥 精准撞击！敌方飞机送回基地！' })
        const clearBurst = window.setTimeout(() => setBurstCoord(null), 700)
        animTimersRef.current.push(clearBurst)
      }
      setDisplayPieces(nextMatrix)
      setHoppingKey(null)
      const clearTrail = window.setTimeout(() => setTrailCells([]), 450)
      animTimersRef.current.push(clearTrail)
    }, path.length * stepMs + 40)
    animTimersRef.current.push(endTimer)

    return () => {
      // Keep running smooth finish unless component unmounts
    }
  }, [state])

  useEffect(() => () => clearAnimTimers(), [])

  const isMyTurn = !room.isSpectator && Boolean(state) && !state?.finished && room.yourSeat === state?.turn

  const triggerRoll = useCallback(() => {
    if (!isMyTurn || state?.phase !== 'roll') return
    playDiceRoll()
    setRollingVisual(true)
    sendAction('roll')
  }, [isMyTurn, sendAction, state?.phase])

  // Keyboard shortcuts: Space to roll dice, 1~4 to move plane during choose phase!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (!isMyTurn || !state) return
      if (e.code === 'Space' && state.phase === 'roll') {
        e.preventDefault()
        triggerRoll()
      } else if (state.phase === 'choose' && ['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
        const idx = Number(e.code.replace('Digit', '')) - 1
        if (state.movablePieces.includes(idx)) {
          e.preventDefault()
          sendAction('move', { piece: idx })
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMyTurn, sendAction, state, triggerRoll])

  const activePieces = displayPieces ?? state?.players.map((p) => p.pieces) ?? []

  // Compute rendered airplane tokens with gentle stack offsets when sharing a square
  const tokens = useMemo(() => {
    if (!state) return []
    const raw: Array<{
      seat: number
      colorIndex: number
      pieceIdx: number
      relPos: number
      gx: number
      gy: number
      deg: number
      key: string
    }> = []

    state.players.forEach((p, sIdx) => {
      const pArr = activePieces[sIdx] ?? p.pieces
      pArr.forEach((relPos, pieceIdx) => {
        const [gx, gy] = pieceGridCoord(p.colorIndex, pieceIdx, relPos)
        raw.push({
          seat: p.seat,
          colorIndex: p.colorIndex,
          pieceIdx,
          relPos,
          gx,
          gy,
          deg: pieceHeadingDeg(p.colorIndex, relPos),
          key: `${Math.round(gx * 10)}_${Math.round(gy * 10)}`,
        })
      })
    })

    const groups = new Map<string, typeof raw>()
    for (const item of raw) {
      const list = groups.get(item.key) ?? []
      list.push(item)
      groups.set(item.key, list)
    }

    const offsets: Array<[number, number]> = [
      [-6.5, -6.5],
      [6.5, -6.5],
      [-6.5, 6.5],
      [6.5, 6.5],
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
  }, [activePieces, state])

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在同步飞行棋盘...</CardContent>
      </Card>
    )
  }

  const turnPlayer = state.players[state.turn]
  const turnSeatInfo = room.seats[state.turn]
  const movableSet = new Set(state.movablePieces)
  const myPlayerState = state.players.find((p) => p.seat === room.yourSeat)

  const boardElement = (
    <div className="relative flex h-full w-full items-center justify-center">
      {/* Floating lively action callout */}
      {callout && (
        <div
          key={callout.id}
          className="cp-float-fade pointer-events-none absolute top-2 z-20 rounded-full border bg-zinc-900/90 px-4 py-1.5 text-sm font-bold text-white shadow-lg"
        >
          {callout.text}
        </div>
      )}

      <svg
        viewBox={`0 0 ${BOARD_PX} ${BOARD_PX}`}
        className="aspect-square h-full max-h-[calc(100vh-88px)] w-auto max-w-full select-none rounded-xl border bg-white shadow-sm"
      >
        <defs>
          <filter id="plane-shadow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="1.5" stdDeviation="1.5" floodColor="#000000" floodOpacity="0.28" />
          </filter>
        </defs>

        <rect x={0} y={0} width={BOARD_PX} height={BOARD_PX} fill="#f8fafc" />

        {/* 4 Corner Hangars (6x6 each) */}
        {[
          { x: 0, y: 0, ci: 0, labelY: 20 },
          { x: 9 * CELL, y: 0, ci: 1, labelY: 20 },
          { x: 9 * CELL, y: 9 * CELL, ci: 2, labelY: 15 * CELL - 8 },
          { x: 0, y: 9 * CELL, ci: 3, labelY: 15 * CELL - 8 },
        ].map((h) => {
          const owner = state.players.find((p) => p.colorIndex === h.ci)
          const ownerSeat = owner ? room.seats[owner.seat] : null
          const isTurnCorner = owner && owner.seat === state.turn && !state.finished
          return (
            <g key={h.ci}>
              <rect
                x={h.x + 1}
                y={h.y + 1}
                width={6 * CELL - 2}
                height={6 * CELL - 2}
                rx={10}
                fill={COLORS[h.ci].soft}
                stroke={COLORS[h.ci].main}
                strokeWidth={isTurnCorner ? 4 : 2}
              />
              <rect
                x={h.x + CELL * 0.78}
                y={h.y + CELL * 0.78}
                width={4.44 * CELL}
                height={4.44 * CELL}
                rx={14}
                fill="#ffffff"
                stroke={COLORS[h.ci].mid}
                strokeWidth={1.5}
              />
              <text
                x={h.x + 3 * CELL}
                y={h.labelY}
                textAnchor="middle"
                fontSize={12}
                fontWeight="bold"
                fill={COLORS[h.ci].dark}
              >
                {ownerSeat ? `${COLORS[h.ci].label} · ${ownerSeat.nickname.slice(0, 6)}` : `${COLORS[h.ci].label}停机坪`}
              </text>
              {HANGAR_SLOTS[h.ci].map(([gx, gy], sIdx) => (
                <g key={sIdx}>
                  <circle
                    cx={gx * CELL}
                    cy={gy * CELL}
                    r={15}
                    fill={COLORS[h.ci].soft}
                    stroke={COLORS[h.ci].main}
                    strokeWidth={1.5}
                    strokeDasharray="3 2"
                  />
                  <text
                    x={gx * CELL}
                    y={gy * CELL + 4}
                    textAnchor="middle"
                    fontSize={10}
                    fill={COLORS[h.ci].dark}
                    opacity={0.45}
                  >
                    {sIdx + 1}
                  </text>
                </g>
              ))}
            </g>
          )
        })}

        {/* 52 Outer Track Cells */}
        {OUTER_TRACK.map(([r, c], idx) => {
          const colorIdx = idx % 4
          const isSafe = SAFE_OUTER.has(idx)
          return (
            <g key={idx}>
              <rect
                x={c * CELL + 0.5}
                y={r * CELL + 0.5}
                width={CELL - 1}
                height={CELL - 1}
                rx={4}
                fill={isSafe ? COLORS[colorIdx].main : COLORS[colorIdx].soft}
                fillOpacity={isSafe ? 0.36 : 0.85}
                stroke={isSafe ? COLORS[colorIdx].main : '#cbd5e1'}
                strokeWidth={isSafe ? 1.5 : 1}
              />
              {isSafe && (
                <text
                  x={c * CELL + CELL / 2}
                  y={r * CELL + CELL / 2 + 5}
                  textAnchor="middle"
                  fontSize={15}
                  fill={COLORS[colorIdx].dark}
                >
                  ★
                </text>
              )}
            </g>
          )
        })}

        {/* Directional chevrons along track */}
        {TRACK_ARROWS.map((a, idx) => (
          <text
            key={idx}
            x={a.c * CELL + CELL / 2}
            y={a.r * CELL + CELL / 2 + 4.5}
            textAnchor="middle"
            fontSize={13}
            fontWeight="bold"
            fill="#64748b"
            opacity={0.55}
          >
            {a.char}
          </text>
        ))}

        {/* 4 Colored Home Runways */}
        {HOME_RUNWAY.map((cells, ci) =>
          cells.map(([r, c], idx) => (
            <rect
              key={`${ci}-${idx}`}
              x={c * CELL + 1}
              y={r * CELL + 1}
              width={CELL - 2}
              height={CELL - 2}
              rx={5}
              fill={COLORS[ci].main}
              fillOpacity={0.28 + idx * 0.08}
              stroke={COLORS[ci].main}
              strokeWidth={1.2}
            />
          )),
        )}

        {/* Center Finish Goal */}
        <g>
          <polygon
            points={`${6 * CELL},${6 * CELL} ${7.5 * CELL},${7.5 * CELL} ${6 * CELL},${9 * CELL}`}
            fill={COLORS[0].main}
            fillOpacity={0.8}
            stroke="#ffffff"
            strokeWidth={2}
          />
          <polygon
            points={`${6 * CELL},${6 * CELL} ${9 * CELL},${6 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
            fill={COLORS[1].main}
            fillOpacity={0.8}
            stroke="#ffffff"
            strokeWidth={2}
          />
          <polygon
            points={`${9 * CELL},${6 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
            fill={COLORS[2].main}
            fillOpacity={0.8}
            stroke="#ffffff"
            strokeWidth={2}
          />
          <polygon
            points={`${6 * CELL},${9 * CELL} ${9 * CELL},${9 * CELL} ${7.5 * CELL},${7.5 * CELL}`}
            fill={COLORS[3].main}
            fillOpacity={0.8}
            stroke="#ffffff"
            strokeWidth={2}
          />
          <circle cx={7.5 * CELL} cy={7.5 * CELL} r={14} fill="#ffffff" stroke="#475569" strokeWidth={1.5} />
          <text
            x={7.5 * CELL}
            y={7.5 * CELL + 4.5}
            textAnchor="middle"
            fontSize={12}
            fontWeight="bold"
            fill="#0f172a"
          >
            终点
          </text>
        </g>

        {/* Glowing trail dots left behind during plane hopping */}
        {trailCells.map(([tx, ty], i) => (
          <circle
            key={i}
            cx={tx}
            cy={ty}
            r={5 + i * 0.8}
            fill="#f59e0b"
            fillOpacity={0.2 + i * 0.12}
          />
        ))}

        {/* Capture collision burst ring */}
        {burstCoord && (
          <g>
            <circle
              cx={burstCoord[0]}
              cy={burstCoord[1]}
              r={24}
              fill="#ef4444"
              fillOpacity={0.25}
              stroke="#dc2626"
              strokeWidth={3}
            />
            <text
              x={burstCoord[0]}
              y={burstCoord[1] + 6}
              textAnchor="middle"
              fontSize={20}
            >
              💥
            </text>
          </g>
        )}

        {/* Animated Airplane Tokens */}
        {tokens.map((t) => {
          const canClick =
            isMyTurn &&
            state.phase === 'choose' &&
            t.seat === room.yourSeat &&
            movableSet.has(t.pieceIdx)
          const isHopping = hoppingKey === `${t.seat}-${t.pieceIdx}`
          const col = COLORS[t.colorIndex]

          return (
            <g
              key={`${t.seat}-${t.pieceIdx}`}
              style={{
                cursor: canClick ? 'pointer' : 'default',
                transition: 'transform 105ms cubic-bezier(0.22, 1, 0.36, 1)',
                transform: `translate(${t.cx}px, ${t.cy}px) scale(${isHopping ? 1.28 : canClick ? 1.12 : 1})`,
              }}
              onClick={() => {
                if (canClick) sendAction('move', { piece: t.pieceIdx })
              }}
            >
              {canClick && (
                <circle
                  cx={0}
                  cy={0}
                  r={17}
                  fill={col.main}
                  fillOpacity={0.18}
                  stroke="#0f172a"
                  strokeDasharray="4 2"
                  className="cp-ring-pulse"
                />
              )}

              {/* Token base disc */}
              <circle
                cx={0}
                cy={0}
                r={12.5}
                fill={col.main}
                stroke="#ffffff"
                strokeWidth={2.2}
                filter="url(#plane-shadow)"
              />

              {/* Crisp airplane silhouette rotated toward flight direction */}
              <g transform={`rotate(${t.deg})`}>
                <path
                  d="M0,-8 L2.2,-2.2 L8.2,1.2 L8.2,3.4 L2.2,1.8 L1.8,6.2 L4.4,7.8 L4.4,9.2 L0,8 L-4.4,9.2 L-4.4,7.8 L-1.8,6.2 L-2.2,1.8 L-8.2,3.4 L-8.2,1.2 L-2.2,-2.2 Z"
                  fill="#ffffff"
                  fillOpacity={0.95}
                />
              </g>

              {/* Tiny plane number badge */}
              <circle cx={9} cy={-9} r={5.5} fill="#0f172a" stroke="#ffffff" strokeWidth={1} />
              <text
                x={9}
                y={-6.5}
                textAnchor="middle"
                fontSize={7.5}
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
  )

  const sidebarElement = (
    <>
      {dock.roomStrip}

      <TurnBanner
        gameName="飞行棋"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        myActionPrompt={
          state.phase === 'roll'
            ? '点击下方大号骰子（或按空格键）掷骰子！'
            : '请点击棋盘上发光的飞机，或点下方编号按钮前进！'
        }
        waitingText={`等待 ${turnSeatInfo?.nickname ?? ''}（${turnPlayer?.colorName ?? ''}）操作...`}
        finishedText={room.summary}
        turnKey={`${state.turn}-${state.phase}-${state.lastAction}`}
      />

      {dock.rematchBar}

      {/* Prominent Dice & Plane Selector Control Card */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="flex items-center gap-3">
          <DiceFace
            value={diceAnimVal ?? state.dice}
            rolling={rollingVisual}
            interactive={isMyTurn && state.phase === 'roll'}
            onClick={triggerRoll}
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            {isMyTurn && state.phase === 'roll' ? (
              <Button size="lg" className="w-full text-base font-bold" onClick={triggerRoll}>
                <Dices className="mr-2 h-5 w-5" />
                掷骰子 (空格)
              </Button>
            ) : isMyTurn && state.phase === 'choose' ? (
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-900">
                <Sparkles className="mr-1 inline h-3.5 w-3.5 text-emerald-600" />
                掷出了 {state.dice} 点！选一架飞机出发：
              </div>
            ) : (
              <div className="text-xs font-medium leading-relaxed text-foreground">
                {state.lastAction}
              </div>
            )}
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{state.takeoffOn5 ? '5/6 起飞 · 掷 6 再掷 · 同色 +4' : '仅 6 起飞 · 掷 6 再掷 · 同色 +4'}</span>
              {!room.isSpectator && !state.finished && (
                <button
                  type="button"
                  onClick={onResign}
                  className="inline-flex items-center gap-0.5 text-destructive hover:underline"
                >
                  <Flag className="h-3 w-3" />
                  退出本局
                </button>
              )}
            </div>
          </div>
        </div>

        {/* One-click Plane Choice Buttons during choose phase */}
        {isMyTurn && state.phase === 'choose' && (
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            {state.movablePieces.map((pIdx) => {
              const pos = myPlayerState?.pieces[pIdx] ?? -1
              const hint =
                pos === -1
                  ? '立即起飞！'
                  : pos + state.dice === 56
                    ? '直达终点！'
                    : `前进 ${state.dice} 格`
              return (
                <Button
                  key={pIdx}
                  size="sm"
                  className="h-9 justify-between font-semibold"
                  onClick={() => sendAction('move', { piece: pIdx })}
                >
                  <span className="flex items-center gap-1">
                    <Plane className="h-3.5 w-3.5" />
                    {pIdx + 1} 号机
                  </span>
                  <span className="text-[11px] opacity-90">{hint}</span>
                </Button>
              )
            })}
          </div>
        )}

        {/* Compact 2-column Player Flight Progress */}
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          {state.players.map((p) => {
            const active = p.seat === state.turn && !state.finished
            return (
              <div
                key={p.seat}
                className={`rounded-lg border px-2 py-1.5 text-xs ${
                  active ? 'border-foreground bg-secondary/80 font-semibold' : 'bg-muted/30'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1 truncate">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: COLORS[p.colorIndex].main }}
                    />
                    <span className="truncate">{room.seats[p.seat]?.nickname}</span>
                  </span>
                  <Badge variant="outline" className="h-4 px-1 font-mono text-[10px]">
                    {p.finished}/4
                  </Badge>
                </div>
                <Progress value={(p.finished / 4) * 100} className="mt-1 h-1.5" />
              </div>
            )
          })}
        </div>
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
