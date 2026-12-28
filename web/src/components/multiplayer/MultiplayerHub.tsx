import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Check,
  Copy,
  Crown,
  Eye,
  KeyRound,
  LogOut,
  MessageSquare,
  Play,
  Plus,
  RotateCcw,
  Send,
  Swords,
  Trash2,
  UserMinus,
  Users,
  Zap,
} from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getGameVisual, type MultiplayerDockSlots } from '@/games/registry'
import type { GameMeta, LobbySnapshot, PlayerSession, RoomSnapshot } from '@/lib/types'
import { copyText } from '@/lib/utils'

interface MultiplayerHubProps {
  game: GameMeta
  session: PlayerSession
  lobby: LobbySnapshot
  room: RoomSnapshot | null
  queuedGameId: string | null
  onQuickMatch: (gameId: string, options: Record<string, unknown>) => void
  onCancelMatch: () => void
  onCreateRoom: (gameId: string, isPublic: boolean, options: Record<string, unknown>) => void
  onJoinRoom: (code: string, spectate: boolean) => void
  onLeaveRoom: () => void
  onToggleReady: () => void
  onAddBot: () => void
  onRemoveBot: (seat: number) => void
  onKickPlayer: (playerId: string) => void
  onStartGame: () => void
  onRematch: () => void
  onGameAction: (action: string, data?: unknown) => void
  onResign: () => void
  onSendChat: (text: string) => void
}

const QUICK_PHRASES = ['好棋！', '快点啦~', '再来一局', '手下留情']

export function MultiplayerHub({
  game,
  session,
  lobby,
  room,
  queuedGameId,
  onQuickMatch,
  onCancelMatch,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onToggleReady,
  onAddBot,
  onRemoveBot,
  onKickPlayer,
  onStartGame,
  onRematch,
  onGameAction,
  onResign,
  onSendChat,
}: MultiplayerHubProps) {
  const [isPublic, setIsPublic] = useState(true)
  const [joinCode, setJoinCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [chatText, setChatText] = useState('')
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  const defaultOptions = useMemo(() => {
    const opts: Record<string, unknown> = {}
    for (const spec of game.options ?? []) {
      opts[spec.key] = spec.default
    }
    return opts
  }, [game.options])

  const [createOptions, setCreateOptions] = useState<Record<string, unknown>>(defaultOptions)

  useEffect(() => {
    setCreateOptions(defaultOptions)
  }, [defaultOptions])

  useEffect(() => {
    const vp = chatEndRef.current?.closest('[data-radix-scroll-area-viewport]') as HTMLElement | null
    if (vp) vp.scrollTop = vp.scrollHeight
  }, [room?.chat.length])

  const visual = getGameVisual(game.id)
  const GameComponent = visual.MultiplayerComponent

  const gameRooms = useMemo(
    () => lobby.rooms.filter((r) => r.gameId === game.id),
    [lobby.rooms, game.id],
  )
  const queueCount = lobby.queueCounts[game.id] ?? 0
  const isQueuedHere = queuedGameId === game.id

  const handleCopyCode = async (code: string) => {
    const ok = await copyText(code)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }
  }

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const t = chatText.trim()
    if (!t) return
    onSendChat(t)
    setChatText('')
  }

  // View A: Matchmaking & Room Browser when not inside this game's room.
  if (!room || room.gameId !== game.id) {
    return (
      <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-3">
          {/* Card 1: Quick Match */}
          <Card className="flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="h-4 w-4" />
                一键快速匹配
              </CardTitle>
              <CardDescription>
                自动撮合班内排队同学，{game.maxPlayers === 2 ? '凑齐 2 人秒开对局' : '凑齐 2~4 人自动组房'}。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div className="rounded-md border bg-muted/40 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">当前排队人数</span>
                  <Badge variant={queueCount > 0 ? 'default' : 'secondary'}>{queueCount} 人</Badge>
                </div>
                {isQueuedHere && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    正在为你寻找对手，匹配成功后将自动进入对局...
                  </p>
                )}
              </div>
              {isQueuedHere ? (
                <Button variant="destructive" className="w-full" onClick={onCancelMatch}>
                  取消匹配
                </Button>
              ) : (
                <Button
                  className="w-full"
                  onClick={() => onQuickMatch(game.id, createOptions)}
                >
                  <Zap className="mr-1.5 h-4 w-4" />
                  开始快速匹配
                </Button>
              )}
            </CardContent>
          </Card>

          {/* Card 2: Create Room */}
          <Card className="flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Plus className="h-4 w-4" />
                创建房间（生成口令）
              </CardTitle>
              <CardDescription>
                自定义规则并生成 4 位数字口令，支持邀请同桌或加 AI 机器人陪玩。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div className="space-y-3">
                {(game.options ?? []).map((spec) => (
                  <div key={spec.key} className="space-y-1.5">
                    <Label className="text-xs">{spec.label}</Label>
                    {spec.type === 'select' && spec.choices && (
                      <Select
                        value={String(createOptions[spec.key] ?? spec.default)}
                        onValueChange={(val) => {
                          const matched = spec.choices?.find((c) => String(c.value) === val)
                          setCreateOptions((prev) => ({
                            ...prev,
                            [spec.key]: matched ? matched.value : val,
                          }))
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {spec.choices.map((c) => (
                            <SelectItem key={String(c.value)} value={String(c.value)}>
                              {c.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                ))}

                <div className="flex items-center justify-between rounded-md border px-3 py-2">
                  <div>
                    <Label htmlFor="room-public-switch" className="text-xs font-medium">
                      公开在本游戏房间列表
                    </Label>
                    <p className="text-[11px] text-muted-foreground">关闭后仅可凭 4 位口令进入</p>
                  </div>
                  <Switch
                    id="room-public-switch"
                    checked={isPublic}
                    onCheckedChange={setIsPublic}
                  />
                </div>
              </div>

              <Button
                variant="secondary"
                className="w-full"
                onClick={() => onCreateRoom(game.id, isPublic, createOptions)}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                创建 {game.name} 房间
              </Button>
            </CardContent>
          </Card>

          {/* Card 3: Join by Code */}
          <Card className="flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <KeyRound className="h-4 w-4" />
                口令加入同桌房间
              </CardTitle>
              <CardDescription>输入同学房间里的 4 位数字口令，一键加入或观战。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div className="space-y-2">
                <Label htmlFor="join-code-input" className="text-xs">
                  4 位房间口令
                </Label>
                <Input
                  id="join-code-input"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="例如：4829"
                  className="text-center font-mono text-lg tracking-[0.3em]"
                  maxLength={4}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  disabled={joinCode.length < 4}
                  onClick={() => onJoinRoom(joinCode, false)}
                >
                  加入对局
                </Button>
                <Button
                  variant="outline"
                  disabled={joinCode.length < 4}
                  onClick={() => onJoinRoom(joinCode, true)}
                >
                  <Eye className="mr-1 h-4 w-4" />
                  观战
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Public Rooms for THIS specific game */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base">{game.name} 公开房间</CardTitle>
                <CardDescription>点击加入等待中的对局，或观战进行中的比赛</CardDescription>
              </div>
              <Badge variant="outline">{gameRooms.length} 个房间</Badge>
            </div>
          </CardHeader>
          <CardContent>
            {gameRooms.length === 0 ? (
              <div className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">
                暂无公开中的 {game.name} 房间，点上方「快速匹配」或「创建房间」立即开局！
              </div>
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[90px]">口令</TableHead>
                      <TableHead>房主</TableHead>
                      <TableHead>人数</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {gameRooms.map((r) => {
                      const canJoin = r.status === 'waiting' && r.playerCount < r.maxPlayers
                      return (
                        <TableRow key={r.code}>
                          <TableCell className="font-mono font-semibold">{r.code}</TableCell>
                          <TableCell>{r.hostName}</TableCell>
                          <TableCell>
                            {r.playerCount} / {r.maxPlayers}
                          </TableCell>
                          <TableCell>
                            <Badge variant={r.status === 'waiting' ? 'secondary' : 'default'}>
                              {r.status === 'waiting'
                                ? '等待中'
                                : r.status === 'playing'
                                  ? '对战中'
                                  : '已结束'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {canJoin ? (
                              <Button size="sm" onClick={() => onJoinRoom(r.code, false)}>
                                加入
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onJoinRoom(r.code, true)}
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

  const isHost = room.hostId === session.id
  const mySeatObj = room.seats.find((s) => s.playerId === session.id)
  const humanCount = room.seats.filter((s) => !s.isBot && !s.left).length
  const rematchVotes = room.rematchVotes ?? []
  const iVotedRematch = rematchVotes.includes(session.id)
  const canStart =
    isHost &&
    room.seats.length >= room.minPlayers &&
    room.seats.every((s) => s.ready || s.isBot || s.playerId === room.hostId)

  // View B1: Waiting Room
  if (room.status === 'waiting') {
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge variant="outline" className="gap-1.5 px-3 py-1 font-mono text-sm">
                房间口令 <span className="text-base font-bold tracking-widest">{room.code}</span>
              </Badge>
              <Button
                size="sm"
                variant="secondary"
                className="h-8"
                onClick={() => void handleCopyCode(room.code)}
              >
                {copied ? (
                  <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="mr-1 h-3.5 w-3.5" />
                )}
                {copied ? '已复制口令' : '复制口令'}
              </Button>
              <Badge variant="secondary">等待开局</Badge>
            </div>
            <Button size="sm" variant="outline" onClick={onLeaveRoom}>
              <LogOut className="mr-1.5 h-4 w-4" />
              退出房间
            </Button>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-12">
          <Card className="lg:col-span-8">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Swords className="h-5 w-5" />
                    {room.gameName} · 备战等待室
                  </CardTitle>
                  <CardDescription>
                    报出口令 <span className="font-mono font-bold text-foreground">{room.code}</span> 邀请同桌，或添加电脑机器人立即开玩。
                  </CardDescription>
                </div>
                <Badge variant="secondary">
                  {room.seats.length} / {room.maxPlayers} 席位
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: room.maxPlayers }, (_, idx) => {
                  const seat = room.seats[idx]
                  if (!seat) {
                    return (
                      <div
                        key={idx}
                        className="flex h-20 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground"
                      >
                        空席位 #{idx + 1}（等待同学加入）
                      </div>
                    )
                  }
                  const seatIsHost = seat.playerId === room.hostId
                  return (
                    <div
                      key={seat.playerId}
                      className="flex items-center justify-between rounded-lg border bg-card p-3"
                    >
                      <div className="flex items-center gap-3">
                        <Avatar className="h-9 w-9">
                          <AvatarFallback>
                            {seat.isBot ? <Bot className="h-4 w-4" /> : seat.nickname.slice(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <div className="flex items-center gap-1.5 font-medium">
                            <span>{seat.nickname}</span>
                            {seatIsHost && <Crown className="h-3.5 w-3.5 text-amber-500" />}
                            {seat.isBot && (
                              <Badge variant="outline" className="text-[10px]">
                                AI
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {seat.seatTag ? `${seat.seatTag} · ` : ''}
                            {seat.ready || seatIsHost ? '已就绪' : '未准备'}
                          </div>
                        </div>
                      </div>

                      {isHost && !seatIsHost && (
                        <Button
                          size="icon"
                          variant="ghost"
                          title={seat.isBot ? '移除机器人' : '请出房间'}
                          onClick={() =>
                            seat.isBot ? onRemoveBot(seat.seat) : onKickPlayer(seat.playerId)
                          }
                        >
                          {seat.isBot ? (
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          ) : (
                            <UserMinus className="h-4 w-4 text-muted-foreground" />
                          )}
                        </Button>
                      )}
                    </div>
                  )
                })}
              </div>

              <Separator />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {isHost && room.supportsBot && room.seats.length < room.maxPlayers && (
                    <Button variant="outline" onClick={onAddBot}>
                      <Bot className="mr-1.5 h-4 w-4" />
                      添加电脑机器人
                    </Button>
                  )}
                </div>

                <div className="flex gap-2">
                  {!isHost && mySeatObj && (
                    <Button
                      variant={mySeatObj.ready ? 'outline' : 'default'}
                      onClick={onToggleReady}
                    >
                      {mySeatObj.ready ? '取消准备' : '点击准备'}
                    </Button>
                  )}
                  {isHost && (
                    <Button size="lg" disabled={!canStart} onClick={onStartGame}>
                      <Play className="mr-1.5 h-4 w-4" />
                      立即开始对局
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-4">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <MessageSquare className="h-4 w-4" />
                房间聊天
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <ScrollArea className="h-[220px] rounded-md border p-3">
                <div className="space-y-2 text-xs">
                  {room.chat.map((msg) => (
                    <div key={msg.id} className={msg.system ? 'text-muted-foreground' : ''}>
                      {msg.system ? (
                        <span>[系统] {msg.text}</span>
                      ) : (
                        <span>
                          <strong className="font-semibold">{msg.nickname}：</strong>
                          {msg.text}
                        </span>
                      )}
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
              </ScrollArea>
              <form onSubmit={handleChatSubmit} className="flex gap-2">
                <Input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="发条消息给同桌..."
                  maxLength={120}
                />
                <Button type="submit" size="icon" variant="secondary">
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  // View B2: Active / Finished Game — Full 16:9 Zero-Scroll Arena with Unified Side Dock Slots
  const dockSlots: MultiplayerDockSlots = {
    roomStrip: (
      <div className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2 shadow-sm">
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge variant="outline" className="gap-1 px-2 py-0.5 font-mono text-xs">
            #{room.code}
          </Badge>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            title="复制 4 位房间口令"
            onClick={() => void handleCopyCode(room.code)}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </Button>
          {room.spectators.length > 0 && (
            <Badge variant="secondary" className="gap-1 px-1.5 text-[11px]">
              <Users className="h-3 w-3" />
              {room.spectators.length}
            </Badge>
          )}
        </div>
        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={onLeaveRoom}>
          <LogOut className="mr-1 h-3.5 w-3.5" />
          退出
        </Button>
      </div>
    ),

    rematchBar:
      room.status === 'finished' && !room.isSpectator ? (
        <Button
          className="w-full"
          size="lg"
          variant={iVotedRematch ? 'secondary' : 'default'}
          disabled={iVotedRematch}
          onClick={onRematch}
        >
          <RotateCcw className="mr-2 h-4 w-4" />
          {iVotedRematch
            ? `已请求再来一局，等待对方 (${rematchVotes.length}/${humanCount})`
            : `再来一局 (${rematchVotes.length}/${humanCount})`}
        </Button>
      ) : null,

    chatPanel: (
      <div className="flex min-h-[140px] flex-1 flex-col overflow-hidden rounded-xl border bg-card p-2.5 shadow-sm">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <MessageSquare className="h-3.5 w-3.5" />
            房间互动
          </span>
          <div className="flex flex-wrap gap-1">
            {QUICK_PHRASES.map((phrase) => (
              <button
                key={phrase}
                type="button"
                onClick={() => onSendChat(phrase)}
                className="rounded border bg-secondary/70 px-1.5 py-0.5 text-[11px] transition-colors hover:bg-secondary"
              >
                {phrase}
              </button>
            ))}
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1 rounded-md border bg-muted/30 p-2">
          <div className="space-y-1.5 text-xs">
            {room.chat.map((msg) => (
              <div key={msg.id} className={msg.system ? 'text-muted-foreground' : ''}>
                {msg.system ? (
                  <span>[系统] {msg.text}</span>
                ) : (
                  <span>
                    <strong className="font-semibold">{msg.nickname}：</strong>
                    {msg.text}
                  </span>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>
        </ScrollArea>

        <form onSubmit={handleChatSubmit} className="mt-2 flex gap-1.5">
          <Input
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="发消息给同桌..."
            className="h-8 text-xs"
            maxLength={120}
          />
          <Button type="submit" size="icon" variant="secondary" className="h-8 w-8 shrink-0">
            <Send className="h-3.5 w-3.5" />
          </Button>
        </form>
      </div>
    ),
  }

  return (
    <div className="h-full min-h-0 w-full">
      {GameComponent ? (
        <Suspense
          fallback={
            <Card className="flex h-full items-center justify-center">
              <CardContent className="text-muted-foreground">
                正在加载 {room.gameName} 棋盘...
              </CardContent>
            </Card>
          }
        >
          <GameComponent
            game={game}
            room={room}
            session={session}
            sendAction={onGameAction}
            onResign={onResign}
            dock={dockSlots}
          />
        </Suspense>
      ) : (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            未找到对应的前端游戏组件（{room.gameId}）
          </CardContent>
        </Card>
      )}
    </div>
  )
}
