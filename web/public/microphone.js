// Hands on what the microphone hears, in pieces of 20 ms, as whole numbers.
registerProcessor('microphone', class extends AudioWorkletProcessor {
  piece = new Int16Array(960)
  n = 0
  process([[sound]]) {
    if (sound) for (const v of sound) {
      this.piece[this.n++] = Math.max(-32768, Math.min(32767, Math.round(v * 32768)))
      if (this.n === 960) { this.port.postMessage(this.piece, [this.piece.buffer]); this.piece = new Int16Array(960); this.n = 0 }
    }
    return true
  }
})
