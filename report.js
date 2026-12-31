'use strict';
// Builds the RCI-branded PDF on the phone, with no signal needed.
const RCI = { forest: '#1a5b1c', leaf: '#4fbe37', ink: '#1b211b', mut: '#4d574d', line: '#c3cbc3', tint: '#eaf5e7', alt: '#f5f7f4', warn: '#7a4b00', wbg: '#fff3d6', address: '5599 S University Drive, Suite 204, Davie, FL 33328' };
let kit;
async function reportKit() {
  if (kit) return kit;
  if (!self.jspdf) await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'lib/jspdf.umd.min.js'; s.onload = ok; s.onerror = () => bad(new Error('The report tool did not load')); document.head.append(s); });
  const data = async u => { const b = await (await fetch(u)).blob(); return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); };
  const [a, b, c, logo, sym] = await Promise.all(['lib/sans-400.ttf', 'lib/sans-600.ttf', 'lib/sans-700.ttf', 'img/logo.png', 'img/symbol.png'].map(data));
  return kit = { fonts: [['normal', a], ['semi', b], ['bold', c]], logo, sym };
}
// The first report is the Initial Distribution; each changed one after it is Revision 1, 2, 3, as on construction documents.
async function makeReport(v, media, rev, made) {
  const issued = new Date(made || Date.now()).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), issue = (rev > 1 ? rev - 1 : 'Initial Distribution') + ' - ' + issued;
  const K = await reportKit(), doc = new self.jspdf.jsPDF({ unit: 'pt', format: 'letter', compress: true }), L = 54, TOP = 78, BOT = 66;
  K.fonts.forEach(([s, d]) => { doc.addFileToVFS(s + '.ttf', d.slice(d.indexOf(',') + 1)); doc.addFont(s + '.ttf', 'S', s); });
  doc.setProperties({ title: `${TYPES[v.type]} - ${v.project.name}`, author: 'RCI Engineering, Inc.' });
  let W = 612, H = 792, y = TOP;
  // The font covers English and Spanish; anything it lacks (emoji, for example) is dropped rather than printed as a box.
  const clean = s => String(s || '').replace(/\r/g, '').replace(/\u202f|\u00a0/g, ' ').replace(/[^\n\x20-\x7e\u00a1-\u00ff\u0131\u0152\u0153\u02c6\u02da\u02dc\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020\u2022\u2026\u2039\u203a\u20ac\u2122\u2212]/g, '').trim();
  const style = (size, w, color) => { doc.setFont('S', w || 'normal'); doc.setFontSize(size); doc.setTextColor(color || RCI.ink); };
  const page = o => { doc.addPage('letter', o || 'p'); W = doc.internal.pageSize.getWidth(); H = doc.internal.pageSize.getHeight(); y = TOP; };
  const room = h => { if (y + h > H - BOT) page(); };
  const text = (s, size, w, color, x, wide, gap) => { style(size, w, color); const lh = size * 1.4; for (const l of doc.splitTextToSize(clean(s), wide || W - L - (x || L))) { room(lh); style(size, w, color); doc.text(l, x || L, y + size); y += lh; } y += gap || 0; };
  const head = (s, need) => { room(need || 90); y += 8; text(s, 17, 'bold', RCI.forest, L, 0, 0); doc.setFillColor(RCI.leaf); doc.rect(L, y + 3, 48, 3, 'F'); y += 18; };
  const badge = (n, x, cy, r) => { doc.setFillColor(RCI.forest); doc.setDrawColor('#ffffff'); doc.setLineWidth(1.2); doc.circle(x, cy, r, 'FD'); const z = r * (String(n).length > 2 ? .85 : 1.12); style(z, 'bold', '#ffffff'); doc.text(String(n), x, cy + z * .35, { align: 'center' }); };
  const out = v.out || {}, noteAt = {}, planAt = {}, photoAt = [];
  const arrow = (x, cy, r, a) => { if (a == null) return; const c = Math.cos(a), s = Math.sin(a), b = r * .75, f = r * 2.15; doc.setFillColor(RCI.forest); doc.setDrawColor('#ffffff'); doc.setLineWidth(.8); doc.triangle(x + c * f, cy + s * f, x + c * r * .5 - s * b, cy + s * r * .5 + c * b, x + c * r * .5 + s * b, cy + s * r * .5 - c * b, 'FD'); };
  const N = v.notes.filter(n => n.text.trim() || n.title.trim() || n.media.length).sort((a, b) => a.n - b.n), file = id => media.find(m => m.id === id);
  const pic = async id => { const b = await get('blobs', id); return b ? new Uint8Array(await b.arrayBuffer()) : null; };

  // Title
  doc.addImage(K.logo, 'PNG', L, 42, 146, 79, 'logo', 'FAST'); y = 146;
  text('SITE VISIT REPORT', 10, 'bold', RCI.forest, L, 0, 2); text(TYPES[v.type], 28, 'bold', RCI.forest, L, 0, 0); text(v.project.name, 15, 'normal', RCI.mut, L, 0, 6);
  doc.setFillColor(RCI.leaf); doc.rect(L, y, 48, 3, 'F'); y += 20;
  const facts = [['Visit date', nice(v.date)], ['Prepared by', v.by], ['Revision', issue], ['Covers', v.scope.slice().sort((a, b) => 'MEPFO'.indexOf(a) - 'MEPFO'.indexOf(b)).map(d => DISC[d]).join(', ')]]; if (v.present) facts.push(['Present', v.present]); if (pano(v) === 'yes') facts.push(['360 photos', tour(v) || 'Link to follow']);
  facts.forEach(([k, t]) => { const y0 = y; style(10.5); const n = doc.splitTextToSize(clean(t), W - 2 * L - 100).length; room(n * 14.7 + 9); doc.setDrawColor(RCI.line); doc.setLineWidth(.6); doc.line(L, y, W - L, y); style(10.5, 'semi', RCI.mut); doc.text(k, L, y + 15); y += 4; const at = y; text(t, 10.5, k === '360 photos' && tour(v) ? 'semi' : 'normal', k === '360 photos' && tour(v) ? RCI.forest : RCI.ink, L + 100, 0, 5); if (k === '360 photos' && tour(v)) doc.link(L + 100, at, W - 2 * L - 100, y - at, { url: tour(v) }); });
  doc.setDrawColor(RCI.line); doc.line(L, y, W - L, y); y += 16;
  if (v.summary.trim()) { head('Summary'); text(v.summary, 11, 'normal', RCI.ink, L, 0, 8); }
  const act = N.filter(n => n.act);
  if (act.length) {
    head('Action needed', 110); const cols = [L, L + 34, L + 330], hd = () => { doc.setFillColor(RCI.forest); doc.rect(L, y, W - 2 * L, 20, 'F'); style(10, 'semi', '#ffffff');['No.', 'Item', 'Who'].forEach((t, i) => doc.text(t, cols[i] + 5, y + 14)); y += 20; }; hd();
    act.forEach((n, i) => { style(10); const a = doc.splitTextToSize(clean(n.title || n.text).slice(0, 220), 286), b = doc.splitTextToSize(clean(n.who) || 'To be assigned', W - L - cols[2] - 10), h = Math.max(a.length, b.length) * 13.5 + 9; if (y + h > H - BOT) { page(); hd(); } if (i % 2) { doc.setFillColor(RCI.alt); doc.rect(L, y, W - 2 * L, h, 'F'); } style(10, 'semi', RCI.forest); doc.text(String(n.n), cols[0] + 5, y + 14); style(10); doc.text(a, cols[1] + 5, y + 14, { lineHeightFactor: 1.35 }); doc.text(b, cols[2] + 5, y + 14, { lineHeightFactor: 1.35 }); y += h; doc.setDrawColor(RCI.line); doc.line(L, y, W - L, y); }); y += 14;
  }

  // Notes by discipline: words on the left, photos beside them. One or two photos always stay beside; with three or more, those that don't fit go three across below.
  const X0 = L + 34, SIDE = 200, GAP = 14, shots = n => n.media.filter(i => !out[i]).map(file).filter(m => m && m.w), size = (m, w, h) => { const k = Math.min(w / m.w, h / m.h); return { m, w: m.w * k, h: m.h * k }; };
  const place = n => { const Q = pinsOf(n), on = [...new Set(Q.map(p => p.plan))].map(i => (v.plans.find(p => p.id === i) || {}).name).filter(Boolean).join(' and '); return [n.room, on ? (Q.length > 1 ? 'Pins ' : 'Pin ') + Q.map(p => p.label).join(', ') + ' on ' + on : ''].filter(Boolean).join('  |  '); };
  const lines = (s, z, w, wide) => { if (!clean(s)) return []; style(z, w); return doc.splitTextToSize(clean(s), wide); };
  const plan = n => {
    const P = shots(n), wide = W - L - X0 - (P.length ? SIDE + GAP : 0), who = n.act ? lines('Action needed: ' + (clean(n.who) || 'to be assigned'), 9.5, 'semi', wide - 14) : [];
    const words = (n.title.trim() ? lines(n.title, 12.5, 'semi', wide).length * 17.5 : 2) + lines(place(n), 9.5, '', wide).length * 13.3 + 2 + lines(n.text, 11, '', wide).length * 15.4 + 3 + (who.length ? who.length * 13 + 10 : 0);
    const side = []; let h = 0; for (const m of P) { const t = size(m, P.length === 2 ? 182 : SIDE, 185); if (side.length && P.length > 2 && (h > words - 60 || h + t.h > H - BOT - TOP - 20)) break; side.push(t); h += t.h + 8; }
    return { P, wide, who, side, rest: P.slice(side.length), need: Math.min(Math.max(words, h) + 6, H - BOT - TOP) };
  };
  const photo = async (n, t, X, Y) => {
    const b = await pic(t.m.id + ':v'); if (b) doc.addImage(b, 'JPEG', X, Y, t.w, t.h, t.m.id, 'FAST');
    if (t.m.kind === 'video') { doc.setFillColor(RCI.ink); doc.rect(X, Y + t.h - 16, 88, 16, 'F'); style(9, 'semi', '#ffffff'); doc.text('Still from video', X + 6, Y + t.h - 5); }
    const own = pinsOf(n).length > 1 && pinFor(n, t.m.id); if (own) { badge(own.label, X + 13, Y + 13, 10); photoAt.push({ label: own.label, page: doc.getCurrentPageInfo().pageNumber, x: X + 2, y: Y + 2 }); }
  };
  for (const d of Object.keys(DISC).filter(k => v.scope.includes(k))) {
    const D = N.filter(n => n.d === d); head(DISC[d], D.length ? Math.min(plan(D[0]).need + 58, H - BOT - TOP) : 70);
    if (!D.length) { text((v.empty[d] === 'none' ? 'Nothing to report.' : 'Not reviewed during this visit.'), 11, 'normal', RCI.ink, L, 0, 10); continue; }
    for (const n of D) {
      const B = plan(n), x = X0; if (n !== D[0]) { if (y + 6 + B.need > H - BOT) page(); else { doc.setDrawColor(RCI.line); doc.setLineWidth(.6); doc.line(x, y - 4, W - L, y - 4); y += 6; } } const p0 = doc.getCurrentPageInfo().pageNumber; noteAt[n.n] = { page: p0, y }; badge(n.n, L + 12, y + 11, 12);
      let Y = y + 2; for (const t of B.side) { await photo(n, t, W - L - t.w, Y); Y += t.h + 8; }
      if (n.title.trim()) text(n.title, 12.5, 'semi', RCI.ink, x, B.wide, 0); else y += 2;
      if (place(n)) text(place(n), 9.5, 'normal', RCI.mut, x, B.wide, 2); if (n.text.trim()) text(n.text, 11, 'normal', RCI.ink, x, B.wide, 3);
      if (B.who.length) { style(9.5, 'semi'); const w = Math.max(...B.who.map(l => doc.getTextWidth(l))) + 14, h = B.who.length * 13 + 4; room(h + 4); doc.setFillColor(RCI.wbg); doc.rect(x, y + 1, w, h, 'F'); style(9.5, 'semi', RCI.warn); B.who.forEach((l, i) => doc.text(l, x + 7, y + 13 + i * 13)); y += h + 6; }
      if (doc.getCurrentPageInfo().pageNumber === p0) y = Math.max(y, Y);
      const third = (W - L - x - 20) / 3;
      for (let i = 0; i < B.rest.length; i += 3) { const R = B.rest.slice(i, i + 3).map(m => size(m, third, 165)), h = Math.max(...R.map(t => t.h)); room(h + 10); for (let k = 0; k < R.length; k++) await photo(n, R[k], x + k * (third + 10), y + 2); y += h + 10; }
      const lost = n.media.filter(i => !out[i]).map(file).filter(m => m && !m.w).length; if (lost) text(plural(lost, 'more file') + ' on record with RCI.', 9.5, 'normal', RCI.mut, x, 0, 2);
      y += 10;
    }
    y += 4;
  }

  // Plans with numbered pins
  for (const p of v.plans) {
    const Q = N.flatMap(pinsOf).filter(q => q.plan === p.id); if (!Q.length) continue; page(p.w > p.h ? 'l' : 'p'); y = 62; text(p.name, 13, 'bold', RCI.forest, L, 0, 4);
    const k = Math.min((W - 72) / p.w, (H - BOT - y) / p.h), X = (W - p.w * k) / 2, b = await pic(p.id); let img = b;
    if (p.w > 3000) { const c = shrink(await image(new Blob([b], { type: 'image/jpeg' })), 3000); img = new Uint8Array(await (await jpeg(c, .8)).arrayBuffer()); c.width = 0; }
    doc.addImage(img, 'JPEG', X, y, p.w * k, p.h * k, p.id, 'FAST'); Q.forEach(q => { const a = X + q.x * p.w * k, c = y + q.y * p.h * k, f = photoAt.find(t => t.label === q.label); arrow(a, c, 9, q.dir); badge(q.label, a, c, 9); planAt[q.label] = doc.getCurrentPageInfo().pageNumber; doc.link(a - 11, c - 11, 22, 22, { pageNumber: f ? f.page : noteAt[q.n.n].page, magFactor: 'Fit' }); });
  }

  // Numbers are links: from the plan to the note and its photos, and back.
  for (const n of N) { const q = pinsOf(n)[0]; if (q && planAt[q.label]) { doc.setPage(noteAt[n.n].page); doc.link(L, noteAt[n.n].y - 1, 26, 26, { pageNumber: planAt[q.label], magFactor: 'Fit' }); } }
  for (const f of photoAt) if (planAt[f.label]) { doc.setPage(f.page); doc.link(f.x, f.y, 22, 22, { pageNumber: planAt[f.label], magFactor: 'Fit' }); }

  // Running header and footer
  const T = doc.getNumberOfPages();
  for (let i = 1; i <= T; i++) {
    doc.setPage(i); const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight(); style(9, 'normal', RCI.mut);
    if (i > 1) { doc.addImage(K.sym, 'PNG', L, 24, 25, 25, 'sym', 'FAST'); doc.text(clean(`${TYPES[v.type]}  |  ${v.project.name}`), w - L, 40, { align: 'right' }); doc.setDrawColor(RCI.line); doc.setLineWidth(.6); doc.line(L, 55, w - L, 55); }
    doc.setDrawColor(RCI.forest); doc.setLineWidth(1.5); doc.line(L, h - 48, w - L, h - 48); doc.text(`${rev > 1 ? 'Revision ' : ''}${issue}  |  RCI Engineering, Inc.  |  rcieng.com`, L, h - 34); doc.text(`Page ${i} of ${T}`, w - L, h - 34, { align: 'right' }); if (i === 1) doc.text(RCI.address, L, h - 22);
  }
  return doc.output('blob');
}
