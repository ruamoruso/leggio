// node test-segui.mjs — simula un pianista che suona un brano (3 strofe, con errori) e verifica che l'app lo segua
import fs from 'node:fs';
import assert from 'node:assert';
import { croma, Inseguitore, Attacchi } from './segui.js';

const eventi = JSON.parse(fs.readFileSync('brano.json', 'utf8'));
const SR = 48000, N = 8192;
let seme = 7; const rnd = () => ((seme = (seme * 16807) % 2147483647) / 2147483647);

// spettro in dB di un accordo di pianoforte (armoniche decrescenti, leggermente stonate, rumore di fondo)
const cache = new Map();
function spettro(note, volume = 1) {
  const k = note.join();
  if (!cache.has(k)) {
    const x = new Float32Array(N);
    for (const m of note) for (let h = 1; h <= 6; h++) {
      const f = 440 * 2 ** ((m - 69) / 12) * h * (1 + 0.0004 * h * h), a = 0.8 ** h / h;
      for (let i = 0; i < N; i++) x[i] += a * Math.sin(2 * Math.PI * f * i / SR);
    }
    const db = new Float32Array(N / 2).fill(-100);
    for (let b = 10; b < 440; b++) {
      let re = 0, im = 0;
      for (let i = 0; i < N; i++) { const w = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), p = 2 * Math.PI * b * i / N; re += w * Math.cos(p); im -= w * Math.sin(p); }
      db[b] = 20 * Math.log10(Math.hypot(re, im) / N + 1e-9);
    }
    cache.set(k, db);
  }
  return cache.get(k).map(d => d + 20 * Math.log10(volume) + (rnd() - 0.5) * 6); // ±3 dB di rumore per bin
}

// esecuzione: 3 strofe; l'8% degli accordi non viene suonato, il 4% è preceduto da un accordo sbagliato
const segui = new Inseguitore(eventi), att = new Attacchi();
let t = 0, attesi = 0, rilevati = 0, giusti = 0, passi = 0;
const silenzio = new Float32Array(N / 2).fill(-100);
for (let s = 0; s < 3; s++) for (let j = 0; j < eventi.length; j++) {
  if (j < eventi.length - 1 && rnd() < 0.08) continue; // l'accordo finale si suona sempre
  const suona = [];
  if (rnd() < 0.04) suona.push(eventi[Math.floor(rnd() * eventi.length)].note);
  suona.push(eventi[j].note);
  for (const note of suona) {
    attesi++;
    att.frame(silenzio.map(d => d + (rnd() - 0.5) * 6), (t += 0.05));
    // 8 frame: attacco forte, poi il suono si spegne
    for (let f = 0; f < 8; f++) {
      const db = spettro(note, 0.85 ** f);
      if (att.frame(db, (t += 0.05)) && f < 2) {
        rilevati++;
        segui.attacco(croma(db, SR, N));
      }
    }
  }
  passi++;
  if (segui.pos === j && segui.strofa === s) giusti++;
  else if (process.env.DEBUG) console.log(`strofa ${s + 1} accordo ${j} (${eventi[j].nomi.join(' ')}): l'app è a ${segui.pos}`);
}

console.log(`attacchi rilevati ${rilevati}/${attesi}, posizione giusta ${giusti}/${passi} (${(100 * giusti / passi).toFixed(1)}%), strofa finale ${segui.strofa + 1}, posizione finale ${segui.pos}/${eventi.length - 1}`);
assert(rilevati / attesi > 0.95, 'troppi attacchi persi');
assert(giusti / passi > 0.9, 'si perde troppo spesso');
assert.equal(segui.strofa, 2);
assert.equal(segui.pos, eventi.length - 1);
console.log('ok');
