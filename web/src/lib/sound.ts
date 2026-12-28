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
