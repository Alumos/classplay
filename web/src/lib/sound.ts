const MUTE_KEY = 'classplay_sound_muted_v1'

let audioCtx: AudioContext | null = null

export function isSoundMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
  } catch {
    // Ignore storage errors.
  }
}

function getCtx(): AudioContext | null {
  if (isSoundMuted()) return null
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    if (!audioCtx) {
      audioCtx = new Ctor()
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume()
    }
    return audioCtx
  } catch {
    return null
  }
}

function playTone(
  freq: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  gainPeak = 0.08,
  delaySec = 0,
): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const now = ctx.currentTime + delaySec
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, now)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + durationSec + 0.02)
  } catch {
    // Ignore browser autoplay restrictions.
  }
}

export function playTurnChime(): void {
  playTone(587.33, 0.14, 'sine', 0.07, 0) // D5
  playTone(880, 0.22, 'sine', 0.08, 0.11) // A5
}

export function playUrgentAlert(): void {
  playTone(740, 0.12, 'triangle', 0.09, 0)
  playTone(587.33, 0.16, 'triangle', 0.09, 0.12)
}

export function playStepTick(): void {
  playTone(520, 0.055, 'triangle', 0.05, 0)
}

export function playDiceRoll(): void {
  playTone(320, 0.045, 'square', 0.03, 0)
  playTone(420, 0.045, 'square', 0.03, 0.06)
  playTone(540, 0.05, 'square', 0.035, 0.12)
}

export function playCapturePop(): void {
  playTone(300, 0.09, 'sawtooth', 0.06, 0)
  playTone(620, 0.16, 'triangle', 0.07, 0.07)
}

export function playVictoryFanfare(): void {
  playTone(523.25, 0.14, 'triangle', 0.07, 0)
  playTone(659.25, 0.14, 'triangle', 0.07, 0.12)
  playTone(783.99, 0.26, 'triangle', 0.08, 0.24)
}

// --- Realistic offline billiard acoustics (Chrome 109+ Web Audio API) ---

let cachedNoiseBuf: AudioBuffer | null = null

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuf && cachedNoiseBuf.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuf
  }
  const len = Math.floor(ctx.sampleRate * 0.12)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1
  }
  cachedNoiseBuf = buf
  return buf
}

export function playCueStrike(power = 0.5): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const p = Math.max(0.1, Math.min(1, power))
    const now = ctx.currentTime

    // Leather tip crisp click
    const src = ctx.createBufferSource()
    src.buffer = getNoiseBuffer(ctx)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(1450 + p * 750, now)
    bp.Q.setValueAtTime(1.8, now)
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.0001, now)
    nGain.gain.exponentialRampToValueAtTime(0.09 + p * 0.12, now + 0.003)
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028)
    src.connect(bp)
    bp.connect(nGain)
    nGain.connect(ctx.destination)
    src.start(now)
    src.stop(now + 0.035)

    // Ash shaft woody thump
    const osc = ctx.createOscillator()
    const oGain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(240 + p * 90, now)
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.045)
    oGain.gain.setValueAtTime(0.0001, now)
    oGain.gain.exponentialRampToValueAtTime(0.06 + p * 0.09, now + 0.004)
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05)
    osc.connect(oGain)
    oGain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.06)
  } catch {
    // Ignore autoplay errors
  }
}

export function playBallClack(intensity = 0.6): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const amp = Math.max(0.08, Math.min(1, intensity))
    const now = ctx.currentTime
    const jitter = 0.96 + Math.random() * 0.08

    // Sharp phenolic resin impulse transient
    const src = ctx.createBufferSource()
    src.buffer = getNoiseBuffer(ctx)
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.setValueAtTime(2100, now)
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.0001, now)
    nGain.gain.exponentialRampToValueAtTime(0.08 + amp * 0.16, now + 0.0015)
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016)
    src.connect(hp)
    hp.connect(nGain)
    nGain.connect(ctx.destination)
    src.start(now)
    src.stop(now + 0.022)

    // Dual glassy/woody ball resonance partials
    for (const [freq, ratio, dur] of [
      [2580 * jitter, 0.055 + amp * 0.09, 0.026],
      [4280 * jitter, 0.03 + amp * 0.06, 0.019],
    ] as const) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now)
      g.gain.setValueAtTime(0.0001, now)
      g.gain.exponentialRampToValueAtTime(ratio, now + 0.0015)
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
      osc.connect(g)
      g.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + dur + 0.005)
    }
  } catch {
    // Ignore autoplay errors
  }
}

export function playRailThud(intensity = 0.5): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const amp = Math.max(0.1, Math.min(1, intensity))
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const lp = ctx.createBiquadFilter()
    const g = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(145 + amp * 40, now)
    osc.frequency.exponentialRampToValueAtTime(66, now + 0.055)
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(340, now)
    g.gain.setValueAtTime(0.0001, now)
    g.gain.exponentialRampToValueAtTime(0.05 + amp * 0.11, now + 0.005)
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.062)
    osc.connect(lp)
    lp.connect(g)
    g.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.07)
  } catch {
    // Ignore autoplay errors
  }
}

export function playPocketDrop(): void {
  const ctx = getCtx()
  if (!ctx) return
  try {
    const now = ctx.currentTime
    // Leather rim tap + hollow drop roll
    const hits: Array<[number, number, number, number]> = [
      [0, 380, 0.05, 0.032],
      [0.055, 165, 0.085, 0.09],
      [0.12, 245, 0.045, 0.048],
    ]
    for (const [delay, freq, peak, dur] of hits) {
      const t = now + delay
      const osc = ctx.createOscillator()
      const lp = ctx.createBiquadFilter()
      const g = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, t)
      osc.frequency.exponentialRampToValueAtTime(freq * 0.52, t + dur)
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(620, t)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(peak, t + 0.005)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      osc.connect(lp)
      lp.connect(g)
      g.connect(ctx.destination)
      osc.start(t)
      osc.stop(t + dur + 0.01)
    }
  } catch {
    // Ignore autoplay errors
  }
}
