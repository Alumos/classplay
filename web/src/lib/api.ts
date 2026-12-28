import type {
  AdminDashboard,
  AdminGameInfo,
  AdminStatus,
  GameMeta,
  LeaderboardEntry,
  LobbySnapshot,
  MatchRecord,
  PlayerSession,
  ServerInfo,
} from './types'

const STORAGE_KEY = 'classplay_player_session_v1'

export function loadStoredSession(): PlayerSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PlayerSession>
    if (parsed.id && parsed.token && parsed.nickname) {
      return {
        id: parsed.id,
        token: parsed.token,
        nickname: parsed.nickname,
        seat: parsed.seat ?? '',
      }
    }
  } catch {
    // Ignore malformed localStorage entries.
  }
  return null
}

export function saveStoredSession(session: PlayerSession): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    // Ignore quota errors in restricted lab profiles.
  }
}

async function requestJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`)
  }
  return data
}

export function fetchServerInfo(): Promise<ServerInfo> {
  return requestJSON<ServerInfo>('/api/info')
}

export function fetchLobby(): Promise<LobbySnapshot> {
  return requestJSON<LobbySnapshot>('/api/lobby')
}

export async function upsertPlayerSession(
  nickname: string,
  seat: string,
  existing?: PlayerSession | null,
): Promise<PlayerSession> {
  const res = await requestJSON<{ player: PlayerSession }>('/api/player/session', {
    method: 'POST',
    body: JSON.stringify({
      id: existing?.id ?? '',
      token: existing?.token ?? '',
      nickname,
      seat,
    }),
  })
  saveStoredSession(res.player)
  return res.player
}

export interface LeaderboardResponse {
  game: GameMeta
  entries: LeaderboardEntry[]
  recentMatches: MatchRecord[]
}

export function fetchLeaderboard(gameId: string, limit = 20): Promise<LeaderboardResponse> {
  return requestJSON<LeaderboardResponse>(
    `/api/games/${encodeURIComponent(gameId)}/leaderboard?limit=${limit}`,
  )
}

export function submitSoloScore(
  gameId: string,
  session: PlayerSession,
  score: number,
  meta: Record<string, unknown>,
): Promise<{ savedScore: number; entries: LeaderboardEntry[] }> {
  return requestJSON(`/api/games/${encodeURIComponent(gameId)}/score`, {
    method: 'POST',
    headers: {
      'X-Player-Id': session.id,
      'X-Player-Token': session.token,
    },
    body: JSON.stringify({ score, meta }),
  })
}

// --- Teacher Admin Control APIs ---

export function fetchAdminStatus(): Promise<AdminStatus> {
  return requestJSON<AdminStatus>('/api/admin/status')
}

export function setupAdminAccount(username: string, password: string): Promise<{ username: string; message: string }> {
  return requestJSON('/api/admin/setup', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function loginAdmin(username: string, password: string): Promise<{ username: string }> {
  return requestJSON('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function logoutAdmin(): Promise<{ ok: boolean }> {
  return requestJSON('/api/admin/logout', { method: 'POST' })
}

export function fetchAdminDashboard(): Promise<AdminDashboard> {
  return requestJSON<AdminDashboard>('/api/admin/dashboard')
}

export function updateAdminSettings(payload: {
  title?: string
  allowSpectators?: boolean
  paused?: boolean
  pauseMessage?: string
  announcement?: string
}): Promise<{ settings: AdminDashboard['settings'] }> {
  return requestJSON('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function toggleAdminGame(gameId: string, enabled: boolean): Promise<{ games: AdminGameInfo[] }> {
  return requestJSON(`/api/admin/games/${encodeURIComponent(gameId)}/toggle`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  })
}

export function closeAdminRoom(code: string): Promise<{ closed: boolean }> {
  return requestJSON(`/api/admin/rooms/${encodeURIComponent(code)}`, {
    method: 'DELETE',
  })
}

export function clearAllAdminRooms(): Promise<{ closedRooms: number; clearedQueues: number }> {
  return requestJSON('/api/admin/rooms/clear', { method: 'POST' })
}

export function clearAdminLeaderboard(gameId: string): Promise<{ cleared: string; stats: AdminDashboard['stats'] }> {
  return requestJSON(`/api/admin/leaderboard/${encodeURIComponent(gameId)}`, {
    method: 'DELETE',
  })
}

export function deleteAdminPlayerScore(gameId: string, playerId: string): Promise<{ deleted: boolean }> {
  return requestJSON(
    `/api/admin/leaderboard/${encodeURIComponent(gameId)}/player/${encodeURIComponent(playerId)}`,
    { method: 'DELETE' },
  )
}

export function changeAdminPassword(oldPassword: string, newPassword: string): Promise<{ message: string }> {
  return requestJSON('/api/admin/password', {
    method: 'POST',
    body: JSON.stringify({ oldPassword, newPassword }),
  })
}
