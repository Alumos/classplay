import { useEffect, useState } from 'react'
import { History, RefreshCw, Trophy } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fetchLeaderboard, type LeaderboardResponse } from '@/lib/api'
import type { GameMeta } from '@/lib/types'
import { formatScore } from '@/lib/utils'

interface LeaderboardDialogProps {
  game: GameMeta | null
  currentPlayerId?: string
  onClose: () => void
}

export function LeaderboardDialog({
  game,
  currentPlayerId,
  onClose,
}: LeaderboardDialogProps) {
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = async (gameId: string) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchLeaderboard(gameId, 30)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载排行榜失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (game) {
      void load(game.id)
    } else {
      setData(null)
    }
  }, [game])

  return (
    <Dialog open={Boolean(game)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-amber-500" />
                {game?.name} · 班级排行榜
              </DialogTitle>
              <DialogDescription className="mt-1">
                {game?.scoreMode === 'min'
                  ? '按历史最佳平均反应时间（越低排名越靠前）'
                  : game?.scoreMode === 'wins'
                    ? '按联机胜场总数排行（数据持久保存在服务端数据目录）'
                    : '按个人历史最高分排行（数据持久保存在服务端数据目录）'}
              </DialogDescription>
            </div>
            {game && (
              <Button
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void load(game.id)}
              >
                <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                刷新
              </Button>
            )}
          </div>
        </DialogHeader>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Tabs defaultValue="rank" className="w-full">
          {game?.kind === 'multiplayer' && (
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="rank" className="gap-1.5">
                <Trophy className="h-3.5 w-3.5" />
                胜场排行
              </TabsTrigger>
              <TabsTrigger value="matches" className="gap-1.5">
                <History className="h-3.5 w-3.5" />
                近期战绩
              </TabsTrigger>
            </TabsList>
          )}

          <TabsContent value="rank" className="mt-3">
            <ScrollArea className="h-[360px] rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[70px]">名次</TableHead>
                    <TableHead>玩家</TableHead>
                    <TableHead className="text-right">
                      {game?.scoreMode === 'wins' ? '胜场' : '最佳成绩'}
                    </TableHead>
                    <TableHead className="w-[90px] text-right">
                      {game?.scoreMode === 'wins' ? '纪录' : '挑战次数'}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading && !data ? (
                    <TableRow>
                      <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                        加载中...
                      </TableCell>
                    </TableRow>
                  ) : !data || data.entries.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                        暂无成绩记录，快去抢占榜首吧！
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.entries.map((entry) => {
                      const isMe = entry.playerId === currentPlayerId
                      return (
                        <TableRow key={entry.playerId} className={isMe ? 'bg-muted/60' : undefined}>
                          <TableCell className="font-medium">
                            {entry.rank <= 3 ? (
                              <Badge
                                variant={entry.rank === 1 ? 'default' : 'secondary'}
                                className="w-7 justify-center"
                              >
                                {entry.rank}
                              </Badge>
                            ) : (
                              <span className="pl-2 text-muted-foreground">{entry.rank}</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{entry.nickname}</span>
                              {entry.seat && (
                                <Badge variant="outline" className="text-xs font-normal">
                                  {entry.seat}
                                </Badge>
                              )}
                              {isMe && (
                                <Badge variant="secondary" className="text-xs">
                                  我
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold">
                            {game ? formatScore(entry.score, game.scoreUnit) : entry.score}
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground">
                            {entry.plays} 次
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </ScrollArea>
          </TabsContent>

          {game?.kind === 'multiplayer' && (
            <TabsContent value="matches" className="mt-3">
              <ScrollArea className="h-[360px] rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[76px]">房间</TableHead>
                      <TableHead>对局结果</TableHead>
                      <TableHead className="w-[80px] text-right">时长</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!data || data.recentMatches.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="py-10 text-center text-muted-foreground">
                          暂无已完成的联机对局记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      data.recentMatches.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            #{m.roomCode}
                          </TableCell>
                          <TableCell>
                            <div className="text-sm font-medium">{m.summary}</div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              参与：{m.players.map((p) => p.nickname).join(' vs ')}
                            </div>
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground">
                            {m.durationSec}s
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </ScrollArea>
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
