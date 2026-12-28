import React, { useEffect, useState } from 'react'
import { UserRound } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
import { upsertPlayerSession } from '@/lib/api'
import type { PlayerSession } from '@/lib/types'

interface ProfileDialogProps {
  open: boolean
  required?: boolean
  session: PlayerSession | null
  onOpenChange: (open: boolean) => void
  onSaved: (session: PlayerSession) => void
}

export function ProfileDialog({
  open,
  required = false,
  session,
  onOpenChange,
  onSaved,
}: ProfileDialogProps) {
  const [nickname, setNickname] = useState(session?.nickname ?? '')
  const [seat, setSeat] = useState(session?.seat ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setNickname(session?.nickname ?? '')
      setSeat(session?.seat ?? '')
      setError('')
    }
  }, [open, session])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = nickname.trim()
    if (!trimmed) {
      setError('请先输入一个昵称（例如真实姓名或代号）')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const saved = await upsertPlayerSession(trimmed, seat.trim(), session)
      onSaved(saved)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (required && !next) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        className="sm:max-w-[420px]"
        onPointerDownOutside={(e) => {
          if (required) e.preventDefault()
        }}
        onEscapeKeyDown={(e) => {
          if (required) e.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserRound className="h-5 w-5" />
            {session ? '修改玩家资料' : '欢迎来到课堂小游厅'}
          </DialogTitle>
          <DialogDescription>
            无需注册密码，填个昵称即可直接参与单人冲榜或同桌联机对战。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="player-nickname">玩家昵称 *</Label>
            <Input
              id="player-nickname"
              placeholder="例如：张三、闪电侠"
              maxLength={16}
              autoFocus
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="player-seat">座位号 / 班级（选填）</Label>
            <Input
              id="player-seat"
              placeholder="例如：3排5座 或 高一(2)班"
              maxLength={16}
              value={seat}
              onChange={(e) => setSeat(e.target.value)}
            />
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            {!required && (
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
            )}
            <Button type="submit" disabled={submitting}>
              {submitting ? '保存中...' : session ? '保存修改' : '进入游厅'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
