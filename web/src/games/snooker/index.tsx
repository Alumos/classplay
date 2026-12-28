import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Crosshair, Flag, Lock, RotateCcw, Unlock } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playStepTick } from '@/lib/sound'

interface SnookerBall {
  id: number
  kind: 'cue' | 'red' | 'color' | 'solid' | 'stripe' | 'eight'
  value: number
  color: string
  x: number
  y: number
  potted: boolean
}

interface ShotEvent {
  frame: number
  kind: 'hit' | 'rail' | 'pot'
  intensity?: number
  ballId?: number
}

interface ShotReplay {
  seq: number
  angle: number
  power: number
  spinX: number
  spinY: number
  frames: Array<Array<[number, number, number]>>
  events?: ShotEvent[]
}

interface SnookerState {
  mode: 'snooker6' | 'snooker15' | '8ball'
  tableW: number
  tableH: number
  ballR: number
  baulkX: number
  dRadius: number
  balls: SnookerBall[]
  turn: number
  phase: 'place_cue' | 'aim' | 'finished'
  targetType: string
  clearColor: number
  groups: [number, number]
  scores: [number, number]
  currentBreak: number
  highestBreak: [number, number]
  remainingRed: number
  lastAction: string
  lastFoul: boolean
  lastShot?: ShotReplay
  finished: boolean
  winnerSeat: number
  isDraw: boolean
}

const RAIL = 36
const COLOR_LABELS: Record<number, string> = {
  2: '黄球 (2分)',
  3: '绿球 (3分)',
  4: '棕球 (4分)',
  5: '蓝球 (5分)',
  6: '粉球 (6分)',
  7: '黑球 (7分)',
}

function targetDescription(state: SnookerState): string {
  if (state.mode === '8ball') {
    switch (state.targetType) {
      case 'solid':
        return '请击打【全色球 (1~7号)】'
      case 'stripe':
        return '请击打【花色球 (9~15号)】'
      case 'eight':
        return '清台收尾！请击打【黑八 (8号)】'
      default:
        return '开放球局：击打任意全色或花色球（勿先碰黑八）'
    }
  }
  if (state.targetType === 'red') {
    return `请击打【红球 (1分)】（台面剩余 ${state.remainingRed} 颗）`
  }
  if (state.targetType === 'color') {
    return '红球已进！请击打【任意彩球 (2~7分)】'
  }
  return `清彩阶段：请按顺序击打【${COLOR_LABELS[state.clearColor] ?? '彩球'}】`
}

function raycastPreview(
  cue: SnookerBall,
  balls: SnookerBall[],
  angle: number,
  tableW: number,
  tableH: number,
  ballR: number,
) {
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)

  // Distance to inner rail walls
  let minT = 2000
  if (dx > 1e-6) minT = Math.min(minT, (tableW - ballR - cue.x) / dx)
  if (dx < -1e-6) minT = Math.min(minT, (ballR - cue.x) / dx)
  if (dy > 1e-6) minT = Math.min(minT, (tableH - ballR - cue.y) / dy)
  if (dy < -1e-6) minT = Math.min(minT, (ballR - cue.y) / dy)

  let hitBall: SnookerBall | null = null
  const hitR = ballR * 2

  for (const b of balls) {
    if (b.id === 0 || b.potted) continue
    const fx = cue.x - b.x
    const fy = cue.y - b.y
    const proj = fx * dx + fy * dy
    if (proj > 0) continue
    const c = fx * fx + fy * fy - hitR * hitR
    const disc = proj * proj - c
    if (disc < 0) continue
    const t = -proj - Math.sqrt(disc)
    if (t > 0.5 && t < minT) {
      minT = t
      hitBall = b
    }
  }

  return {
    gx: cue.x + dx * minT,
    gy: cue.y + dy * minT,
    hitBall,
  }
}

function drawBilliardTable(
  ctx: CanvasRenderingContext2D,
  state: SnookerState,
  ballsToDraw: SnookerBall[],
  aim: {
    showAim: boolean
    angle: number
    power: number
    locked: boolean
    showPlaceGhost: boolean
    ghostX: number
    ghostY: number
    ghostValid: boolean
  },
) {
  const W = state.tableW
  const H = state.tableH
  const R = state.ballR
  const totalW = W + RAIL * 2
  const totalH = H + RAIL * 2

  ctx.clearRect(0, 0, totalW, totalH)

  // 1. Mahogany wood frame
  const railGrad = ctx.createLinearGradient(0, 0, 0, totalH)
  railGrad.addColorStop(0, '#5a3114')
  railGrad.addColorStop(0.5, '#3e200b')
  railGrad.addColorStop(1, '#522c11')
  ctx.fillStyle = railGrad
  roundRect(ctx, 0, 0, totalW, totalH, 18)
  ctx.fill()

  // Brass corner & middle plates
  ctx.fillStyle = '#d4a13e'
  const cornerSize = 26
  ctx.fillRect(0, 0, cornerSize, cornerSize)
  ctx.fillRect(totalW - cornerSize, 0, cornerSize, cornerSize)
  ctx.fillRect(0, totalH - cornerSize, cornerSize, cornerSize)
  ctx.fillRect(totalW - cornerSize, totalH - cornerSize, cornerSize, cornerSize)
  ctx.fillRect(RAIL + W / 2 - 18, 0, 36, 12)
  ctx.fillRect(RAIL + W / 2 - 18, totalH - 12, 36, 12)

  // Inner cushion bevel
  ctx.fillStyle = '#094528'
  roundRect(ctx, RAIL - 7, RAIL - 7, W + 14, H + 14, 8)
  ctx.fill()

  // 2. Baize tournament cloth
  const clothGrad = ctx.createRadialGradient(RAIL + W * 0.5, RAIL + H * 0.45, 40, RAIL + W * 0.5, RAIL + H * 0.5, W * 0.65)
  clothGrad.addColorStop(0, '#137b47')
  clothGrad.addColorStop(1, '#0b5732')
  ctx.fillStyle = clothGrad
  ctx.fillRect(RAIL, RAIL, W, H)

  // Subtle baize border shadow
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'
  ctx.lineWidth = 4
  ctx.strokeRect(RAIL + 2, RAIL + 2, W - 4, H - 4)

  // 3. Baulk line, D semicircle & spots
  ctx.save()
  ctx.translate(RAIL, RAIL)
  ctx.strokeStyle = 'rgba(255,255,255,0.42)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(state.baulkX, 0)
  ctx.lineTo(state.baulkX, H)
  ctx.stroke()

  if (state.mode !== '8ball') {
    ctx.beginPath()
    ctx.arc(state.baulkX, H / 2, state.dRadius, Math.PI / 2, Math.PI * 1.5)
    ctx.stroke()
    if (aim.showPlaceGhost) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.16)'
      ctx.beginPath()
      ctx.arc(state.baulkX, H / 2, state.dRadius, Math.PI / 2, Math.PI * 1.5)
      ctx.closePath()
      ctx.fill()
    }
  }

  // Center & foot spots
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  for (const [sx, sy] of [
    [W / 2, H / 2],
    [660, H / 2],
    [822, H / 2],
  ]) {
    ctx.beginPath()
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2)
    ctx.fill()
  }

  // 4. Six pockets
  const pocketPts = [
    { x: 4, y: 4, r: 22 },
    { x: W / 2, y: -2, r: 20 },
    { x: W - 4, y: 4, r: 22 },
    { x: 4, y: H - 4, r: 22 },
    { x: W / 2, y: H + 2, r: 20 },
    { x: W - 4, y: H - 4, r: 22 },
  ]
  for (const pk of pocketPts) {
    ctx.fillStyle = '#09090b'
    ctx.beginPath()
    ctx.arc(pk.x, pk.y, pk.r, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(212,161,62,0.55)'
    ctx.lineWidth = 2
    ctx.stroke()
  }

  // 5. Place-cue ghost preview
  if (aim.showPlaceGhost) {
    ctx.save()
    ctx.globalAlpha = 0.78
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(aim.ghostX, aim.ghostY, R, 0, Math.PI * 2)
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = aim.ghostValid ? '#22c55e' : '#ef4444'
    ctx.stroke()
    ctx.restore()
  }

  // 6. Aiming laser guide + ghost-ball collision deflection preview
  const cueBall = ballsToDraw.find((b) => b.id === 0 && !b.potted)
  if (aim.showAim && cueBall) {
    const preview = raycastPreview(cueBall, ballsToDraw, aim.angle, W, H, R)

    // Cue -> Ghost dashed line
    ctx.save()
    ctx.strokeStyle = aim.locked ? 'rgba(250, 204, 21, 0.92)' : 'rgba(255, 255, 255, 0.8)'
    ctx.lineWidth = 1.6
    ctx.setLineDash([6, 5])
    ctx.beginPath()
    ctx.moveTo(cueBall.x, cueBall.y)
    ctx.lineTo(preview.gx, preview.gy)
    ctx.stroke()

    // Ghost ball outline
    ctx.setLineDash([])
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(preview.gx, preview.gy, R, 0, Math.PI * 2)
    ctx.stroke()

    // Predicted object ball travel line!
    if (preview.hitBall) {
      const ox = preview.hitBall.x - preview.gx
      const oy = preview.hitBall.y - preview.gy
      const olen = Math.hypot(ox, oy) || 1
      const ux = ox / olen
      const uy = oy / olen
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.95)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(preview.hitBall.x, preview.hitBall.y)
      ctx.lineTo(preview.hitBall.x + ux * 95, preview.hitBall.y + uy * 95)
      ctx.stroke()
    }
    ctx.restore()
  }

  // 7. Draw all active balls with glossy 3D lighting
  for (const b of ballsToDraw) {
    if (b.potted) continue

    // Ground drop shadow
    ctx.fillStyle = 'rgba(0,0,0,0.34)'
    ctx.beginPath()
    ctx.arc(b.x + 2.2, b.y + 3, R, 0, Math.PI * 2)
    ctx.fill()

    // Ball base color
    ctx.save()
    ctx.beginPath()
    ctx.arc(b.x, b.y, R, 0, Math.PI * 2)
    ctx.clip()

    if (b.kind === 'stripe') {
      ctx.fillStyle = '#fafafa'
      ctx.fillRect(b.x - R, b.y - R, R * 2, R * 2)
      ctx.fillStyle = b.color
      ctx.fillRect(b.x - R, b.y - R * 0.56, R * 2, R * 1.12)
    } else {
      ctx.fillStyle = b.color
      ctx.fillRect(b.x - R, b.y - R, R * 2, R * 2)
    }

    // 8-ball white number disc
    if (state.mode === '8ball' && b.id > 0) {
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(b.x, b.y, R * 0.48, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#18181b'
      ctx.font = 'bold 8.5px monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(b.value), b.x, b.y + 0.5)
    }

    // Cue ball subtle red sighting dot
    if (b.id === 0) {
      ctx.fillStyle = 'rgba(220, 38, 38, 0.55)'
      ctx.beginPath()
      ctx.arc(b.x + 2.5, b.y - 2, 1.8, 0, Math.PI * 2)
      ctx.fill()
    }

    // Specular lighting sheen
    const sheen = ctx.createRadialGradient(b.x - R * 0.35, b.y - R * 0.35, R * 0.08, b.x, b.y, R * 1.05)
    sheen.addColorStop(0, 'rgba(255,255,255,0.62)')
    sheen.addColorStop(0.35, 'rgba(255,255,255,0.12)')
    sheen.addColorStop(1, 'rgba(0,0,0,0.34)')
    ctx.fillStyle = sheen
    ctx.fillRect(b.x - R, b.y - R, R * 2, R * 2)
    ctx.restore()
  }

  // 8. Tapered Wooden Cue Stick pulled back by power
  if (aim.showAim && cueBall) {
    const pullBack = 18 + aim.power * 68
    const stickLen = 250
    const backAngle = aim.angle + Math.PI
    const bx = Math.cos(backAngle)
    const by = Math.sin(backAngle)

    const tipX = cueBall.x + bx * pullBack
    const tipY = cueBall.y + by * pullBack
    const buttX = cueBall.x + bx * (pullBack + stickLen)
    const buttY = cueBall.y + by * (pullBack + stickLen)

    ctx.save()
    ctx.lineCap = 'round'
    // Shadow
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.lineWidth = 7
    ctx.beginPath()
    ctx.moveTo(tipX + 2, tipY + 4)
    ctx.lineTo(buttX + 2, buttY + 4)
    ctx.stroke()

    // Maple shaft gradient
    const cueGrad = ctx.createLinearGradient(tipX, tipY, buttX, buttY)
    cueGrad.addColorStop(0, '#38bdf8') // chalk tip
    cueGrad.addColorStop(0.03, '#f8fafc') // ferrule
    cueGrad.addColorStop(0.06, '#f3d299') // maple shaft
    cueGrad.addColorStop(0.62, '#d49a57')
    cueGrad.addColorStop(0.66, '#27272a') // grip butt
    cueGrad.addColorStop(1, '#18181b')

    ctx.strokeStyle = cueGrad
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.moveTo(tipX, tipY)
    ctx.lineTo(buttX, buttY)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export default function SnookerGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as SnookerState | undefined
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const [angle, setAngle] = useState(0)
  const [power, setPower] = useState(0.55)
  const [spinX, setSpinX] = useState(0)
  const [spinY, setSpinY] = useState(0)
  const [aimLocked, setAimLocked] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const [charging, setCharging] = useState(false)
  const [hoverSpot, setHoverSpot] = useState<{ x: number; y: number } | null>(null)

  const lastPlayedSeqRef = useRef<number>(0)
  const replayBallsRef = useRef<SnookerBall[] | null>(null)
  const angleRef = useRef(angle)
  const powerRef = useRef(power)
  angleRef.current = angle
  powerRef.current = power

  const chargeStateRef = useRef<{
    active: boolean
    source: 'canvas' | 'space' | 'button'
    baseAngle: number
    startX: number
    startY: number
    manualDrag: boolean
    rafId: number
    lastTs: number
    dir: 1 | -1
  } | null>(null)

  const isMyTurn = !room.isSpectator && Boolean(state) && !state?.finished && room.yourSeat === state?.turn

  const isValidCueHover = useCallback(
    (x: number, y: number): boolean => {
      if (!state) return false
      const R = state.ballR
      if (x < R + 3 || x > state.tableW - R - 3 || y < R + 3 || y > state.tableH - R - 3) return false
      if (state.mode !== '8ball') {
        if (x > state.baulkX) return false
        if (Math.hypot(x - state.baulkX, y - state.tableH / 2) > state.dRadius) return false
      }
      for (const b of state.balls) {
        if (b.id === 0 || b.potted) continue
        if (Math.hypot(x - b.x, y - b.y) < R * 2.05) return false
      }
      return true
    },
    [state],
  )

  const fireShot = useCallback(
    (shotAngle: number, shotPower: number) => {
      if (!isMyTurn || replaying || !state) return
      if (state.phase === 'place_cue' && state.balls[0]?.potted) return
      setAimLocked(false)
      sendAction('shoot', {
        angle: shotAngle,
        power: Math.max(0.08, Math.min(1, shotPower)),
        spinX,
        spinY,
      })
    },
    [isMyTurn, replaying, sendAction, spinX, spinY, state],
  )

  const cancelCharge = useCallback(() => {
    const ch = chargeStateRef.current
    if (!ch) return
    window.cancelAnimationFrame(ch.rafId)
    chargeStateRef.current = null
    setCharging(false)
  }, [])

  const startCharge = useCallback(
    (source: 'canvas' | 'space' | 'button', lockedAngle: number, startX = 0, startY = 0) => {
      if (!isMyTurn || replaying || !state) return
      if (state.phase === 'place_cue' && state.balls[0]?.potted) return
      if (chargeStateRef.current?.active) return

      setAngle(lockedAngle)
      angleRef.current = lockedAngle
      setPower(0.1)
      powerRef.current = 0.1
      setCharging(true)

      const cs = {
        active: true,
        source,
        baseAngle: lockedAngle,
        startX,
        startY,
        manualDrag: false,
        rafId: 0,
        lastTs: performance.now(),
        dir: 1 as 1 | -1,
      }
      chargeStateRef.current = cs

      const loop = (now: number) => {
        if (!chargeStateRef.current || chargeStateRef.current !== cs || !cs.active) return
        const dt = Math.min(0.05, (now - cs.lastTs) / 1000)
        cs.lastTs = now
        if (!cs.manualDrag) {
          // Smooth breathing oscillation: 10% -> 100% -> 10% (~1.25s per sweep)
          let next = powerRef.current + cs.dir * dt * 0.72
          if (next >= 1) {
            next = 1
            cs.dir = -1
          } else if (next <= 0.1) {
            next = 0.1
            cs.dir = 1
          }
          powerRef.current = next
          setPower(next)
        }
        cs.rafId = window.requestAnimationFrame(loop)
      }
      cs.rafId = window.requestAnimationFrame(loop)
    },
    [isMyTurn, replaying, state],
  )

  const releaseCharge = useCallback(
    (expectedSource?: 'canvas' | 'space' | 'button') => {
      const ch = chargeStateRef.current
      if (!ch || !ch.active) return
      if (expectedSource && ch.source !== expectedSource) return
      window.cancelAnimationFrame(ch.rafId)
      const shotAngle = ch.baseAngle
      const shotPower = powerRef.current
      chargeStateRef.current = null
      setCharging(false)
      fireShot(shotAngle, shotPower)
    },
    [fireShot],
  )

  useEffect(() => () => cancelCharge(), [cancelCharge])

  // Global mouseup & keyboard hold-to-charge listeners
  useEffect(() => {
    const onWinMouseUp = () => {
      if (chargeStateRef.current?.source === 'canvas' || chargeStateRef.current?.source === 'button') {
        releaseCharge()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      if (e.code === 'Escape' && chargeStateRef.current?.active) {
        e.preventDefault()
        cancelCharge()
        return
      }
      if (!isMyTurn || replaying || !state) return
      if (state.phase === 'place_cue' && state.balls[0]?.potted) return

      if (e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat && !chargeStateRef.current?.active) {
          startCharge('space', angleRef.current)
        }
      } else if (e.code === 'ArrowLeft' && !chargeStateRef.current?.active) {
        e.preventDefault()
        setAimLocked(true)
        setAngle((a) => a - 0.01)
      } else if (e.code === 'ArrowRight' && !chargeStateRef.current?.active) {
        e.preventDefault()
        setAimLocked(true)
        setAngle((a) => a + 0.01)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && chargeStateRef.current?.source === 'space') {
        e.preventDefault()
        releaseCharge('space')
      }
    }

    window.addEventListener('mouseup', onWinMouseUp)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('mouseup', onWinMouseUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [cancelCharge, isMyTurn, releaseCharge, replaying, startCharge, state])

  // 60fps deterministic replay loop when a new shot arrives from Go backend
  useEffect(() => {
    if (!state?.lastShot || state.lastShot.seq === lastPlayedSeqRef.current) return
    const replay = state.lastShot
    lastPlayedSeqRef.current = replay.seq
    if (!replay.frames || replay.frames.length < 2) return

    setReplaying(true)
    const metaById = new Map<number, SnookerBall>()
    for (const b of state.balls) metaById.set(b.id, b)

    const eventMap = new Map<number, ShotEvent[]>()
    for (const ev of replay.events ?? []) {
      const arr = eventMap.get(ev.frame) ?? []
      arr.push(ev)
      eventMap.set(ev.frame, arr)
    }

    let rafId = 0
    const startTs = performance.now()
    let lastSoundFrame = -1

    const tick = (now: number) => {
      const frameIdx = Math.min(replay.frames.length - 1, Math.floor((now - startTs) / 16.5))
      const frameData = replay.frames[frameIdx]

      // Trigger audio cues up to current frame
      for (let f = lastSoundFrame + 1; f <= frameIdx; f++) {
        const evs = eventMap.get(f)
        if (!evs) continue
        for (const ev of evs) {
          if (ev.kind === 'pot') playCapturePop()
          else playStepTick()
        }
      }
      lastSoundFrame = frameIdx

      const present = new Set<number>()
      const rendered: SnookerBall[] = []
      for (const [id, x, y] of frameData) {
        present.add(id)
        const base = metaById.get(id)
        if (base) {
          rendered.push({ ...base, x, y, potted: false })
        }
      }
      replayBallsRef.current = rendered

      const canvas = canvasRef.current
      if (canvas) {
        const ctx = canvas.getContext('2d')
        if (ctx) {
          drawBilliardTable(ctx, state, rendered, {
            showAim: false,
            angle: replay.angle,
            power: replay.power,
            locked: false,
            showPlaceGhost: false,
            ghostX: 0,
            ghostY: 0,
            ghostValid: false,
          })
        }
      }

      if (frameIdx < replay.frames.length - 1) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        replayBallsRef.current = null
        setReplaying(false)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
      replayBallsRef.current = null
      setReplaying(false)
    }
  }, [state])

  // Static / Aiming Canvas render
  useEffect(() => {
    if (!state || replaying) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const canPlace = isMyTurn && state.phase === 'place_cue'
    const canAim = isMyTurn && (state.phase === 'aim' || (state.phase === 'place_cue' && !state.balls[0]?.potted && !hoverSpot))
    const gx = hoverSpot?.x ?? state.baulkX - 36
    const gy = hoverSpot?.y ?? state.tableH / 2

    drawBilliardTable(ctx, state, state.balls, {
      showAim: canAim && !canPlace,
      angle,
      power,
      locked: aimLocked,
      showPlaceGhost: canPlace && Boolean(hoverSpot),
      ghostX: gx,
      ghostY: gy,
      ghostValid: canPlace && Boolean(hoverSpot) && isValidCueHover(gx, gy),
    })
  }, [aimLocked, angle, hoverSpot, isMyTurn, isValidCueHover, power, replaying, state])

  const clientToTable = (e: React.MouseEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
    const canvas = canvasRef.current
    if (!canvas || !state) return null
    const rect = canvas.getBoundingClientRect()
    const totalW = state.tableW + RAIL * 2
    const totalH = state.tableH + RAIL * 2
    const x = ((e.clientX - rect.left) / rect.width) * totalW - RAIL
    const y = ((e.clientY - rect.top) / rect.height) * totalH - RAIL
    return { x, y }
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!state || !isMyTurn || replaying) return
    const pt = clientToTable(e)
    if (!pt) return

    if (state.phase === 'place_cue') {
      setHoverSpot(pt)
      return
    }

    if (chargeStateRef.current?.active) {
      const ch = chargeStateRef.current
      if (ch.source === 'canvas') {
        // If user deliberately pulls mouse >22px, seamlessly switch to manual pull-back drag!
        if (!ch.manualDrag && Math.hypot(pt.x - ch.startX, pt.y - ch.startY) > 22) {
          ch.manualDrag = true
        }
        if (ch.manualDrag) {
          const cue = state.balls[0]
          const pullDirX = -Math.cos(ch.baseAngle)
          const pullDirY = -Math.sin(ch.baseAngle)
          const proj = (pt.x - cue.x) * pullDirX + (pt.y - cue.y) * pullDirY
          const nextPower = Math.max(0.08, Math.min(1, proj / 180))
          powerRef.current = nextPower
          setPower(nextPower)
        }
      }
      return
    }

    if (!aimLocked) {
      const cue = state.balls[0]
      setAngle(Math.atan2(pt.y - cue.y, pt.x - cue.x))
    }
  }

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!state || !isMyTurn || replaying) return
    const pt = clientToTable(e)
    if (!pt) return

    if (state.phase === 'place_cue') {
      if (isValidCueHover(pt.x, pt.y)) {
        sendAction('place_cue', { x: pt.x, y: pt.y })
        setHoverSpot(null)
      }
      return
    }

    if (e.button === 2) {
      // Right-click cancels charging or unlocks aim
      cancelCharge()
      setAimLocked(false)
      return
    }

    // Left-button press locks current angle and starts smooth hold-to-charge oscillation!
    const cue = state.balls[0]
    const currentAngle = aimLocked ? angle : Math.atan2(pt.y - cue.y, pt.x - cue.x)
    startCharge('canvas', currentAngle, pt.x, pt.y)
  }

  const handleMouseUp = () => {
    if (chargeStateRef.current?.source === 'canvas') {
      releaseCharge('canvas')
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!isMyTurn || replaying || !state || state.phase !== 'aim') return
    e.preventDefault()
    setAimLocked(true)
    setAngle((a) => a + (e.deltaY > 0 ? 0.007 : -0.007))
  }

  const handleSpinClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1) // +1 top (高杆), -1 bottom (低杆)
    const mag = Math.hypot(nx, ny)
    const scale = mag > 0.85 ? 0.85 / mag : 1
    setSpinX(Math.round(nx * scale * 100) / 100)
    setSpinY(Math.round(ny * scale * 100) / 100)
  }

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在摆球开台...</CardContent>
      </Card>
    )
  }

  const totalW = state.tableW + RAIL * 2
  const totalH = state.tableH + RAIL * 2
  const p0 = room.seats[0]
  const p1 = room.seats[1]

  const spinLabel =
    Math.abs(spinX) < 0.15 && Math.abs(spinY) < 0.15
      ? '中杆（定杆）'
      : `${spinY > 0.15 ? '高杆' : spinY < -0.15 ? '低杆' : '中杆'}${
          spinX < -0.15 ? '+左塞' : spinX > 0.15 ? '+右塞' : ''
        }`

  const powerPct = Math.round(power * 100)
  const powerColorClass =
    powerPct < 45 ? 'bg-emerald-500' : powerPct < 78 ? 'bg-amber-500' : 'bg-red-500'

  const boardElement = (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-2">
      {/* Live On-Table Hold-to-Charge Power HUD */}
      {charging && (
        <div className="pointer-events-none absolute top-3 z-20 flex w-72 flex-col gap-1 rounded-xl border border-white/25 bg-zinc-950/90 px-3.5 py-2 text-white shadow-xl backdrop-blur-sm">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>🔥 正在蓄力 · 松手立即出杆</span>
            <span className="font-mono text-sm text-amber-300">{powerPct}%</span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full transition-none ${powerColorClass}`}
              style={{ width: `${powerPct}%` }}
            />
          </div>
          <div className="text-center text-[10px] text-zinc-400">
            按右键或 Esc 可取消击球
          </div>
        </div>
      )}

      <canvas
        ref={canvasRef}
        width={totalW}
        height={totalH}
        onMouseMove={handleMouseMove}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          setHoverSpot(null)
        }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleWheel}
        className="max-h-[calc(100vh-118px)] w-full max-w-full rounded-2xl shadow-lg"
        style={{
          aspectRatio: `${totalW} / ${totalH}`,
          cursor: isMyTurn && !replaying ? (state.phase === 'place_cue' ? 'copy' : 'crosshair') : 'default',
        }}
      />
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted-foreground">
        <span>
          {state.phase === 'place_cue'
            ? '👆 移动鼠标在绿框区域内点击即可放置白球'
            : '🎯 移动瞄准 · 长按左键 / 空格键自动蓄力松手出杆（右键或 Esc 取消）· 滚轮/方向键微调角度'}
        </span>
      </div>
    </div>
  )

  const sidebarElement = (
    <>
      {dock.roomStrip}

      <TurnBanner
        gameName="台球厅"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        urgent={state.lastFoul && isMyTurn}
        urgentLabel="对方犯规送分！轮到你上台！"
        myActionPrompt={
          state.phase === 'place_cue'
            ? state.mode === '8ball'
              ? '获得全场自由球！请点击球桌任意空位放置白球'
              : '请在左侧半圆 D 区内点击摆放白球'
            : targetDescription(state)
        }
        waitingText={`等待 ${room.seats[state.turn]?.nickname ?? '对手'} 瞄准击球...`}
        finishedText={room.summary}
        turnKey={`${state.turn}-${state.phase}-${state.lastShot?.seq ?? 0}`}
      />

      {dock.rematchBar}

      {/* Scoreboard & Controls */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2 text-xs">
          {[p0, p1].map((sp, idx) => {
            const active = state.turn === idx && !state.finished
            const grpTag =
              state.mode === '8ball'
                ? state.groups[idx] === 1
                  ? '全色(1-7)'
                  : state.groups[idx] === 2
                    ? '花色(9-15)'
                    : '未分花色'
                : `最高单杆 ${state.highestBreak[idx]}`
            return (
              <div
                key={idx}
                className={`rounded-lg border px-2.5 py-2 ${
                  active ? 'border-emerald-500 bg-emerald-50/60 font-semibold' : 'bg-muted/30'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate">{sp?.nickname ?? `玩家${idx + 1}`}</span>
                  <span className="font-mono text-lg font-extrabold">
                    {state.mode === '8ball' ? `${state.scores[idx]}/7` : state.scores[idx]}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{grpTag}</div>
              </div>
            )
          })}
        </div>

        <div className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs leading-snug text-foreground">
          {state.lastAction}
          {state.mode !== '8ball' && state.currentBreak > 0 && (
            <Badge className="ml-1.5 text-[10px]">单杆 {state.currentBreak}</Badge>
          )}
        </div>

        {/* Power Slider + Spin Picker (visible when playing) */}
        {!room.isSpectator && !state.finished && (
          <div className="flex items-center gap-3 rounded-lg border bg-muted/25 p-2.5">
            {/* Cue-Ball Spin Picker */}
            <div className="flex flex-col items-center gap-1">
              <svg
                viewBox="0 0 64 64"
                onClick={handleSpinClick}
                className="h-14 w-14 cursor-pointer select-none"
              >
                <title>点击白球任意位置设置高杆/低杆/左右塞</title>
                <circle cx={32} cy={32} r={29} fill="#ffffff" stroke="#a1a1aa" strokeWidth={2} />
                <line x1={32} y1={8} x2={32} y2={56} stroke="#e4e4e7" strokeWidth={1} />
                <line x1={8} y1={32} x2={56} y2={32} stroke="#e4e4e7" strokeWidth={1} />
                <circle cx={32 + spinX * 22} cy={32 - spinY * 22} r={5} fill="#dc2626" />
              </svg>
              <button
                type="button"
                onClick={() => {
                  setSpinX(0)
                  setSpinY(0)
                }}
                className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                {spinLabel}
              </button>
            </div>

            {/* Power Slider & Hold-to-Charge Shoot Controls */}
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">{charging ? '蓄力中...' : '击球力度'}</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-bold text-emerald-700">{powerPct}%</span>
                  <button
                    type="button"
                    disabled={!isMyTurn || replaying || charging || (state.phase === 'place_cue' && state.balls[0]?.potted)}
                    onClick={() => fireShot(angle, power)}
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium hover:bg-secondary disabled:opacity-40"
                    title="直接按当前滑块力度出杆"
                  >
                    定力直击
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={8}
                max={100}
                value={powerPct}
                onChange={(e) => setPower(Number(e.target.value) / 100)}
                className="w-full accent-emerald-600"
              />
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant={charging ? 'destructive' : 'default'}
                  className="flex-1 select-none font-bold"
                  disabled={!isMyTurn || replaying || (state.phase === 'place_cue' && state.balls[0]?.potted)}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    startCharge('button', angleRef.current)
                  }}
                  onMouseUp={() => releaseCharge('button')}
                  onTouchStart={(e) => {
                    e.preventDefault()
                    startCharge('button', angleRef.current)
                  }}
                  onTouchEnd={() => releaseCharge('button')}
                >
                  <Crosshair className="mr-1.5 h-3.5 w-3.5" />
                  {replaying ? '走球中...' : charging ? `蓄力 ${powerPct}% (松手出杆)` : '长按蓄力击球'}
                </Button>
                <Button
                  size="icon"
                  variant={aimLocked ? 'default' : 'outline'}
                  className="h-8 w-8 shrink-0"
                  title={aimLocked ? '已锁定瞄准线（点击解锁）' : '锁定瞄准线以微调力度'}
                  onClick={() => setAimLocked((v) => !v)}
                >
                  {aimLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                </Button>
                <Button
                  size="icon"
                  variant="outline"
                  className="h-8 w-8 shrink-0 text-destructive"
                  title="认输"
                  onClick={onResign}
                >
                  <Flag className="h-3.5 w-3.5" />
                </Button>
              </div>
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
      activeTurn={isMyTurn && !replaying}
      urgentTurn={isMyTurn && state.lastFoul}
    />
  )
}
