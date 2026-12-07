// Lightweight Web Audio API sound effects (no external audio files needed)
let ctx: AudioContext | null = null
let muted = false

function getCtx(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null
  if (!ctx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (AudioCtx) ctx = new AudioCtx()
  }
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume()
  }
  return ctx
}

export function setSoundMuted(v: boolean): void {
  muted = v
}

export function isSoundMuted(): boolean {
  return muted
}

function beep(freq: number, duration: number, type: OscillatorType = 'sine', gainVal = 0.08, delay = 0) {
  const c = getCtx()
  if (!c) return
  const now = c.currentTime + delay
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  gain.gain.setValueAtTime(gainVal, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration)
  osc.connect(gain)
  gain.connect(c.destination)
  osc.start(now)
  osc.stop(now + duration)
}

export function playTap(): void {
  beep(520, 0.045, 'triangle', 0.05)
}

export function playBackspace(): void {
  beep(320, 0.05, 'triangle', 0.045)
}

export function playSubmit(): void {
  beep(440, 0.07, 'sine', 0.06, 0)
  beep(587, 0.09, 'sine', 0.06, 0.06)
}

export function playSolveFanfare(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5]
  notes.forEach((n, i) => beep(n, 0.22, 'triangle', 0.09, i * 0.08))
}

export function playVictoryFanfare(): void {
  const chord = [
    { f: 523.25, d: 0.16, t: 0 },
    { f: 659.25, d: 0.16, t: 0.09 },
    { f: 783.99, d: 0.16, t: 0.18 },
    { f: 1046.5, d: 0.28, t: 0.27 },
    { f: 783.99, d: 0.14, t: 0.44 },
    { f: 1046.5, d: 0.42, t: 0.56 },
    { f: 1318.5, d: 0.45, t: 0.56 },
  ]
  chord.forEach((n) => beep(n.f, n.d, 'triangle', 0.09, n.t))
}

export function playError(): void {
  beep(200, 0.14, 'sawtooth', 0.05)
}
