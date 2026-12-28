import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCcw,
  Send,
  Trophy,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { fetchLeaderboard, submitSoloScore } from '@/lib/api'
import type { LeaderboardEntry } from '@/lib/types'
import { formatScore } from '@/lib/utils'
import type { SoloGameProps } from '@/games/registry'

type Grid = number[][]
type Direction = 'up' | 'down' | 'left' | 'right'

const SIZE = 4

function emptyGrid(): Grid {
  return Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0))
}

function spawnTile(grid: Grid): Grid {
  const next = grid.map((row) => row.slice())
  const empties: Array<[number, number]> = []
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (next[r][c] === 0) empties.push([r, c])
    }
  }
  if (empties.length === 0) return next
  const [r, c] = empties[Math.floor(Math.random() * empties.length)]
  next[r][c] = Math.random() < 0.9 ? 2 : 4
  return next
}

function createInitialGrid(): Grid {
  return spawnTile(spawnTile(emptyGrid()))
}

function slideRowLeft(row: number[]): { row: number[]; gained: number; moved: boolean } {
  const compact = row.filter((v) => v !== 0)
  const merged: number[] = []
  let gained = 0
  for (let i = 0; i < compact.length; i++) {
    if (i + 1 < compact.length && compact[i] === compact[i + 1]) {
      const val = compact[i] * 2
      merged.push(val)
      gained += val
      i++
    } else {
      merged.push(compact[i])
    }
  }
  while (merged.length < SIZE) merged.push(0)
  const moved = merged.some((v, idx) => v !== row[idx])
  return { row: merged, gained, moved }
}

function rotateCW(grid: Grid): Grid {
  const out = emptyGrid()
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      out[c][SIZE - 1 - r] = grid[r][c]
    }
  }
  return out
}

function moveGrid(grid: Grid, dir: Direction): { grid: Grid; gained: number; moved: boolean } {
  // Normalize direction to "left" via clockwise rotations.
  const rotCount = dir === 'left' ? 0 : dir === 'down' ? 1 : dir === 'right' ? 2 : 3
  let work = grid.map((row) => row.slice())
  for (let i = 0; i < rotCount; i++) work = rotateCW(work)

  let totalGained = 0
  let anyMoved = false
  const next = work.map((row) => {
    const res = slideRowLeft(row)
    totalGained += res.gained
    if (res.moved) anyMoved = true
    return res.row
  })

  let restored = next
  for (let i = 0; i < (4 - rotCount) % 4; i++) restored = rotateCW(restored)
  return { grid: restored, gained: totalGained, moved: anyMoved }
}

function canMove(grid: Grid): boolean {
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const v = grid[r][c]
      if (v === 0) return true
      if (r + 1 < SIZE && grid[r + 1][c] === v) return true
      if (c + 1 < SIZE && grid[r][c + 1] === v) return true
    }
  }
  return false
}

function maxTileOf(grid: Grid): number {
  let max = 0
  for (const row of grid) {
    for (const v of row) {
      if (v > max) max = v
    }
  }
  return max
}

function tileClasses(value: number): string {
  switch (value) {
    case 0:
      return 'bg-muted/70 text-transparent'
    case 2:
      return 'bg-amber-50 text-zinc-800 border-amber-200'
    case 4:
      return 'bg-amber-100 text-zinc-900 border-amber-200'
    case 8:
      return 'bg-orange-200 text-orange-950 border-orange-300'
    case 16:
      return 'bg-orange-300 text-orange-950 border-orange-400'
    case 32:
      return 'bg-orange-400 text-white border-orange-500'
    case 64:
      return 'bg-red-500 text-white border-red-600'
    case 128:
      return 'bg-yellow-300 text-yellow-950 border-yellow-400'
    case 256:
      return 'bg-yellow-400 text-yellow-950 border-yellow-500'
    case 512:
      return 'bg-amber-500 text-white border-amber-600'
    case 1024:
      return 'bg-emerald-500 text-white border-emerald-600'
    case 2048:
      return 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-amber-400'
    default:
      return 'bg-zinc-900 text-amber-300 border-zinc-700'
  }
}

export default function Game2048({ game, session, onOpenLeaderboard }: SoloGameProps) {
  const [grid, setGrid] = useState<Grid>(() => createInitialGrid())
  const [score, setScore] = useState(0)
  const [bestLocal, setBestLocal] = useState(() => {
    const raw = window.localStorage.getItem('classplay_2048_best')
    return raw ? Number(raw) || 0 : 0
  })
  const [moves, setMoves] = useState(0)
  const [gameOver, setGameOver] = useState(false)
  const [reached2048, setReached2048] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const startedAtRef = useRef<number>(Date.now())
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  const refreshBoard = useCallback(async () => {
    try {
      const res = await fetchLeaderboard(game.id, 8)
      setLeaderboard(res.entries)
    } catch {
      // Ignore transient refresh failure.
    }
  }, [game.id])

  useEffect(() => {
    void refreshBoard()
  }, [refreshBoard])

  const persistScore = useCallback(
    async (finalScore: number, currentGrid: Grid, moveCount: number) => {
      if (finalScore <= 0) return
      try {
        const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
        const res = await submitSoloScore(game.id, session, finalScore, {
          maxTile: maxTileOf(currentGrid),
          moves: moveCount,
          durationSec,
        })
        setLeaderboard(res.entries.slice(0, 8))
        setSubmitted(true)
        setStatusMsg(`已上报成绩 ${finalScore} 分至班级排行榜！`)
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : '成绩上传失败')
      }
    },
    [game.id, session],
  )

  const applyMove = useCallback(
    (dir: Direction) => {
      if (gameOver) return
      const res = moveGrid(grid, dir)
      if (!res.moved) return
      const spawned = spawnTile(res.grid)
      const nextScore = score + res.gained
      const nextMoves = moves + 1
      setGrid(spawned)
      setScore(nextScore)
      setMoves(nextMoves)
      setSubmitted(false)

      if (nextScore > bestLocal) {
        setBestLocal(nextScore)
        try {
          window.localStorage.setItem('classplay_2048_best', String(nextScore))
        } catch {
          // Ignore storage error.
        }
      }
      if (!reached2048 && maxTileOf(spawned) >= 2048) {
        setReached2048(true)
        setStatusMsg('恭喜合成 2048！你可以继续冲击更高分数。')
      }
      if (!canMove(spawned)) {
        setGameOver(true)
        void persistScore(nextScore, spawned, nextMoves)
      }
    },
    [bestLocal, gameOver, grid, moves, persistScore, reached2048, score],
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const keyMap: Record<string, Direction> = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      }
      const dir = keyMap[e.code]
      if (dir) {
        e.preventDefault()
        applyMove(dir)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [applyMove])

  const resetGame = () => {
    setGrid(createInitialGrid())
    setScore(0)
    setMoves(0)
    setGameOver(false)
    setReached2048(false)
    setSubmitted(false)
    setStatusMsg('')
    startedAtRef.current = Date.now()
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touchStartRef.current = { x: t.clientX, y: t.clientY }
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current
    if (!start) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    touchStartRef.current = null
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return
    if (Math.abs(dx) > Math.abs(dy)) {
      applyMove(dx > 0 ? 'right' : 'left')
    } else {
      applyMove(dy > 0 ? 'down' : 'up')
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <Card className="lg:col-span-7">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>2048 数字合成</CardTitle>
              <CardDescription>支持方向键 / WASD 或下方按钮操控，结束后自动记入榜单</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <div className="rounded-md border bg-secondary px-3 py-1.5 text-center">
                <div className="text-[11px] text-muted-foreground">当前分数</div>
                <div className="font-mono text-lg font-bold leading-tight">{score}</div>
              </div>
              <div className="rounded-md border bg-secondary px-3 py-1.5 text-center">
                <div className="text-[11px] text-muted-foreground">个人最佳</div>
                <div className="font-mono text-lg font-bold leading-tight">{bestLocal}</div>
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {statusMsg && (
            <Alert>
              <AlertTitle>{gameOver ? '本局结束' : '进度提示'}</AlertTitle>
              <AlertDescription>{statusMsg}</AlertDescription>
            </Alert>
          )}

          {/* 4x4 Grid */}
          <div
            className="mx-auto aspect-square w-full max-w-[400px] select-none rounded-xl border bg-muted p-3"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div className="grid h-full w-full grid-cols-4 grid-rows-4 gap-2.5">
              {grid.map((row, rIdx) =>
                row.map((val, cIdx) => (
                  <div
                    key={`${rIdx}-${cIdx}`}
                    className={`flex items-center justify-center rounded-lg border font-mono font-bold transition-colors ${tileClasses(val)} ${
                      val >= 1024 ? 'text-xl sm:text-2xl' : val >= 128 ? 'text-2xl' : 'text-3xl'
                    }`}
                  >
                    {val === 0 ? '' : val}
                  </div>
                )),
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline">步数：{moves}</Badge>
              <Badge variant="outline">最大块：{maxTileOf(grid)}</Badge>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={score <= 0 || submitted}
                onClick={() => void persistScore(score, grid, moves)}
              >
                <Send className="mr-1.5 h-3.5 w-3.5" />
                {submitted ? '已提交' : '提交当前分'}
              </Button>
              <Button size="sm" onClick={resetGame}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                重新开始
              </Button>
            </div>
          </div>

          <Separator />

          {/* Touch / Mouse fallback D-Pad */}
          <div className="flex flex-col items-center gap-1.5 sm:hidden">
            <Button size="icon" variant="outline" onClick={() => applyMove('up')}>
              <ArrowUp className="h-4 w-4" />
            </Button>
            <div className="flex gap-2">
              <Button size="icon" variant="outline" onClick={() => applyMove('left')}>
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="outline" onClick={() => applyMove('down')}>
                <ArrowDown className="h-4 w-4" />
              </Button>
              <Button size="icon" variant="outline" onClick={() => applyMove('right')}>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Side Leaderboard Card */}
      <Card className="lg:col-span-5">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="h-4 w-4 text-amber-500" />
              2048 班级前 8 强
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={onOpenLeaderboard}>
              完整榜单
            </Button>
          </div>
          <CardDescription>实时同步当前机房数据目录中的最高纪录</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {leaderboard.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              还没有人上榜，拿下第一名吧！
            </p>
          ) : (
            leaderboard.map((entry) => (
              <div
                key={entry.playerId}
                className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${
                  entry.playerId === session.id ? 'bg-secondary/80 font-medium' : ''
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Badge variant={entry.rank === 1 ? 'default' : 'secondary'} className="w-6 justify-center px-0">
                    {entry.rank}
                  </Badge>
                  <span>{entry.nickname}</span>
                  {entry.seat && (
                    <span className="text-xs text-muted-foreground">({entry.seat})</span>
                  )}
                </div>
                <span className="font-mono font-semibold">
                  {formatScore(entry.score, game.scoreUnit)}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
