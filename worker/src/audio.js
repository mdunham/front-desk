// Twilio speaks 8 kHz mu-law. Gemini hears 16 kHz PCM and speaks 24 kHz PCM.
const DEC = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const t = (((u & 0x0f) << 3) + 0x84) << ((u & 0x70) >> 4);
  DEC[i] = u & 0x80 ? 0x84 - t : t - 0x84;
}
export const decodeMulaw = (bytes) => Int16Array.from(bytes, (b) => DEC[b]);

export function encodeMulaw(s) {
  const sign = s < 0 ? 0x80 : 0;
  let m = Math.min(Math.abs(s), 32635) + 0x84;
  let e = 7;
  for (let mask = 0x4000; e > 0 && !(m & mask); mask >>= 1) e--;
  return ~(sign | (e << 4) | ((m >> (e + 3)) & 0x0f)) & 0xff;
}

export class Up2 {
  last = 0;
  run(x) {
    const out = new Int16Array(x.length * 2);
    for (let i = 0; i < x.length; i++) {
      out[2 * i] = (this.last + x[i]) >> 1;
      out[2 * i + 1] = x[i];
      this.last = x[i];
    }
    return out;
  }
}

// Low-pass at 3.4 kHz, then keep every third sample. State carries across chunks so there are no clicks.
const N = 31;
const TAPS = (() => {
  const fc = 3400 / 24000;
  const h = Array.from({ length: N }, (_, n) => {
    const k = n - (N - 1) / 2;
    const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k);
    return sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * n) / (N - 1)));
  });
  const sum = h.reduce((a, b) => a + b);
  return h.map((v) => v / sum);
})();
export class Down3 {
  tail = new Int16Array(N - 1);
  reset() { this.tail = new Int16Array(N - 1); }
  run(x) {
    const buf = new Int16Array(this.tail.length + x.length);
    buf.set(this.tail);
    buf.set(x, this.tail.length);
    const out = [];
    let i = 0;
    for (; i + N <= buf.length; i += 3) {
      let a = 0;
      for (let k = 0; k < N; k++) a += buf[i + k] * TAPS[k];
      out.push(encodeMulaw(Math.max(-32768, Math.min(32767, Math.round(a)))));
    }
    this.tail = buf.slice(i);
    return Uint8Array.from(out);
  }
}

export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function toB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export const pcmBytes = (x) => new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
export const bytesPcm = (b) => new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1)));
