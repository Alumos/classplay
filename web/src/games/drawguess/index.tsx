import React, { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Eraser,
  Palette,
  Send,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playStepTick } from '@/lib/sound'

interface Stroke {
  color: string
  width: number
  points: number[]
}

interface GuessFeedItem {
  id: string
  seat: number
  nickname: string
  text: string
  correct: boolean
  system: boolean
}

interface DrawGuessState {
  turnIndex: number
  totalTurns: number
  drawerSeat: number
  phase: 'choosing' | 'drawing' | 'reveal' | 'finished'
  secondsLeft: number
  wordHint: string
  wordCategory: string
  wordLength: number
  secretWord?: string
  wordChoices?: string[]
  wordChoiceMeta?: string[]
  strokes: Stroke[]
  scores: number[]
  guessedSeats: number[]
  feed: GuessFeedItem[]
  finished: boolean
  winnerSeat: number
  isDraw: boolean
}

const CANVAS_W = 800
const CANVAS_H = 520

const PALETTE = [
  '#18181b',
  '#dc2626',
  '#f97316',
  '#eab308',
  '#16a34a',
  '#06b6d4',
  '#2563eb',
  '#9333ea',
  '#92400e',
]

const BRUSH_SIZES = [
  { label: '细', width: 3 },
  { label: '中', width: 7 },
  { label: '粗', width: 14 },
]

function renderStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], liveStroke: Stroke | null) {
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)

  const drawOne = (s: Stroke) => {
    if (s.points.length < 2) return
    ctx.save()
    ctx.strokeStyle = s.color
    ctx.fillStyle = s.color
    ctx.lineWidth = s.width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (s.points.length === 2) {
      ctx.beginPath()
      ctx.arc(s.points[0], s.points[1], s.width / 2, 0, Math.PI * 2)
      ctx.fill()
    } else {
      ctx.beginPath()
      ctx.moveTo(s.points[0], s.points[1])
      for (let i = 2; i < s.points.length; i += 2) {
        ctx.lineTo(s.points[i], s.points[i + 1])
      }
      ctx.stroke()
    }
    ctx.restore()
  }

  for (const s of strokes ?? []) drawOne(s)
  if (liveStroke) drawOne(liveStroke)
}

export default function DrawGuessGame({ room, sendAction, dock }: MultiplayerGameProps) {
  const state = room.gameState as DrawGuessState | undefined
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const feedEndRef = useRef<HTMLDivElement | null>(null)

  const [color, setColor] = useState('#18181b')
  const [brushWidth, setBrushWidth] = useState(7)
  const [isEraser, setIsEraser] = useState(false)
  const [guessText, setGuessText] = useState('')

  const drawingRef = useRef(false)
  const liveStrokeRef = useRef<Stroke | null>(null)
  const prevFeedLenRef = useRef(0)

  const safeStrokes = state?.strokes ?? []
  const safeFeed = state?.feed ?? []
  const safeGuessedSeats = state?.guessedSeats ?? []
  const safeScores = state?.scores ?? []
  const safeSeats = room.seats ?? []

  const isDrawer = !room.isSpectator && Boolean(state) && room.yourSeat === state?.drawerSeat
  const canDraw = isDrawer && state?.phase === 'drawing'
  const iGuessed = safeGuessedSeats.includes(room.yourSeat)

  // Sound effect when someone guesses right
  useEffect(() => {
    if (!state) return
    if (safeFeed.length > prevFeedLenRef.current) {
      const latest = safeFeed[safeFeed.length - 1]
      if (latest?.correct) {
        playCapturePop()
      }
    }
    prevFeedLenRef.current = safeFeed.length
    const vp = feedEndRef.current?.closest('[data-radix-scroll-area-viewport]') as HTMLElement | null
    if (vp) vp.scrollTop = vp.scrollHeight
  }, [safeFeed.length])

  // Render canvas strokes whenever server strokes update
  useEffect(() => {
    if (!state || !canvasRef.current) return
    const ctx = canvasRef.current.getContext('2d')
    if (!ctx) return
    renderStrokes(ctx, safeStrokes, liveStrokeRef.current)
  }, [safeStrokes, state?.phase])

  const toCanvasCoord = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(((clientX - rect.left) / rect.width) * CANVAS_W * 10) / 10
    const y = Math.round(((clientY - rect.top) / rect.height) * CANVAS_H * 10) / 10
    return [Math.max(0, Math.min(CANVAS_W, x)), Math.max(0, Math.min(CANVAS_H, y))]
  }

  const repaintNow = () => {
    if (!state || !canvasRef.current) return
    const ctx = canvasRef.current.getContext('2d')
    if (!ctx) return
    renderStrokes(ctx, safeStrokes, liveStrokeRef.current)
  }

  const beginDraw = (clientX: number, clientY: number) => {
    if (!canDraw) return
    const pt = toCanvasCoord(clientX, clientY)
    if (!pt) return
    drawingRef.current = true
    liveStrokeRef.current = {
      color: isEraser ? '#ffffff' : color,
      width: isEraser ? 22 : brushWidth,
      points: [pt[0], pt[1]],
    }
    repaintNow()
  }

  const moveDraw = (clientX: number, clientY: number) => {
    if (!drawingRef.current || !liveStrokeRef.current || !canDraw) return
    const pt = toCanvasCoord(clientX, clientY)
    if (!pt) return
    const pts = liveStrokeRef.current.points
    const lastX = pts[pts.length - 2]
    const lastY = pts[pts.length - 1]
    if (Math.hypot(pt[0] - lastX, pt[1] - lastY) < 3.5) return
    pts.push(pt[0], pt[1])
    repaintNow()
  }

  const endDraw = () => {
    if (!drawingRef.current || !liveStrokeRef.current) return
    drawingRef.current = false
    const stroke = liveStrokeRef.current
    liveStrokeRef.current = null
    if (stroke.points.length >= 2) {
      sendAction('stroke', stroke)
    }
  }

  const handleGuessSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const text = guessText.trim()
    if (!text) return
    playStepTick()
    sendAction('guess', { text })
    setGuessText('')
  }

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在准备画板...</CardContent>
      </Card>
    )
  }

  const drawerName = safeSeats[state.drawerSeat]?.nickname ?? '画手'
  const sortedSeats = safeSeats
    .map((s) => ({ ...s, score: safeScores[s.seat] ?? 0 }))
    .sort((a, b) => b.score - a.score)

  const boardElement = (
    <div className="flex h-full w-full flex-col gap-2">
      {/* Top Prompt & Timer Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-3 py-2">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs">
            第 {state.turnIndex}/{state.totalTurns} 轮
          </Badge>
          <span className="text-xs text-muted-foreground">画手：{drawerName}</span>
        </div>

        <div className="text-sm font-extrabold tracking-wide text-foreground">
          {isDrawer && state.secretWord ? (
            <span className="text-emerald-700">你的题目：【{state.secretWord}】</span>
          ) : state.phase === 'reveal' && state.secretWord ? (
            <span className="text-amber-700">本轮答案：【{state.secretWord}】</span>
          ) : (
            <span>题目提示：{state.wordHint}</span>
          )}
        </div>

        <Badge
          variant={state.secondsLeft <= 10 && state.phase === 'drawing' ? 'destructive' : 'default'}
          className="gap-1 font-mono text-xs"
        >
          <Clock className="h-3.5 w-3.5" />
          {state.secondsLeft}s
        </Badge>
      </div>

      {/* Main White Drawing Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border-2 bg-white shadow-inner">
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onMouseDown={(e) => beginDraw(e.clientX, e.clientY)}
          onMouseMove={(e) => moveDraw(e.clientX, e.clientY)}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={(e) => {
            if (!canDraw) return
            e.preventDefault()
            beginDraw(e.touches[0].clientX, e.touches[0].clientY)
          }}
          onTouchMove={(e) => {
            if (!canDraw) return
            e.preventDefault()
            moveDraw(e.touches[0].clientX, e.touches[0].clientY)
          }}
          onTouchEnd={endDraw}
          className="h-full max-h-full w-auto max-w-full select-none"
          style={{
            aspectRatio: `${CANVAS_W} / ${CANVAS_H}`,
            cursor: canDraw ? 'crosshair' : 'default',
          }}
        />

        {/* Drawer Word Selection Overlay */}
        {state.phase === 'choosing' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/85 p-6 text-center backdrop-blur-sm">
            {isDrawer && state.wordChoices ? (
              <div className="max-w-lg space-y-4">
                <div className="flex items-center justify-center gap-2 text-lg font-extrabold">
                  <Sparkles className="h-5 w-5 text-amber-500" />
                  轮到你当灵魂画手！请选一个题目（{state.secondsLeft}s）
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {state.wordChoices.map((w, idx) => (
                    <Button
                      key={w}
                      size="lg"
                      className="flex h-auto min-h-[68px] flex-col gap-0.5 px-3 py-2.5 text-base font-bold"
                      onClick={() => sendAction('pick_word', { index: idx })}
                    >
                      <span>{w}</span>
                      {state.wordChoiceMeta?.[idx] && (
                        <span className="text-[11px] font-normal opacity-80">
                          {state.wordChoiceMeta[idx]}
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="text-lg font-bold">🎨 {drawerName} 正在挑选题目...</div>
                <div className="text-xs text-muted-foreground">马上开始作画，请做好抢答准备！</div>
              </div>
            )}
          </div>
        )}

        {/* Round Reveal Banner */}
        {state.phase === 'reveal' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/80 p-6 text-center backdrop-blur-sm">
            <Badge className="mb-2">本轮揭晓</Badge>
            <div className="text-3xl font-black text-amber-600">
              正确答案：{state.secretWord}
            </div>
            <div className="mt-2 text-xs text-muted-foreground">
              {state.secondsLeft} 秒后自动切换下一位画手...
            </div>
          </div>
        )}
      </div>

      {/* Bottom Drawing Palette Toolbar (Drawer only) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-3 py-2">
        {canDraw ? (
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <Palette className="mr-1 h-4 w-4 text-muted-foreground" />
              {PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => {
                    setColor(hex)
                    setIsEraser(false)
                  }}
                  className={`h-6 w-6 rounded-full border-2 transition-transform ${
                    !isEraser && color === hex ? 'scale-125 border-foreground' : 'border-white shadow-sm'
                  }`}
                  style={{ backgroundColor: hex }}
                  title="切换画笔颜色"
                />
              ))}
              <Button
                size="sm"
                variant={isEraser ? 'default' : 'outline'}
                className="ml-1 h-7 px-2 text-xs"
                onClick={() => setIsEraser((v) => !v)}
              >
                <Eraser className="mr-1 h-3.5 w-3.5" />
                橡皮
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              {BRUSH_SIZES.map((b) => (
                <Button
                  key={b.label}
                  size="sm"
                  variant={!isEraser && brushWidth === b.width ? 'default' : 'outline'}
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setBrushWidth(b.width)
                    setIsEraser(false)
                  }}
                >
                  {b.label}
                </Button>
              ))}
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={safeStrokes.length === 0}
                onClick={() => sendAction('undo_stroke')}
              >
                <Undo2 className="mr-1 h-3.5 w-3.5" />
                撤销
              </Button>
              <Button
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-xs"
                disabled={safeStrokes.length === 0}
                onClick={() => sendAction('clear_canvas')}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                清空
              </Button>
            </div>
          </>
        ) : (
          <div className="w-full text-center text-xs text-muted-foreground">
            {isDrawer
              ? '选题后即可在画板上自由创作'
              : iGuessed
                ? '🎉 你已经猜中本轮答案啦！耐心等待其他同学或本轮倒计时结束'
                : '👀 仔细看画板，在右侧下方输入框输入答案按回车抢答！越早猜中得分越高！'}
          </div>
        )}
      </div>
    </div>
  )

  const sidebarElement = (
    <>
      {dock.roomStrip}

      <TurnBanner
        gameName="你画我猜"
        isMyTurn={(isDrawer && (state.phase === 'choosing' || state.phase === 'drawing')) || (!isDrawer && !room.isSpectator && !iGuessed && state.phase === 'drawing')}
        isSpectator={room.isSpectator}
        finished={state.finished}
        myActionPrompt={
          isDrawer
            ? state.phase === 'choosing'
              ? '请立即在画板中央选择要画的题目！'
              : `快画出【${state.secretWord ?? ''}】，让同学们猜出来！`
            : `看图抢答：${state.wordHint}（在下方输入答案按回车）`
        }
        waitingText={
          iGuessed
            ? '你已猜中！等待其他同学作答...'
            : `等待 ${drawerName} 选题准备中...`
        }
        finishedText={room.summary}
        turnKey={`${state.turnIndex}-${state.phase}`}
      />

      {dock.rematchBar}

      {/* Compact Live Scoreboard */}
      <div className="rounded-xl border bg-card p-2.5 shadow-sm">
        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>实时积分榜</span>
          <span>共 {safeSeats.filter((s) => !s.left).length} 人在线</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {sortedSeats.map((s) => {
            const drawingNow = s.seat === state.drawerSeat && !state.finished
            const solvedNow = safeGuessedSeats.includes(s.seat)
            return (
              <div
                key={s.playerId}
                className={`flex items-center justify-between rounded-md border px-2 py-1 text-xs ${
                  s.left
                    ? 'bg-muted/20 text-muted-foreground opacity-60'
                    : drawingNow
                      ? 'border-emerald-400 bg-emerald-50 font-semibold'
                      : solvedNow
                        ? 'border-amber-300 bg-amber-50/70'
                        : 'bg-muted/30'
                }`}
              >
                <span className="flex items-center gap-1 truncate">
                  {drawingNow ? '🎨' : solvedNow ? <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" /> : null}
                  <span className="truncate">
                    {s.nickname}
                    {s.left ? '(已离场)' : ''}
                  </span>
                </span>
                <span className="font-mono font-bold">{s.score}</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Live Guessing Feed & Primary Answer Box */}
      <div className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-xl border bg-card p-2.5 shadow-sm">
        <div className="mb-1.5 text-xs font-semibold text-muted-foreground">猜词大厅</div>
        <ScrollArea className="min-h-0 flex-1 rounded-md border bg-muted/30 p-2">
          <div className="space-y-1.5 text-xs">
            {safeFeed.map((item) => (
              <div
                key={item.id}
                className={
                  item.correct
                    ? 'rounded bg-emerald-100 px-2 py-1 font-bold text-emerald-900'
                    : item.system
                      ? 'text-muted-foreground'
                      : ''
                }
              >
                {item.system || item.correct ? (
                  <span>{item.text}</span>
                ) : (
                  <span>
                    <strong className="font-semibold">{item.nickname} 猜：</strong>
                    {item.text}
                  </span>
                )}
              </div>
            ))}
            <div ref={feedEndRef} />
          </div>
        </ScrollArea>

        {!room.isSpectator && !isDrawer && state.phase === 'drawing' && !iGuessed && (
          <form onSubmit={handleGuessSubmit} className="mt-2 flex gap-1.5">
            <Input
              value={guessText}
              onChange={(e) => setGuessText(e.target.value)}
              placeholder="输入你猜的答案，按回车抢答！"
              className="h-9 border-emerald-500 font-medium focus-visible:ring-emerald-500"
              maxLength={24}
              autoFocus
            />
            <Button type="submit" size="sm" className="h-9 shrink-0 px-3 font-bold">
              <Send className="mr-1 h-3.5 w-3.5" />
              抢答
            </Button>
          </form>
        )}
      </div>
    </>
  )

  return (
    <GameArenaLayout
      board={boardElement}
      sidebar={sidebarElement}
      activeTurn={canDraw || (!isDrawer && !room.isSpectator && !iGuessed && state.phase === 'drawing')}
    />
  )
}
