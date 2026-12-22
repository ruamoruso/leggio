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

// Segue la posizione: tiene un punteggio per ogni accordo (Viterbi a memoria corta) così una nota sbagliata non basta
// a far scappare avanti. Saltare accordi costa un po' (legature, note non suonate); dopo l'ultimo si riparte (strofa dopo).
export class Inseguitore {
  constructor(eventi, { avanti = 5, soglia = 0.55, memoria = 0.9 } = {}) {
    this.n = eventi.length; this.mod = eventi.map(e => modello(e.note));
    this.avanti = avanti; this.soglia = soglia; this.memoria = memoria;
    this.strofa = 0; this.vai(-1);
  }
  attacco(c) {
    const n = this.n, p = this.punti, sim = this.mod.map(m => dot(c, m));
    let vicino = 0;
    for (let k = 0; k <= this.avanti; k++) vicino = Math.max(vicino, sim[(this.pos + k + n) % n]);
    if (vicino < this.soglia) return this.pos; // non somiglia a niente: ignoro (rumore, nota sbagliata)
    const nuovi = new Float64Array(n);
    let best = 0;
    for (let j = 0; j < n; j++) {
      let m = -Infinity;
      for (let k = 0; k <= this.avanti; k++) m = Math.max(m, p[(j - k + n) % n] - (k === 0 ? 0.04 : 0.05 * (k - 1)));
      nuovi[j] = this.memoria * m + sim[j];
      if (nuovi[j] > nuovi[best]) best = j;
    }
    this.punti = nuovi;
    if (this.pos >= 0 && best < this.pos - n / 2) this.strofa++;
    this.pos = best;
    return best;
  }
  // j = -1: prima del primo accordo
  vai(j) {
    this.pos = j;
    this.punti = new Float64Array(this.n).fill(-Infinity);
    this.punti[(j + this.n) % this.n] = 0;
  }
}
