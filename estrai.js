// Estrae le note da PDF impaginati con Sibelius (font musicale Opus): le note sono
// caratteri con coordinate esatte, quindi niente OMR. Gira in Node e nel browser.

const NOMI = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const SEMITONI = [0, 2, 4, 5, 7, 9, 11];
const TESTE = new Set(['œ', '˙', 'w']); // nera, bianca, semibreve
const ALTERAZIONI = { '#': 1, b: -1, n: 0 };
// riferimento della chiave = la riga su cui "siede" il glifo: Sol4 per la chiave di violino, Fa3 per quella di basso
const CHIAVI = { '&': 4 * 7 + 4, '?': 3 * 7 + 3 };

const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];

// Interpreta la lista di operatori di pdf.js: ogni glifo con la sua posizione, e le linee verticali.
export async function leggiPagina(page, OPS) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const glifi = [], linee = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0], tm, tlm, font = null, size = 1, leading = 0, charSp = 0, wordSp = 0;
  const muovi = (tx, ty) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };

  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], a = argsArray[i];
    switch (op) {
      case OPS.save: stack.push(ctm); break;
      case OPS.restore: ctm = stack.pop() ?? ctm; break;
      case OPS.transform: ctm = mul([...a], ctm); break;
      case OPS.beginText: tm = tlm = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setFont: font = page.commonObjs.has(a[0]) ? page.commonObjs.get(a[0]) : null; size = a[1]; break;
      case OPS.setCharSpacing: charSp = a[0]; break;
      case OPS.setWordSpacing: wordSp = a[0]; break;
      case OPS.setLeading: leading = a[0]; break;
      case OPS.setTextMatrix: tm = tlm = [...(a.length === 1 ? a[0] : a)]; break;
      case OPS.moveText: muovi(a[0], a[1]); break;
      case OPS.setLeadingMoveText: leading = -a[1]; muovi(a[0], a[1]); break;
      case OPS.nextLine: muovi(0, -leading); break;
      case OPS.showText: {
        const fm = font?.fontMatrix?.[0] ?? 0.001;
        for (const g of a[0]) {
          if (typeof g === 'number') { tm = mul([1, 0, 0, 1, -g / 1000 * size, 0], tm); continue; }
          const m = mul(tm, ctm);
          const adv = g.width * fm * size + charSp + (g.isSpace ? wordSp : 0);
          glifi.push({ c: g.unicode || `#${g.originalCharCode}`, x: m[4], y: m[5], w: adv * Math.hypot(m[0], m[1]), s: Math.hypot(m[2], m[3]) * size, f: font?.name ?? '' });
          tm = mul([1, 0, 0, 1, adv, 0], tm);
        }
        break;
      }
      case OPS.constructPath: {
        const mm = a[2]; // [minX, minY, maxX, maxY] nello spazio corrente
        if (!mm) break;
        const p1 = mul([1, 0, 0, 1, mm[0], mm[1]], ctm), p2 = mul([1, 0, 0, 1, mm[2], mm[3]], ctm);
        if (Math.abs(p2[4] - p1[4]) < 3) linee.push({ x: p1[4], y1: Math.min(p1[5], p2[5]), y2: Math.max(p1[5], p2[5]) });
        break;
      }
    }
  }
  return { glifi, linee };
}

const nomeNota = (d, alt) => NOMI[((d % 7) + 7) % 7] + (alt > 0 ? '#' : alt < 0 ? 'b' : '') + Math.floor(d / 7);

// Da più pagine lette a una sequenza di "attacchi": note che suonano insieme, con battuta e posizione.
export function analizza(pagine) {
  const eventi = [];
  let battuta = 1, nSistema = 0;
  pagine.forEach(({ glifi, linee }, ip) => {
    const musica = glifi.filter(g => /Opus/.test(g.f));
    const sp = (musica.find(g => CHIAVI[g.c])?.s ?? 17) / 4; // spazio tra le righe del pentagramma

    // pentagrammi dalle chiavi; centro = riga centrale (Si4 / Re3)
    const penta = musica.filter(g => CHIAVI[g.c] !== undefined)
      .map(g => ({ ref: CHIAVI[g.c], yRef: g.y, x: g.x, centro: g.y + (g.c === '&' ? sp : -sp) }));
    const quale = y => penta.reduce((b, p) => Math.abs(p.centro - y) < Math.abs(b.centro - y) ? p : b);
    const gradino = (p, y) => p.ref + Math.round((y - p.yRef) / (sp / 2));

    // sistemi = parentesi graffe/quadre (° in alto, ¢ in basso); pentagramma isolato = sistema a sé
    const graffe = musica.filter(g => g.c === '°').map(t => ({ top: t.y, bot: musica.find(b => b.c === '¢' && Math.abs(b.x - t.x) < 1 && b.y < t.y)?.y ?? t.y }));
    for (const p of penta) p.sis = graffe.find(s => p.yRef <= s.top + sp && p.yRef >= s.bot - sp) ?? { top: p.centro + 2 * sp, bot: p.centro - 2 * sp };
    const sistemi = [...new Set(penta.map(p => p.sis))].sort((a, b) => b.top - a.top);

    // armatura: alterazioni subito dopo la chiave
    for (const p of penta) {
      p.armatura = {};
      musica.filter(g => ALTERAZIONI[g.c] && quale(g.y) === p && g.x > p.x && g.x < p.x + 9 * sp)
        .forEach(g => { p.armatura[((gradino(p, g.y) % 7) + 7) % 7] = ALTERAZIONI[g.c]; });
    }

    const teste = musica.filter(g => TESTE.has(g.c)).map(g => {
      const p = quale(g.y);
      return { x: g.x, y: g.y, p, d: gradino(p, g.y), stanghette: [] };
    });

    for (const sis of sistemi) {
      const pen = penta.filter(p => p.sis === sis);
      const stanghette = [...new Set(linee
        .filter(l => Math.abs(l.y2 - l.y1 - 4 * sp) < 0.5 && pen.some(p => Math.abs((l.y1 + l.y2) / 2 - p.centro) < 0.5))
        .map(l => Math.round(l.x)))].sort((a, b) => a - b);
      const qui = teste.filter(t => pen.includes(t.p)).sort((a, b) => a.x - b.x);
      if (!qui.length) continue;
      // estensione orizzontale della riga: dalla graffa/chiave all'ultima stanghetta
      const sx0 = Math.min(...pen.map(p => p.x)) - 3 * sp, sx1 = Math.max(qui.at(-1).x + 3 * sp, ...stanghette) + sp / 2;
      nSistema++;

      // alterazioni: valgono fino alla stanghetta, per quella nota in quel pentagramma
      const mem = new Map();
      for (const t of qui) {
        const bt = stanghette.filter(s => s < t.x).length;
        const acc = musica.find(g => ALTERAZIONI[g.c] !== undefined && quale(g.y) === t.p && Math.abs(g.y - t.y) < sp * 0.3 && g.x < t.x && g.x > t.x - 3 * sp && g.x > t.p.x + 9 * sp);
        const k = `${pen.indexOf(t.p)}:${bt}:${t.d}`;
        if (acc) mem.set(k, ALTERAZIONI[acc.c]);
        t.alt = mem.get(k) ?? t.p.armatura[((t.d % 7) + 7) % 7] ?? 0;
        t.midi = 12 * (Math.floor(t.d / 7) + 1) + SEMITONI[((t.d % 7) + 7) % 7] + t.alt;
        t.battuta = battuta + bt;
      }

      // attacchi: teste allineate in verticale; le seconde/unisoni sono spostati di lato
      // ponytail: soglie fisse in spazi di pentagramma, tarate su corali a quattro voci; legature di valore non riconosciute (la nota legata conta come nuovo attacco)
      const gruppi = [];
      for (const t of qui) {
        const g = gruppi.find(g => g.some(u => Math.abs(u.x - t.x) < sp * 0.6 || (u.p === t.p && Math.abs(u.y - t.y) <= sp * 0.6 && Math.abs(u.x - t.x) < 2 * sp)));
        g ? g.push(t) : gruppi.push([t]);
      }
      for (const g of gruppi) {
        const note = [...new Set(g.map(t => t.midi))].sort((a, b) => a - b);
        eventi.push({
          pagina: ip, battuta: g[0].battuta, x: Math.min(...g.map(t => t.x)),
          // confini della battuta, per evidenziarla
          bx0: Math.max(qui[0].x - sp, ...stanghette.filter(s => s < g[0].x)),
          bx1: Math.min(qui.at(-1).x + 3 * sp, ...stanghette.filter(s => s > g[0].x)),
          yTop: sis.top + sp, yBot: sis.bot - sp, sistema: nSistema, sx0, sx1,
          note, nomi: g.sort((a, b) => a.midi - b.midi).map(t => nomeNota(t.d, t.alt)),
          teste: g.map(t => ({ x: t.x, y: t.y, nome: nomeNota(t.d, t.alt) })),
        });
      }
      battuta += stanghette.length;
    }
  });
  return eventi;
}
