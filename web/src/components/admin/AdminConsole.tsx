import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Database,
  Gamepad2,
  KeyRound,
  Lock,
  LogOut,
  Megaphone,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Swords,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react'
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  changeAdminPassword,
  clearAdminLeaderboard,
  clearAllAdminRooms,
  closeAdminRoom,
  deleteAdminPlayerScore,
  fetchAdminDashboard,
  fetchAdminStatus,
  fetchLeaderboard,
  loginAdmin,
  logoutAdmin,
  setupAdminAccount,
  toggleAdminGame,
  updateAdminSettings,
} from '@/lib/api'
import type { AdminDashboard, AdminStatus, LeaderboardEntry } from '@/lib/types'
import { formatScore } from '@/lib/utils'

interface AdminConsoleProps {
  onExit: () => void
  onControlUpdated?: () => void
}

export function AdminConsole({ onExit, onControlUpdated }: AdminConsoleProps) {
  const [status, setStatus] = useState<AdminStatus | null>(null)
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  // Auth form fields
  const [username, setUsername] = useState('teacher')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [authSubmitting, setAuthSubmitting] = useState(false)

  // Settings form fields
  const [titleInput, setTitleInput] = useState('')
  const [announcementInput, setAnnouncementInput] = useState('')
  const [pauseMsgInput, setPauseMsgInput] = useState('')
  const [allowSpectators, setAllowSpectators] = useState(true)
  const [paused, setPaused] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)

  // Controlled active tab so refreshing or switching filters never jumps back to tab 1
  const [activeTab, setActiveTab] = useState('control')

  // Leaderboard management
  const [selectedLbGame, setSelectedLbGame] = useState('')
  const [lbEntries, setLbEntries] = useState<LeaderboardEntry[]>([])
  const [lbUnit, setLbUnit] = useState('分')

  // Password change
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [newPwdConfirm, setNewPwdConfirm] = useState('')

  // Confirm modal
  const [confirmAction, setConfirmAction] = useState<{
    title: string
    description: string
    onConfirm: () => Promise<void>
  } | null>(null)

  const syncSettingsFromDashboard = useCallback((dash: AdminDashboard) => {
    setTitleInput(dash.settings.title)
    setAnnouncementInput(dash.settings.announcement)
    setPauseMsgInput(dash.settings.pauseMessage)
    setAllowSpectators(dash.settings.allowSpectators)
    setPaused(dash.settings.paused)
    setSelectedLbGame((prev) => prev || dash.games[0]?.meta.id || '')
  }, [])

  const loadDashboard = useCallback(async () => {
    try {
      const dash = await fetchAdminDashboard()
      setDashboard(dash)
      syncSettingsFromDashboard(dash)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载控场面板失败')
    }
  }, [syncSettingsFromDashboard])

  const loadStatus = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const st = await fetchAdminStatus()
      setStatus(st)
      if (st.authenticated) {
        await loadDashboard()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法读取教师后台状态')
    } finally {
      setLoading(false)
    }
  }, [loadDashboard])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const loadGameLeaderboard = useCallback(async (gameId: string) => {
    if (!gameId) return
    try {
      const res = await fetchLeaderboard(gameId, 50)
      setLbEntries(res.entries)
      setLbUnit(res.game.scoreUnit)
    } catch {
      setLbEntries([])
    }
  }, [])

  useEffect(() => {
    if (status?.authenticated && selectedLbGame) {
      void loadGameLeaderboard(selectedLbGame)
    }
  }, [status?.authenticated, selectedLbGame, loadGameLeaderboard])

  const flash = (msg: string) => {
    setError('')
    setFeedback(msg)
    window.setTimeout(() => setFeedback(''), 4000)
  }

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }
    setAuthSubmitting(true)
    try {
      const res = await setupAdminAccount(username.trim(), password)
      setStatus({ initialized: true, authenticated: true, username: res.username })
      setPassword('')
      setConfirmPassword('')
      await loadDashboard()
      flash('教师管理员账号已创建并自动登录')
    } catch (err) {
      setError(err instanceof Error ? err.message : '初始化失败')
    } finally {
      setAuthSubmitting(false)
    }
  }

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setAuthSubmitting(true)
    try {
      const res = await loginAdmin(username.trim(), password)
      setStatus({ initialized: true, authenticated: true, username: res.username })
      setPassword('')
      await loadDashboard()
      flash('欢迎回来，已进入教师控场后台')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setAuthSubmitting(false)
    }
  }

  const handleLogout = async () => {
    await logoutAdmin().catch(() => {})
    setDashboard(null)
    setStatus((prev) => (prev ? { ...prev, authenticated: false, username: '' } : null))
  }

  const handleSaveSettings = async (override?: Partial<AdminDashboard['settings']>) => {
    setSavingSettings(true)
    setError('')
    try {
      const payload = {
        title: override?.title ?? titleInput,
        allowSpectators: override?.allowSpectators ?? allowSpectators,
        paused: override?.paused ?? paused,
        pauseMessage: override?.pauseMessage ?? pauseMsgInput,
        announcement: override?.announcement ?? announcementInput,
      }
      const res = await updateAdminSettings(payload)
      setDashboard((prev) => (prev ? { ...prev, settings: res.settings } : prev))
      setTitleInput(res.settings.title)
      setAnnouncementInput(res.settings.announcement)
      setPauseMsgInput(res.settings.pauseMessage)
      setAllowSpectators(res.settings.allowSpectators)
      setPaused(res.settings.paused)
      onControlUpdated?.()
      flash('课堂控场设置已保存并实时同步至全部学生端')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存设置失败')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleToggleGame = async (gameId: string, enabled: boolean) => {
    setError('')
    try {
      const res = await toggleAdminGame(gameId, enabled)
      setDashboard((prev) => (prev ? { ...prev, games: res.games } : prev))
      onControlUpdated?.()
      flash(enabled ? '已开启该游戏，学生大厅已同步显示' : '已关闭该游戏并解散相关对局房间')
      await loadDashboard()
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换游戏开关失败')
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (newPwd !== newPwdConfirm) {
      setError('两次输入的新密码不一致')
      return
    }
    try {
      const res = await changeAdminPassword(oldPwd, newPwd)
      setOldPwd('')
      setNewPwd('')
      setNewPwdConfirm('')
      flash(res.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败')
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="py-16 text-center text-muted-foreground">
          正在检查教师控场后台状态...
        </CardContent>
      </Card>
    )
  }

  // Gate 1: Initial Setup (first time only)
  if (status && !status.initialized) {
    return (
      <div className="mx-auto max-w-md py-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5" />
              初次启用 · 设置教师管理员账号
            </CardTitle>
            <CardDescription>
              这是首次打开教师控场后台。请设置一个账号与密码（加盐加密保存在服务端数据根目录中），设置后仅教师可登录控场。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="setup-user">管理员账号</Label>
                <Input
                  id="setup-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="3~24 个字符，例如 teacher"
                  minLength={3}
                  maxLength={24}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="setup-pass">登录密码</Label>
                <Input
                  id="setup-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少 6 位密码"
                  minLength={6}
                  maxLength={64}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="setup-confirm">确认密码</Label>
                <Input
                  id="setup-confirm"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入密码"
                  minLength={6}
                  maxLength={64}
                  required
                />
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onExit}>
                  返回学生大厅
                </Button>
                <Button type="submit" disabled={authSubmitting}>
                  {authSubmitting ? '正在保存...' : '完成设置并登录'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Gate 2: Login Form
  if (!status?.authenticated || !dashboard) {
    return (
      <div className="mx-auto max-w-md py-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lock className="h-5 w-5" />
              教师控场后台登录
            </CardTitle>
            <CardDescription>
              请输入初次设置时的教师管理员账号和密码，以管理游戏开关、公告与全班房间。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="login-user">管理员账号</Label>
                <Input
                  id="login-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoFocus
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="login-pass">登录密码</Label>
                <Input
                  id="login-pass"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onExit}>
                  返回学生大厅
                </Button>
                <Button type="submit" disabled={authSubmitting}>
                  {authSubmitting ? '登录中...' : '登录控场台'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  // Gate 3: Authenticated Teacher Control Console
  const totalQueued = Object.values(dashboard.queueCounts).reduce((a, b) => a + b, 0)

  return (
    <div className="space-y-6">
      {/* Top Admin Header */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 font-semibold">
                <span>教师控场后台</span>
                <Badge variant="secondary">管理员：{dashboard.username}</Badge>
                {dashboard.settings.paused && <Badge variant="destructive">课堂已锁定暂停</Badge>}
              </div>
              <div className="text-xs text-muted-foreground">
                数据根目录：<span className="font-mono">{dashboard.dataDir}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadDashboard()}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              刷新状态
            </Button>
            <Button
              size="sm"
              variant={dashboard.settings.paused ? 'default' : 'destructive'}
              disabled={savingSettings}
              onClick={() => void handleSaveSettings({ paused: !dashboard.settings.paused })}
            >
              {dashboard.settings.paused ? (
                <>
                  <PlayCircle className="mr-1.5 h-4 w-4" />
                  恢复开放活动
                </>
              ) : (
                <>
                  <PauseCircle className="mr-1.5 h-4 w-4" />
                  一键暂停锁定
                </>
              )}
            </Button>
            <Button variant="outline" size="sm" onClick={handleLogout}>
              <LogOut className="mr-1.5 h-3.5 w-3.5" />
              退出登录
            </Button>
          </div>
        </CardContent>
      </Card>

      {feedback && (
        <Alert>
          <AlertTitle>操作成功</AlertTitle>
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertTitle>操作提示</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Overview Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Users className="h-4 w-4" />
              当前在线学生
            </CardDescription>
            <CardTitle className="font-mono text-2xl">{dashboard.onlineCount}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Swords className="h-4 w-4" />
              活跃房间 / 匹配排队
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {dashboard.rooms.length} / {totalQueued}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Gamepad2 className="h-4 w-4" />
              开放小游戏数
            </CardDescription>
            <CardTitle className="font-mono text-2xl">
              {dashboard.games.filter((g) => g.enabled).length} / {dashboard.games.length}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Database className="h-4 w-4" />
              累计玩家 / 对局 / 成绩
            </CardDescription>
            <CardTitle className="font-mono text-xl">
              {dashboard.stats.players} / {dashboard.stats.matches} / {dashboard.stats.scores}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Main Control Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4">
          <TabsTrigger value="control" className="gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            课堂总控与公告
          </TabsTrigger>
          <TabsTrigger value="games" className="gap-1.5">
            <Gamepad2 className="h-3.5 w-3.5" />
            小游戏开关
          </TabsTrigger>
          <TabsTrigger value="rooms" className="gap-1.5">
            <Swords className="h-3.5 w-3.5" />
            房间监控 ({dashboard.rooms.length})
          </TabsTrigger>
          <TabsTrigger value="data" className="gap-1.5">
            <Trophy className="h-3.5 w-3.5" />
            榜单与密码
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Classroom Control & Announcement */}
        <TabsContent value="control" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Megaphone className="h-4 w-4" />
                实时公告与课堂锁定
              </CardTitle>
              <CardDescription>
                修改后立即通过 WebSocket 广播给全班所有打开页面的学生，并持久化至 config.json。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="admin-title">活动大厅标题</Label>
                  <Input
                    id="admin-title"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    maxLength={40}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="admin-announcement">全班顶部广播公告（留空则隐藏）</Label>
                  <div className="flex gap-2">
                    <Input
                      id="admin-announcement"
                      value={announcementInput}
                      onChange={(e) => setAnnouncementInput(e.target.value)}
                      placeholder="例如：本轮自由活动 10 分钟，10:15 准时停手！"
                      maxLength={160}
                    />
                    {announcementInput && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleSaveSettings({ announcement: '' })}
                      >
                        清空
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="admin-pause-msg">暂停锁定时向学生展示的提示语</Label>
                <Input
                  id="admin-pause-msg"
                  value={pauseMsgInput}
                  onChange={(e) => setPauseMsgInput(e.target.value)}
                  maxLength={120}
                />
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label htmlFor="sw-paused" className="font-medium">
                      暂停/锁定课堂活动
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      开启后学生端锁屏提示，禁止建房、匹配、落子与提交分数
                    </p>
                  </div>
                  <Switch id="sw-paused" checked={paused} onCheckedChange={setPaused} />
                </div>

                <div className="flex items-center justify-between rounded-md border p-3">
                  <div>
                    <Label htmlFor="sw-spec" className="font-medium">
                      允许学生观战
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      关闭后正在对战的房间不允许其他同学点击观战
                    </p>
                  </div>
                  <Switch
                    id="sw-spec"
                    checked={allowSpectators}
                    onCheckedChange={setAllowSpectators}
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button disabled={savingSettings} onClick={() => void handleSaveSettings()}>
                  {savingSettings ? '正在同步...' : '保存并立即广播给全班'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: Per-Game Enable/Disable Switch */}
        <TabsContent value="games" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">小游戏开放控制</CardTitle>
              <CardDescription>
                随时按课堂主题开放或关闭指定小游戏（关闭联机游戏时会自动解散该游戏正在进行的房间）。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>游戏名称</TableHead>
                      <TableHead>模式</TableHead>
                      <TableHead>简介</TableHead>
                      <TableHead className="w-[110px] text-right">开放状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dashboard.games.map((item) => (
                      <TableRow key={item.meta.id}>
                        <TableCell className="font-medium">{item.meta.name}</TableCell>
                        <TableCell>
                          <Badge variant={item.meta.kind === 'multiplayer' ? 'default' : 'secondary'}>
                            {item.meta.kind === 'multiplayer' ? '多人联机' : '单人冲榜'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {item.meta.subtitle}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-2">
                            <span className="text-xs text-muted-foreground">
                              {item.enabled ? '开放' : '关闭'}
                            </span>
                            <Switch
                              checked={item.enabled}
                              onCheckedChange={(checked) =>
                                void handleToggleGame(item.meta.id, checked)
                              }
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Live Room Monitor & Clear All */}
        <TabsContent value="rooms" className="mt-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">全班活跃房间监控（含私密口令房）</CardTitle>
                  <CardDescription>
                    下课收心时可一键解散所有房间并清空匹配队列。
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={dashboard.rooms.length === 0 && totalQueued === 0}
                  onClick={() =>
                    setConfirmAction({
                      title: '确认一键清场？',
                      description: '此操作将立即解散所有进行中及等待中的房间，并清空全部快速匹配队列。',
                      onConfirm: async () => {
                        const res = await clearAllAdminRooms()
                        await loadDashboard()
                        flash(`已一键清场：解散 ${res.closedRooms} 个房间，清空 ${res.clearedQueues} 位排队玩家`)
                      },
                    })
                  }
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  一键清场
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {dashboard.rooms.length === 0 ? (
                <div className="rounded-md border border-dashed py-10 text-center text-sm text-muted-foreground">
                  当前没有任何活跃房间。
                </div>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[80px]">口令</TableHead>
                        <TableHead>游戏</TableHead>
                        <TableHead>房主</TableHead>
                        <TableHead>可见性</TableHead>
                        <TableHead>人数</TableHead>
                        <TableHead>状态</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dashboard.rooms.map((r) => (
                        <TableRow key={r.code}>
                          <TableCell className="font-mono font-semibold">{r.code}</TableCell>
                          <TableCell>{r.gameName}</TableCell>
                          <TableCell>{r.hostName}</TableCell>
                          <TableCell>
                            <Badge variant="outline">{r.isPublic ? '公开' : '仅口令'}</Badge>
                          </TableCell>
                          <TableCell>
                            {r.playerCount}/{r.maxPlayers}
                            {r.spectatorCount > 0 ? ` (+${r.spectatorCount}观战)` : ''}
                          </TableCell>
                          <TableCell>
                            <Badge variant={r.status === 'playing' ? 'default' : 'secondary'}>
                              {r.status === 'waiting'
                                ? '等待中'
                                : r.status === 'playing'
                                  ? '对战中'
                                  : '已结束'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                await closeAdminRoom(r.code)
                                await loadDashboard()
                                flash(`已解散房间 #${r.code}`)
                              }}
                            >
                              解散
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 4: Leaderboard Cleanup & Admin Password */}
        <TabsContent value="data" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Trophy className="h-4 w-4 text-amber-500" />
                    排行榜与历史战绩管理
                  </CardTitle>
                  <CardDescription>
                    换新班级上课时可清空单游戏或全部榜单纪录（支持剔除单条异常成绩）。
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select value={selectedLbGame} onValueChange={setSelectedLbGame}>
                    <SelectTrigger className="w-[150px]">
                      <SelectValue placeholder="选择游戏" />
                    </SelectTrigger>
                    <SelectContent>
                      {dashboard.games.map((g) => (
                        <SelectItem key={g.meta.id} value={g.meta.id}>
                          {g.meta.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!selectedLbGame}
                    onClick={() =>
                      setConfirmAction({
                        title: '清空当前游戏榜单？',
                        description: '将删除所选游戏的所有历史分数与联机胜场记录，此操作不可撤销。',
                        onConfirm: async () => {
                          await clearAdminLeaderboard(selectedLbGame)
                          await loadGameLeaderboard(selectedLbGame)
                          await loadDashboard()
                          flash('已清空该游戏的排行榜记录')
                        },
                      })
                    }
                  >
                    清空此游戏榜单
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() =>
                      setConfirmAction({
                        title: '清空全平台所有榜单与战绩？',
                        description: '将清空全部 6 款小游戏的分数与对局历史记录，适合新班级开课前重置。',
                        onConfirm: async () => {
                          await clearAdminLeaderboard('all')
                          if (selectedLbGame) await loadGameLeaderboard(selectedLbGame)
                          await loadDashboard()
                          flash('已清空全部游戏的排行榜与战绩记录')
                        },
                      })
                    }
                  >
                    清空全部榜单
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[70px]">名次</TableHead>
                      <TableHead>玩家</TableHead>
                      <TableHead className="text-right">成绩</TableHead>
                      <TableHead className="w-[90px] text-right">管理</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lbEntries.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                          该游戏暂无上榜记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      lbEntries.map((entry) => (
                        <TableRow key={entry.playerId}>
                          <TableCell className="font-mono">{entry.rank}</TableCell>
                          <TableCell>
                            {entry.nickname}
                            {entry.seat && (
                              <span className="ml-1.5 text-xs text-muted-foreground">
                                ({entry.seat})
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold">
                            {formatScore(entry.score, lbUnit)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="移除该玩家在此游戏的成绩"
                              onClick={async () => {
                                await deleteAdminPlayerScore(selectedLbGame, entry.playerId)
                                await loadGameLeaderboard(selectedLbGame)
                                await loadDashboard()
                                flash(`已移除 ${entry.nickname} 在该游戏的纪录`)
                              }}
                            >
                              <Trash2 className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Separator />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <KeyRound className="h-4 w-4" />
                修改管理员密码
              </CardTitle>
              <CardDescription>修改密码后会自动使其他设备上的旧管理员会话失效。</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleChangePassword} className="grid gap-3 sm:grid-cols-4">
                <Input
                  type="password"
                  placeholder="当前原密码"
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  required
                />
                <Input
                  type="password"
                  placeholder="新密码（至少 6 位）"
                  minLength={6}
                  maxLength={64}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  required
                />
                <Input
                  type="password"
                  placeholder="确认新密码"
                  minLength={6}
                  maxLength={64}
                  value={newPwdConfirm}
                  onChange={(e) => setNewPwdConfirm(e.target.value)}
                  required
                />
                <Button type="submit">更新密码</Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Confirmation Dialog for Destructive Admin Actions */}
      <Dialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => !open && setConfirmAction(null)}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {confirmAction?.title}
            </DialogTitle>
            <DialogDescription>{confirmAction?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmAction(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                const fn = confirmAction?.onConfirm
                setConfirmAction(null)
                if (fn) {
                  try {
                    await fn()
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '操作失败')
                  }
                }
              }}
            >
              确认执行
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
