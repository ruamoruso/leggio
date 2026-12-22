import * as pdfjs from './vendor/pdf.min.js';
import { leggiPagina, analizza } from './estrai.js';
import { croma, Attacchi, Inseguitore } from './segui.js';

pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';

const $ = s => document.querySelector(s);
const ui = {
  file: $('#file'), numero: $('#numero'), vai: $('#vai'), ascolta: $('#ascolta'), ascoltaTesto: $('#ascolta-testo'),
  puntino: $('#puntino'), stato: $('#stato'), sens: $('#sens'), avviso: $('#avviso'), fogli: $('#fogli'), vuoto: $('#vuoto'),
};

let doc = null, brano = null, segui = null, audio = null, corrente = -1, prima = 0, disegno = 0;

// ---------- avvisi e stato ----------
function avviso(testo, { errore = false, azione, fai } = {}) {
  ui.avviso.hidden = !testo;
  ui.avviso.className = errore ? 'errore' : '';
  ui.avviso.querySelector('p').textContent = testo ?? '';
  const b = ui.avviso.querySelector('button');
  b.hidden = !azione; b.textContent = azione ?? ''; b.onclick = fai;
}
function stato() {
  if (!brano) return;
  const e = brano.eventi[corrente];
  ui.stato.innerHTML = `<strong>Brano ${brano.n}</strong> · strofa ${segui.strofa + 1}` + (e ? ` · battuta ${e.battuta}` : ' · tocca una battuta per partire da lì');
}

// ---------- PDF e ricerca del brano ----------
ui.file.onchange = async () => {
  const f = ui.file.files[0];
  if (!f) return;
  avviso('Apro il PDF…');
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), fontExtraProperties: true }).promise;
  } catch {
    doc = null;
    return avviso('Non riesco ad aprire questo file. Dev\'essere un PDF: prova a scaricarlo di nuovo.', { errore: true });
  }
  numeri.clear();
  ui.numero.disabled = ui.vai.disabled = false;
  ui.stato.textContent = `${f.name} · ${doc.numPages} pagine`;
  avviso(null);
  ui.vuoto.querySelector('h1').textContent = 'Quale brano?';
  ui.vuoto.querySelector('p').textContent = 'Scrivi il numero in alto e tocca Vai.';
  ui.vuoto.querySelector('.btn').hidden = true;
  ui.numero.value ||= localStorage.ultimoBrano ?? '';
  ui.numero.focus();
};

// numero del brano che comincia a pagina p (il numero grande in alto a sinistra), o null
const numeri = new Map();
async function numeroIn(p) {
  if (!numeri.has(p)) {
    const page = await doc.getPage(p);
    const top = page.view[3];
    const { items } = await page.getTextContent();
    // pdf.js può spezzare "19" in "1" e "9": unisco le cifre grandi in alto a sinistra
    const cifre = items.filter(i => /^\d+$/.test(i.str.trim()) && i.transform[5] > top - 80 && i.transform[4] < page.view[0] + 70 && Math.abs(i.transform[3]) >= 14)
      .sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str.trim()).join('');
    numeri.set(p, cifre ? +cifre : null);
  }
  return numeri.get(p);
}
async function branoAl(p) {
  for (let q = p; q >= Math.max(1, p - 4); q--) { const n = await numeroIn(q); if (n != null) return n; }
  return 0;
}
// i brani sono in ordine: ricerca binaria, poi le pagine di continuazione fino al brano dopo
async function trovaBrano(n) {
  let lo = 1, hi = doc.numPages;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (await branoAl(mid) >= n) hi = mid; else lo = mid + 1; }
  if (await numeroIn(lo) !== n) return null;
  let fine = lo;
  while (fine < doc.numPages && fine - lo < 4 && await numeroIn(fine + 1) == null) fine++;
  return [lo, fine];
}

async function apriBrano() {
  const n = parseInt(ui.numero.value, 10);
  if (!doc || !n) return ui.numero.focus();
  ui.vai.disabled = true;
  avviso(`Cerco il brano ${n}…`);
  try {
    const r = await trovaBrano(n);
    if (!r) return avviso(`Il brano ${n} non è in questo PDF. Controlla il numero.`, { errore: true });
    avviso(`Leggo le note del brano ${n}…`);
    const pagine = [];
    for (let p = r[0]; p <= r[1]; p++) pagine.push(await doc.getPage(p));
    const lette = [];
    for (const pg of pagine) lette.push(await leggiPagina(pg, pdfjs.OPS));
    const eventi = analizza(lette);
    if (!eventi.length) return avviso('In queste pagine non trovo note leggibili. Serve un PDF impaginato al computer, non una scansione.', { errore: true });
    // si volta all'inizio dell'ultima battuta di ogni pagina
    const volta = pagine.map((_, ip) => {
      const qui = eventi.filter(e => e.pagina === ip);
      return eventi.indexOf(qui.find(e => e.battuta === qui.at(-1)?.battuta));
    });
    brano = { n, pagine, eventi, volta };
    segui = new Inseguitore(eventi);
    corrente = -1; prima = 0;
    localStorage.ultimoBrano = n;
    ui.ascolta.disabled = false;
    ui.ascolta.classList.toggle('primario', !audio);
    avviso(null);
    stato();
    await disegna();
  } catch (e) {
    console.error(e);
    avviso(`Non sono riuscito a leggere il brano ${n}. Riprova; se succede ancora, riapri il PDF.`, { errore: true, azione: 'Riprova', fai: apriBrano });
  } finally {
    ui.vai.disabled = false;
  }
}
ui.vai.onclick = apriBrano;
ui.numero.onkeydown = e => { if (e.key === 'Enter') { ui.numero.blur(); apriBrano(); } };

// ---------- disegno delle pagine ----------
const quante = () => (innerWidth > innerHeight * 1.1 && brano.pagine.length > 1 ? 2 : 1);

async function disegna() {
  const id = ++disegno;
  const n = quante();
  prima = Math.max(0, Math.min(prima, brano.pagine.length - n));
  const W = ui.fogli.clientWidth, H = ui.fogli.clientHeight, gap = 6, dpr = devicePixelRatio || 1;
  const fogli = [];
  for (let ip = prima; ip < prima + n; ip++) {
    const page = brano.pagine[ip], v1 = page.getViewport({ scale: 1 });
    const scale = Math.min((W - gap * (n - 1)) / n / v1.width, H / v1.height);
    const vp = page.getViewport({ scale });
    const div = document.createElement('div');
    div.className = 'foglio';
    div.style.width = `${vp.width}px`; div.style.height = `${vp.height}px`;
    div.ip = ip; div.vp = vp;
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width * dpr); cv.height = Math.round(vp.height * dpr);
    const b = document.createElement('div'), a = document.createElement('div');
    b.className = 'battuta'; a.className = 'accordo';
    div.append(cv, b, a);
    div.onclick = ev => tocca(div, ev);
    fogli.push([div, page.render({ canvasContext: cv.getContext('2d'), viewport: page.getViewport({ scale: scale * dpr }) }).promise]);
  }
  if (id !== disegno) return;
  ui.fogli.replaceChildren(...fogli.map(f => f[0]));
  evidenzia();
  await Promise.all(fogli.map(f => f[1]));
}

function evidenzia() {
  const e = brano.eventi[corrente];
  for (const div of ui.fogli.querySelectorAll('.foglio')) {
    const [b, a] = div.querySelectorAll('div');
    b.hidden = a.hidden = !e || e.pagina !== div.ip;
    if (b.hidden) continue;
    const box = (el, x0, x1) => {
      const [l, t] = div.vp.convertToViewportPoint(x0, e.yTop), [r, bt] = div.vp.convertToViewportPoint(x1, e.yBot);
      Object.assign(el.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${bt - t}px` });
    };
    box(b, e.bx0, e.bx1);
    box(a, e.x - 2, e.x + 9);
  }
}

// la pagina da mostrare: quella dell'accordo corrente, ma all'ultima battuta già la successiva
function vaiA(j) {
  corrente = j;
  const e = brano.eventi[j];
  let p = e.pagina;
  if (j >= brano.volta[p]) p = p + 1 < brano.pagine.length ? p + 1 : 0;
  const n = quante();
  if (p < prima || p >= prima + n) { prima = n === 2 ? Math.min(p, brano.pagine.length - 2) : p; disegna(); }
  else evidenzia();
  stato();
}

// tocco sullo spartito: riparti dall'accordo toccato
function tocca(div, ev) {
  const r = div.getBoundingClientRect();
  const [x, y] = div.vp.convertToPdfPoint(ev.clientX - r.left, ev.clientY - r.top);
  const qui = brano.eventi.map((e, j) => ({ e, j })).filter(({ e }) => e.pagina === div.ip);
  if (!qui.length) return;
  const dist = ({ e }) => (y > e.yTop || y < e.yBot ? 1000 + Math.min(Math.abs(y - e.yTop), Math.abs(y - e.yBot)) : 0) + Math.abs(x - e.x);
  const { j } = qui.reduce((m, c) => (dist(c) < dist(m) ? c : m));
  segui.vai(j);
  corrente = j; evidenzia(); stato();
}

let ridisegna;
addEventListener('resize', () => { if (brano) { clearTimeout(ridisegna); ridisegna = setTimeout(disegna, 150); } });

// ---------- microfono ----------
ui.sens.value = localStorage.sensibilita ?? 1;
ui.sens.oninput = () => { localStorage.sensibilita = ui.sens.value; if (audio) audio.att.sensibilita = +ui.sens.value; };

async function ascolta() {
  if (audio) return ferma();
  if (!navigator.mediaDevices?.getUserMedia) return avviso('Il microfono funziona solo se la pagina è aperta da un indirizzo https.', { errore: true });
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    return avviso('Senza microfono non posso seguirti. Su iPhone: Impostazioni › App › Safari › Microfono › Consenti, poi riprova.', { errore: true, azione: 'Riprova', fai: ascolta });
  }
  const ctx = new AudioContext();
  await ctx.resume();
  const an = ctx.createAnalyser();
  an.fftSize = 8192; an.smoothingTimeConstant = 0;
  ctx.createMediaStreamSource(stream).connect(an);
  const att = new Attacchi();
  att.sensibilita = +ui.sens.value;
  audio = { ctx, stream, an, att, db: new Float32Array(an.frequencyBinCount), attesa: 0, wake: await navigator.wakeLock?.request('screen').catch(() => null) };
  ui.ascolta.classList.add('attivo'); ui.ascolta.classList.remove('primario');
  ui.ascoltaTesto.textContent = 'Stop';
  avviso(null);
  ciclo();
}

function ciclo() {
  if (!audio) return;
  const { an, ctx, att, db } = audio;
  an.getFloatFrequencyData(db);
  const t = ctx.currentTime;
  if (att.frame(db, t)) audio.attesa = t + 0.1; // aspetto che la finestra di analisi contenga il nuovo accordo
  if (audio.attesa && t >= audio.attesa) {
    audio.attesa = 0;
    ui.puntino.classList.add('colpo'); setTimeout(() => ui.puntino.classList.remove('colpo'), 120);
    const prec = segui.pos, j = segui.attacco(croma(db, ctx.sampleRate, an.fftSize));
    if (j !== prec && j >= 0) vaiA(j);
  }
  requestAnimationFrame(ciclo);
}

function ferma() {
  audio.stream.getTracks().forEach(t => t.stop());
  audio.ctx.close();
  audio.wake?.release();
  audio = null;
  ui.ascolta.classList.remove('attivo'); ui.ascolta.classList.add('primario');
  ui.ascoltaTesto.textContent = 'Ascolta';
}
ui.ascolta.onclick = ascolta;

// tornando sulla pagina (iOS sospende audio e blocco schermo quando esci)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !audio) return;
  await audio.ctx.resume();
  audio.wake = await navigator.wakeLock?.request('screen').catch(() => null);
});
