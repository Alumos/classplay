import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, BellRing, Clock, Eye, Hourglass, Trophy } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { playTurnChime, playUrgentAlert, playVictoryFanfare } from '@/lib/sound'

interface TurnBannerProps {
  gameName: string
  isMyTurn: boolean
  isSpectator: boolean
  finished: boolean
  urgent?: boolean
  urgentLabel?: string
  myActionPrompt: string
  waitingText: string
  finishedText?: string
  turnKey: string | number
}

export function TurnBanner({
  gameName,
  isMyTurn,
  isSpectator,
  finished,
  urgent = false,
  urgentLabel,
  myActionPrompt,
  waitingText,
  finishedText,
  turnKey,
}: TurnBannerProps) {
  const [elapsedSec, setElapsedSec] = useState(0)
  const prevMyTurnRef = useRef<boolean>(false)
  const prevTurnKeyRef = useRef<string | number>(turnKey)
  const prevFinishedRef = useRef<boolean>(finished)

  // Reset elapsed counter on turn change
  useEffect(() => {
    setElapsedSec(0)
    if (!isMyTurn || finished) return
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isMyTurn, finished, turnKey])

  // Audio cue when it becomes the user's turn or game finishes
  useEffect(() => {
    const turnJustArrived =
      isMyTurn && !finished && (!prevMyTurnRef.current || prevTurnKeyRef.current !== turnKey)
    if (turnJustArrived) {
      if (urgent) {
        playUrgentAlert()
      } else {
        playTurnChime()
      }
    }
    if (finished && !prevFinishedRef.current) {
      playVictoryFanfare()
    }
    prevMyTurnRef.current = isMyTurn
    prevTurnKeyRef.current = turnKey
    prevFinishedRef.current = finished
  }, [isMyTurn, finished, urgent, turnKey])

  // Gentle browser tab title indicator when waiting for this user's move
  useEffect(() => {
    if (!isMyTurn || finished) return
    const baseTitle = document.title.replace(/^【[^】]+】\s*/, '')
    let toggle = true
    const flash = () => {
      document.title = toggle ? `【轮到你啦！】${gameName}` : `【请操作】${baseTitle}`
      toggle = !toggle
    }
    flash()
    const id = window.setInterval(flash, 1400)
    return () => {
      window.clearInterval(id)
      document.title = baseTitle
    }
  }, [isMyTurn, finished, gameName])

  if (finished) {
    return (
      <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-950 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Trophy className="h-4 w-4 shrink-0 text-amber-600" />
          <span>对局已结束</span>
        </div>
        <p className="mt-1 text-xs font-medium leading-relaxed text-amber-900">
          {finishedText || '本局已完成结算'}
        </p>
      </div>
    )
  }

  if (isSpectator) {
    return (
      <div className="rounded-xl border bg-secondary/70 p-3">
        <div className="flex items-center justify-between gap-2 text-sm font-semibold">
          <span className="flex items-center gap-1.5">
            <Eye className="h-4 w-4 text-muted-foreground" />
            观战视角
          </span>
          <Badge variant="outline" className="text-[11px]">
            实时同步中
          </Badge>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{waitingText}</p>
      </div>
    )
  }

  if (isMyTurn) {
    const overdue = elapsedSec >= 12
    const containerClass = urgent
      ? 'border-red-500 bg-red-50 text-red-950 cp-urgent-glow'
      : overdue
        ? 'border-amber-500 bg-amber-50 text-amber-950 cp-urgent-glow'
        : 'border-emerald-500 bg-emerald-50 text-emerald-950 cp-turn-glow'

    return (
      <div className={`rounded-xl border-2 p-3 transition-colors ${containerClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-extrabold tracking-tight">
            {urgent ? (
              <AlertTriangle className="h-4 w-4 shrink-0 animate-bounce text-red-600" />
            ) : (
              <BellRing
                className={`h-4 w-4 shrink-0 animate-bounce ${
                  overdue ? 'text-amber-600' : 'text-emerald-600'
                }`}
              />
            )}
            <span>
              {urgent
                ? urgentLabel || '危险！轮到你应战！'
                : overdue
                  ? '别发呆啦，轮到你出手！'
                  : '轮到你操作啦！'}
            </span>
          </div>
          <Badge
            variant={urgent ? 'destructive' : 'default'}
            className="gap-1 font-mono text-[11px]"
          >
            <Clock className="h-3 w-3" />
            {elapsedSec}s
          </Badge>
        </div>
        <p className="mt-1.5 text-xs font-semibold leading-snug opacity-90">{myActionPrompt}</p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border bg-muted/60 p-3">
      <div className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
        <span className="flex items-center gap-1.5">
          <Hourglass className="h-4 w-4 text-muted-foreground" />
          对手回合
        </span>
        <Badge variant="secondary" className="text-[11px]">
          请稍候
        </Badge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{waitingText}</p>
    </div>
  )
}
