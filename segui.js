// Ascolto e inseguimento dello spartito. Funzioni pure: girano nel browser e nei test in Node.

const norma = c => { const n = Math.hypot(...c) || 1; for (let i = 0; i < 12; i++) c[i] /= n; return c; };
const dot = (a, b) => { let s = 0; for (let i = 0; i < 12; i++) s += a[i] * b[i]; return s; };

// Cromagramma atteso di un accordo: ogni nota più le armoniche che il pianoforte fa sentire (quinta, terza)
export function modello(note) {
  const c = new Float32Array(12);
  for (const m of note) { c[m % 12] += 1; c[(m + 7) % 12] += 0.4; c[(m + 4) % 12] += 0.15; }
  return norma(c);
}

// Cromagramma sentito, dallo spettro in dB di un AnalyserNode (o di una FFT qualsiasi)
export function croma(db, sampleRate, fftSize, out = new Float32Array(12)) {
  out.fill(0);
  const hz = sampleRate / fftSize;
  for (let i = Math.ceil(80 / hz), fine = Math.min(db.length, 2500 / hz); i < fine; i++) {
    const a = 10 ** (db[i] / 20);
    const midi = Math.round(69 + 12 * Math.log2(i * hz / 440));
    out[((midi % 12) + 12) % 12] += a;
  }
  return norma(out);
}

// Rilevatore di attacchi: aumento improvviso di energia nello spettro (spectral flux).
// sensibilità: più alta = più attacchi. ponytail: soglia adattiva semplice, da tarare sul pianoforte vero
export class Attacchi {
  constructor() { this.prec = null; this.media = 0; this.ultimo = -1e9; this.sensibilita = 1; }
  frame(db, t) {
    let flusso = 0, energia = 0;
    const lin = Float32Array.from(db, d => 10 ** (d / 20));
    if (this.prec) for (let i = 4; i < lin.length / 4; i++) { const d = lin[i] - this.prec[i]; if (d > 0) flusso += d; energia += lin[i]; }
    this.prec = lin;
    const attacco = flusso > (this.media * 2.2 + 1e-4) / this.sensibilita && t - this.ultimo > 0.12 && flusso > energia * 0.15;
    this.media = this.media * 0.95 + flusso * 0.05;
    if (attacco) this.ultimo = t;
    return attacco;
  }
}

// Segue la posizione: a ogni attacco sceglie, fra i prossimi accordi, quello che somiglia di più a quanto sentito.
// Saltare accordi costa un po' (legature, note non suonate); dopo l'ultimo accordo si riparte dall'inizio (strofa dopo).
export class Inseguitore {
  constructor(eventi, { avanti = 5, soglia = 0.55 } = {}) {
    this.n = eventi.length; this.mod = eventi.map(e => modello(e.note));
    this.avanti = avanti; this.soglia = soglia;
    this.pos = -1; this.strofa = 0;
  }
  attacco(c) {
    let best = -1, bs = -Infinity;
    for (let k = this.pos < 0 ? 1 : 0; k <= this.avanti; k++) {
      const j = (this.pos + k) % this.n;
      const s = dot(c, this.mod[j]) - 0.05 * Math.max(0, k - 1) - (k === 0 ? 0.04 : 0);
      if (s > bs) { bs = s; best = j; }
    }
    if (bs < this.soglia) return this.pos; // non somiglia a niente: ignoro (rumore, nota sbagliata)
    if (best < this.pos) this.strofa++;
    this.pos = best;
    return best;
  }
  vai(j) { this.pos = j; }
}
