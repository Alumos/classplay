import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Megaphone, PauseCircle, X } from 'lucide-react'
import { AdminConsole } from '@/components/admin/AdminConsole'
import { AppHeader } from '@/components/layout/AppHeader'
import { GameLobby } from '@/components/lobby/GameLobby'
import { LeaderboardDialog } from '@/components/lobby/LeaderboardDialog'
import { ProfileDialog } from '@/components/lobby/ProfileDialog'
import { MultiplayerHub } from '@/components/multiplayer/MultiplayerHub'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getGameVisual } from '@/games/registry'
import {
  fetchLobby,
  fetchServerInfo,
  loadStoredSession,
  upsertPlayerSession,
} from '@/lib/api'
import type {
  GameMeta,
  LobbySnapshot,
  PlayerSession,
  RoomSnapshot,
  ServerInfo,
} from '@/lib/types'
import { WSClient, type WSEnvelope, type WSStatus } from '@/lib/ws'

const EMPTY_LOBBY: LobbySnapshot = {
  onlineCount: 0,
  rooms: [],
  queueCounts: {},
}

export default function App() {
  const [adminMode, setAdminMode] = useState(() => window.location.pathname === '/admin')
  const [info, setInfo] = useState<ServerInfo | null>(null)
  const [session, setSession] = useState<PlayerSession | null>(() => loadStoredSession())
  const [profileOpen, setProfileOpen] = useState(
    () => window.location.pathname !== '/admin' && !loadStoredSession(),
  )
  const [wsStatus, setWsStatus] = useState<WSStatus>('disconnected')
  const [lobby, setLobby] = useState<LobbySnapshot>(EMPTY_LOBBY)
  const [activeGameId, setActiveGameId] = useState<string | null>(null)
  const [room, setRoom] = useState<RoomSnapshot | null>(null)
  const [queuedGameId, setQueuedGameId] = useState<string | null>(null)
  const [leaderboardGame, setLeaderboardGame] = useState<GameMeta | null>(null)
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null)

  const wsRef = useRef<WSClient | null>(null)
  const leftRoomCodeRef = useRef<string | null>(null)
  const pendingLeaveRef = useRef(false)

  const showNotice = useCallback((text: string, kind: 'error' | 'info' = 'error') => {
    setNotice({ kind, text })
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 4500)
    return () => window.clearTimeout(t)
  }, [notice])

  // Prevent students from accidentally closing the classroom browser tab (Chrome 109+ native confirmation).
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      const msg = '确定要关闭课堂小游厅页面吗？关闭后需要重新输入内网地址打开。'
      e.returnValue = msg
      return msg
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  const refreshServerBootstrap = useCallback(async () => {
    const [srvInfo, lobbySnap] = await Promise.all([fetchServerInfo(), fetchLobby()])
    setInfo(srvInfo)
    setLobby(lobbySnap)
    document.title = srvInfo.title || 'ClassPlay · 课堂小游厅'
  }, [])

  useEffect(() => {
    let cancelled = false
    const boot = async () => {
      try {
        await refreshServerBootstrap()
        if (cancelled) return

        const stored = loadStoredSession()
        if (stored) {
          try {
            const refreshed = await upsertPlayerSession(stored.nickname, stored.seat, stored)
            if (!cancelled) setSession(refreshed)
          } catch {
            if (!cancelled) {
              setSession(null)
              if (window.location.pathname !== '/admin') {
                setProfileOpen(true)
              }
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          showNotice(err instanceof Error ? err.message : '无法连接到服务端')
        }
      }
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [refreshServerBootstrap, showNotice])

  useEffect(() => {
    if (!session) return

    const client = new WSClient({
      session,
      onStatusChange: (status) => {
        setWsStatus(status)
        if (status === 'connected' && pendingLeaveRef.current) {
          pendingLeaveRef.current = false
          client.send('leave_room')
        }
      },
      onMessage: (env: WSEnvelope) => {
        switch (env.type) {
          case 'lobby_snapshot': {
            const snap = env.payload as LobbySnapshot
            if (snap) {
              setLobby(snap)
              if (snap.control?.title) {
                document.title = snap.control.title
              }
            }
            break
          }
          case 'match_queued': {
            const p = env.payload as { gameId?: string }
            if (p?.gameId) {
              setQueuedGameId(p.gameId)
              showNotice('已加入快速匹配队列，正在为你寻找同班对手...', 'info')
            }
            break
          }
          case 'match_cancelled': {
            setQueuedGameId(null)
            break
          }
          case 'room_state': {
            const snap = env.payload as RoomSnapshot
            if (snap) {
              // Ignore stale in-flight room_state packets for a room the student just left.
              if (leftRoomCodeRef.current && snap.code === leftRoomCodeRef.current) {
                break
              }
              setQueuedGameId(null)
              setRoom(snap)
              setActiveGameId(snap.gameId)
            }
            break
          }
          case 'room_closed': {
            const p = env.payload as { reason?: string }
            leftRoomCodeRef.current = null
            setRoom(null)
            if (p?.reason) showNotice(p.reason, 'info')
            break
          }
          case 'error': {
            const p = env.payload as { message?: string }
            if (p?.message) showNotice(p.message, 'error')
            break
          }
        }
      },
    })

    wsRef.current = client
    client.connect()
    return () => {
      client.disconnect()
      if (wsRef.current === client) wsRef.current = null
    }
  }, [session, showNotice])

  const liveControl = lobby.control
  const title = liveControl?.title || info?.title || 'ClassPlay · 课堂小游厅'
  const paused = liveControl ? liveControl.paused : Boolean(info?.paused)
  const pauseMessage =
    liveControl?.pauseMessage || info?.pauseMessage || '老师已暂时锁定课堂活动，请专心听讲！'
  const announcement = liveControl ? liveControl.announcement : info?.announcement || ''
  const games = liveControl?.games ?? info?.games ?? []

  useEffect(() => {
    if (!activeGameId || games.length === 0) return
    const stillEnabled = games.some((g) => g.id === activeGameId)
    if (!stillEnabled) {
      setActiveGameId(null)
      setRoom(null)
      showNotice('老师已暂时关闭该小游戏，已自动返回大厅', 'info')
    }
  }, [activeGameId, games, showNotice])

  const activeGame = useMemo(
    () => games.find((g) => g.id === activeGameId) ?? null,
    [games, activeGameId],
  )

  // Activate 16:9 zero-scroll fixed-height viewport mode when inside any solo game or active/finished multiplayer match.
  const inGameStage =
    !adminMode &&
    !paused &&
    Boolean(activeGame) &&
    (activeGame?.kind === 'solo' ||
      (room !== null &&
        room.gameId === activeGame?.id &&
        (room.status === 'playing' || room.status === 'finished')))

  const sendWS = useCallback(
    (type: string, payload?: unknown) => {
      if (!session) {
        setProfileOpen(true)
        return
      }
      if (type === 'create_room' || type === 'join_room' || type === 'quick_match') {
        leftRoomCodeRef.current = null
        pendingLeaveRef.current = false
      }
      const ok = wsRef.current?.send(type, payload)
      if (!ok) {
        showNotice('正在连接联机服务，请稍候 1 秒再试')
      }
    },
    [session, showNotice],
  )

  const leaveActiveRoom = useCallback(
    (targetRoom: RoomSnapshot | null) => {
      if (!targetRoom) return
      leftRoomCodeRef.current = targetRoom.code
      const sent = wsRef.current?.send('leave_room')
      if (!sent) {
        pendingLeaveRef.current = true
      }
      setRoom(null)
    },
    [],
  )

  const openAdmin = () => {
    setAdminMode(true)
    setProfileOpen(false)
    if (window.location.pathname !== '/admin') {
      window.history.replaceState(null, '', '/admin')
    }
  }

  const exitAdmin = () => {
    setAdminMode(false)
    if (window.location.pathname === '/admin') {
      window.history.replaceState(null, '', '/')
    }
    if (!session) {
      setProfileOpen(true)
    }
    void refreshServerBootstrap()
  }

  const handleBackToLobby = () => {
    if (adminMode) {
      exitAdmin()
      return
    }
    leaveActiveRoom(room)
    setActiveGameId(null)
  }

  const handleQuickMatchFromLobby = (game: GameMeta) => {
    if (queuedGameId === game.id) {
      sendWS('cancel_match')
      return
    }
    setActiveGameId(game.id)
    sendWS('quick_match', { gameId: game.id, options: {} })
  }

  const activeVisual = activeGame ? getGameVisual(activeGame.id) : null
  const SoloComponent = activeVisual?.SoloComponent

  return (
    <div
      className={`flex flex-col bg-muted/25 ${
        inGameStage ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      <AppHeader
        info={info}
        title={title}
        session={session}
        wsStatus={wsStatus}
        activeGame={activeGame}
        adminMode={adminMode}
        compact={inGameStage}
        onBackToLobby={handleBackToLobby}
        onOpenAdmin={openAdmin}
        onOpenProfile={() => setProfileOpen(true)}
        onOpenLeaderboard={setLeaderboardGame}
      />

      {/* Compact single-line announcement bar */}
      {!adminMode && announcement && (
        <div className="shrink-0 border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-950">
          <span className="inline-flex items-center gap-1.5">
            <Megaphone className="h-3.5 w-3.5 text-amber-700" />
            <strong>教师公告：</strong>
            {announcement}
          </span>
        </div>
      )}

      {/* Floating notice toast inside game stage so it never shifts board height */}
      {!adminMode && notice && inGameStage && (
        <div className="pointer-events-none fixed left-1/2 top-14 z-40 w-[92%] max-w-md -translate-x-1/2">
          <Alert
            variant={notice.kind === 'error' ? 'destructive' : 'default'}
            className="pointer-events-auto flex items-center justify-between bg-background/95 py-2 shadow-lg backdrop-blur"
          >
            <div className="flex items-center gap-2 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <AlertDescription>{notice.text}</AlertDescription>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0"
              onClick={() => setNotice(null)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </Alert>
        </div>
      )}

      <main
        className={
          inGameStage
            ? 'mx-auto flex w-full max-w-[1600px] flex-1 flex-col p-2.5 sm:p-3 lg:min-h-0 lg:overflow-hidden'
            : 'container max-w-6xl flex-1 py-5'
        }
      >
        {!adminMode && notice && !inGameStage && (
          <Alert
            variant={notice.kind === 'error' ? 'destructive' : 'default'}
            className="mb-4 flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{notice.text}</AlertDescription>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => setNotice(null)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </Alert>
        )}

        {adminMode ? (
          <AdminConsole
            onExit={exitAdmin}
            onControlUpdated={() => void refreshServerBootstrap()}
          />
        ) : paused ? (
          <div className="mx-auto max-w-lg py-12">
            <Card className="text-center">
              <CardHeader>
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-secondary">
                  <PauseCircle className="h-6 w-6 text-muted-foreground" />
                </div>
                <CardTitle>课堂活动已暂停</CardTitle>
                <CardDescription className="pt-1 text-base text-foreground">
                  {pauseMessage}
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                页面保持开启即可，老师恢复开放后将自动解锁大厅。
              </CardContent>
            </Card>
          </div>
        ) : !activeGame ? (
          <GameLobby
            games={games}
            lobby={lobby}
            queuedGameId={queuedGameId}
            onOpenGame={(g) => setActiveGameId(g.id)}
            onQuickMatch={handleQuickMatchFromLobby}
            onJoinCode={(code, spectate) => sendWS('join_room', { code, spectate })}
            onOpenLeaderboard={setLeaderboardGame}
          />
        ) : activeGame.kind === 'solo' ? (
          session && SoloComponent ? (
            <Suspense
              fallback={
                <Card className="flex h-full items-center justify-center">
                  <CardContent className="text-muted-foreground">
                    正在加载 {activeGame.name}...
                  </CardContent>
                </Card>
              }
            >
              <SoloComponent
                game={activeGame}
                session={session}
                onOpenLeaderboard={() => setLeaderboardGame(activeGame)}
              />
            </Suspense>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                请先设置玩家昵称后再开始游玩。
              </CardContent>
            </Card>
          )
        ) : session ? (
          <MultiplayerHub
            game={activeGame}
            session={session}
            lobby={lobby}
            room={room}
            queuedGameId={queuedGameId}
            onQuickMatch={(gameId, options) => sendWS('quick_match', { gameId, options })}
            onCancelMatch={() => sendWS('cancel_match')}
            onCreateRoom={(gameId, isPublic, options) =>
              sendWS('create_room', { gameId, isPublic, options })
            }
            onJoinRoom={(code, spectate) => sendWS('join_room', { code, spectate })}
            onLeaveRoom={() => leaveActiveRoom(room)}
            onToggleReady={() => sendWS('toggle_ready')}
            onAddBot={() => sendWS('add_bot')}
            onRemoveBot={(seat) => sendWS('remove_bot', { seat })}
            onKickPlayer={(playerId) => sendWS('kick_player', { playerId })}
            onStartGame={() => sendWS('start_game')}
            onRematch={() => sendWS('rematch')}
            onGameAction={(action, data) => sendWS('game_action', { action, data })}
            onResign={() => sendWS('resign')}
            onSendChat={(text) => sendWS('chat', { text })}
          />
        ) : null}
      </main>

      {!inGameStage && (
        <footer className="border-t bg-background py-2.5 text-center text-xs text-muted-foreground">
          ClassPlay · 机房轻量内网课堂娱乐平台 {info?.version ? `(${info.version})` : ''} · Chrome 109+ 兼容
        </footer>
      )}

      <ProfileDialog
        open={profileOpen && !adminMode}
        required={!session && !adminMode}
        session={session}
        onOpenChange={setProfileOpen}
        onSaved={(saved) => setSession(saved)}
      />

      <LeaderboardDialog
        game={leaderboardGame}
        currentPlayerId={session?.id}
        onClose={() => setLeaderboardGame(null)}
      />
    </div>
  )
}
