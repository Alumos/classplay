import { useState } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Gamepad2,
  Network,
  ShieldCheck,
  Trophy,
  UserRound,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { isSoundMuted, setSoundMuted } from '@/lib/sound'
import type { GameMeta, PlayerSession, ServerInfo } from '@/lib/types'
import { copyText } from '@/lib/utils'
import type { WSStatus } from '@/lib/ws'

interface AppHeaderProps {
  info: ServerInfo | null
  title: string
  session: PlayerSession | null
  wsStatus: WSStatus
  activeGame: GameMeta | null
  adminMode: boolean
  compact?: boolean
  onBackToLobby: () => void
  onOpenAdmin: () => void
  onOpenProfile: () => void
  onOpenLeaderboard: (game: GameMeta) => void
}

export function AppHeader({
  info,
  title,
  session,
  wsStatus,
  activeGame,
  adminMode,
  compact = false,
  onBackToLobby,
  onOpenAdmin,
  onOpenProfile,
  onOpenLeaderboard,
}: AppHeaderProps) {
  const [copiedUrl, setCopiedUrl] = useState('')
  const [muted, setMuted] = useState(() => isSoundMuted())

  const handleCopy = async (url: string) => {
    const ok = await copyText(url)
    if (ok) {
      setCopiedUrl(url)
      window.setTimeout(() => setCopiedUrl(''), 1800)
    }
  }

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setSoundMuted(next)
  }

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b bg-background/95 backdrop-blur">
      <div
        className={`mx-auto flex w-full items-center justify-between gap-2 px-4 ${
          compact ? 'h-11 max-w-[1600px]' : 'container h-14 max-w-6xl'
        }`}
      >
        <div className="flex items-center gap-2">
          {activeGame || adminMode ? (
            <Button variant="ghost" size="sm" className="h-8 px-2" onClick={onBackToLobby}>
              <ArrowLeft className="mr-1 h-4 w-4" />
              返回大厅
            </Button>
          ) : (
            <div className="flex items-center gap-2 font-semibold tracking-tight">
              <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <Gamepad2 className="h-4 w-4" />
              </div>
              <span>{title || 'ClassPlay · 课堂小游厅'}</span>
            </div>
          )}

          {adminMode && (
            <>
              <Separator orientation="vertical" className="h-4" />
              <span className="text-sm font-semibold">教师控场后台</span>
            </>
          )}

          {activeGame && !adminMode && (
            <>
              <Separator orientation="vertical" className="h-4" />
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{activeGame.name}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="hidden h-7 px-2 text-xs sm:inline-flex"
                  onClick={() => onOpenLeaderboard(activeGame)}
                >
                  <Trophy className="mr-1 h-3.5 w-3.5 text-amber-500" />
                  排行榜
                </Button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Sound Toggle */}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title={muted ? '已静音（点击开启回合提示音）' : '已开启提示音（点击静音）'}
            onClick={toggleMute}
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-muted-foreground" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </Button>

          {/* LAN Share Dialog */}
          {info && (
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="hidden h-8 gap-1.5 md:inline-flex">
                  <Network className="h-3.5 w-3.5" />
                  内网地址
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[460px]">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Network className="h-5 w-5" />
                    局域网分发地址
                  </DialogTitle>
                  <DialogDescription>
                    机房同学使用 Chrome 109+ 浏览器打开下方任意可用局域网地址即可加入。
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  {info.lanAddresses.length === 0 ? (
                    <div className="rounded-md border p-3 text-sm text-muted-foreground">
                      当前地址：{window.location.origin}
                    </div>
                  ) : (
                    info.lanAddresses.map((a) => (
                      <div
                        key={a.url}
                        className="flex items-center justify-between gap-2 rounded-md border p-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-mono text-sm font-semibold">
                              {a.url}
                            </span>
                            {a.preferred && (
                              <Badge variant="default" className="text-[10px]">
                                推荐
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">网卡：{a.interface}</div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCopy(a.url)}
                        >
                          {copiedUrl === a.url ? (
                            <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="mr-1 h-3.5 w-3.5" />
                          )}
                          {copiedUrl === a.url ? '已复制' : '复制'}
                        </Button>
                      </div>
                    ))
                  )}
                  <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                    数据持久化目录：<span className="font-mono">{info.dataDir}</span>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          )}

          {/* Live Connection Badge */}
          <Badge
            variant={wsStatus === 'connected' ? 'secondary' : 'destructive'}
            className="hidden h-7 gap-1 px-2 text-xs sm:inline-flex"
          >
            {wsStatus === 'connected' ? (
              <Wifi className="h-3 w-3 text-emerald-600" />
            ) : (
              <WifiOff className="h-3 w-3" />
            )}
            {wsStatus === 'connected'
              ? '在线'
              : wsStatus === 'connecting'
                ? '连接中'
                : '重连中'}
          </Badge>

          {/* Teacher Admin Console Trigger */}
          <Button
            variant={adminMode ? 'default' : 'outline'}
            size="sm"
            onClick={onOpenAdmin}
            className="h-8 gap-1.5"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">教师后台</span>
          </Button>

          {/* Player Profile Button */}
          {!adminMode && (
            <Button variant="outline" size="sm" onClick={onOpenProfile} className="h-8 gap-1.5">
              <UserRound className="h-3.5 w-3.5" />
              <span className="max-w-[96px] truncate">{session ? session.nickname : '设置昵称'}</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  )
}
