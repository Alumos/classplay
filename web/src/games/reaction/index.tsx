import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Flame, RotateCcw, Trophy, Zap } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { fetchLeaderboard, submitSoloScore } from '@/lib/api'
import { playCapturePop, playStepTick, playUrgentAlert, playVictoryFanfare } from '@/lib/sound'
import type { LeaderboardEntry } from '@/lib/types'
import { formatScore } from '@/lib/utils'
import type { SoloGameProps } from '@/games/registry'

type Phase = 'idle' | 'waiting' | 'go' | 'early' | 'round_done' | 'finished'

const TOTAL_ROUNDS = 5

function getRankTitle(avgMs: number): string {
  if (avgMs < 180) return '⚡ 电竞职业级神经反射'
  if (avgMs < 220) return '🔥 机房闪电侠'
  if (avgMs < 260) return '🎯 敏捷高手'
  if (avgMs < 320) return '👍 稳健选手'
  return '🌱 热身渐入佳境'
}

export default function ReactionGame({ game, session, onOpenLeaderboard }: SoloGameProps) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [rounds, setRounds] = useState<number[]>([])
  const [lastMs, setLastMs] = useState<number | null>(null)
  const [statusMsg, setStatusMsg] = useState('')
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])

  const timerRef = useRef<number | null>(null)
  const goTimeRef = useRef<number>(0)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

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
    return clearTimer
  }, [refreshBoard])

  const startRound = useCallback(() => {
    clearTimer()
    setStatusMsg('')
    setPhase('waiting')
    playStepTick()
    const delayMs = 1500 + Math.floor(Math.random() * 2800)
    timerRef.current = window.setTimeout(() => {
      goTimeRef.current = performance.now()
      setPhase('go')
    }, delayMs)
  }, [])

  const restartAll = useCallback(() => {
    clearTimer()
    setRounds([])
    setLastMs(null)
    setStatusMsg('')
    setPhase('idle')
  }, [])

  const handlePadPress = useCallback(async () => {
    if (phase === 'idle' || phase === 'early' || phase === 'round_done') {
      startRound()
      return
    }
    if (phase === 'waiting') {
      clearTimer()
      playUrgentAlert()
      setPhase('early')
      return
    }
    if (phase === 'go') {
      const elapsed = Math.max(80, Math.round(performance.now() - goTimeRef.current))
      const nextRounds = [...rounds, elapsed]
      setLastMs(elapsed)
      setRounds(nextRounds)

      if (nextRounds.length >= TOTAL_ROUNDS) {
        playVictoryFanfare()
        setPhase('finished')
        const avg = Math.round(nextRounds.reduce((a, b) => a + b, 0) / nextRounds.length)
        try {
          const res = await submitSoloScore(game.id, session, avg, {
            rounds: nextRounds,
          })
          setLeaderboard(res.entries.slice(0, 10))
          setStatusMsg(`5 轮平均 ${res.savedScore} ms 已记入班级榜！`)
        } catch (err) {
          setStatusMsg(err instanceof Error ? err.message : '成绩提交失败')
        }
      } else {
        playCapturePop()
        setPhase('round_done')
      }
    }
  }, [game.id, phase, rounds, session, startRound])

  // Spacebar support for ultra-low-latency keyboard reaction testing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      e.preventDefault()
      if (phase === 'finished') {
        restartAll()
      } else {
        void handlePadPress()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handlePadPress, phase, restartAll])

  const avgMs =
    rounds.length > 0 ? Math.round(rounds.reduce((a, b) => a + b, 0) / rounds.length) : null
  const bestMs = rounds.length > 0 ? Math.min(...rounds) : null

  const padStyle: Record<Phase, string> = {
    idle: 'bg-zinc-900 hover:bg-zinc-800 text-white border-zinc-700',
    waiting: 'bg-red-600 text-white border-red-700',
    go: 'bg-emerald-500 text-white border-emerald-600 cp-turn-glow',
    early: 'bg-amber-500 text-white border-amber-600',
    round_done: 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-700',
    finished: 'bg-secondary text-secondary-foreground border-border',
  }

  const boardElement = (
    <div className="flex h-full w-full flex-col gap-3">
      {/* Giant Full-Height Reaction Arena */}
      <button
        type="button"
        disabled={phase === 'finished'}
        onMouseDown={() => {
          if (phase !== 'finished') void handlePadPress()
        }}
        className={`flex min-h-[280px] flex-1 select-none flex-col items-center justify-center rounded-2xl border-2 p-8 text-center shadow-inner transition-colors focus:outline-none ${padStyle[phase]}`}
      >
        {phase === 'idle' && (
          <>
            <Zap className="mb-4 h-14 w-14 text-amber-400" />
            <div className="text-3xl font-extrabold tracking-tight sm:text-4xl">
              点击屏幕或按空格开始测试
            </div>
            <div className="mt-3 text-sm opacity-80">
              屏幕变红后请全神贯注，变绿瞬间立刻点击或敲击空格键！共测 5 轮。
            </div>
          </>
        )}
        {phase === 'waiting' && (
          <>
            <Flame className="mb-4 h-14 w-14 animate-pulse" />
            <div className="text-4xl font-black tracking-wide sm:text-5xl">稳住... 等待变绿！</div>
            <div className="mt-3 text-base opacity-90">千万别提前点，抢跑会作废本轮</div>
          </>
        )}
        {phase === 'go' && (
          <>
            <Zap className="mb-3 h-16 w-16 animate-bounce" />
            <div className="text-5xl font-black tracking-wider sm:text-6xl">就是现在！点！</div>
          </>
        )}
        {phase === 'early' && (
          <>
            <AlertTriangle className="mb-3 h-14 w-14" />
            <div className="text-3xl font-extrabold sm:text-4xl">抢跑啦！太心急了</div>
            <div className="mt-2 text-base opacity-95">点击任意位置或按空格重试本轮</div>
          </>
        )}
        {phase === 'round_done' && (
          <>
            <CheckCircle2 className="mb-2 h-12 w-12 text-emerald-300" />
            <div className="font-mono text-6xl font-black">{lastMs} ms</div>
            <div className="mt-3 text-base opacity-90">
              第 {rounds.length} / {TOTAL_ROUNDS} 轮完成 · 点击或按空格进入下一轮
            </div>
          </>
        )}
        {phase === 'finished' && avgMs !== null && (
          <>
            <Badge className="mb-3 px-3 py-1 text-sm">{getRankTitle(avgMs)}</Badge>
            <div className="font-mono text-6xl font-black text-foreground">{avgMs} ms</div>
            <div className="mt-3 text-base text-muted-foreground">
              5 轮平均反应时间 · 单次最快 <strong className="text-foreground">{bestMs} ms</strong>
            </div>
            <Button size="lg" className="mt-6" onClick={restartAll}>
              <RotateCcw className="mr-2 h-4 w-4" />
              再测 5 轮（空格键）
            </Button>
          </>
        )}
      </button>

      {/* 5-Round Strip at Bottom of Stage */}
      <div className="grid shrink-0 grid-cols-5 gap-2">
        {Array.from({ length: TOTAL_ROUNDS }, (_, idx) => {
          const val = rounds[idx]
          const active = idx === rounds.length && phase !== 'finished'
          return (
            <div
              key={idx}
              className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                val !== undefined
                  ? 'border-emerald-300 bg-emerald-50/70'
                  : active
                    ? 'border-foreground bg-secondary font-semibold'
                    : 'bg-muted/40'
              }`}
            >
              <div className="text-[11px] text-muted-foreground">第 {idx + 1} 轮</div>
              <div className="mt-0.5 font-mono text-base font-bold">
                {val !== undefined ? `${val} ms` : active ? '进行中' : '--'}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )

  const sidebarElement = (
    <>
      {/* Progress & Personal Metrics */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span>测试进度</span>
          <Badge variant="outline">
            {rounds.length} / {TOTAL_ROUNDS} 轮
          </Badge>
        </div>
        <Progress value={(rounds.length / TOTAL_ROUNDS) * 100} />

        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="rounded-lg border bg-secondary/70 p-2.5 text-center">
            <div className="text-[11px] text-muted-foreground">当前平均</div>
            <div className="font-mono text-xl font-extrabold">
              {avgMs !== null ? `${avgMs} ms` : '--'}
            </div>
          </div>
          <div className="rounded-lg border bg-secondary/70 p-2.5 text-center">
            <div className="text-[11px] text-muted-foreground">单次最快</div>
            <div className="font-mono text-xl font-extrabold text-emerald-600">
              {bestMs !== null ? `${bestMs} ms` : '--'}
            </div>
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900">
            {statusMsg}
          </div>
        )}

        <Button variant="outline" className="w-full" onClick={restartAll}>
          <RotateCcw className="mr-1.5 h-4 w-4" />
          重新测 5 轮
        </Button>
      </div>

      {/* Live Speed Leaderboard */}
      <div className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-xl border bg-card p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <Trophy className="h-4 w-4 text-amber-500" />
            全班最快反应榜
          </span>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onOpenLeaderboard}>
            完整榜单
          </Button>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-1.5 pr-2">
            {leaderboard.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                暂无测试纪录，测出你的最快手速吧！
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

  return (
    <GameArenaLayout
      board={boardElement}
      sidebar={sidebarElement}
      activeTurn={phase === 'go'}
    />
  )
}
