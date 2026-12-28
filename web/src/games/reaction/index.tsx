import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw, Trophy, Zap } from 'lucide-react'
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
import { Progress } from '@/components/ui/progress'
import { fetchLeaderboard, submitSoloScore } from '@/lib/api'
import type { LeaderboardEntry } from '@/lib/types'
import { formatScore } from '@/lib/utils'
import type { SoloGameProps } from '@/games/registry'

type Phase = 'idle' | 'waiting' | 'go' | 'early' | 'round_done' | 'finished'

const TOTAL_ROUNDS = 5

function getRankTitle(avgMs: number): string {
  if (avgMs < 180) return '电竞职业级神经反射'
  if (avgMs < 220) return '机房闪电侠'
  if (avgMs < 260) return '敏捷高手'
  if (avgMs < 320) return '稳健选手'
  return '慢慢热身中'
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
      const res = await fetchLeaderboard(game.id, 8)
      setLeaderboard(res.entries)
    } catch {
      // Ignore refresh error.
    }
  }, [game.id])

  useEffect(() => {
    void refreshBoard()
    return clearTimer
  }, [refreshBoard])

  const startRound = () => {
    clearTimer()
    setStatusMsg('')
    setPhase('waiting')
    const delayMs = 1500 + Math.floor(Math.random() * 2800)
    timerRef.current = window.setTimeout(() => {
      goTimeRef.current = performance.now()
      setPhase('go')
    }, delayMs)
  }

  const restartAll = () => {
    clearTimer()
    setRounds([])
    setLastMs(null)
    setStatusMsg('')
    setPhase('idle')
  }

  const handlePadPress = async () => {
    if (phase === 'idle' || phase === 'early' || phase === 'round_done') {
      startRound()
      return
    }
    if (phase === 'waiting') {
      clearTimer()
      setPhase('early')
      return
    }
    if (phase === 'go') {
      const elapsed = Math.max(80, Math.round(performance.now() - goTimeRef.current))
      const nextRounds = [...rounds, elapsed]
      setLastMs(elapsed)
      setRounds(nextRounds)

      if (nextRounds.length >= TOTAL_ROUNDS) {
        setPhase('finished')
        const avg = Math.round(nextRounds.reduce((a, b) => a + b, 0) / nextRounds.length)
        try {
          const res = await submitSoloScore(game.id, session, avg, {
            rounds: nextRounds,
          })
          setLeaderboard(res.entries.slice(0, 8))
          setStatusMsg(`5 轮平均 ${res.savedScore} ms 已记入班级排行榜！`)
        } catch (err) {
          setStatusMsg(err instanceof Error ? err.message : '成绩提交失败')
        }
      } else {
        setPhase('round_done')
      }
    }
  }

  const avgMs =
    rounds.length > 0 ? Math.round(rounds.reduce((a, b) => a + b, 0) / rounds.length) : null
  const bestMs = rounds.length > 0 ? Math.min(...rounds) : null

  const padStyle: Record<Phase, string> = {
    idle: 'bg-secondary hover:bg-secondary/80 text-secondary-foreground border-border',
    waiting: 'bg-red-600 text-white border-red-700',
    go: 'bg-emerald-500 text-white border-emerald-600',
    early: 'bg-amber-500 text-white border-amber-600',
    round_done: 'bg-zinc-900 text-white border-zinc-800',
    finished: 'bg-secondary text-secondary-foreground border-border',
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <Card className="lg:col-span-7">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Zap className="h-5 w-5" />
                反应力极速测试
              </CardTitle>
              <CardDescription>连续完成 5 轮有效点击，按平均反应毫秒数排名（越低越强）</CardDescription>
            </div>
            <Badge variant="outline">
              进度 {rounds.length} / {TOTAL_ROUNDS}
            </Badge>
          </div>
          <Progress value={(rounds.length / TOTAL_ROUNDS) * 100} className="mt-2" />
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Interactive Reaction Pad */}
          <button
            type="button"
            disabled={phase === 'finished'}
            onMouseDown={() => {
              if (phase !== 'finished') void handlePadPress()
            }}
            className={`flex h-64 w-full select-none flex-col items-center justify-center rounded-xl border-2 p-6 text-center transition-colors focus:outline-none ${padStyle[phase]}`}
          >
            {phase === 'idle' && (
              <>
                <Zap className="mb-3 h-10 w-10" />
                <div className="text-2xl font-bold">点击此区域开始第 1 轮</div>
                <div className="mt-1 text-sm opacity-80">变红后请保持专注，屏幕变绿瞬间立刻点击！</div>
              </>
            )}
            {phase === 'waiting' && (
              <>
                <div className="text-3xl font-bold tracking-wide">稳住... 等待变绿</div>
                <div className="mt-2 text-sm opacity-90">提前点击会判定为抢跑</div>
              </>
            )}
            {phase === 'go' && (
              <>
                <div className="text-4xl font-extrabold tracking-wider">就是现在！点！</div>
              </>
            )}
            {phase === 'early' && (
              <>
                <div className="text-2xl font-bold">抢跑啦！太心急了</div>
                <div className="mt-2 text-sm opacity-95">点击任意位置重试本轮</div>
              </>
            )}
            {phase === 'round_done' && (
              <>
                <div className="font-mono text-4xl font-bold">{lastMs} ms</div>
                <div className="mt-2 text-sm opacity-85">
                  第 {rounds.length} 轮完成，点击继续第 {rounds.length + 1} 轮
                </div>
              </>
            )}
            {phase === 'finished' && avgMs !== null && (
              <>
                <Badge className="mb-2">{getRankTitle(avgMs)}</Badge>
                <div className="font-mono text-4xl font-extrabold">{avgMs} ms</div>
                <div className="mt-2 text-sm text-muted-foreground">
                  5 轮平均成绩 · 单次最快 {bestMs} ms
                </div>
              </>
            )}
          </button>

          {/* Per-round breakdown */}
          <div className="grid grid-cols-5 gap-2">
            {Array.from({ length: TOTAL_ROUNDS }, (_, idx) => {
              const val = rounds[idx]
              return (
                <div key={idx} className="rounded-md border bg-muted/40 p-2 text-center">
                  <div className="text-[11px] text-muted-foreground">第 {idx + 1} 轮</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold">
                    {val !== undefined ? `${val} ms` : '--'}
                  </div>
                </div>
              )
            })}
          </div>

          {statusMsg && (
            <Alert>
              <AlertTitle>测试完成</AlertTitle>
              <AlertDescription>{statusMsg}</AlertDescription>
            </Alert>
          )}

          <div className="flex justify-end">
            <Button variant="outline" onClick={restartAll}>
              <RotateCcw className="mr-1.5 h-4 w-4" />
              重新测 5 轮
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Side Leaderboard */}
      <Card className="lg:col-span-5">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-base">
              <Trophy className="h-4 w-4 text-amber-500" />
              反应速度前 8 强
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={onOpenLeaderboard}>
              完整榜单
            </Button>
          </div>
          <CardDescription>毫秒数越低排名越高</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {leaderboard.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              暂无测试纪录，测出你的最快手速吧！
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
