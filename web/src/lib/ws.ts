import type { PlayerSession } from './types'

export type WSStatus = 'disconnected' | 'connecting' | 'connected'

export interface WSEnvelope {
  type: string
  payload?: unknown
}

export interface WSClientOptions {
  session: PlayerSession
  onStatusChange: (status: WSStatus) => void
  onMessage: (env: WSEnvelope) => void
}

export class WSClient {
  private ws: WebSocket | null = null
  private opts: WSClientOptions
  private closedByUser = false
  private reconnectTimer: number | null = null
  private pingTimer: number | null = null
  private retryMs = 1000

  constructor(opts: WSClientOptions) {
    this.opts = opts
  }

  connect(): void {
    this.closedByUser = false
    this.openSocket()
  }

  disconnect(): void {
    this.closedByUser = true
    this.clearTimers()
    if (this.ws) {
      this.ws.onclose = null
      this.ws.close()
      this.ws = null
    }
    this.opts.onStatusChange('disconnected')
  }

  send(type: string, payload?: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false
    }
    this.ws.send(JSON.stringify(payload === undefined ? { type } : { type, payload }))
    return true
  }

  private openSocket(): void {
    this.clearTimers()
    this.opts.onStatusChange('connecting')

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const params = new URLSearchParams({
      playerId: this.opts.session.id,
      token: this.opts.session.token,
    })
    const url = `${proto}//${window.location.host}/ws?${params.toString()}`
    const socket = new WebSocket(url)
    this.ws = socket

    socket.onopen = () => {
      this.retryMs = 1000
      this.opts.onStatusChange('connected')
      this.pingTimer = window.setInterval(() => {
        this.send('ping')
      }, 20000)
    }

    socket.onmessage = (ev) => {
      try {
        const env = JSON.parse(String(ev.data)) as WSEnvelope
        if (env.type === 'pong') return
        this.opts.onMessage(env)
      } catch {
        // Ignore malformed server frame.
      }
    }

    socket.onerror = () => {
      // onclose will trigger reconnection.
    }

    socket.onclose = () => {
      this.clearTimers()
      this.ws = null
      this.opts.onStatusChange('disconnected')
      if (!this.closedByUser) {
        const delay = this.retryMs
        this.retryMs = Math.min(this.retryMs * 1.5, 6000)
        this.reconnectTimer = window.setTimeout(() => {
          this.openSocket()
        }, delay)
      }
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }
}
