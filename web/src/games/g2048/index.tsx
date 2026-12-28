import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
} from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { fetchLeaderboard, submitSoloScore } from '@/lib/api'
import { playCapturePop, playStepTick, playVictoryFanfare } from '@/lib/sound'
import type { LeaderboardEntry } from '@/lib/types'
import { formatScore } from '@/lib/utils'
import type { SoloGameProps } from '@/games/registry'

type Grid = number[][]
type Direction = 'up' | 'down' | 'left' | 'right'

const SIZE = 4

function emptyGrid(): Grid {
  return Array.from({ length: SIZE }, () => Array<number>(SIZE).fill(0))
}

function spawnTile(grid: Grid): { grid: Grid; spawned: [number, number] | null } {
  const next = grid.map((row) => row.slice())
  const empties: Array<[number, number]> = []
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (next[r][c] === 0) empties.push([r, c])
    }
  }
  if (empties.length === 0) return { grid: next, spawned: null }
  const pick = empties[Math.floor(Math.random() * empties.length)]
  next[pick[0]][pick[1]] = Math.random() < 0.9 ? 2 : 4
  return { grid: next, spawned: pick }
}

function createInitialGrid(): Grid {
  const first = spawnTile(emptyGrid()).grid
  return spawnTile(first).grid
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
      return 'bg-zinc-200/75 text-transparent border-transparent'
    case 2:
      return 'bg-amber-50 text-zinc-800 border-amber-200 shadow-sm'
    case 4:
      return 'bg-amber-100 text-zinc-900 border-amber-300 shadow-sm'
    case 8:
      return 'bg-orange-300 text-orange-950 border-orange-400 shadow-sm'
    case 16:
      return 'bg-orange-400 text-white border-orange-500 shadow-sm'
    case 32:
      return 'bg-orange-500 text-white border-orange-600 shadow'
    case 64:
      return 'bg-red-500 text-white border-red-600 shadow'
    case 128:
      return 'bg-yellow-300 text-yellow-950 border-yellow-400 shadow'
    case 256:
      return 'bg-yellow-400 text-yellow-950 border-yellow-500 shadow'
    case 512:
      return 'bg-amber-500 text-white border-amber-600 shadow-md'
    case 1024:
      return 'bg-emerald-500 text-white border-emerald-600 shadow-md'
    case 2048:
      return 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-amber-400 shadow-lg'
    default:
      return 'bg-zinc-900 text-amber-300 border-zinc-700 shadow-lg'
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
  const [popKey, setPopKey] = useState<string | null>(null)
  const [scoreDelta, setScoreDelta] = useState<{ id: number; val: number } | null>(null)
  const [gameOver, setGameOver] = useState(false)
  const [reached2048, setReached2048] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const startedAtRef = useRef<number>(Date.now())
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)

  const refreshBoard = useCallback(async () => {
    try {
      const res = await fetchLeaderboard(game.id, 10)
      setLeaderboard(res.entries)
    } catch {
      // Ignore refresh error.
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
        setLeaderboard(res.entries.slice(0, 10))
        setSubmitted(true)
        setStatusMsg(`已提交 ${finalScore} 分至班级榜！`)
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
      const { grid: spawned, spawned: spawnedPos } = spawnTile(res.grid)
      const nextScore = score + res.gained
      const nextMoves = moves + 1

      if (res.gained >= 64) {
        playCapturePop()
      } else {
        playStepTick()
      }

      if (res.gained > 0) {
        setScoreDelta({ id: Date.now() + nextMoves, val: res.gained })
      }
      setPopKey(spawnedPos ? `${spawnedPos[0]}-${spawnedPos[1]}-${nextMoves}` : null)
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
        playVictoryFanfare()
        setStatusMsg('🎉 恭喜合成 2048！可以继续冲刺更高纪录！')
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
    setPopKey(null)
    setScoreDelta(null)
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

  const boardElement = (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-2">
      {scoreDelta && (
        <div
          key={scoreDelta.id}
          className="cp-float-fade pointer-events-none absolute top-3 z-20 rounded-full bg-amber-500 px-3 py-1 font-mono text-sm font-extrabold text-white shadow-md"
        >
          +{scoreDelta.val} 分
        </div>
      )}

      <div
        className="relative aspect-square h-full max-h-[calc(100vh-118px)] w-auto max-w-full select-none rounded-2xl border-2 border-zinc-300 bg-zinc-300/80 p-3 shadow-inner"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div className="grid h-full w-full grid-cols-4 grid-rows-4 gap-3">
          {grid.map((row, rIdx) =>
            row.map((val, cIdx) => {
              const isPop = popKey === `${rIdx}-${cIdx}-${moves}`
              return (
                <div
                  key={`${rIdx}-${cIdx}`}
                  className={`flex items-center justify-center rounded-xl border font-mono font-extrabold transition-colors duration-100 ${tileClasses(val)} ${
                    isPop ? 'cp-tile-pop' : ''
                  } ${
                    val >= 1024
                      ? 'text-2xl sm:text-3xl'
                      : val >= 128
                        ? 'text-3xl sm:text-4xl'
                        : 'text-4xl sm:text-5xl'
                  }`}
                >
                  {val === 0 ? '' : val}
                </div>
              )
            }),
          )}
        </div>

        {gameOver && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-2xl bg-background/85 p-6 text-center backdrop-blur-sm">
            <div className="text-2xl font-extrabold">游戏结束！</div>
            <div className="font-mono text-4xl font-black text-amber-600">{score} 分</div>
            <div className="text-xs text-muted-foreground">
              最大数字 {maxTileOf(grid)} · 共走 {moves} 步
            </div>
            <Button size="lg" onClick={resetGame}>
              <RotateCcw className="mr-2 h-4 w-4" />
              再来一局
            </Button>
          </div>
        )}
      </div>

      <div className="text-xs text-muted-foreground">
        快捷键：方向键 ↑ ↓ ← → 或 W A S D 移动合成，目标 2048！
      </div>
    </div>
  )

  const sidebarElement = (
    <>
      {/* Metric Dashboard */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border bg-secondary/70 p-2.5 text-center">
            <div className="text-[11px] text-muted-foreground">当前分数</div>
            <div className="font-mono text-2xl font-extrabold leading-tight">{score}</div>
          </div>
          <div className="rounded-lg border bg-secondary/70 p-2.5 text-center">
            <div className="text-[11px] text-muted-foreground">个人最佳</div>
            <div className="font-mono text-2xl font-extrabold leading-tight text-amber-600">
              {bestLocal}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs">
          <Badge variant="outline">最大块：{maxTileOf(grid)}</Badge>
          <Badge variant="outline">步数：{moves}</Badge>
        </div>

        {statusMsg && (
          <div className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>{statusMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={score <= 0 || submitted}
            onClick={() => void persistScore(score, grid, moves)}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {submitted ? '已上榜' : '提交当前分'}
          </Button>
          <Button size="sm" onClick={resetGame}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            重新开始
          </Button>
        </div>
      </div>

      {/* Compact Mouse / Touch D-Pad */}
      <div className="flex items-center justify-center gap-2 rounded-xl border bg-card px-3 py-2 shadow-sm">
        <span className="mr-2 text-xs text-muted-foreground">方向操控</span>
        <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => applyMove('left')}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex flex-col gap-1">
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => applyMove('up')}>
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => applyMove('down')}>
            <ArrowDown className="h-4 w-4" />
          </Button>
        </div>
        <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => applyMove('right')}>
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Scrollable Class Top Leaderboard */}
      <div className="flex min-h-[150px] flex-1 flex-col overflow-hidden rounded-xl border bg-card p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <Trophy className="h-4 w-4 text-amber-500" />
            2048 班级榜
          </span>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onOpenLeaderboard}>
            完整榜单
          </Button>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-1.5 pr-2">
            {leaderboard.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                暂无上榜记录，抢下第一名吧！
              </p>
            ) : (
              leaderboard.map((entry) => (
                <div
                  key={entry.playerId}
                  className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs ${
                    entry.playerId === session.id ? 'bg-secondary font-semibold' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <Badge
                      variant={entry.rank === 1 ? 'default' : 'secondary'}
                      className="h-5 w-5 justify-center px-0 text-[10px]"
                    >
                      {entry.rank}
                    </Badge>
                    <span className="truncate">{entry.nickname}</span>
                  </div>
                  <span className="font-mono font-bold">
                    {formatScore(entry.score, game.scoreUnit)}
                  </span>
                </div>
              ))
            )}
          </div>
        </ScrollArea>
      </div>
    </>
  )

  return <GameArenaLayout board={boardElement} sidebar={sidebarElement} />
}
