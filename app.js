import * as pdfjs from './vendor/pdf.min.js';
import { leggiPagina, analizza } from './estrai.js';
import { croma, Attacchi, Inseguitore } from './segui.js';

pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';

const $ = s => document.querySelector(s);
const ui = {
  file: $('#file'), numero: $('#numero'), vai: $('#vai'), ascolta: $('#ascolta'), ascoltaTesto: $('#ascolta-testo'),
  puntino: $('#puntino'), stato: $('#stato'), sens: $('#sens'), avviso: $('#avviso'), fogli: $('#fogli'),
  meno: $('#meno'), piu: $('#piu'), spartiti: $('#spartiti'), pannello: $('#pannello'), elenco: $('#elenco'), nessuno: $('#nessuno'),
};

let doc = null, nome = '', daSalvare = null, brano = null, segui = null, audio = null, corrente = -1, disegno = 0;

// ---------- avvisi e stato ----------
// azioni: [{ testo, fai, primario }]
function avviso(testo, { errore = false, azioni = [] } = {}) {
  ui.avviso.hidden = !testo;
  ui.avviso.className = errore ? 'errore' : '';
  ui.avviso.querySelector('p').textContent = testo ?? '';
  ui.avviso.querySelector('span').replaceChildren(...azioni.map(a => {
    const b = document.createElement('button');
    b.textContent = a.testo; b.onclick = a.fai; if (a.primario) b.className = 'primario';
    return b;
  }));
}
function stato() {
  if (!brano) return;
  const e = brano.eventi[corrente];
  const titolo = brano.n ? `Brano ${brano.n}` : nome;
  ui.stato.innerHTML = '';
  const t = document.createElement('strong'); t.textContent = titolo;
  ui.stato.append(t, ` · strofa ${segui.strofa + 1}` + (e ? ` · battuta ${e.battuta}` : ' · tocca una battuta per partire da lì'));
}

// ---------- spartiti salvati sul telefono (IndexedDB) ----------
const archivio = new Promise((ok, ko) => {
  const r = indexedDB.open('leggio', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('pdf', { keyPath: 'nome' });
  r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
});
async function arch(modo, fn) {
  const d = await archivio;
  return new Promise((ok, ko) => {
    const t = d.transaction('pdf', modo), r = fn(t.objectStore('pdf'));
    t.oncomplete = () => ok(r.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error);
  });
}

async function mostraPannello(si = true) {
  ui.pannello.hidden = !si;
  if (!si) return;
  let salvati = [];
  try { salvati = await arch('readonly', st => st.getAll()); }
  catch { ui.nessuno.textContent = 'Su questo browser non posso salvare gli spartiti. Puoi comunque aprirli dal telefono.'; }
  salvati.sort((a, b) => b.quando - a.quando);
  ui.nessuno.hidden = salvati.length > 0;
  ui.elenco.replaceChildren(...salvati.map(x => {
    const li = document.createElement('li');
    const apri = document.createElement('button'), via = document.createElement('button');
    apri.className = 'apri'; apri.textContent = x.nome;
    apri.onclick = () => apriPdf(new Uint8Array(x.dati), x.nome, true);
    via.className = 'elimina'; via.textContent = 'Elimina'; via.setAttribute('aria-label', `Elimina ${x.nome}`);
    via.onclick = async () => {
      if (!confirm(`Eliminare «${x.nome}» da questo telefono?`)) return;
      await arch('readwrite', st => st.delete(x.nome));
      mostraPannello();
    };
    li.append(apri, via);
    return li;
  }));
}
ui.spartiti.onclick = () => mostraPannello(ui.pannello.hidden || !doc);

async function salva() {
  const { dati, nome: n } = daSalvare;
  daSalvare = null;
  try {
    await arch('readwrite', st => st.put({ nome: n, dati: dati.buffer, quando: Date.now() }));
    navigator.storage?.persist?.();
    avviso(`Salvato. La prossima volta lo trovi in Spartiti.`);
    setTimeout(() => avviso(null), 3000);
  } catch {
    avviso('Non sono riuscito a salvarlo: forse il telefono non ha spazio. Puoi continuare a usarlo lo stesso.', { errore: true, azioni: [{ testo: 'Ok', fai: () => avviso(null) }] });
  }
}
function chiediSeSalvare() {
  if (!daSalvare) return;
  avviso(`Vuoi tenere «${daSalvare.nome}» salvato su questo telefono?`, { azioni: [
    { testo: 'Salva', fai: salva, primario: true },
    { testo: 'No', fai: () => { daSalvare = null; avviso(null); } },
  ] });
}

// ---------- apertura del PDF ----------
ui.file.onchange = async () => {
  const f = ui.file.files[0];
  ui.file.value = '';
  if (f) apriPdf(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.pdf$/i, ''), false);
};

// ponytail: fino a 8 pagine = un brano solo; oltre = raccolta con i brani numerati
const PAGINE_BRANO_UNICO = 8;

async function apriPdf(dati, n, giaSalvato) {
  avviso('Apro il PDF…');
  try {
    doc = await pdfjs.getDocument({ data: dati.slice(), fontExtraProperties: true }).promise;
  } catch {
    doc = null;
    return avviso('Non riesco ad aprire questo file. Dev\'essere un PDF: prova a scaricarlo di nuovo.', { errore: true });
  }
  nome = n;
  daSalvare = null;
  if (!giaSalvato) {
    try { if (!(await arch('readonly', st => st.getKey(n)))) daSalvare = { dati, nome: n }; } catch { /* archivio non disponibile */ }
  }
  numeri.clear();
  mostraPannello(false);
  const unico = doc.numPages <= PAGINE_BRANO_UNICO;
  ui.numero.disabled = ui.vai.disabled = unico;
  ui.numero.placeholder = unico ? '—' : 'n°';
  if (unico) { ui.numero.value = ''; return apriBrano(); }
  ui.stato.textContent = `${n} · ${doc.numPages} pagine`;
  avviso('Raccolta di brani: scrivi il numero in alto e tocca Vai.');
  ui.numero.value ||= localStorage.ultimoBrano ?? '';
  ui.numero.focus();
}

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
  if (!doc) return;
  const unico = doc.numPages <= PAGINE_BRANO_UNICO;
  const n = unico ? null : parseInt(ui.numero.value, 10);
  if (!unico && !n) return ui.numero.focus();
  const cosa = n ? `il brano ${n}` : `«${nome}»`;
  ui.vai.disabled = true;
  avviso(n ? `Cerco il brano ${n}…` : 'Leggo le note…');
  try {
    const r = unico ? [1, doc.numPages] : await trovaBrano(n);
    if (!r) return avviso(`Il brano ${n} non è in questo PDF. Controlla il numero.`, { errore: true });
    avviso(`Leggo le note di ${cosa}…`);
    const pagine = [];
    for (let p = r[0]; p <= r[1]; p++) pagine.push(await doc.getPage(p));
    const lette = [];
    for (const pg of pagine) lette.push(await leggiPagina(pg, pdfjs.OPS));
    const eventi = analizza(lette);
    if (!eventi.length) return avviso('In queste pagine non trovo note leggibili. Serve un PDF impaginato al computer, non una scansione.', { errore: true });
    // all'ultima battuta di ogni riga si fa già vedere la riga dopo
    const ultima = {}, volta = {}, fine = {};
    eventi.forEach((e, j) => { ultima[e.sistema] = e.battuta; fine[e.sistema] = j; });
    eventi.forEach((e, j) => { if (e.battuta === ultima[e.sistema]) volta[e.sistema] ??= j; });
    brano = { n, pagine, eventi, volta, fine };
    segui = new Inseguitore(eventi);
    corrente = -1;
    ui.fogli.scrollTo(0, 0);
    if (n) localStorage.ultimoBrano = n;
    ui.ascolta.disabled = false;
    ui.ascolta.classList.toggle('primario', !audio);
    avviso(null);
    stato();
    chiediSeSalvare();
    await disegna();
  } catch (e) {
    console.error(e);
    avviso(`Non sono riuscito a leggere ${cosa}. Riprova; se succede ancora, riapri il PDF.`, { errore: true, azioni: [{ testo: 'Riprova', fai: apriBrano }] });
  } finally {
    ui.vai.disabled = unico;
  }
}
ui.vai.onclick = apriBrano;
ui.numero.onkeydown = e => { if (e.key === 'Enter') { ui.numero.blur(); apriBrano(); } };

// ---------- disegno: le righe di tutte le pagine una sotto l'altra, larghe quanto lo schermo per lo zoom ----------
const ZOOM = [1, 1.25, 1.5, 2, 2.5];
let zoom = +(localStorage.zoom ?? (innerWidth < 600 ? 1.5 : 1));
const SOPRA = 16, SOTTO = 6; // margini in punti PDF sopra la riga (sigle) e sotto

async function disegna() {
  const id = ++disegno;
  const W = ui.fogli.clientWidth, dpr = Math.min(devicePixelRatio || 1, 2); // ponytail: dpr max 2 per stare nei limiti dei canvas su iOS
  const fogli = [];
  brano.pagine.forEach((page, ip) => {
    const ev = brano.eventi.filter(e => e.pagina === ip);
    if (!ev.length) return;
    const x0 = Math.min(...ev.map(e => e.sx0)), x1 = Math.max(...ev.map(e => e.sx1));
    const y1 = Math.max(...ev.map(e => e.yTop)) + SOPRA, y0 = Math.min(...ev.map(e => e.yBot)) - SOTTO;
    const s = W * zoom / (x1 - x0), v = page.view;
    const vista = S => page.getViewport({ scale: S, offsetX: -(x0 - v[0]) * S, offsetY: -(v[3] - y1) * S });
    const div = document.createElement('div');
    div.className = 'foglio';
    div.style.width = `${(x1 - x0) * s}px`; div.style.height = `${(y1 - y0) * s}px`;
    div.ip = ip; div.vp = vista(s);
    const cv = document.createElement('canvas');
    cv.width = Math.round((x1 - x0) * s * dpr); cv.height = Math.round((y1 - y0) * s * dpr);
    const b = document.createElement('div'), a = document.createElement('div');
    b.className = 'battuta'; a.className = 'accordo';
    div.append(cv, b, a);
    div.onclick = ev => tocca(div, ev);
    fogli.push([div, page.render({ canvasContext: cv.getContext('2d'), viewport: vista(s * dpr) }).promise]);
  });
  if (id !== disegno) return;
  ui.fogli.replaceChildren(...fogli.map(f => f[0]));
  evidenzia();
  inquadra(false);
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

// scorre perché si veda la riga corrente. All'ultima battuta mostra anche la riga dopo, se le due entrano insieme;
// se non entrano (schermo basso), passa alla riga dopo solo sull'ultimo accordo, per non nascondere quello che stai suonando.
// Con lo zoom la riga è più larga dello schermo: segue anche in orizzontale, a scatti di mezzo schermo.
function inquadra(morbido = true) {
  const e = brano.eventi[corrente];
  if (!e) return;
  const fogli = [...ui.fogli.querySelectorAll('.foglio')];
  const riga = ev => {
    const div = fogli.find(d => d.ip === ev.pagina);
    const [, t] = div.vp.convertToViewportPoint(0, ev.yTop + SOPRA), [, b] = div.vp.convertToViewportPoint(0, ev.yBot - SOTTO);
    return { div, top: div.offsetTop + t, bot: div.offsetTop + b };
  };
  const H = ui.fogli.clientHeight, W = ui.fogli.clientWidth, qui = riga(e);
  let top = qui.top;
  const dopo = brano.eventi.find(x => x.sistema === e.sistema + 1);
  if (!dopo) { if (corrente === brano.fine[e.sistema]) top = 0; } // ultimo accordo del brano: si torna all'inizio per la strofa dopo
  else {
    const r = riga(dopo), entrambe = r.bot - qui.top <= H;
    if (entrambe && corrente >= brano.volta[e.sistema]) top = Math.max(qui.top, r.bot - H);
    else if (!entrambe && corrente === brano.fine[e.sistema]) top = r.top;
  }
  let left = ui.fogli.scrollLeft;
  if (ui.fogli.scrollWidth > W + 2) {
    const x = qui.div.offsetLeft + qui.div.vp.convertToViewportPoint(e.x, 0)[0];
    const primo = brano.eventi.findIndex(x => x.sistema === e.sistema) === corrente;
    if (primo) left = 0;
    else if (x < left + W * 0.1 || x > left + W * 0.65) left = x - W * 0.15;
  }
  ui.fogli.scrollTo({ top, left, behavior: morbido ? 'smooth' : 'instant' });
}

function vaiA(j) {
  corrente = j;
  evidenzia();
  inquadra();
  stato();
}

function cambiaZoom(d) {
  const i = Math.max(0, Math.min(ZOOM.length - 1, ZOOM.findIndex(z => z >= zoom) + d));
  zoom = ZOOM[i];
  localStorage.zoom = zoom;
  if (brano) disegna();
}
ui.meno.onclick = () => cambiaZoom(-1);
ui.piu.onclick = () => cambiaZoom(1);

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
    return avviso('Senza microfono non posso seguirti. Su iPhone: Impostazioni › App › Safari › Microfono › Consenti, poi riprova.', { errore: true, azioni: [{ testo: 'Riprova', fai: ascolta }] });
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

mostraPannello();
