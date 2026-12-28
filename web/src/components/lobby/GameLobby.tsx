import React, { useMemo, useState } from 'react'
import {
  Gamepad2,
  KeyRound,
  Play,
  Search,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Zap,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getGameVisual } from '@/games/registry'
import type { GameMeta, LobbySnapshot } from '@/lib/types'

interface GameLobbyProps {
  games: GameMeta[]
  lobby: LobbySnapshot
  queuedGameId: string | null
  onOpenGame: (game: GameMeta) => void
  onQuickMatch: (game: GameMeta) => void
  onJoinCode: (code: string, spectate: boolean) => void
  onOpenLeaderboard: (game: GameMeta) => void
}

export function GameLobby({
  games,
  lobby,
  queuedGameId,
  onOpenGame,
  onQuickMatch,
  onJoinCode,
  onOpenLeaderboard,
}: GameLobbyProps) {
  const [filterKind, setFilterKind] = useState<'all' | 'multiplayer' | 'solo'>('all')
  const [query, setQuery] = useState('')
  const [roomCodeInput, setRoomCodeInput] = useState('')

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase()
    return games.filter((g) => {
      if (filterKind !== 'all' && g.kind !== filterKind) return false
      if (!q) return true
      return (
        g.name.toLowerCase().includes(q) ||
        g.subtitle.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [games, filterKind, query])

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const code = roomCodeInput.trim()
    if (!code) return
    onJoinCode(code, false)
  }

  return (
    <div className="space-y-5">
      {/* Compact Top Bar: Overview + 4-Digit Quick Join */}
      <div className="grid gap-4 md:grid-cols-12">
        <Card className="md:col-span-8">
          <CardHeader className="pb-2.5 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Gamepad2 className="h-5 w-5" />
                  选择活动项目
                </CardTitle>
                <CardDescription className="mt-0.5">
                  单人冲榜挑战纪录，或进入多人棋类一键匹配队友、口令约战同桌。
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="gap-1.5 px-2.5 py-1">
                  <Users className="h-3.5 w-3.5" />
                  在线 {lobby.onlineCount} 人
                </Badge>
                <Badge variant="outline" className="gap-1.5 px-2.5 py-1">
                  <Sparkles className="h-3.5 w-3.5" />
                  {games.length} 款游戏开放
                </Badge>
              </div>
            </div>
          </CardHeader>
        </Card>

        <Card className="md:col-span-4">
          <CardHeader className="pb-2 pt-3.5">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <KeyRound className="h-4 w-4" />
              4 位口令直达同桌房间
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3.5 pt-0">
            <form onSubmit={handleJoinSubmit} className="flex gap-2">
              <Input
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="输入 4 位口令，如 4829"
                className="h-9 font-mono tracking-widest"
                maxLength={4}
              />
              <Button type="submit" size="sm" className="h-9 px-4" disabled={roomCodeInput.trim().length < 4}>
                加入
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={filterKind}
          onValueChange={(v) => setFilterKind(v as 'all' | 'multiplayer' | 'solo')}
        >
          <TabsList>
            <TabsTrigger value="all">全部游戏 ({games.length})</TabsTrigger>
            <TabsTrigger value="multiplayer">
              多人联机 ({games.filter((g) => g.kind === 'multiplayer').length})
            </TabsTrigger>
            <TabsTrigger value="solo">
              单人冲榜 ({games.filter((g) => g.kind === 'solo').length})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索游戏名称或标签..."
            className="h-9 pl-8"
          />
        </div>
      </div>

      {/* Game Cards Grid */}
      {filteredGames.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            没有匹配的小游戏，试试清空搜索条件。
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGames.map((game) => {
            const visual = getGameVisual(game.id)
            const Icon = visual.icon
            const queueCount = lobby.queueCounts[game.id] ?? 0
            const isQueuedHere = queuedGameId === game.id

            return (
              <Card
                key={game.id}
                className="group flex flex-col transition-all hover:border-foreground/30 hover:shadow-md"
              >
                <CardHeader className="pb-2.5 pt-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl border bg-secondary text-secondary-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base">{game.name}</CardTitle>
                        <CardDescription className="text-xs">{game.subtitle}</CardDescription>
                      </div>
                    </div>
                    <Badge variant={game.kind === 'multiplayer' ? 'default' : 'secondary'}>
                      {game.kind === 'multiplayer'
                        ? game.minPlayers === game.maxPlayers
                          ? `${game.maxPlayers}人联机`
                          : `${game.minPlayers}~${game.maxPlayers}人`
                        : '单人'}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="flex-1 space-y-2.5 pb-3.5">
                  <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                    {game.description}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {game.tags.map((tag) => (
                      <Badge key={tag} variant="outline" className="text-xs font-normal">
                        {tag}
                      </Badge>
                    ))}
                    {queueCount > 0 && (
                      <Badge variant="secondary" className="text-xs">
                        {queueCount} 人正在匹配
                      </Badge>
                    )}
                  </div>
                </CardContent>

                <Separator />

                <CardFooter className="flex gap-2 py-3">
                  {game.kind === 'solo' ? (
                    <Button className="flex-1" onClick={() => onOpenGame(game)}>
                      <Play className="mr-1.5 h-4 w-4" />
                      立即开始
                    </Button>
                  ) : (
                    <>
                      <Button className="flex-1" onClick={() => onOpenGame(game)}>
                        <Swords className="mr-1.5 h-4 w-4" />
                        进入大厅
                      </Button>
                      <Button
                        variant={isQueuedHere ? 'destructive' : 'secondary'}
                        onClick={() => onQuickMatch(game)}
                      >
                        <Zap className="mr-1 h-4 w-4" />
                        {isQueuedHere ? '匹配中...' : '快速匹配'}
                      </Button>
                    </>
                  )}
                  <Button
                    variant="outline"
                    size="icon"
                    title="查看排行榜"
                    onClick={() => onOpenLeaderboard(game)}
                  >
                    <Trophy className="h-4 w-4 text-amber-500" />
                  </Button>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
