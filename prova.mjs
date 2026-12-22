// node prova.mjs file.pdf paginaDa [paginaA]  → brano.json, controllo accordi, prova.png con i nomi delle note
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { leggiPagina, analizza } from './estrai.js';

const [file, da, a = da] = process.argv.slice(2);
if (!file || !da) { console.error('uso: node prova.mjs file.pdf paginaDa [paginaA]'); process.exit(2); }
const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), fontExtraProperties: true }).promise;
const pagine = [], view = [];
for (let n = +da; n <= +a; n++) { const p = await doc.getPage(n); view.push(p.view); pagine.push(await leggiPagina(p, OPS)); }
const eventi = analizza(pagine);
fs.writeFileSync('brano.json', JSON.stringify(eventi, null, 1));
console.log(`${eventi.length} attacchi, ${eventi.reduce((s, e) => s + e.note.length, 0)} note, battute 1–${eventi.at(-1)?.battuta}`);

// Controllo: la nota più bassa di ogni attacco sotto una sigla deve essere il basso della sigla (Fa/La → La, Rem → Re)
const PC = { Do: 0, Re: 2, Mi: 4, Fa: 5, Sol: 7, La: 9, Si: 11 };
let ok = 0, tot = 0;
pagine.forEach(({ glifi }, ip) => {
  // sigle = parole del font di testo in cui più parole hanno la forma di una sigla (Times in Sibelius, FreeSerif in MuseScore).
  // In Sibelius il bemolle delle sigle è il glifo \x02 del font WtUtSerif (\x03 è un pezzo sovrapposto), il diesis è 'L'.
  const SIGLA = /^(Do|Re|Mi|Fa|Sol|La|Si)[b#]?(m|maj|dim|aug|sus|add|\d|\+|\/(Do|Re|Mi|Fa|Sol|La|Si)[b#]?)*$/;
  const per = {};
  for (const g of glifi.filter(g => !/UtSerif/.test(g.f) || /[\x02\x03L]/.test(g.c)).sort((p, q) => p.x - q.x)) {
    const pezzo = /UtSerif/.test(g.f);
    const c = !pezzo ? g.c : g.c === '\x02' ? 'b' : g.c === 'L' ? '#' : '';
    const tutte = Object.values(per).flat();
    const w = (pezzo ? tutte : (per[g.f] ??= [])).find(w => Math.abs(w.y - g.y) < 1 && Math.abs(g.x - w.xEnd) < 3 && c.trim());
    if (w) { w.t += c; w.xEnd = g.x + g.w; } else if (!pezzo && c.trim()) per[g.f].push({ t: c, x: g.x, y: g.y, xEnd: g.x + g.w });
  }
  const parole = Object.values(per).sort((a, b) => b.filter(w => SIGLA.test(w.t)).length - a.filter(w => SIGLA.test(w.t)).length)[0]?.filter(w => SIGLA.test(w.t)) ?? [];
  for (const w of parole) {
    const m = w.t.match(/^(Do|Re|Mi|Fa|Sol|La|Si)([b#♭]?).*?(?:\/(Do|Re|Mi|Fa|Sol|La|Si)([b#♭]?))?$/);
    if (!m) continue;
    const basso = (PC[m[3] ?? m[1]] + ((m[4] ?? m[2]) ? ((m[4] ?? m[2]) === '#' ? 1 : -1) : 0) + 12) % 12;
    const e = eventi.filter(e => e.pagina === ip && e.yTop > w.y - 30 && e.yBot < w.y).sort((p, q) => Math.abs(p.x + 3.5 - (w.x + w.xEnd) / 2) - Math.abs(q.x + 3.5 - (w.x + w.xEnd) / 2))[0]; // centro sigla ≈ centro testa
    if (!e) continue;
    tot++;
    if (e.note[0] % 12 === basso) ok++;
    else console.log(`  pag ${+da + ip} batt ${e.battuta}: sigla ${w.t} ma basso ${e.nomi[0]} (${e.nomi.join(' ')})`);
  }
});
console.log(`sigle coerenti col basso: ${ok}/${tot}`);

// Immagine di verifica: nomi delle note in rosso sopra la pagina, numero di battuta in blu
const dpi = 144, k = dpi / 72, out = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spartiti-'));
view.forEach(([x0, y0, x1, y1], ip) => {
  const png = path.join(tmp, `p${ip}`);
  execFileSync('pdftoppm', ['-f', +da + ip, '-l', +da + ip, '-r', dpi, '-png', '-singlefile', file, png]);
  const X = x => ((x - x0) * k).toFixed(1), Y = y => ((y1 - y) * k).toFixed(1);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${X(x1)}" height="${Y(y0)}">`;
  svg += `<image href="data:image/png;base64,${fs.readFileSync(png + '.png').toString('base64')}" x="0" y="0"/>`;
  let ultima = 0;
  for (const e of eventi.filter(e => e.pagina === ip)) {
    if (e.battuta !== ultima) svg += `<text x="${X(e.x)}" y="${+Y(e.yTop) - 22}" font-size="14" fill="blue" font-weight="bold">${(ultima = e.battuta)}</text>`;
    for (const t of e.teste) svg += `<text x="${+X(t.x) + 14}" y="${+Y(t.y) + 4}" font-size="9" fill="red">${t.nome}</text>`;
  }
  out.push(`prova-${+da + ip}.png`);
  fs.writeFileSync(png + '.svg', svg + '</svg>');
  execFileSync('rsvg-convert', ['-o', out.at(-1), png + '.svg']);
});
console.log('immagini:', out.join(' '));
process.exitCode = ok === tot ? 0 : 1;
