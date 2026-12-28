import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, Crosshair, Flag, Lock, RotateCcw, Unlock } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import {
  playBallClack,
  playCueStrike,
  playPocketDrop,
  playRailThud,
} from '@/lib/sound'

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
  shooterSeat?: number
  shooterName?: string
  isBot?: boolean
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

interface DroppingBall {
  ball: SnookerBall
  startX: number
  startY: number
  pocketX: number
  pocketY: number
  startTs: number
}

interface RenderAimOverlay {
  showAim: boolean
  showGuide: boolean
  angle: number
  pullDist: number
  locked: boolean
  spinY: number
  isOpponentCue?: boolean
  showPlaceGhost: boolean
  ghostX: number
  ghostY: number
  ghostValid: boolean
  cueRollX: number
  cueRollY: number
  dropping?: DroppingBall[]
  nowTs?: number
}

const RAIL = 40
const COLOR_LABELS: Record<number, string> = {
  2: '黄球 (2分)',
  3: '绿球 (3分)',
  4: '棕球 (4分)',
  5: '蓝球 (5分)',
  6: '粉球 (6分)',
  7: '黑球 (7分)',
}

const POCKET_CENTERS = [
  { x: 3, y: 3 },
  { x: 450, y: -3 },
  { x: 897, y: 3 },
  { x: 3, y: 447 },
  { x: 450, y: 453 },
  { x: 897, y: 447 },
]

// Cached procedural woven worsted baize felt texture (generated once, zero per-frame allocation)
let cachedBaizePattern: CanvasPattern | null | undefined

function getBaizePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (cachedBaizePattern !== undefined) return cachedBaizePattern
  try {
    const tile = document.createElement('canvas')
    tile.width = 96
    tile.height = 96
    const tctx = tile.getContext('2d')
    if (!tctx) {
      cachedBaizePattern = null
      return null
    }
    const img = tctx.createImageData(96, 96)
    const d = img.data
    let seed = 1337
    for (let i = 0; i < d.length; i += 4) {
      seed = (seed * 16807) % 2147483647
      const n = (seed % 25) - 12
      d[i] = Math.max(0, Math.min(255, 16 + n))
      d[i + 1] = Math.max(0, Math.min(255, 114 + n))
      d[i + 2] = Math.max(0, Math.min(255, 65 + Math.floor(n * 0.7)))
      d[i + 3] = 28
    }
    tctx.putImageData(img, 0, 0)
    // Subtle directional cloth weave nap
    tctx.strokeStyle = 'rgba(255,255,255,0.022)'
    tctx.lineWidth = 1
    for (let y = 0; y < 96; y += 3) {
      tctx.beginPath()
      tctx.moveTo(0, y)
      tctx.lineTo(96, y)
      tctx.stroke()
    }
    cachedBaizePattern = ctx.createPattern(tile, 'repeat')
    return cachedBaizePattern
  } catch {
    cachedBaizePattern = null
    return null
  }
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

function isLegalTargetBall(state: SnookerState, b: SnookerBall): boolean {
  if (state.mode === '8ball') {
    if (state.targetType === 'solid') return b.kind === 'solid'
    if (state.targetType === 'stripe') return b.kind === 'stripe'
    if (state.targetType === 'eight') return b.kind === 'eight'
    return b.kind === 'solid' || b.kind === 'stripe'
  }
  if (state.targetType === 'red') return b.kind === 'red'
  if (state.targetType === 'color') return b.kind === 'color'
  return b.kind === 'color' && b.value === state.clearColor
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

function nearestPocket(x: number, y: number): { x: number; y: number } {
  let best = POCKET_CENTERS[0]
  let bestD = Infinity
  for (const pk of POCKET_CENTERS) {
    const d = Math.hypot(x - pk.x, y - pk.y)
    if (d < bestD) {
      bestD = d
      best = pk
    }
  }
  return best
}

function easeOutCubic(t: number): number {
  const k = 1 - Math.max(0, Math.min(1, t))
  return 1 - k * k * k
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t))
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

function drawRealisticBall(
  ctx: CanvasRenderingContext2D,
  b: SnookerBall,
  R: number,
  isEightBall: boolean,
  cueRollX: number,
  cueRollY: number,
  scale = 1,
  alpha = 1,
) {
  const r = R * scale
  if (r <= 0.5 || alpha <= 0.01) return

  ctx.save()
  ctx.globalAlpha = alpha

  // 1. Directional cast shadow + tight ambient occlusion ring directly under ball
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)'
  ctx.beginPath()
  ctx.ellipse(b.x + 2.6 * scale, b.y + 3.4 * scale, r * 1.02, r * 0.94, 0.25, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = 'rgba(0, 0, 0, 0.24)'
  ctx.beginPath()
  ctx.arc(b.x + 0.5, b.y + 0.8, r * 1.01, 0, Math.PI * 2)
  ctx.fill()

  // 2. Clipped ball sphere body
  ctx.beginPath()
  ctx.arc(b.x, b.y, r, 0, Math.PI * 2)
  ctx.clip()

  const baseColor =
    b.id === 0
      ? '#f7f3e8' // Warm Aramith ivory cue ball
      : b.kind === 'red'
        ? '#c81e1e'
        : b.color

  if (b.kind === 'stripe') {
    ctx.fillStyle = '#f8f5ec'
    ctx.fillRect(b.x - r, b.y - r, r * 2, r * 2)
    ctx.fillStyle = baseColor
    ctx.fillRect(b.x - r, b.y - r * 0.56, r * 2, r * 1.12)
  } else {
    ctx.fillStyle = baseColor
    ctx.fillRect(b.x - r, b.y - r, r * 2, r * 2)
  }

  // 3. 8-ball number disc
  if (isEightBall && b.id > 0) {
    ctx.fillStyle = '#faf8f2'
    ctx.beginPath()
    ctx.arc(b.x, b.y, r * 0.48, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#18181b'
    ctx.font = `bold ${Math.max(7, Math.round(8.5 * scale))}px monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(b.value), b.x, b.y + 0.5)
  }

  // 4. Cue ball rotating pro measles sighting dots (projects 3D sphere roll!)
  if (b.id === 0) {
    const spots: Array<[number, number]> = [
      [cueRollX, cueRollY],
      [cueRollX + Math.PI, cueRollY],
      [cueRollX + Math.PI / 2, cueRollY + Math.PI / 2],
      [cueRollX - Math.PI / 2, cueRollY - Math.PI / 2],
    ]
    for (const [ax, ay] of spots) {
      const sx = Math.sin(ax) * Math.cos(ay)
      const sy = Math.sin(ay)
      const sz = Math.cos(ax) * Math.cos(ay)
      if (sz > 0.08) {
        ctx.fillStyle = `rgba(205, 32, 32, ${(0.22 + sz * 0.58).toFixed(2)})`
        ctx.beginPath()
        ctx.ellipse(
          b.x + sx * r * 0.78,
          b.y + sy * r * 0.78,
          Math.max(0.8, 1.8 * scale * (0.45 + 0.55 * sz)),
          Math.max(0.8, 1.8 * scale * (0.45 + 0.55 * sz)),
          0,
          0,
          Math.PI * 2,
        )
        ctx.fill()
      }
    }
  }

  // 5. Spherical shading (deep bottom rim + subtle emerald cloth bounce light)
  const shade = ctx.createRadialGradient(
    b.x - r * 0.34,
    b.y - r * 0.36,
    r * 0.1,
    b.x + r * 0.08,
    b.y + r * 0.1,
    r * 1.08,
  )
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.32)')
  shade.addColorStop(0.45, 'rgba(255, 255, 255, 0.03)')
  shade.addColorStop(0.78, 'rgba(0, 0, 0, 0.24)')
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.50)')
  ctx.fillStyle = shade
  ctx.fillRect(b.x - r, b.y - r, r * 2, r * 2)

  // Subtle green felt bounce reflection on lower edge
  const bounce = ctx.createRadialGradient(
    b.x + r * 0.3,
    b.y + r * 0.65,
    r * 0.05,
    b.x + r * 0.3,
    b.y + r * 0.65,
    r * 0.75,
  )
  bounce.addColorStop(0, 'rgba(34, 197, 94, 0.20)')
  bounce.addColorStop(1, 'rgba(34, 197, 94, 0)')
  ctx.fillStyle = bounce
  ctx.fillRect(b.x - r, b.y - r, r * 2, r * 2)

  // Crisp overhead lamp specular glint
  const glint = ctx.createRadialGradient(
    b.x - r * 0.34,
    b.y - r * 0.36,
    0,
    b.x - r * 0.34,
    b.y - r * 0.36,
    r * 0.36,
  )
  glint.addColorStop(0, 'rgba(255, 255, 255, 0.90)')
  glint.addColorStop(0.45, 'rgba(255, 255, 255, 0.32)')
  glint.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = glint
  ctx.beginPath()
  ctx.arc(b.x - r * 0.34, b.y - r * 0.36, r * 0.36, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

function drawTaperedCueStick(
  ctx: CanvasRenderingContext2D,
  cueX: number,
  cueY: number,
  angle: number,
  pullDist: number,
  isOpponent: boolean,
) {
  const stickLen = 285
  const tipHalf = 1.9
  const midHalf = 4.2
  const buttHalf = 6.2

  ctx.save()
  ctx.translate(cueX, cueY)
  ctx.rotate(angle + Math.PI) // +X axis extends backward behind the cue ball

  // Ground shadow under stick
  ctx.save()
  ctx.translate(2, 5)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)'
  ctx.beginPath()
  ctx.moveTo(pullDist, -tipHalf)
  ctx.lineTo(pullDist + stickLen, -buttHalf)
  ctx.lineTo(pullDist + stickLen, buttHalf)
  ctx.lineTo(pullDist, tipHalf)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  // Main tapered shaft polygon
  ctx.beginPath()
  ctx.moveTo(pullDist, -tipHalf)
  ctx.lineTo(pullDist + stickLen, -buttHalf)
  ctx.lineTo(pullDist + stickLen, buttHalf)
  ctx.lineTo(pullDist, tipHalf)
  ctx.closePath()

  const shaftGrad = ctx.createLinearGradient(pullDist, 0, pullDist + stickLen, 0)
  shaftGrad.addColorStop(0, '#38bdf8') // Blue Master chalk tip
  shaftGrad.addColorStop(0.015, '#0284c7')
  shaftGrad.addColorStop(0.018, '#d4af37') // Brass ferrule
  shaftGrad.addColorStop(0.042, '#f5d77f')
  shaftGrad.addColorStop(0.046, '#f6dfb4') // Light ash shaft
  shaftGrad.addColorStop(0.58, '#dca560')
  shaftGrad.addColorStop(0.62, isOpponent ? '#1e293b' : '#241812') // Ebony butt splice
  shaftGrad.addColorStop(0.96, isOpponent ? '#0f172a' : '#160e0a')
  shaftGrad.addColorStop(1, '#09090b') // Rubber bumper
  ctx.fillStyle = shaftGrad
  ctx.fill()

  // Cylindrical highlight sheen along top edge of cue stick
  const sheenGrad = ctx.createLinearGradient(0, -buttHalf, 0, buttHalf)
  sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0.36)')
  sheenGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.04)')
  sheenGrad.addColorStop(1, 'rgba(0, 0, 0, 0.34)')
  ctx.fillStyle = sheenGrad
  ctx.fill()

  // Decorative gold splice ring & nameplate badge on the butt
  const spliceX = pullDist + stickLen * 0.62
  ctx.strokeStyle = 'rgba(218, 172, 74, 0.85)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(spliceX, -midHalf - 0.5)
  ctx.lineTo(spliceX, midHalf + 0.5)
  ctx.stroke()

  ctx.fillStyle = '#eab308'
  ctx.fillRect(pullDist + stickLen * 0.82, -1.7, 15, 3.4)

  ctx.restore()
}

function drawBilliardTable(
  ctx: CanvasRenderingContext2D,
  state: SnookerState,
  ballsToDraw: SnookerBall[],
  aim: RenderAimOverlay,
) {
  const W = state.tableW
  const H = state.tableH
  const R = state.ballR
  const totalW = W + RAIL * 2
  const totalH = H + RAIL * 2

  ctx.clearRect(0, 0, totalW, totalH)

  // 1. Rich dark mahogany wood cabinet rail
  const railGrad = ctx.createLinearGradient(0, 0, 0, totalH)
  railGrad.addColorStop(0, '#623518')
  railGrad.addColorStop(0.18, '#4a260f')
  railGrad.addColorStop(0.5, '#3b1d0a')
  railGrad.addColorStop(0.82, '#4d2810')
  railGrad.addColorStop(1, '#5d3115')
  ctx.fillStyle = railGrad
  roundRect(ctx, 0, 0, totalW, totalH, 22)
  ctx.fill()

  // Subtle wood highlight bevel on outer frame
  ctx.strokeStyle = 'rgba(255, 214, 165, 0.16)'
  ctx.lineWidth = 2
  roundRect(ctx, 2, 2, totalW - 4, totalH - 4, 20)
  ctx.stroke()

  // Inner mahogany recess border
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)'
  ctx.lineWidth = 2
  roundRect(ctx, RAIL - 11, RAIL - 11, W + 22, H + 22, 10)
  ctx.stroke()

  // 2. Metallic brass corner & middle pocket plates
  const drawBrassPlate = (x: number, y: number, w: number, h: number, r: number) => {
    const bg = ctx.createLinearGradient(x, y, x + w, y + h)
    bg.addColorStop(0, '#f3d479')
    bg.addColorStop(0.45, '#c69231')
    bg.addColorStop(1, '#8c6118')
    ctx.fillStyle = bg
    roundRect(ctx, x, y, w, h, r)
    ctx.fill()
    ctx.strokeStyle = 'rgba(60, 36, 8, 0.45)'
    ctx.lineWidth = 1
    ctx.stroke()
  }
  drawBrassPlate(1, 1, 34, 34, 14)
  drawBrassPlate(totalW - 35, 1, 34, 34, 14)
  drawBrassPlate(1, totalH - 35, 34, 34, 14)
  drawBrassPlate(totalW - 35, totalH - 35, 34, 34, 14)
  drawBrassPlate(RAIL + W / 2 - 22, 1, 44, 15, 5)
  drawBrassPlate(RAIL + W / 2 - 22, totalH - 16, 44, 15, 5)

  // Inlaid mother-of-pearl aiming sights along the mahogany rails
  ctx.fillStyle = 'rgba(246, 236, 208, 0.72)'
  const sightYTop = RAIL * 0.42
  const sightYBot = totalH - RAIL * 0.42
  for (const frac of [0.125, 0.25, 0.375, 0.625, 0.75, 0.875]) {
    const sx = RAIL + W * frac
    ctx.beginPath()
    ctx.arc(sx, sightYTop, 2.3, 0, Math.PI * 2)
    ctx.arc(sx, sightYBot, 2.3, 0, Math.PI * 2)
    ctx.fill()
  }
  const sightXLeft = RAIL * 0.42
  const sightXRight = totalW - RAIL * 0.42
  for (const frac of [0.25, 0.5, 0.75]) {
    const sy = RAIL + H * frac
    ctx.beginPath()
    ctx.arc(sightXLeft, sy, 2.3, 0, Math.PI * 2)
    ctx.arc(sightXRight, sy, 2.3, 0, Math.PI * 2)
    ctx.fill()
  }

  // 3. Dark pocket well surround + baize tournament cloth
  ctx.fillStyle = '#07351e'
  roundRect(ctx, RAIL - 9, RAIL - 9, W + 18, H + 18, 9)
  ctx.fill()

  ctx.save()
  ctx.translate(RAIL, RAIL)

  // Base cloth gradient
  const clothGrad = ctx.createRadialGradient(W * 0.5, H * 0.48, 30, W * 0.5, H * 0.5, W * 0.68)
  clothGrad.addColorStop(0, '#137c47')
  clothGrad.addColorStop(0.6, '#0e693b')
  clothGrad.addColorStop(1, '#094b2a')
  ctx.fillStyle = clothGrad
  ctx.fillRect(0, 0, W, H)

  // Woven baize felt micro-texture
  const pat = getBaizePattern(ctx)
  if (pat) {
    ctx.fillStyle = pat
    ctx.fillRect(0, 0, W, H)
  }

  // Dual overhead Crucible tournament lamp glow pools
  for (const lx of [W * 0.28, W * 0.72]) {
    const lamp = ctx.createRadialGradient(lx, H * 0.5, 10, lx, H * 0.5, W * 0.34)
    lamp.addColorStop(0, 'rgba(255, 250, 224, 0.11)')
    lamp.addColorStop(0.55, 'rgba(255, 250, 224, 0.03)')
    lamp.addColorStop(1, 'rgba(255, 250, 224, 0)')
    ctx.fillStyle = lamp
    ctx.fillRect(0, 0, W, H)
  }

  // 4. Sculpted 3D green cushion rails with angled mitered pocket jaws!
  const drawCushionPoly = (pts: Array<[number, number]>, light: string, dark: string) => {
    ctx.beginPath()
    ctx.moveTo(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
    ctx.closePath()
    const g = ctx.createLinearGradient(pts[0][0], pts[0][1], pts[2][0], pts[2][1])
    g.addColorStop(0, light)
    g.addColorStop(1, dark)
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.lineWidth = 1
    ctx.stroke()
  }

  const cDepth = 9
  // Top-left & Top-right cushions
  drawCushionPoly([[26, -cDepth], [W / 2 - 22, -cDepth], [W / 2 - 27, 0], [35, 0]], '#0b5b33', '#15864c')
  drawCushionPoly([[W / 2 + 22, -cDepth], [W - 26, -cDepth], [W - 35, 0], [W / 2 + 27, 0]], '#0b5b33', '#15864c')
  // Bottom-left & Bottom-right cushions
  drawCushionPoly([[35, H], [W / 2 - 27, H], [W / 2 - 22, H + cDepth], [26, H + cDepth]], '#137c47', '#084727')
  drawCushionPoly([[W / 2 + 27, H], [W - 35, H], [W - 26, H + cDepth], [W / 2 + 22, H + cDepth]], '#137c47', '#084727')
  // Left & Right cushions
  drawCushionPoly([[-cDepth, 26], [0, 35], [0, H - 35], [-cDepth, H - 26]], '#0a532f', '#148049')
  drawCushionPoly([[W, 35], [W + cDepth, 26], [W + cDepth, H - 26], [W, H - 35]], '#148049', '#094a29')

  // Soft drop shadow cast by all 4 cushions onto the baize cloth
  const topSh = ctx.createLinearGradient(0, 0, 0, 10)
  topSh.addColorStop(0, 'rgba(0,0,0,0.34)')
  topSh.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = topSh
  ctx.fillRect(0, 0, W, 10)

  const leftSh = ctx.createLinearGradient(0, 0, 10, 0)
  leftSh.addColorStop(0, 'rgba(0,0,0,0.28)')
  leftSh.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = leftSh
  ctx.fillRect(0, 0, 10, H)

  const botSh = ctx.createLinearGradient(0, H - 8, 0, H)
  botSh.addColorStop(0, 'rgba(0,0,0,0)')
  botSh.addColorStop(1, 'rgba(0,0,0,0.24)')
  ctx.fillStyle = botSh
  ctx.fillRect(0, H - 8, W, 8)

  const rightSh = ctx.createLinearGradient(W - 8, 0, W, 0)
  rightSh.addColorStop(0, 'rgba(0,0,0,0)')
  rightSh.addColorStop(1, 'rgba(0,0,0,0.24)')
  ctx.fillStyle = rightSh
  ctx.fillRect(W - 8, 0, 8, H)

  // 5. Baulk line, D semicircle & official spot marks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.moveTo(state.baulkX, 1)
  ctx.lineTo(state.baulkX, H - 1)
  ctx.stroke()

  if (state.mode !== '8ball') {
    ctx.beginPath()
    ctx.arc(state.baulkX, H / 2, state.dRadius, Math.PI / 2, Math.PI * 1.5)
    ctx.stroke()
    if (aim.showPlaceGhost) {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.18)'
      ctx.beginPath()
      ctx.arc(state.baulkX, H / 2, state.dRadius, Math.PI / 2, Math.PI * 1.5)
      ctx.closePath()
      ctx.fill()
    }
  }

  // Spot pips (Yellow/Green/Brown/Blue/Pink/Black)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
  const spotCoords: Array<[number, number]> =
    state.mode === '8ball'
      ? [
          [W / 2, H / 2],
          [665, H / 2],
        ]
      : [
          [state.baulkX, H / 2 + state.dRadius],
          [state.baulkX, H / 2 - state.dRadius],
          [state.baulkX, H / 2],
          [W / 2, H / 2],
          [660, H / 2],
          [822, H / 2],
        ]
  for (const [sx, sy] of spotCoords) {
    ctx.beginPath()
    ctx.arc(sx, sy, 2.2, 0, Math.PI * 2)
    ctx.fill()
  }

  // 6. Six deep leather-rimmed pockets
  const pocketVisuals = [
    { x: 2, y: 2, r: 22.5 },
    { x: W / 2, y: -4, r: 20.5 },
    { x: W - 2, y: 2, r: 22.5 },
    { x: 2, y: H - 2, r: 22.5 },
    { x: W / 2, y: H + 4, r: 20.5 },
    { x: W - 2, y: H - 2, r: 22.5 },
  ]
  for (const pk of pocketVisuals) {
    const pg = ctx.createRadialGradient(pk.x, pk.y, 4, pk.x, pk.y, pk.r)
    pg.addColorStop(0, '#020203')
    pg.addColorStop(0.75, '#0b0a0c')
    pg.addColorStop(1, '#261d17')
    ctx.fillStyle = pg
    ctx.beginPath()
    ctx.arc(pk.x, pk.y, pk.r, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgba(212, 161, 62, 0.42)'
    ctx.lineWidth = 1.6
    ctx.stroke()
  }

  // 7. Place-cue ghost preview
  if (aim.showPlaceGhost) {
    ctx.save()
    ctx.globalAlpha = 0.82
    ctx.fillStyle = '#f7f3e8'
    ctx.beginPath()
    ctx.arc(aim.ghostX, aim.ghostY, R, 0, Math.PI * 2)
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = aim.ghostValid ? '#22c55e' : '#ef4444'
    ctx.stroke()
    ctx.restore()
  }

  // 8. Pro Aiming Laser + Ghost Ball + Object Path + Cue Deflection Tangent Line
  const cueBall = ballsToDraw.find((b) => b.id === 0 && !b.potted)
  if (aim.showGuide && cueBall) {
    const preview = raycastPreview(cueBall, ballsToDraw, aim.angle, W, H, R)
    const hitLegal = preview.hitBall ? isLegalTargetBall(state, preview.hitBall) : true

    ctx.save()
    // Cue -> Ghost main sight line
    ctx.strokeStyle = aim.isOpponentCue
      ? 'rgba(255, 255, 255, 0.38)'
      : aim.locked
        ? 'rgba(250, 204, 21, 0.92)'
        : 'rgba(255, 255, 255, 0.78)'
    ctx.lineWidth = aim.isOpponentCue ? 1.2 : 1.5
    ctx.setLineDash([6, 5])
    ctx.beginPath()
    ctx.moveTo(cueBall.x, cueBall.y)
    ctx.lineTo(preview.gx, preview.gy)
    ctx.stroke()

    // Ghost ball impact circle
    ctx.setLineDash([])
    ctx.strokeStyle = aim.isOpponentCue
      ? 'rgba(255, 255, 255, 0.35)'
      : preview.hitBall && !hitLegal
        ? 'rgba(248, 113, 113, 0.9)'
        : 'rgba(255, 255, 255, 0.78)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(preview.gx, preview.gy, R, 0, Math.PI * 2)
    ctx.stroke()

    if (preview.hitBall && !aim.isOpponentCue) {
      const ox = preview.hitBall.x - preview.gx
      const oy = preview.hitBall.y - preview.gy
      const olen = Math.hypot(ox, oy) || 1
      const ux = ox / olen
      const uy = oy / olen

      // Highlight aimed target ball subtly (green/gold for legal target, soft red warning for foul target)
      ctx.strokeStyle = hitLegal ? 'rgba(250, 204, 21, 0.72)' : 'rgba(248, 113, 113, 0.85)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(preview.hitBall.x, preview.hitBall.y, R + 3, 0, Math.PI * 2)
      ctx.stroke()

      // Predicted object ball travel line
      ctx.strokeStyle = hitLegal ? 'rgba(250, 204, 21, 0.94)' : 'rgba(248, 113, 113, 0.8)'
      ctx.lineWidth = 2.1
      ctx.beginPath()
      ctx.moveTo(preview.hitBall.x, preview.hitBall.y)
      ctx.lineTo(preview.hitBall.x + ux * 115, preview.hitBall.y + uy * 115)
      ctx.stroke()

      // Predicted cue-ball post-impact deflection / tangent + spin preview!
      const shotDx = Math.cos(aim.angle)
      const shotDy = Math.sin(aim.angle)
      const dot = shotDx * ux + shotDy * uy
      // Stun tangent vector = shotDir - dot * impactNormal
      let tx = shotDx - dot * ux + shotDx * aim.spinY * 0.42
      let ty = shotDy - dot * uy + shotDy * aim.spinY * 0.42
      const tLen = Math.hypot(tx, ty)
      if (tLen > 0.08) {
        tx /= tLen
        ty /= tLen
        const segLen = Math.min(72, 24 + tLen * 52)
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)'
        ctx.lineWidth = 1.4
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.moveTo(preview.gx, preview.gy)
        ctx.lineTo(preview.gx + tx * segLen, preview.gy + ty * segLen)
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  // 9. Animated pocket-dropping balls (shrinking smoothly into dark pocket wells!)
  if (aim.dropping && aim.dropping.length > 0 && aim.nowTs !== undefined) {
    for (const db of aim.dropping) {
      const p = Math.min(1, Math.max(0, (aim.nowTs - db.startTs) / 180))
      if (p >= 1) continue
      const eased = easeOutCubic(p)
      const dx = db.startX + (db.pocketX - db.startX) * eased * 0.72
      const dy = db.startY + (db.pocketY - db.startY) * eased * 0.72
      drawRealisticBall(
        ctx,
        { ...db.ball, x: dx, y: dy },
        R,
        state.mode === '8ball',
        aim.cueRollX,
        aim.cueRollY,
        1 - 0.42 * eased,
        1 - eased,
      )
    }
  }

  // 10. All active balls on table with 3D lighting
  for (const b of ballsToDraw) {
    if (b.potted) continue
    drawRealisticBall(ctx, b, R, state.mode === '8ball', aim.cueRollX, aim.cueRollY)
  }

  // 11. Authentic tapered ash wooden snooker cue stick
  if (aim.showAim && cueBall) {
    drawTaperedCueStick(ctx, cueBall.x, cueBall.y, aim.angle, aim.pullDist, Boolean(aim.isOpponentCue))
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

function buildBallsFromFrame(
  frameData: Array<[number, number, number]> | undefined,
  metaById: Map<number, SnookerBall>,
): SnookerBall[] {
  const out: SnookerBall[] = []
  if (!Array.isArray(frameData)) return out
  for (const entry of frameData) {
    if (!Array.isArray(entry) || entry.length < 3) continue
    const [id, x, y] = entry
    const base = metaById.get(id)
    if (base) {
      out.push({ ...base, x, y, potted: false })
    }
  }
  return out
}

export default function SnookerGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const liveState = room.gameState as SnookerState | undefined
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  // Deferred display state so score/turn/respot only reveal AFTER the shot replay finishes rolling!
  const [settledState, setSettledState] = useState<SnookerState | undefined>(liveState)
  const [angle, setAngle] = useState(0)
  const [power, setPower] = useState(0.5)
  const [spinX, setSpinX] = useState(0)
  const [spinY, setSpinY] = useState(0)
  const [aimLocked, setAimLocked] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const [replayBanner, setReplayBanner] = useState<string | null>(null)
  const [charging, setCharging] = useState(false)
  const [hoverSpot, setHoverSpot] = useState<{ x: number; y: number } | null>(null)

  const lastEnqueuedSeqRef = useRef<number>(liveState?.lastShot?.seq ?? 0)
  const hasPendingShot = Boolean(
    liveState?.lastShot && liveState.lastShot.seq > lastEnqueuedSeqRef.current,
  )
  const isAnimating = replaying || hasPendingShot
  const state = isAnimating && settledState ? settledState : liveState ?? settledState
  const replayQueueRef = useRef<Array<{ replay: ShotReplay; finalState: SnookerState }>>([])
  const activeRafRef = useRef<number>(0)
  const isRunningReplayRef = useRef<boolean>(false)
  const cueRollRef = useRef<{ x: number; y: number }>({ x: 0.4, y: -0.3 })
  const yourSeatRef = useRef<number>(room.yourSeat)
  yourSeatRef.current = room.yourSeat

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

  const isMyTurn =
    !room.isSpectator &&
    !isAnimating &&
    Boolean(state) &&
    !state?.finished &&
    room.yourSeat === state?.turn

  // Keep settledState synced when idle (non-shot updates: place_cue, rematch, initial join)
  useEffect(() => {
    if (!liveState) return
    const incomingSeq = liveState.lastShot?.seq ?? 0
    // New match / rematch reset (seq went back to 0 or decreased)
    if (incomingSeq < lastEnqueuedSeqRef.current) {
      if (activeRafRef.current) {
        window.cancelAnimationFrame(activeRafRef.current)
        activeRafRef.current = 0
      }
      replayQueueRef.current = []
      isRunningReplayRef.current = false
      lastEnqueuedSeqRef.current = incomingSeq
      setReplaying(false)
      setReplayBanner(null)
      setSettledState(liveState)
      return
    }
    if (!isRunningReplayRef.current && replayQueueRef.current.length === 0 && incomingSeq === lastEnqueuedSeqRef.current) {
      setSettledState(liveState)
    }
  }, [liveState])

  // Start next queued shot replay with smooth 4-phase animation (aim_pull -> strike -> 60Hz lerped roll -> settle)
  const pumpReplayQueue = useCallback(() => {
    if (isRunningReplayRef.current) return
    const nextItem = replayQueueRef.current.shift()
    if (!nextItem) {
      setReplaying(false)
      setReplayBanner(null)
      return
    }

    const { replay, finalState } = nextItem
    const frames = Array.isArray(replay.frames) ? replay.frames : []
    if (frames.length < 2) {
      setSettledState(finalState)
      pumpReplayQueue()
      return
    }

    isRunningReplayRef.current = true
    setReplaying(true)

    const metaById = new Map<number, SnookerBall>()
    for (const b of finalState.balls ?? []) metaById.set(b.id, b)

    const eventMap = new Map<number, ShotEvent[]>()
    for (const ev of replay.events ?? []) {
      const arr = eventMap.get(ev.frame) ?? []
      arr.push(ev)
      eventMap.set(ev.frame, arr)
    }

    const isRemoteShooter =
      replay.isBot || (replay.shooterSeat !== undefined && replay.shooterSeat !== yourSeatRef.current)
    const shooterLabel = replay.shooterName || (replay.isBot ? '电脑对手' : '对手')

    const aimPullDuration = isRemoteShooter ? (replay.isBot ? 1050 : 720) : 0
    const strikeDuration = 105
    const settleDuration = 260
    const maxPull = 18 + Math.max(0.08, Math.min(1, replay.power)) * 68
    const contactDist = finalState.ballR + 2

    type AnimPhase = 'aim_pull' | 'strike' | 'roll' | 'settle'
    let phase: AnimPhase = aimPullDuration > 0 ? 'aim_pull' : 'strike'
    let phaseStartTs: number | null = null
    let strikeSoundPlayed = false
    let lastSoundFrame = -1
    let prevCuePos: { x: number; y: number } | null = null
    const droppingBalls: DroppingBall[] = []
    const alreadyDropped = new Set<number>()

    if (isRemoteShooter) {
      setReplayBanner(`${replay.isBot ? '🤖 ' : ''}${shooterLabel} 正在瞄准出杆...`)
    } else {
      setReplayBanner(null)
    }

    const startBalls = buildBallsFromFrame(frames[0], metaById)
    const cueStart = startBalls.find((b) => b.id === 0)
    if (cueStart) prevCuePos = { x: cueStart.x, y: cueStart.y }

    const maxFrame = frames.length - 1

    const tick = (now: number) => {
      if (phaseStartTs === null) {
        phaseStartTs = now
      }
      const elapsed = Math.max(0, now - phaseStartTs)
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')

      if (phase === 'aim_pull') {
        const t = Math.min(1, elapsed / aimPullDuration)
        // First 38%: calmly align cue into target angle; next 62%: smooth backswing with tiny human feather
        const alignT = easeOutCubic(Math.min(1, t / 0.38))
        const curAngle = replay.angle - (1 - alignT) * 0.14
        let curPull = 18
        if (t > 0.35) {
          const pullT = (t - 0.35) / 0.65
          const feather = pullT < 0.35 ? Math.sin((pullT / 0.35) * Math.PI) * 10 : 0
          curPull = 18 + (maxPull - 18) * easeInOutCubic(pullT) + feather
        }

        if (ctx) {
          drawBilliardTable(ctx, finalState, startBalls, {
            showAim: true,
            showGuide: true,
            angle: curAngle,
            pullDist: curPull,
            locked: false,
            spinY: replay.spinY,
            isOpponentCue: true,
            showPlaceGhost: false,
            ghostX: 0,
            ghostY: 0,
            ghostValid: false,
            cueRollX: cueRollRef.current.x,
            cueRollY: cueRollRef.current.y,
          })
        }

        if (t >= 1) {
          phase = 'strike'
          phaseStartTs = now
        }
        activeRafRef.current = window.requestAnimationFrame(tick)
        return
      }

      if (phase === 'strike') {
        const t = Math.min(1, elapsed / strikeDuration)
        // Crisp accelerating thrust forward into the cue ball!
        const thrust = t * t * t
        const curPull = maxPull - (maxPull - contactDist) * thrust

        if (!strikeSoundPlayed && t >= 0.85) {
          strikeSoundPlayed = true
          playCueStrike(replay.power)
          if (isRemoteShooter) {
            setReplayBanner(`${replay.isBot ? '🤖 ' : ''}${shooterLabel} 已出杆 · 走球中...`)
          }
        }

        if (ctx) {
          drawBilliardTable(ctx, finalState, startBalls, {
            showAim: true,
            showGuide: false,
            angle: replay.angle,
            pullDist: curPull,
            locked: false,
            spinY: replay.spinY,
            isOpponentCue: isRemoteShooter,
            showPlaceGhost: false,
            ghostX: 0,
            ghostY: 0,
            ghostValid: false,
            cueRollX: cueRollRef.current.x,
            cueRollY: cueRollRef.current.y,
          })
        }

        if (t >= 1) {
          if (!strikeSoundPlayed) {
            strikeSoundPlayed = true
            playCueStrike(replay.power)
          }
          phase = 'roll'
          phaseStartTs = now
        }
        activeRafRef.current = window.requestAnimationFrame(tick)
        return
      }

      if (phase === 'roll') {
        // Exact 60Hz continuous timeline with sub-frame linear interpolation (zero stutter on 60/75/120/144Hz!)
        const fPos = Math.min(maxFrame, elapsed * 0.06)
        const idx0 = Math.max(0, Math.min(maxFrame, Math.floor(fPos)))
        const idx1 = Math.min(maxFrame, idx0 + 1)
        const alpha = Math.max(0, Math.min(1, fPos - idx0))

        // Trigger realistic billiard sound effects up to idx0
        for (let f = lastSoundFrame + 1; f <= idx0; f++) {
          const evs = eventMap.get(f)
          if (!evs) continue
          for (const ev of evs) {
            if (ev.kind === 'pot') {
              playPocketDrop()
            } else if (ev.kind === 'rail') {
              playRailThud(ev.intensity ?? 0.45)
            } else {
              playBallClack(ev.intensity ?? 0.55)
            }
          }
        }
        lastSoundFrame = idx0

        const f0 = Array.isArray(frames[idx0]) ? frames[idx0] : []
        const f1 = Array.isArray(frames[idx1]) ? frames[idx1] : f0
        const nextPosMap = new Map<number, [number, number]>()
        for (const entry of f1) {
          if (Array.isArray(entry) && entry.length >= 3) {
            nextPosMap.set(entry[0], [entry[1], entry[2]])
          }
        }

        const rendered: SnookerBall[] = []
        for (const entry of f0) {
          if (!Array.isArray(entry) || entry.length < 3) continue
          const [id, x0, y0] = entry
          const base = metaById.get(id)
          if (!base) continue
          const next = nextPosMap.get(id)
          if (next) {
            const x = x0 + (next[0] - x0) * alpha
            const y = y0 + (next[1] - y0) * alpha
            rendered.push({ ...base, x, y, potted: false })
            if (id === 0) {
              if (prevCuePos) {
                cueRollRef.current.x += (x - prevCuePos.x) / finalState.ballR
                cueRollRef.current.y += (y - prevCuePos.y) / finalState.ballR
              }
              prevCuePos = { x, y }
            }
          } else {
            // Ball dropped into a pocket between idx0 and idx1 -> launch smooth pocket-drop shrink animation!
            if (!alreadyDropped.has(id)) {
              alreadyDropped.add(id)
              const pk = nearestPocket(x0, y0)
              droppingBalls.push({
                ball: base,
                startX: x0,
                startY: y0,
                pocketX: pk.x,
                pocketY: pk.y,
                startTs: now,
              })
            }
          }
        }

        if (ctx) {
          drawBilliardTable(ctx, finalState, rendered, {
            showAim: false,
            showGuide: false,
            angle: replay.angle,
            pullDist: 0,
            locked: false,
            spinY: 0,
            showPlaceGhost: false,
            ghostX: 0,
            ghostY: 0,
            ghostValid: false,
            cueRollX: cueRollRef.current.x,
            cueRollY: cueRollRef.current.y,
            dropping: droppingBalls,
            nowTs: now,
          })
        }

        if (fPos >= maxFrame) {
          phase = 'settle'
          phaseStartTs = now
        }
        activeRafRef.current = window.requestAnimationFrame(tick)
        return
      }

      // Phase 4: brief natural resting settle before revealing next turn / respotted colors
      const finalBalls = buildBallsFromFrame(frames[maxFrame], metaById)
      if (ctx) {
        drawBilliardTable(ctx, finalState, finalBalls, {
          showAim: false,
          showGuide: false,
          angle: replay.angle,
          pullDist: 0,
          locked: false,
          spinY: 0,
          showPlaceGhost: false,
          ghostX: 0,
          ghostY: 0,
          ghostValid: false,
          cueRollX: cueRollRef.current.x,
          cueRollY: cueRollRef.current.y,
          dropping: droppingBalls,
          nowTs: now,
        })
      }

      if (elapsed < settleDuration) {
        activeRafRef.current = window.requestAnimationFrame(tick)
        return
      }

      // Shot finished cleanly! Reveal updated state and pump next queued shot if any.
      activeRafRef.current = 0
      isRunningReplayRef.current = false
      setSettledState(finalState)
      if (replayQueueRef.current.length > 0) {
        pumpReplayQueue()
      } else {
        setReplaying(false)
        setReplayBanner(null)
      }
    }

    activeRafRef.current = window.requestAnimationFrame(tick)
  }, [])

  // Enqueue new shots by seq without ever aborting an in-progress animation!
  useEffect(() => {
    const seq = liveState?.lastShot?.seq ?? 0
    if (!liveState?.lastShot || seq <= lastEnqueuedSeqRef.current) return
    lastEnqueuedSeqRef.current = seq
    replayQueueRef.current.push({ replay: liveState.lastShot, finalState: liveState })
    pumpReplayQueue()
  }, [liveState, pumpReplayQueue])

  // Cancel rAF strictly on component unmount
  useEffect(() => {
    return () => {
      if (activeRafRef.current) {
        window.cancelAnimationFrame(activeRafRef.current)
        activeRafRef.current = 0
      }
      replayQueueRef.current = []
      isRunningReplayRef.current = false
    }
  }, [])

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
        lastTs: 0,
        dir: 1 as 1 | -1,
      }
      chargeStateRef.current = cs

      const loop = (now: number) => {
        if (!chargeStateRef.current || chargeStateRef.current !== cs || !cs.active) return
        if (cs.lastTs === 0) cs.lastTs = now
        const dt = Math.min(0.05, Math.max(0, (now - cs.lastTs) / 1000))
        cs.lastTs = now
        if (!cs.manualDrag) {
          let next = powerRef.current + cs.dir * dt * 0.68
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
        setAngle((a) => a - (e.shiftKey ? 0.0025 : 0.008))
      } else if (e.code === 'ArrowRight' && !chargeStateRef.current?.active) {
        e.preventDefault()
        setAimLocked(true)
        setAngle((a) => a + (e.shiftKey ? 0.0025 : 0.008))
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

  // Static / Aiming Canvas render when not actively replaying
  useEffect(() => {
    if (!state || isAnimating) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const canPlace = isMyTurn && state.phase === 'place_cue'
    const canAim =
      isMyTurn &&
      (state.phase === 'aim' || (state.phase === 'place_cue' && !state.balls[0]?.potted && !hoverSpot))
    const gx = hoverSpot?.x ?? state.baulkX - 36
    const gy = hoverSpot?.y ?? state.tableH / 2
    const pullDist = 18 + power * 68

    drawBilliardTable(ctx, state, state.balls, {
      showAim: canAim && !canPlace,
      showGuide: canAim && !canPlace,
      angle,
      pullDist,
      locked: aimLocked,
      spinY,
      showPlaceGhost: canPlace && Boolean(hoverSpot),
      ghostX: gx,
      ghostY: gy,
      ghostValid: canPlace && Boolean(hoverSpot) && isValidCueHover(gx, gy),
      cueRollX: cueRollRef.current.x,
      cueRollY: cueRollRef.current.y,
    })
  }, [aimLocked, angle, hoverSpot, isAnimating, isMyTurn, isValidCueHover, power, spinY, state])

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
      cancelCharge()
      setAimLocked(false)
      return
    }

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
    setAngle((a) => a + (e.deltaY > 0 ? 0.0055 : -0.0055))
  }

  const handleSpinClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1)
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
  const activeSeatObj = room.seats[state.turn]
  const waitingForBot = !isMyTurn && !state.finished && Boolean(activeSeatObj?.isBot)

  const spinLabel =
    Math.abs(spinX) < 0.15 && Math.abs(spinY) < 0.15
      ? '中杆（定杆）'
      : `${spinY > 0.15 ? '高杆' : spinY < -0.15 ? '低杆' : '中杆'}${
          spinX < -0.15 ? '+左塞' : spinX > 0.15 ? '+右塞' : ''
        }`

  const powerPct = Math.round(power * 100)
  const powerColorClass =
    powerPct < 45 ? 'bg-emerald-500' : powerPct < 78 ? 'bg-amber-500' : 'bg-red-500'

  const snookerColors = state.balls.filter((b) => b.kind === 'color')

  const boardElement = (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-1.5">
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

      {/* Subtle opponent/AI cueing & thinking indicator */}
      {!charging && (replayBanner || waitingForBot) && (
        <div className="pointer-events-none absolute top-3 z-20 flex items-center gap-1.5 rounded-full border border-white/20 bg-zinc-950/80 px-3.5 py-1 text-xs font-semibold text-white shadow-lg backdrop-blur-sm">
          {waitingForBot && !replayBanner && <Bot className="h-3.5 w-3.5 text-amber-300" />}
          <span>
            {replayBanner || `${activeSeatObj?.nickname ?? '电脑对手'} 正在观察球路思考中...`}
          </span>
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
        className="max-h-[calc(100vh-146px)] w-full max-w-full rounded-2xl shadow-xl"
        style={{
          aspectRatio: `${totalW} / ${totalH}`,
          cursor: isMyTurn && !replaying ? (state.phase === 'place_cue' ? 'copy' : 'crosshair') : 'default',
        }}
      />

      {/* Compact Live Table Ball Status Rack & Control Hint */}
      <div className="flex w-full max-w-[960px] flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-1 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-2">
          {state.mode !== '8ball' ? (
            <>
              <span className="inline-flex items-center gap-1 font-medium text-foreground">
                <span className="inline-block h-3 w-3 rounded-full bg-red-600 shadow-inner" />
                红球 ×{state.remainingRed}
              </span>
              <span className="text-muted-foreground/50">|</span>
              <div className="flex items-center gap-1">
                {snookerColors.map((cb) => {
                  const isCurrentClear = state.targetType === 'clear' && state.clearColor === cb.value
                  return (
                    <span
                      key={cb.id}
                      title={COLOR_LABELS[cb.value]}
                      className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white shadow-sm ${
                        cb.potted ? 'opacity-20' : ''
                      } ${isCurrentClear ? 'ring-2 ring-amber-400 ring-offset-1' : ''}`}
                      style={{ backgroundColor: cb.color }}
                    >
                      {cb.value}
                    </span>
                  )
                })}
              </div>
            </>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="font-medium text-foreground">余球：</span>
              <span className="text-amber-700">全色 {state.balls.filter((b) => b.kind === 'solid' && !b.potted).length}</span>
              <span>·</span>
              <span className="text-blue-700">花色 {state.balls.filter((b) => b.kind === 'stripe' && !b.potted).length}</span>
              <span>·</span>
              <span className={state.balls.some((b) => b.kind === 'eight' && !b.potted) ? 'font-bold text-foreground' : 'line-through opacity-40'}>
                黑八
              </span>
            </div>
          )}
        </div>

        <span className="truncate">
          {state.phase === 'place_cue'
            ? '👆 移动鼠标在绿框区域内点击即可放置白球'
            : '🎯 移动瞄准 · 长按左键/空格蓄力出杆（右键/Esc取消）· 滚轮/方向键微调'}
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
        waitingText={
          replaying
            ? '走球回放中，请稍候...'
            : `等待 ${activeSeatObj?.nickname ?? '对手'} 观察球路与瞄准...`
        }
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
                <defs>
                  <radialGradient id="spinBallGrad" cx="35%" cy="32%" r="65%">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="75%" stopColor="#f1ece0" />
                    <stop offset="100%" stopColor="#d4cec0" />
                  </radialGradient>
                </defs>
                <circle cx={32} cy={32} r={29} fill="url(#spinBallGrad)" stroke="#a1a1aa" strokeWidth={2} />
                <line x1={32} y1={8} x2={32} y2={56} stroke="#d4d4d8" strokeWidth={1} />
                <line x1={8} y1={32} x2={56} y2={32} stroke="#d4d4d8" strokeWidth={1} />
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
