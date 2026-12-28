import { useEffect, useRef, useState } from 'react'
import { Flame, Flag, Layers, RotateCcw, RotateCw } from 'lucide-react'
import { GameArenaLayout } from '@/components/multiplayer/GameArenaLayout'
import { TurnBanner } from '@/components/multiplayer/TurnBanner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { MultiplayerGameProps } from '@/games/registry'
import { playCapturePop, playStepTick } from '@/lib/sound'

interface UNOCard {
  id: number
  color: 'red' | 'yellow' | 'green' | 'blue' | 'wild'
  value: string
}

interface UNOPlayerView {
  seat: number
  cardCount: number
  isUno: boolean
  resigned: boolean
}

interface UNOState {
  players: UNOPlayerView[]
  myHand: UNOCard[]
  playableIds: number[]
  topCard: UNOCard
  activeColor: string
  deckCount: number
  turn: number
  direction: number
  pendingDraw: number
  lastAction: string
  finished: boolean
  winnerSeat: number
}

const COLOR_STYLES: Record<string, { bg: string; ring: string; label: string; dot: string }> = {
  red: { bg: 'bg-red-600 text-white border-red-700', ring: 'border-red-500 bg-red-50 text-red-900', label: '红色', dot: '#dc2626' },
  yellow: { bg: 'bg-amber-400 text-zinc-950 border-amber-500', ring: 'border-amber-500 bg-amber-50 text-amber-950', label: '黄色', dot: '#eab308' },
  green: { bg: 'bg-emerald-600 text-white border-emerald-700', ring: 'border-emerald-500 bg-emerald-50 text-emerald-950', label: '绿色', dot: '#16a34a' },
  blue: { bg: 'bg-blue-600 text-white border-blue-700', ring: 'border-blue-500 bg-blue-50 text-blue-950', label: '蓝色', dot: '#2563eb' },
  wild: { bg: 'bg-zinc-900 text-white border-zinc-700', ring: 'border-zinc-500 bg-zinc-100 text-zinc-900', label: '万能', dot: '#18181b' },
}

function cardDisplayLabel(val: string): { main: string; sub: string } {
  switch (val) {
    case 'skip':
      return { main: '⊘', sub: '跳过' }
    case 'reverse':
      return { main: '⇄', sub: '反转' }
    case 'draw2':
      return { main: '+2', sub: '罚两张' }
    case 'wild':
      return { main: '✦', sub: '变色' }
    case 'wild4':
      return { main: '+4', sub: '变色+4' }
    default:
      return { main: val, sub: '' }
  }
}

function UnoCardFace({
  card,
  size = 'md',
  playable = false,
  dimmed = false,
  onClick,
}: {
  card: UNOCard
  size?: 'md' | 'lg'
  playable?: boolean
  dimmed?: boolean
  onClick?: () => void
}) {
  const style = COLOR_STYLES[card.color] ?? COLOR_STYLES.wild
  const { main, sub } = cardDisplayLabel(card.value)
  const dims =
    size === 'lg'
      ? 'h-36 w-24 rounded-2xl p-2 text-4xl'
      : 'h-28 w-[76px] sm:h-32 sm:w-[86px] rounded-xl p-1.5 text-3xl'

  return (
    <button
      type="button"
      disabled={!onClick || !playable}
      onClick={onClick}
      className={`relative flex shrink-0 select-none flex-col items-center justify-between border-2 font-black shadow-md transition-all duration-150 ${dims} ${style.bg} ${
        playable
          ? 'cursor-pointer -translate-y-2 ring-2 ring-emerald-400 hover:-translate-y-4 hover:shadow-xl active:scale-95'
          : dimmed
            ? 'cursor-not-allowed opacity-45'
            : 'cursor-default'
      }`}
    >
      <span className="self-start text-xs font-extrabold leading-none opacity-90">{main}</span>
      <div className="flex flex-col items-center justify-center">
        <span className="leading-none drop-shadow-sm">{main}</span>
        {sub && <span className="mt-1 text-[10px] font-bold opacity-90">{sub}</span>}
      </div>
      <span className="self-end text-xs font-extrabold leading-none opacity-90">{main}</span>
    </button>
  )
}

export default function UNOGame({ room, sendAction, onResign, dock }: MultiplayerGameProps) {
  const state = room.gameState as UNOState | undefined
  const [wildCardId, setWildCardId] = useState<number | null>(null)
  const prevTopRef = useRef<number>(0)

  useEffect(() => {
    if (!state) return
    if (state.topCard.id !== prevTopRef.current) {
      if (state.topCard.value === 'draw2' || state.topCard.value === 'wild4') {
        playCapturePop()
      } else if (prevTopRef.current !== 0) {
        playStepTick()
      }
      prevTopRef.current = state.topCard.id
    }
    setWildCardId(null)
  }, [state?.topCard.id, state?.turn])

  if (!state) {
    return (
      <Card className="flex h-full items-center justify-center">
        <CardContent className="text-muted-foreground">正在发牌中...</CardContent>
      </Card>
    )
  }

  const isMyTurn = !room.isSpectator && !state.finished && room.yourSeat === state.turn
  const playableSet = new Set(state.playableIds)
  const activeStyle = COLOR_STYLES[state.activeColor] ?? COLOR_STYLES.red
  const opponents = state.players.filter((p) => p.seat !== room.yourSeat)

  const handleCardClick = (card: UNOCard) => {
    if (!isMyTurn || !playableSet.has(card.id)) return
    if (card.color === 'wild') {
      setWildCardId(card.id)
      return
    }
    sendAction('play', { cardId: card.id })
  }

  const chooseWildColor = (color: string) => {
    if (wildCardId === null) return
    sendAction('play', { cardId: wildCardId, color })
    setWildCardId(null)
  }

  const boardElement = (
    <div className="relative flex h-full w-full flex-col justify-between gap-3 rounded-xl bg-gradient-to-b from-emerald-950 via-emerald-900 to-emerald-950 p-3 text-white shadow-inner sm:p-4">
      {/* Top Row: Opponents */}
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        {opponents.map((opp) => {
          const info = room.seats[opp.seat]
          const active = state.turn === opp.seat && !state.finished
          return (
            <div
              key={opp.seat}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 transition-all ${
                active
                  ? 'border-amber-400 bg-white/15 ring-2 ring-amber-400/50'
                  : 'border-white/15 bg-black/25'
              }`}
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <span>{info?.nickname ?? `玩家 ${opp.seat + 1}`}</span>
                  {opp.isUno && (
                    <Badge variant="destructive" className="h-4 animate-pulse px-1.5 text-[10px]">
                      UNO!
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-emerald-200">
                  剩余 <strong className="font-mono text-white">{opp.cardCount}</strong> 张
                </div>
              </div>
              {/* Mini stacked card backs */}
              <div className="flex -space-x-2">
                {Array.from({ length: Math.min(5, opp.cardCount) }, (_, i) => (
                  <div
                    key={i}
                    className="h-7 w-5 rounded border border-white/60 bg-zinc-900 shadow-sm"
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Center Play Table: Draw Pile + Discard Top Card + Active Color */}
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        {state.pendingDraw > 0 && (
          <div className="flex items-center gap-2 rounded-full border-2 border-red-400 bg-red-600/95 px-4 py-1 text-sm font-extrabold shadow-lg">
            <Flame className="h-4 w-4 animate-bounce" />
            炸弹叠加中！下家需摸 +{state.pendingDraw} 张（可继续叠加同级/+4 牌）
          </div>
        )}

        <div className="flex items-center justify-center gap-8 sm:gap-12">
          {/* Clickable Draw Pile */}
          <button
            type="button"
            disabled={!isMyTurn}
            onClick={() => sendAction('draw')}
            className={`group relative flex h-36 w-24 flex-col items-center justify-center rounded-2xl border-2 border-white/70 bg-zinc-900 shadow-xl transition-transform ${
              isMyTurn
                ? state.playableIds.length === 0
                  ? 'cursor-pointer ring-4 ring-amber-400 hover:scale-105'
                  : 'cursor-pointer hover:scale-105'
                : 'cursor-default opacity-80'
            }`}
          >
            <Layers className="mb-1.5 h-7 w-7 text-amber-400" />
            <span className="text-xs font-extrabold">
              {state.pendingDraw > 0 ? `摸 ${state.pendingDraw} 张` : '摸牌'}
            </span>
            <span className="mt-1 font-mono text-[11px] text-zinc-400">余 {state.deckCount} 张</span>
          </button>

          {/* Top Discard Card + Direction & Active Color */}
          <div className="flex flex-col items-center gap-2">
            <UnoCardFace card={state.topCard} size="lg" />
            <div className="flex items-center gap-2 rounded-full border border-white/20 bg-black/35 px-3 py-1 text-xs font-semibold">
              <span
                className="inline-block h-3 w-3 rounded-full ring-2 ring-white"
                style={{ backgroundColor: activeStyle.dot }}
              />
              <span>当前颜色：{activeStyle.label}</span>
              <span className="mx-1 opacity-40">|</span>
              <span className="inline-flex items-center gap-1">
                {state.direction === 1 ? (
                  <RotateCw className="h-3.5 w-3.5 text-emerald-300" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 text-amber-300" />
                )}
                {state.direction === 1 ? '顺时针' : '逆时针'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: My Hand */}
      {!room.isSpectator ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1 text-xs text-emerald-100">
            <span className="font-semibold">
              你的手牌（共 {state.myHand.length} 张）
              {state.myHand.length === 1 && (
                <Badge variant="destructive" className="ml-2">
                  UNO!
                </Badge>
              )}
            </span>
            <span>
              {isMyTurn
                ? state.playableIds.length > 0
                  ? `亮起浮起的牌可点击打出（${state.playableIds.length} 张可用）`
                  : '暂无可出牌，请点击牌堆或右侧按钮摸牌'
                : '等待对手出牌...'}
            </span>
          </div>
          <div className="flex min-h-[132px] items-end gap-1.5 overflow-x-auto rounded-xl border border-white/15 bg-black/25 px-3 pb-2 pt-5">
            {state.myHand.map((card) => {
              const playable = isMyTurn && playableSet.has(card.id)
              return (
                <UnoCardFace
                  key={card.id}
                  card={card}
                  playable={playable}
                  dimmed={isMyTurn && !playable}
                  onClick={() => handleCardClick(card)}
                />
              )
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-white/15 bg-black/25 py-3 text-center text-xs text-emerald-100">
          观战视角 · 手牌信息保密，仅展示台面出牌动态
        </div>
      )}

      {/* Wild Card 4-Color Picker Overlay */}
      {wildCardId !== null && (
        <div className="absolute inset-0 z-20 flex items-center justify-center rounded-xl bg-black/65 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xs space-y-3 rounded-2xl border bg-background p-4 text-center text-foreground shadow-2xl">
            <div className="text-base font-extrabold">请选择万能牌变色目标</div>
            <div className="grid grid-cols-2 gap-2.5">
              {(['red', 'yellow', 'green', 'blue'] as const).map((col) => (
                <Button
                  key={col}
                  size="lg"
                  className={`h-12 font-bold ${COLOR_STYLES[col].bg}`}
                  onClick={() => chooseWildColor(col)}
                >
                  {COLOR_STYLES[col].label}
                </Button>
              ))}
            </div>
            <Button variant="ghost" size="sm" className="w-full" onClick={() => setWildCardId(null)}>
              取消选择
            </Button>
          </div>
        </div>
      )}
    </div>
  )

  const sidebarElement = (
    <>
      {dock.roomStrip}

      <TurnBanner
        gameName="UNO 欢乐纸牌"
        isMyTurn={isMyTurn}
        isSpectator={room.isSpectator}
        finished={state.finished}
        urgent={isMyTurn && state.pendingDraw > 0}
        urgentLabel={`💣 收到 +${state.pendingDraw} 炸弹！快叠加或摸牌！`}
        myActionPrompt={
          state.pendingDraw > 0
            ? state.playableIds.length > 0
              ? `快打出浮起的 +2/+4 叠加传给下家，或点下方摸 ${state.pendingDraw} 张！`
              : `手里没有可叠加的牌，请点下方按钮认罚摸 ${state.pendingDraw} 张！`
            : state.playableIds.length > 0
              ? '请点击手牌中亮起浮起的牌打出！'
              : '手牌中没有可接的牌，请点击摸一张牌！'
        }
        waitingText={`等待 ${room.seats[state.turn]?.nickname ?? '对手'} 出牌中...`}
        finishedText={room.summary}
        turnKey={`${state.turn}-${state.topCard.id}-${state.deckCount}`}
      />

      {dock.rematchBar}

      {/* Table Feed & Quick Draw Button */}
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-sm">
        <div className="rounded-lg border bg-muted/40 px-2.5 py-2 text-xs leading-relaxed">
          {state.lastAction}
        </div>

        {!room.isSpectator && !state.finished && (
          <div className="flex gap-2">
            <Button
              size="sm"
              className="flex-1 font-bold"
              variant={state.pendingDraw > 0 ? 'destructive' : state.playableIds.length === 0 ? 'default' : 'secondary'}
              disabled={!isMyTurn}
              onClick={() => sendAction('draw')}
            >
              <Layers className="mr-1.5 h-4 w-4" />
              {state.pendingDraw > 0 ? `认罚摸 ${state.pendingDraw} 张` : '摸 1 张牌过回合'}
            </Button>
            <Button size="icon" variant="outline" className="h-8 w-8 text-destructive" title="退出本局" onClick={onResign}>
              <Flag className="h-3.5 w-3.5" />
            </Button>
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
      activeTurn={isMyTurn}
      urgentTurn={isMyTurn && state.pendingDraw > 0}
    />
  )
}
