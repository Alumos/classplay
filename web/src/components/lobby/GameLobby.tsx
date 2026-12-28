import React, { useMemo, useState } from 'react'
import {
  Eye,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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

  const roomCountByGame = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const r of lobby.rooms) {
      counts[r.gameId] = (counts[r.gameId] ?? 0) + 1
    }
    return counts
  }, [lobby.rooms])

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const code = roomCodeInput.trim()
    if (!code) return
    onJoinCode(code, false)
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar: Overview + Quick Code Join */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Gamepad2 className="h-5 w-5" />
              游戏大厅菜单
            </CardTitle>
            <CardDescription>
              选择单人挑战刷新班级纪录，或进入多人棋类一键匹配队友、输入 4 位口令与同桌开黑。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 pt-0">
            <Badge variant="secondary" className="gap-1.5 px-3 py-1">
              <Users className="h-3.5 w-3.5" />
              当前在线 {lobby.onlineCount} 人
            </Badge>
            <Badge variant="secondary" className="gap-1.5 px-3 py-1">
              <Swords className="h-3.5 w-3.5" />
              活跃房间 {lobby.rooms.length} 个
            </Badge>
            <Badge variant="outline" className="gap-1.5 px-3 py-1">
              <Sparkles className="h-3.5 w-3.5" />
              已接入 {games.length} 款小游戏
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4" />
              口令直达同桌房间
            </CardTitle>
            <CardDescription>输入同学报出的 4 位数字口令直接加入</CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <form onSubmit={handleJoinSubmit} className="flex gap-2">
              <Input
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="4 位口令，如 4829"
                className="font-mono tracking-widest"
                maxLength={4}
              />
              <Button type="submit" disabled={roomCodeInput.trim().length < 4}>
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
            className="pl-8"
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
            const activeRooms = roomCountByGame[game.id] ?? 0
            const queueCount = lobby.queueCounts[game.id] ?? 0
            const isQueuedHere = queuedGameId === game.id

            return (
              <Card key={game.id} className="flex flex-col transition-shadow hover:shadow-md">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg border bg-secondary text-secondary-foreground">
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

                <CardContent className="flex-1 space-y-3 pb-4">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {game.description}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {game.tags.map((tag) => (
                      <Badge key={tag} variant="outline" className="text-xs font-normal">
                        {tag}
                      </Badge>
                    ))}
                    {activeRooms > 0 && (
                      <Badge variant="secondary" className="text-xs">
                        {activeRooms} 个房间活跃
                      </Badge>
                    )}
                    {queueCount > 0 && (
                      <Badge variant="secondary" className="text-xs">
                        {queueCount} 人匹配中
                      </Badge>
                    )}
                  </div>
                </CardContent>

                <Separator />

                <CardFooter className="flex flex-wrap gap-2 pt-3">
                  {game.kind === 'solo' ? (
                    <Button className="flex-1" onClick={() => onOpenGame(game)}>
                      <Play className="mr-1.5 h-4 w-4" />
                      开始挑战
                    </Button>
                  ) : (
                    <>
                      <Button className="flex-1" onClick={() => onOpenGame(game)}>
                        <Swords className="mr-1.5 h-4 w-4" />
                        联机大厅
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
                    <Trophy className="h-4 w-4" />
                  </Button>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}

      {/* Live Public Rooms across all games */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">全班公开房间实时动态</CardTitle>
              <CardDescription>
                无需口令，直接点击「加入」参与对局，或点击「观战」围观精彩对弈。
              </CardDescription>
            </div>
            <Badge variant="outline">{lobby.rooms.length} 个公开房间</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {lobby.rooms.length === 0 ? (
            <div className="rounded-md border border-dashed py-8 text-center text-sm text-muted-foreground">
              当前暂无公开房间，点上方任意多人游戏的「快速匹配」或「联机大厅」发起第一局吧！
            </div>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[90px]">口令</TableHead>
                    <TableHead>游戏</TableHead>
                    <TableHead>房主</TableHead>
                    <TableHead>人数</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lobby.rooms.map((room) => {
                    const canJoin = room.status === 'waiting' && room.playerCount < room.maxPlayers
                    return (
                      <TableRow key={room.code}>
                        <TableCell className="font-mono font-semibold">{room.code}</TableCell>
                        <TableCell className="font-medium">{room.gameName}</TableCell>
                        <TableCell>{room.hostName}</TableCell>
                        <TableCell>
                          {room.playerCount} / {room.maxPlayers}
                          {room.spectatorCount > 0 && (
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              (+{room.spectatorCount}观战)
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              room.status === 'waiting'
                                ? 'secondary'
                                : room.status === 'playing'
                                  ? 'default'
                                  : 'outline'
                            }
                          >
                            {room.status === 'waiting'
                              ? '等待加入'
                              : room.status === 'playing'
                                ? '对战中'
                                : '已结束'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {canJoin ? (
                            <Button size="sm" onClick={() => onJoinCode(room.code, false)}>
                              加入对局
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onJoinCode(room.code, true)}
                            >
                              <Eye className="mr-1 h-3.5 w-3.5" />
                              观战
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
