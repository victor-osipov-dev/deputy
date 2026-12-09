// Процедурный звук без внешних ассетов: короткие сигналы для действий и событий.
// AudioContext создаётся лениво и включается только после первого жеста игрока.

const MUTE_KEY = "deputy_muted";

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      this.muted = false;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.22;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return true;
  }

  setMuted(on) {
    this.muted = !!on;
    try { localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0"); } catch {}
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.22;
  }

  toggle() {
    this.setMuted(!this.muted);
    if (!this.muted) this.play("ui");
    return this.muted;
  }

  tone(freq, dur = 0.08, type = "sine", delay = 0, vol = 0.5, slideTo = 0) {
    if (!this.unlock() || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  noise(dur = 0.1, vol = 0.3, delay = 0, freq = 1200) {
    if (!this.unlock() || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = 0.7;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t);
  }

  play(name) {
    if (!this.unlock() || this.muted) return;
    switch (String(name)) {
      case "ui":
        this.tone(520, 0.035, "square", 0, 0.18);
        break;
      case "info":
        this.tone(660, 0.07, "sine", 0, 0.32);
        this.tone(880, 0.06, "sine", 0.05, 0.22);
        break;
      case "promise":
        this.tone(440, 0.09, "triangle", 0, 0.42);
        this.tone(660, 0.1, "triangle", 0.08, 0.4);
        break;
      case "success":
        [523, 659, 784].forEach((f, i) => this.tone(f, 0.1, "sine", i * 0.07, 0.38));
        break;
      case "error":
        this.tone(200, 0.11, "sawtooth", 0, 0.28, 140);
        this.tone(150, 0.13, "square", 0.08, 0.16, 110);
        break;
      case "coin":
        this.tone(988, 0.045, "square", 0, 0.2);
        this.tone(1319, 0.07, "square", 0.04, 0.18);
        break;
      case "print":
        this.noise(0.07, 0.28, 0, 900);
        this.tone(300, 0.06, "square", 0.02, 0.2);
        this.noise(0.07, 0.22, 0.09, 1100);
        break;
      case "paper":
        this.noise(0.1, 0.3, 0, 1800);
        this.tone(720, 0.05, "triangle", 0.02, 0.15);
        break;
      case "day":
        this.tone(392, 0.16, "sine", 0, 0.3);
        this.tone(523, 0.18, "sine", 0.12, 0.26);
        break;
      case "win":
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.16, "triangle", i * 0.11, 0.38));
        break;
      case "lose":
        [392, 330, 262].forEach((f, i) => this.tone(f, 0.2, "sawtooth", i * 0.14, 0.26));
        break;
      case "tick":
        this.tone(880, 0.04, "square", 0, 0.14);
        break;
      default:
        this.tone(520, 0.04, "square", 0, 0.16);
    }
  }
}
