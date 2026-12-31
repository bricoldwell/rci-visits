'use strict';
const TYPES = { initial: 'Initial Site Visit' };
const DISC = { M: 'Mechanical', E: 'Electrical', P: 'Plumbing', F: 'Fire protection', O: 'Other / courtesy' };
const EMPTY = { none: 'Nothing to report', skip: 'Not reviewed' };
const TOPICS = {
  M: ['Existing equipment: tags, make, model, size', 'Condenser and outdoor unit locations', 'Ductwork and air distribution', 'Outside air and exhaust', 'Condensate drains', 'Thermostats and controls', 'Space for new equipment'],
  E: ['Utility service: size, voltage, phase', 'Meter and main disconnect', 'Panels: rating, spaces, directory', 'Grounding', 'Generator and transfer switch', 'Lighting and controls', 'Low voltage and fire alarm'],
  P: ['Water service and meter size', 'Backflow preventer', 'Sanitary: location, size, sewer or septic', 'Vents', 'Water heating', 'Gas: natural or LP, meter, tank', 'Storm and roof drainage'],
  F: ['Existing sprinklers', 'Fire service and riser', 'Nearest hydrant', 'Fire pump or standpipe', 'Smoke and CO detection'],
  O: ['Access and parking', 'Structure and ceiling heights', 'Architectural conflicts', 'Roof condition']
};
const PIECE = 5 * 1024 * 1024; // Drive wants multiples of 256 KB
const $ = i => document.getElementById(i), esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's'), mb = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const nice = d => new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- Storage on this phone ----------
let dbp;
const db = () => dbp || (dbp = new Promise((ok, bad) => {
  const r = indexedDB.open('site-visits', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('visits', { keyPath: 'id' }); r.result.createObjectStore('media', { keyPath: 'id' }).createIndex('visit', 'visit'); r.result.createObjectStore('blobs'); };
  r.onsuccess = () => { r.result.onclose = () => dbp = null; ok(r.result); };
  r.onerror = () => { dbp = null; bad(r.error); };
}));
async function tx(stores, mode, f) {
  const d = await db();
  return new Promise((ok, bad) => { const t = d.transaction(stores, mode, { durability: 'strict' }); let out; const q = f(t); if (q) q.onsuccess = () => out = q.result; t.oncomplete = () => ok(out); t.onerror = t.onabort = () => bad(t.error || new Error('Storage problem')); });
}
const get = (s, k) => tx([s], 'readonly', t => t.objectStore(s).get(k));
const all = s => tx([s], 'readonly', t => t.objectStore(s).getAll());
const put = (s, v, k) => tx([s], 'readwrite', t => { t.objectStore(s).put(v, k); });
const mediaOf = id => tx(['media'], 'readonly', t => t.objectStore('media').index('visit').getAll(id));

// ---------- State ----------
let me = null, V = null, M = [], view = { v: 'home' }, note = null, planAt = null, spotMode = false, sel = new Set(), matched = null, nextPin = null, placing = null, drop = null, cam = null, ready = false, update = null, mail = '', urls = {}, up = null, timer = 0;
try { me = JSON.parse(localStorage.getItem('visits-me')); } catch (e) { }
const setMe = v => { me = v; try { v ? localStorage.setItem('visits-me', JSON.stringify(v)) : localStorage.removeItem('visits-me'); } catch (e) { } };
let msgT; function say(t, ms) { $('msg').textContent = t; clearTimeout(msgT); if (t) msgT = setTimeout(() => $('msg').textContent = '', ms || 4500); }
const fail = e => say(String(e && e.message || e).replace(/^\w*Error: /, ''), 8000);
// Only a real edit counts as a change, so just looking at an uploaded visit keeps it marked as in Drive.
let lastSig = '';
const sig = v => JSON.stringify({ ...v, changed: 0, synced: 0, folder: '', maps: 0, report: 0, shortcut: 0 });
async function save(now) {
  clearTimeout(timer); const v = V; if (!v) return;
  const go = async () => { const k = sig(v); if (k !== lastSig) { v.changed = Date.now(); lastSig = k; pingSoon(); } try { await put('visits', v); } catch (e) { fail('This phone could not save that. Free up some storage, then try again.'); } };
  if (now) return go(); timer = setTimeout(go, 250);
}
addEventListener('pagehide', () => { if (V) save(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (V) save(true); } else if (up) up.wake(); });
addEventListener('online', () => { if (up) up.wake(); else { pingSoon(); nudge(); } if (view.v === 'home') draw(); });
addEventListener('offline', () => { if (view.v === 'home') draw(); });
async function url(key) { if (!urls[key]) { const b = await get('blobs', key); if (!b) return ''; urls[key] = URL.createObjectURL(b); } return urls[key]; }
function dropUrls() { Object.values(urls).forEach(u => URL.revokeObjectURL(u)); urls = {}; }

// ---------- Server ----------
async function server(fn, a) {
  if (!self.SITE_VISITS) throw new Error('The app is not connected to Google yet.');
  let r, got = false;
  try {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), 120000);
    // Plain text keeps this a simple request, which Google's script pages accept from another site.
    const res = await fetch(self.SITE_VISITS, { method: 'POST', body: JSON.stringify({ fn, a: a || {}, token: me && me.token }), signal: stop.signal, credentials: 'omit' });
    got = true; r = await res.json(); clearTimeout(t);
  } catch (e) { const x = new Error(got ? 'Google did not answer properly. Try again in a minute.' : 'No connection. Check your signal, then try again.'); x.net = true; throw x; }
  if (!r.ok) { const x = new Error(r.error || 'Something went wrong'); if (r.signedOut) { x.signedOut = true; setMe(null); go({ v: 'signin' }); } throw x; }
  return r.data;
}

// ---------- Reminders ----------
// Tells the script how far along each visit is, so it can email if nothing reaches Drive. Only counts are sent, never notes or photos.
let told = {}, pingT = 0, pinged = 0; try { told = JSON.parse(localStorage.getItem('visits-told')) || {}; } catch (e) { }
const inDrive = (v, L) => v.synced === v.changed && !L.some(m => !m.done);
async function ping(gone) {
  clearTimeout(pingT); if (!me || !navigator.onLine || !self.SITE_VISITS) return; pinged = Date.now();
  try {
    const X = await all('media');
    for (const v of await all('visits')) {
      if (!v.project.id) continue; const L = X.filter(m => m.visit === v.id), done = inDrive(v, L), key = done ? 'done' : [v.changed, L.length].join(); if (told[v.id] === key || (done && !told[v.id])) continue;
      await server('seen', { visit: { id: v.id, date: v.date, type: v.type, project: v.project.id }, name: v.project.name, notes: v.notes.filter(full).length, files: L.filter(m => !m.done).length, at: v.changed, done }); told[v.id] = key;
    }
    if (gone && told[gone.id] && told[gone.id] !== 'done') await server('seen', { visit: { id: gone.id, date: gone.date, type: gone.type, project: gone.project.id }, done: true }); if (gone) delete told[gone.id];
    try { localStorage.setItem('visits-told', JSON.stringify(told)); } catch (e) { }
  } catch (e) { }
}
const pingSoon = () => { clearTimeout(pingT); pingT = setTimeout(ping, Math.max(4000, 18e4 - (Date.now() - pinged))); };

// ---------- Screens ----------
function go(v) { if (!me) v = { v: 'signin' }; say(''); dropUrls(); view = v; $('sheet').hidden = $('full').hidden = true; try { V ? localStorage.setItem('visits-at', JSON.stringify({ id: V.id, note: v.v === 'note' ? note.id : '', at: Date.now() })) : localStorage.removeItem('visits-at'); } catch (e) { } if (v.v !== 'plan') { placing = null; drop = null; } draw(); $('app').scrollTop = 0; resettle(); }
const live = () => V.notes.filter(full).sort((a, b) => a.n - b.n), full = n => !!(n.text.trim() || n.title.trim() || n.media.length);
const by = d => live().filter(n => n.d === d);
// A note's main pin is n.pin. Photos can have pins of their own: n.extra holds them and n.on says which photo sits on which.
function pinsOf(n) { const L = [...(n.pin ? [{ id: '', ...n.pin }] : []), ...(n.extra || [])]; return L.map((p, i) => ({ ...p, n, label: n.n + (L.length > 1 ? String.fromCharCode(65 + i % 26) : '') })); }
const pinFor = (n, id) => pinsOf(n).find(p => p.id === ((n.on || {})[id] || '')), onPlan = plan => V.notes.flatMap(pinsOf).filter(p => p.plan === plan);
function addPin(n, d, ids) { const id = 's' + uid(), { plan, x, y, dir } = d; (n.extra = n.extra || []).push({ id, plan, x, y, ...(dir == null ? {} : { dir }), ...(ids.length ? {} : { keep: true }) }); n.on = n.on || {}; ids.forEach(i => n.on[i] = id); clean(n); }
function clean(n) { if (!n.extra) return; Object.keys(n.on || {}).forEach(i => { if (!n.media.includes(i)) delete n.on[i]; }); const used = Object.values(n.on || {}); n.extra = n.extra.filter(e => e.keep || used.includes(e.id)); if (!n.extra.length) { delete n.extra; delete n.on; } }
const waiting = L => L.filter(m => !m.done), loose = () => M.filter(m => !m.note).sort((a, b) => a.at - b.at);
// 360 photos: v.pano is 'yes' or 'no', and v.tour is the link to them, usually added later once they are mapped.
const pano = v => v.pano || (v.spots.length ? 'yes' : ''), tour = v => pano(v) === 'yes' ? v.tour || '' : '';
const webLink = s => { s = s.trim(); if (!s) return ''; try { const u = new URL(/^[a-z]+:/i.test(s) ? s : 'https://' + s); return /^https?:$/.test(u.protocol) && /\.[a-z]{2,}$/i.test(u.hostname) && !/\s/.test(s) ? u.href : null; } catch (e) { return null; } };
// "26102 Casale Residence - Floridian" becomes "Casale Residence". Hyphens inside a word stay.
const shortName = v => v.project.name.replace(/^\d{5}\w*[\s-]*/, '').split(/\s+[-\u2013\u2014]+\s+/)[0].trim() || v.project.name;
const tourName = v => `${shortName(v)} 360s ${v.date}.url`.replace(/[\\/:*?"<>|]/g, ' ');
const gaps = () => V.scope.filter(d => !by(d).length && !V.empty[d]).concat(pano(V) ? [] : ['360']);
function draw() {
  const T = view.v, inVisit = V && ['plan', 'notes', 'check', 'finish'].includes(T);
  const title = { home: 'Site Visits', signin: 'Site Visits', make: 'New site visit', people: 'People', sort: 'Unsorted photos', roll: 'Save to camera roll', note: note ? 'Note ' + note.n : '', edit: 'Visit details' }[T] || (V ? V.project.name : '');
  const back = T === 'note' ? 'notedone' : T === 'edit' ? 'visit' : T === 'sort' || T === 'roll' ? 'sorted' : T !== 'home' && T !== 'signin' ? 'home' : '';
  $('top').innerHTML = `<div class="r">${back ? `<button data-a="${back}">${T === 'note' ? 'Done' : 'Back'}</button>` : '<img src="img/symbol-rev.png" alt="">'}<b>${esc(title)}</b>${inVisit ? '<button data-a="edit">Details</button>' : ''}</div>`;
  $('tabs').hidden = !inVisit;
  if (inVisit) $('tabs').innerHTML = [['plan', 'Plan'], ['notes', 'Notes' + (live().length ? ' ' + live().length : '')], ['check', 'Checklist'], ['finish', 'Finish']].map(([k, t]) => `<button role="tab" aria-selected="${k === T}" data-a="tab" data-k="${k}">${t}</button>`).join('');
  $('app').className = T === 'plan' && V.plans.length ? 'plan' : '';
  ({ home: homePage, signin: signinPage, make: makePage, edit: makePage, plan: planPage, notes: notesPage, check: checkPage, finish: finishPage, note: notePage, people: peoplePage, sort: sortPage, roll: rollPage })[T]();
}
async function nudge() { const X = await all('media').catch(() => []), L = (await all('visits').catch(() => [])).filter(v => v.notes.some(full) && !inDrive(v, X.filter(m => m.visit === v.id))); if (L.length && !up && view.v !== 'note') say('You are back online. ' + (L.length > 1 ? L.length + ' visits are' : L[0].project.name + ' is') + ' not in Drive yet.', 9000); }
async function homePage() {
  const L = (await all('visits')).sort((a, b) => b.created - a.created), X = await all('media');
  if (view.v !== 'home') return;
  const line = v => { const m = X.filter(x => x.visit === v.id), w = waiting(m).length; return v.synced === v.changed && !w ? '<span class="tag ok">In Drive</span>' : v.synced || m.some(x => x.done || x.off) ? `<span class="tag">Not all uploaded</span>` : '<span class="tag">Only on this phone</span>'; }, need = v => pano(v) === 'yes' && !v.tour ? '<span class="tag">360 link needed</span>' : '';
  $('app').innerHTML = `${update ? '<div class="box"><p><b>An update is ready.</b> Your visits stay as they are.</p><button class="b p" data-a="update">Update now</button></div>' : ''}
  <div class="box ${ready ? '' : 'warn'}"><p>${ready ? '<b>Ready to use without signal.</b>' : '<b>Getting ready for offline use.</b> Keep this open with a signal until this message changes.'}${navigator.onLine ? '' : ' You are offline now.'}</p></div>
  ${standalone() ? '' : '<div class="box warn"><p><b>Add this to your home screen first.</b> On iPhone, tap Share, then Add to Home Screen, and open it from the new icon. Visits made here in the browser stay in the browser.</p></div>'}
  ${(w => w.length && navigator.onLine ? `<div class="box warn"><p><b>Not in Drive yet:</b> ${w.map(v => esc(v.project.name)).join(', ')}. If you are on Wi-Fi, upload now.</p><button class="b p" data-a="toupload" data-id="${w[0].id}">Go to upload</button></div>` : '')(L.filter(v => v.notes.some(full) && !inDrive(v, X.filter(m => m.visit === v.id))))}
  <button class="b p w" data-a="make">New site visit</button>
  <h2>Visits on this phone</h2>${L.map(v => `<button class="it" data-a="open" data-id="${v.id}"><span class="t"><b>${esc(v.project.name)}</b><small>${TYPES[v.type]}, ${nice(v.date)}</small>${line(v)}${need(v)}</span></button>`).join('') || '<p class="m">None yet.</p>'}
  <h2>Account</h2><p class="m">${esc(me.email)}<br>Version 10</p>${me.role === 'admin' ? '<button class="k" data-a="people">People</button>' : ''}<button class="k" data-a="signout">Sign out</button>`;
}
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || !/iPhone|iPad|Android/.test(navigator.userAgent);
function signinPage() {
  $('app').innerHTML = mail ? `<h1>Enter your code</h1><p>If ${esc(mail)} has access, a 6-digit code is on its way. Check spam too.</p><form data-f="code"><label class="f">Code<input id="cd" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button class="b p w">Sign in</button></form><button class="k" data-a="remail">Use another email or send a new code</button>`
    : `<h1>Sign in</h1><p>Use your @rcieng.com email. You stay signed in on this phone, and the app then works without signal.</p><form data-f="mail"><label class="f">Email<input id="em" type="email" autocomplete="email" autocapitalize="none" required></label><button class="b p w">Email me a code</button></form>`;
}
let draft = null;
const myName = () => { try { return localStorage.getItem('visits-name') || ''; } catch (e) { return ''; } };
function makePage() {
  const e = view.v === 'edit', d = draft = e ? { by: V.by, project: { ...V.project }, date: V.date, present: V.present, scope: V.scope.slice() } : draft || { by: myName(), project: { id: '', name: '' }, date: today(), present: '', scope: Object.keys(DISC) };
  $('app').innerHTML = `<form data-f="make"><label class="f">Project<input id="pj" required autocomplete="off" placeholder="Number or name, for example 26102" value="${esc(d.project.name)}"></label><div id="found">${foundHtml([])}</div>
  <label class="f">Visit date<input id="dt" type="date" required value="${d.date}"></label><label class="f">Prepared by<input id="by" required maxlength="80" autocomplete="name" value="${esc(d.by)}" placeholder="Your name"></label><label class="f">Who was there (optional)<input id="pr" maxlength="300" value="${esc(d.present)}" placeholder="Names and companies"></label>
  <h2>What does this visit cover?</h2>${Object.keys(DISC).map(k => `<label class="ck"><input type="checkbox" data-s="${k}" ${d.scope.includes(k) ? 'checked' : ''}>${DISC[k]}</label>`).join('')}
  <p style="margin-top:18px"><button class="b p w">${e ? 'Save' : 'Start visit'}</button></p></form>${e ? '<h2>Remove</h2><p class="m">This removes the visit from this phone only. Files already in Drive stay there.</p><button class="b red" data-a="wipe">Remove from this phone</button>' : ''}`;
}
function foundHtml(L, note) { return draft.project.id ? `<div class="box"><p><b>Linked to its Drive folder.</b> Photos and the report will be saved there.</p></div>` : L.length ? `<div style="margin:-6px 0 16px">${L.map(p => `<button type="button" class="it" data-a="choose" data-id="${esc(p.id)}" data-n="${esc(p.name)}"><span class="t"><b>${esc(p.name)}</b></span></button>`).join('')}</div>` : `<p class="m">${note || 'Type at least 3 characters, then pick the project folder. With no signal, type the name and link the folder later.'}</p>`; }
let findT, findN = 0;
function findProject(q) {
  draft.project = { id: '', name: q }; clearTimeout(findT); const n = ++findN; $('found').innerHTML = foundHtml([]);
  if (q.trim().length < 3) return;
  findT = setTimeout(async () => { $('found').innerHTML = foundHtml([], 'Looking in Drive…'); try { const L = await server('projects', { q }); if (n === findN && $('found')) $('found').innerHTML = foundHtml(L, 'No project folder matches.'); } catch (e) { if (n === findN && $('found')) $('found').innerHTML = foundHtml([], esc(e.message)); } }, 450);
}
const thumbs = L => `<div class="ph">${L.map(m => `<button data-a="media" data-id="${m.id}" aria-label="${m.kind === 'video' ? 'Video' : 'Photo'}"><img alt="" data-src="${m.id}:t">${m.kind === 'video' || V.out[m.id] ? `<i>${V.out[m.id] ? 'Not in report' : 'Video'}</i>` : ''}${pinsOf(note).length > 1 && pinFor(note, m.id) ? `<u>${pinFor(note, m.id).label}</u>` : ''}</button>`).join('')}</div>`;
function fill() { document.querySelectorAll('img[data-src]').forEach(async i => { const k = i.dataset.src; i.removeAttribute('data-src'); const u = await url(k).catch(() => ''); if (u) i.src = u; else i.remove(); }); }
function notesPage() {
  const L = live();
  $('app').innerHTML = `<button class="b p w" data-a="new">New note</button><p class="m" style="margin-top:10px">Or tap your spot on the Plan to pin one there.</p><button class="b w" data-a="many">Add photos from the camera roll</button>${M.length ? '<button class="k" data-a="roll">Save copies to the camera roll</button>' : ''}${loose().length ? `<div class="box warn" style="margin-top:12px"><p><b>${plural(loose().length, 'unsorted photo')}.</b> They upload, but aren't in the report until you put them on a note.</p><button class="b p" data-a="sorting">Sort them</button></div>` : ''}${Object.keys(DISC).map(d => { const N = L.filter(n => n.d === d); return N.length ? `<h2>${DISC[d]}</h2>` + N.map(row).join('') : ''; }).join('')}`;
}
const count = L => { const v = L.filter(m => m.kind === 'video').length; return [L.length - v ? plural(L.length - v, 'photo') : '', v ? plural(v, 'video') : ''].filter(Boolean).join(', '); };
const row = n => `<button class="it" data-a="note" data-id="${n.id}"><span class="n ${pinsOf(n).length ? '' : 'no'}">${n.n}</span><span class="t"><b>${esc(n.title || n.text.slice(0, 90) || 'Photos only')}</b><small>${[n.room, count(n.media.map(i => M.find(m => m.id === i)).filter(Boolean)), pinsOf(n).length ? (pinsOf(n).length > 1 ? pinsOf(n).length + ' pins' : '') : 'Not on the plan'].filter(Boolean).map(esc).join(' · ')}</small>${n.act ? `<span class="tag">Action${n.who ? ': ' + esc(n.who) : ''}</span>` : ''}</span></button>`;
const stamp = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function sortPage() {
  const L = loose(); sel = new Set([...sel].filter(i => L.some(m => m.id === i))); const k = sel.size;
  $('app').innerHTML = `${matched ? `<div class="box"><p><b>${plural(matched.length, 'photo')} matched.</b> Check them on each note.</p><button class="b" data-a="unmatch">Undo the match</button></div>` : ''}${L.length ? `<p>Tick photos, then choose where they go. Each shows the time it was taken.</p><div class="row"><button class="b" data-a="allph">${k === L.length ? 'Select none' : 'Select all'}</button>${live().some(n => n.pin) || V.notes.length ? '<button class="b" data-a="match">Match by time</button>' : ''}</div>
  <div class="ph pickable">${L.map(m => `<button data-a="pickph" data-id="${m.id}" aria-pressed="${sel.has(m.id)}" aria-label="${m.kind === 'video' ? 'Video' : 'Photo'}, ${stamp(m.at)}"><img alt="" data-src="${m.id}:t"><i>${m.kind === 'video' ? 'Video ' : ''}${stamp(m.at)}</i></button>`).join('')}</div>
  <div id="sbar"><button class="b p" data-a="tonote" ${k && V.notes.length ? '' : 'disabled'}>Put on a note</button><button class="b p" data-a="topin" ${k ? '' : 'disabled'}>New note</button><button class="b red" data-a="delph" ${k ? '' : 'disabled'}>Delete</button></div>` : '<p>Every photo is on a note.</p>'}<button class="k" data-a="many">Add more from the camera roll</button>`; fill();
}
// Apple only lets a web app reach the camera roll through the share menu. Files are fetched before the tap, because the menu must open straight away.
const BATCH = 20, toCopy = () => M.filter(m => !m.roll); let rollFiles = null;
async function rollPage() {
  const L = M.slice().sort((a, b) => a.at - b.at), ok = navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.jpg', { type: 'image/jpeg' })] }); rollFiles = null;
  $('app').innerHTML = !ok ? '<p>This device cannot save to a camera roll from here. Use the phone.</p>' : `<div class="box"><p>Tap Save, then choose <b>Save Images</b> in the menu that opens.</p></div><p class="m">Ticked ones look like they were taken in this app. Saving one that is already in your camera roll makes a second copy.</p>
  <div class="ph pickable">${L.map(m => `<button data-a="pickroll" data-id="${m.id}" aria-pressed="${sel.has(m.id)}" aria-label="${m.kind === 'video' ? 'Video' : 'Photo'}, ${stamp(m.at)}"><img alt="" data-src="${m.id}:t"><i>${m.saved ? 'Saved' : (m.kind === 'video' ? 'Video ' : '') + stamp(m.at)}</i></button>`).join('')}</div><div id="sbar"><button class="b p" data-a="saveroll" disabled>Getting ready…</button></div>`; fill();
  if (!ok) return; const got = {}; for (const m of L) { const b = await get('blobs', m.id); if (b) got[m.id] = new File([b], fileName(m), { type: m.type }); }
  if (view.v === 'roll') { rollFiles = got; rollBar(); }
}
function rollBar() { const b = document.querySelector('[data-a=saveroll]'); if (!b || !rollFiles) return; const k = sel.size; b.disabled = !k; b.textContent = !k ? 'Tick some photos' : k > BATCH ? `Save the first ${BATCH} of ${k}` : `Save ${k}`; }
async function attach(ids, n) { for (const id of ids) { const m = M.find(x => x.id === id); m.note = n ? n.id : ''; if (n && !n.media.includes(id)) n.media.push(id); await put('media', m); } await save(true); }
function notePage() {
  const n = note, P = n.pin && V.plans.find(p => p.id === n.pin.plan), Q = pinsOf(n), m = n.media.map(id => M.find(x => x.id === id)).filter(Boolean);
  $('app').innerHTML = `${nextPin && nextPin.n === n ? '<div class="box"><p><b>Add the photo for your new pin.</b> The next one you add here goes where you just tapped.</p><button class="b" data-a="nonext">Cancel the pin</button></div>' : ''}<div class="seg" role="group" aria-label="Discipline">${Object.keys(DISC).map(k => `<button data-a="disc" data-k="${k}" aria-pressed="${n.d === k}">${DISC[k].split(' /')[0]}</button>`).join('')}</div>
  <label class="f">Subject<input id="nt" maxlength="120" value="${esc(n.title)}"></label>
  <label class="f">Note<textarea id="nx" placeholder="Tap here, then the microphone on your keyboard, and talk">${esc(n.text)}</textarea></label><div id="words"></div>
  <div class="row"><button class="b p g" data-a="snap">Take photo</button><button class="b g" data-a="shoot">From camera roll</button></div><p class="m" style="margin:8px 0 0"><b>Video:</b> record it in your phone's Camera app, then add it here from the camera roll.</p>${m.length > 1 && V.plans.length ? '<p class="m" style="margin:8px 0 0">Tap a photo to give it its own pin.</p>' : ''}${thumbs(m)}
  <label class="f">Room or location<input id="nr" maxlength="80" value="${esc(n.room)}"></label>
  <label class="ck"><input type="checkbox" id="na" ${n.act ? 'checked' : ''}>Someone needs to act on this</label><div id="whob" ${n.act ? '' : 'hidden'}><label class="f">Who<input id="nw" maxlength="80" value="${esc(n.who)}" placeholder="For example, electrical contractor"></label></div>
  <p class="m" style="margin-top:12px">${Q.length > 1 ? 'Pins ' + Q.map(p => p.label).join(', ') + ' on ' + [...new Set(Q.map(p => p.plan))].map(i => esc((V.plans.find(x => x.id === i) || {}).name)).join(' and ') + '.' : Q.length ? 'Pinned on ' + esc((V.plans.find(x => x.id === Q[0].plan) || {}).name) + (Q[0].dir == null ? '.' : ', with the direction you were facing.') : 'Not on the plan.'}</p>${V.plans.length ? `<button class="b" data-a="place">${P ? (Q.length > 1 ? 'Move pin ' + Q[0].label : 'Move pin') : 'Place on plan'}</button> ` : ''}${V.notes.some(x => x !== n && full(x)) ? '<button class="b" data-a="merge">Move into another note</button> ' : ''}<button class="b red" data-a="delnote">Delete note</button>`; fill(); words();
}
// Trade words (words.js) are put right as soon as a field is finished. What was dictated is kept in n.heard, and any change can be put back.
let fixed = null;
function fixNote(n) { const did = [], was = {}; for (const k of ['title', 'text', 'room', 'who']) { const r = trade(n[k], n.asis); if (!r.did.length) continue; was[k] = n[k]; n.heard = n.heard || {}; if (!(k in n.heard)) n.heard[k] = n[k]; n[k] = r.text; did.push(...r.did); } return did.length ? { n, did, was } : null; }
const FIELDS = { nt: 'title', nx: 'text', nr: 'room', nw: 'who' };
function words() { const b = $('words'); if (b) b.innerHTML = fixed && fixed.n === note ? `<span class="m">Corrected. Tap one to put it back:</span>${fixed.did.map(([a, c], i) => `<button type="button" class="b sm" data-a="putback" data-i="${i}">“${esc(a)}” → “${esc(c)}”</button>`).join('')}` : ''; }
document.addEventListener('focusout', e => { if (view.v === 'note' && note && FIELDS[e.target.id]) { stash(); const f = fixNote(note); if (f) { fixed = f; for (const i in FIELDS) if ($(i).value !== note[FIELDS[i]]) $(i).value = note[FIELDS[i]]; words(); save(); } } else if (e.target.id === 'sm' && V) { const r = trade(e.target.value); if (r.did.length) { e.target.value = V.summary = r.text; save(); } } });
const misheard = () => V.notes.filter(full).map(n => { const did = ['title', 'text', 'room', 'who'].flatMap(k => trade(n[k], n.asis).did); return did.length ? { n, did } : null; }).filter(Boolean);
const heardList = L => L.map(f => `<b>Note ${f.n.n}:</b> ${f.did.map(([a, c]) => `“${esc(a)}” → “${esc(c)}”`).join(', ')}`).join('<br>');
function checkPage() {
  $('app').innerHTML = `<p class="m">A reminder of what to look for. Tap a line to start a note on it. This list is not in the report.</p>${V.scope.map(d => `<h2>${DISC[d]}</h2>${TOPICS[d].map(t => { const N = live().filter(n => n.d === d && n.topic === t), na = V.na[d + t]; return `<div class="it" style="align-items:center"><button class="t k" style="text-decoration:none;color:inherit;padding:0" data-a="topic" data-d="${d}" data-t="${esc(t)}"><b>${esc(t)}</b>${N.length ? `<span class="tag ok">${plural(N.length, 'note')}</span>` : ''}</button>${N.length ? '' : `<label class="ck" style="font-weight:400"><input type="checkbox" data-na="${esc(d + t)}" ${na ? 'checked' : ''}>N/A</label>`}</div>`; }).join('')}`).join('')}`;
}
async function finishPage() {
  M = await mediaOf(V.id); if (view.v !== 'finish') return;
  // A report that has not gone out yet is corrected straight away. One that has is only changed if you say so.
  const H = misheard(); if (H.length && !V.report) { H.forEach(f => fixNote(f.n)); await save(true); }
  const none = V.scope.filter(d => !by(d).length), left = V.scope.flatMap(d => TOPICS[d].filter(t => !V.na[d + t] && !live().some(n => n.d === d && n.topic === t))).length, w = waiting(M), size = w.reduce((s, m) => s + m.size - (m.off || 0), 0), g = gaps().length;
  $('app').innerHTML = `${H.length ? `<div class="box ${V.report ? 'warn' : ''}"><p>${V.report ? 'These look like trade words that dictation misheard:' : 'Trade words corrected:'}</p><p>${heardList(H)}</p>${V.report ? '<button class="b p" data-a="fixall">Correct them</button>' : ''}</div>` : ''}${none.length ? `<h1>Nothing noted for</h1><p>Is that right? Your answer goes in the report.</p>${none.map(d => `<b>${DISC[d]}</b><div class="seg">${Object.keys(EMPTY).map(k => `<button data-a="empty" data-d="${d}" data-k="${k}" aria-pressed="${V.empty[d] === k}">${EMPTY[k]}</button>`).join('')}</div>`).join('')}` : '<h1>Every discipline has a note</h1>'}
  ${loose().length ? `<div class="box warn"><p><b>${plural(loose().length, 'unsorted photo')}</b> won't be in the report.</p><button class="b" data-a="sorting">Sort them</button></div>` : ''}${left ? `<p class="m">${plural(left, 'checklist line')} without a note or N/A.</p>` : ''}
  <h2>360 photos</h2><b>Were any 360 photos taken?</b><div class="seg">${[['yes', 'Yes'], ['no', 'No']].map(([k, t]) => `<button data-a="pano" data-k="${k}" aria-pressed="${pano(V) === k}">${t}</button>`).join('')}</div>${pano(V) === 'yes' ? `<label class="f">Link to the 360 photos<input id="tour" type="url" inputmode="url" autocapitalize="none" autocorrect="off" placeholder="Paste it here once they are mapped" value="${esc(V.tour || '')}"></label><p class="m" style="margin:8px 0 0">${tour(V) ? `<a class="k" target="_blank" rel="noopener" href="${esc(tour(V))}">Open it to check</a><br>It goes in the report, and a shortcut goes with the photos in Drive.` : 'You can upload the notes and photos now and add this later. If the report goes to Drive first, adding the link makes it Revision ' + (V.report ? V.report.rev : 1) + '.'}</p>` : ''}
  <label class="f">Summary (optional, shown first in the report)<textarea id="sm" style="min-height:110px">${esc(V.summary)}</textarea></label>
  <h2>Report</h2>${live().some((n, i) => n.n !== i + 1) ? `<div class="box"><p>The note numbers skip some, because notes were merged or deleted.</p><button class="b" data-a="renumber">Renumber 1 to ${live().length}</button></div>` : ''}<button class="b w" data-a="report" ${g || !live().length ? 'disabled' : ''}>Preview the report</button>${g ? '<p class="m" style="margin-top:8px">Answer the questions above first.</p>' : live().length ? '' : '<p class="m" style="margin-top:8px">Add a note first.</p>'}
  <label class="ck" style="margin-top:8px"><input type="checkbox" id="fin" ${V.final ? 'checked' : ''} ${g || !live().length ? 'disabled' : ''}>Report is ready: save the PDF to Drive</label>
  ${toCopy().length ? `<div class="box"><p><b>${count(toCopy())}</b> may not be in your camera roll.</p><button class="b" data-a="roll">Save copies</button></div>` : ''}<h2>Upload to Drive</h2><div id="upb">${upHtml(w.length, size)}</div>`;
}
function upHtml(n, size) {
  if (up) return `<p id="upt"></p><div class="bar"><span id="upf"></span></div><p class="m">Keep this screen open. If it stops, it carries on from the same place.</p><button class="b" data-a="stop">Pause</button>`;
  if (!V.project.id) return '<div class="box warn"><p>Link this visit to its project folder first, under Details.</p></div>';
  const done = V.synced === V.changed && !n; const old = M.filter(m => m.done && m.head && m.head.name !== fileName(m)).length;
  return `${done ? '<div class="box"><p><b>Everything is in Drive.</b></p>' + (old ? '<p>' + plural(old, 'photo') + ' still ' + (old === 1 ? 'has its' : 'have their') + ' old name there. Update the Google script, then upload again.</p>' : '') + '</div>' : `<p>${n ? count(waiting(M)) + ' waiting, about ' + mb(size) + '. Wi-Fi is best.' : 'Notes are waiting to be saved.'}</p>`}
  <button class="b p w" data-a="upload">${done ? 'Upload again' : M.some(m => m.off && !m.done) ? 'Resume upload' : 'Upload now'}</button>${V.folder ? `<p style="margin-top:8px"><a class="k" style="display:inline-flex;align-items:center" target="_blank" rel="noopener" href="https://drive.google.com/drive/folders/${esc(V.folder)}">Open the photos in Drive</a></p>` : ''}`;
}
let folk = null;
function peoplePage() {
  $('app').innerHTML = `<p>Anyone with an @rcieng.com email can sign in. Remove someone here and their phone is signed out the next time it connects.</p>${(folk || []).map(p => `<div class="it"><span class="t"><b>${esc(p.email)}</b><small>${p.owner ? 'Owner, always an admin' : p.blocked ? 'Removed, cannot sign in' : p.role === 'admin' ? 'Admin' : 'Member'}</small>${p.owner || p.email === me.email ? '' : p.blocked ? `<button class="k" data-a="pop" data-o="allow" data-e="${esc(p.email)}">Allow again</button>` : `<button class="k" data-a="pop" data-o="${p.role === 'admin' ? 'member' : 'admin'}" data-e="${esc(p.email)}">Make ${p.role === 'admin' ? 'member' : 'admin'}</button><button class="k" data-a="pop" data-o="block" data-e="${esc(p.email)}">Remove</button>`}</span></div>`).join('') || '<p>Loading…</p>'}
  <form data-f="block" style="margin-top:22px"><label class="f">Remove someone who hasn't signed in yet<input id="be" type="email" autocapitalize="none" required></label><button class="b">Remove access</button></form>`;
}

// ---------- Plan ----------
function planPage() {
  if (!V.plans.length) { $('app').innerHTML = '<h1>Add your floor plans</h1><p>Do this before you leave for the site. PDF sheets or pictures both work, and you can pick several at once.</p><button class="b p w" data-a="drive">Get plans from Drive</button><p class="m" style="margin:8px 0 14px">Lists what is in the project folder under <b>Pictures / floor plans</b>.</p><button class="b w" data-a="addplan">Choose from this device</button><p class="m" style="margin-top:12px">You can also take notes without a plan.</p>'; return; }
  const P = V.plans.find(p => p.id === planAt) || V.plans[0]; planAt = P.id;
  $('app').innerHTML = `<div id="view"><div id="world" style="width:${P.w}px;height:${P.h}px"><img alt="" width="${P.w}" height="${P.h}"></div></div><div id="ptop"><select id="ps" aria-label="Sheet">${V.plans.map(p => `<option value="${p.id}" ${p === P ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="d">Get sheets from Drive…</option><option value="+">Add from this device…</option><option value="-">Rename or remove this sheet…</option></select>${placing ? '' : `<button class="b" data-a="spot" aria-pressed="${spotMode}">360</button>`}</div><div id="hint"></div>`;
  url(P.id).then(u => { const i = document.querySelector('#world img'); if (i) i.src = u; });
  const box = $('view').getBoundingClientRect();
  if (!cam || cam.id !== P.id) { const s = Math.min(box.width / P.w, box.height / P.h) * .96; cam = { id: P.id, s, min: s * .7, x: (box.width - P.w * s) / 2, y: (box.height - P.h * s) / 2 }; }
  pins(); hint(); panZoom($('view'), P);
}
function hint() {
  const h = $('hint'); if (!h) return; const k = V.spots.length;
  h.innerHTML = placing ? '<span>Tap where the note belongs, or hold and sweep for direction</span><button data-a="unplace">Cancel</button>' : spotMode ? `<span>Tap where you stand for each 360 photo. ${k ? 'Last was ' + V.spots[k - 1].n + '.' : ''}</span>${k ? '<button data-a="unspot">Undo last</button>' : ''}` : '<span>Tap where you are standing. Hold and sweep to show which way you are facing.</span>';
}
function pins() {
  const w = $('world'); if (!w) return; w.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`; w.querySelectorAll('.pin').forEach(p => p.remove());
  const P = V.plans.find(p => p.id === planAt), add = (x, y, t, c, dir) => { const d = document.createElement('div'); d.className = 'pin ' + c; d.style.cssText = `left:${x * P.w}px;top:${y * P.h}px;transform:scale(${1 / cam.s})`; d.innerHTML = (dir == null ? '' : `<i style="transform:rotate(${dir * 180 / Math.PI + 90}deg)"></i>`) + '<span>' + t + '</span>'; w.append(d); };
  V.spots.filter(s => s.plan === planAt).forEach(s => add(s.x, s.y, s.n, 's')); onPlan(planAt).forEach(p => add(p.x, p.y, p.label, '', p.dir)); if (drop) add(drop.x, drop.y, '+', 'new', drop.dir);
}
function panZoom(el, P) {
  const f = new Map(); let moved = 0, multi = false, start = 0, hit = null, hold = 0, long = null;
  const move = () => { $('world').style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`; document.querySelectorAll('#world .pin').forEach(p => p.style.transform = `scale(${1 / cam.s})`); };
  const zoom = (k, x, y) => { const s = Math.max(cam.min, Math.min(4, cam.s * k)); k = s / cam.s; cam.x = x - (x - cam.x) * k; cam.y = y - (y - cam.y) * k; cam.s = s; };
  const at = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const keep = () => { const r = el.getBoundingClientRect(); cam.x = Math.min(r.width - 60, Math.max(60 - P.w * cam.s, cam.x)); cam.y = Math.min(r.height - 60, Math.max(60 - P.h * cam.s, cam.y)); };
  // Hold still to drop a pin, then sweep toward what you are looking at.
  const spot = p => ({ x: (p[0] - cam.x) / cam.s / P.w, y: (p[1] - cam.y) / cam.s / P.h });
  el.onpointerdown = e => {
    hit = null; el.setPointerCapture(e.pointerId); f.set(e.pointerId, at(e)); clearTimeout(hold);
    if (f.size > 1) { multi = true; if (long) { long = null; drop = null; pins(); hint(); } return; }
    moved = 0; multi = false; start = Date.now();
    if (!spotMode) hold = setTimeout(() => { const p = f.get(e.pointerId), q = p && spot(p); if (!p || multi || moved > 9 || q.x < 0 || q.y < 0 || q.x > 1 || q.y > 1) return; long = { p, dir: null }; drop = { plan: P.id, ...q }; pins(); $('hint').innerHTML = '<span>Now sweep the way you are facing, then let go</span>'; }, 420);
  };
  el.onpointermove = e => {
    const o = f.get(e.pointerId); if (!o) return; const n = at(e);
    if (long) { const a = n[0] - long.p[0], b = n[1] - long.p[1]; if (Math.hypot(a, b) > 16) { drop.dir = Math.atan2(b, a); pins(); } return; }
    if (f.size === 1) { moved += Math.hypot(n[0] - o[0], n[1] - o[1]); if (moved > 9 || multi) { cam.x += n[0] - o[0]; cam.y += n[1] - o[1]; } }
    else if (f.size === 2) { const p = [...f].find(([k]) => k !== e.pointerId)[1], a = Math.hypot(o[0] - p[0], o[1] - p[1]), b = Math.hypot(n[0] - p[0], n[1] - p[1]); cam.x += (n[0] - o[0]) / 2; cam.y += (n[1] - o[1]) / 2; if (a > 5) zoom(b / a, (n[0] + p[0]) / 2, (n[1] + p[1]) / 2); }
    f.set(e.pointerId, n); keep(); move();
  };
  el.onpointerup = e => { const p = f.get(e.pointerId); f.delete(e.pointerId); clearTimeout(hold); if (long) { long = null; const d = drop; deaf = Date.now() + 450; hint(); return setTimeout(() => landed(d), 60); } if (p && !f.size && !multi && moved <= 9 && Date.now() - start < 700) hit = p; };
  // Acts on the click that follows, so the same touch can't also press a button that has just appeared.
  el.onclick = () => { const p = hit; hit = null; if (p) tap(p[0], p[1], P); };
  el.onpointercancel = e => { f.delete(e.pointerId); clearTimeout(hold); if (long) { long = null; drop = null; pins(); hint(); } };
  el.oncontextmenu = e => e.preventDefault();
  el.onwheel = e => { e.preventDefault(); const p = at(e); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, p[0], p[1]); keep(); move(); };
}
let deaf = 0;
addEventListener('click', e => { if (Date.now() < deaf) { e.stopPropagation(); e.preventDefault(); } }, true);
function landed(d) {
  if (placing) { const w = placing; note = w.n; placing = drop = null; if (w.photo) { if (note.on) delete note.on[w.photo]; addPin(note, d, [w.photo]); } else note.pin = d; save(); return go({ v: 'note' }); }
  drop = d; pins(); sheet(`<b>Add here</b>${V.scope.map(k => `<button class="b" data-a="pinnew" data-d="${k}">${DISC[k]}</button>`).join('')}${live().length ? `<b style="margin-top:6px">Or another photo for</b>${live().slice(-5).reverse().map(n => `<button class="b" style="text-align:left" data-a="pinmore" data-id="${n.id}">${n.n}. ${esc((n.title || n.text || DISC[n.d]).slice(0, 60))}</button>`).join('')}` : ''}<button class="k" data-a="nosheet">Cancel</button>`);
}
// Tapping a number shows that note's photos first, with the note a tap away.
async function peek(pin) {
  const n = pin.n, mine = i => pinFor(n, i) && pinFor(n, i).id === pin.id, L = [...n.media.filter(mine), ...n.media.filter(i => !mine(i))].map(i => M.find(m => m.id === i)).filter(Boolean); note = n; if (!L.length) return go({ v: 'note' });
  $('full').innerHTML = `<div class="gal">${L.map(m => m.kind === 'video' ? `<video controls playsinline preload="metadata" data-v="${m.id}"></video>` : `<img alt="Photo" data-v="${m.id}">`).join('')}</div><div class="cap"><b>${pin.label}. ${esc(n.title || DISC[n.d])}</b>${L.length > 1 ? `<small>${plural(L.length, 'photo').replace('photos', 'photos and videos').replace(/ and videos/, L.some(m => m.kind === 'video') ? ' and videos' : '')}, swipe to see them</small>` : ''}<p>${esc(n.text.slice(0, 300))}</p></div><div class="x"><button class="b" data-a="close">Close</button><button class="b p" data-a="openpin">Open the note</button></div>`; $('full').hidden = false;
  for (const e of document.querySelectorAll('#full [data-v]')) { const id = e.dataset.v; e.src = (e.tagName === 'IMG' && await url(id + ':v')) || await url(id); }
}
function tap(px, py, P) {
  const x = (px - cam.x) / cam.s / P.w, y = (py - cam.y) / cam.s / P.h;
  if (placing) { if (x < 0 || y < 0 || x > 1 || y > 1) return; return landed({ plan: P.id, x, y }); }
  if (!spotMode) { const hit = onPlan(P.id).map(p => [Math.hypot((p.x - x) * P.w * cam.s, (p.y - y) * P.h * cam.s), p]).filter(h => h[0] < 24).sort((a, b) => a[0] - b[0])[0]; if (hit) return peek(hit[1]); }
  if (x < 0 || y < 0 || x > 1 || y > 1) return;
  if (spotMode) { V.spots.push({ n: (V.spots.length ? V.spots[V.spots.length - 1].n : 0) + 1, plan: P.id, x, y, at: Date.now() }); save(); pins(); return hint(); }
  landed({ plan: P.id, x, y });
}
function sheet(h) { $('sheet').innerHTML = '<div role="dialog" aria-modal="true">' + h + '</div>'; $('sheet').hidden = false; }
let pdfjs;
async function addPlans(files) {
  let ok = 0;
  for (const f of files) {
    try {
      say('Adding ' + f.name + '…', 60000); const base = f.name.replace(/\.\w+$/, '');
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        const lib = await pdfLib(), doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), standardFontDataUrl: new URL('lib/standard_fonts/', location.href).href, isEvalSupported: false }).promise;
        let want = Array.from({ length: doc.numPages }, (_, i) => i + 1);
        if (doc.numPages > 6) { say(''); const a = prompt(f.name + ' has ' + doc.numPages + ' pages. Which ones? For example: 3, 5-7', '1'); want = pages(a, doc.numPages); }
        for (const n of want) {
          say('Adding ' + base + (want.length > 1 ? ', page ' + n : '') + '…', 60000);
          const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 }), k = Math.min(4096 / Math.max(v1.width, v1.height), Math.sqrt(16e6 / (v1.width * v1.height))), v = page.getViewport({ scale: k });
          const c = document.createElement('canvas'); c.width = Math.floor(v.width); c.height = Math.floor(v.height); const x = c.getContext('2d', { alpha: false }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: x, viewport: v }).promise; await addPlan(c, base + (doc.numPages > 1 ? ' p' + n : ''), f.src); page.cleanup(); ok++;
        }
        doc.destroy();
      } else { const i = await image(f); await addPlan(shrink(i, 4000), base, f.src); ok++; }
    } catch (e) { say('Could not add ' + f.name + '. ' + (e.message || ''), 8000); await wait(2500); }
  }
  if (ok) { await save(true); cam = null; } go({ v: 'plan' }); if (ok) say(plural(ok, 'sheet') + ' added', 2500);
}
const pdfLib = async () => { if (!pdfjs) { pdfjs = await import('./lib/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = new URL('lib/pdf.worker.min.mjs', location.href).href; } return pdfjs; };
const pages = (a, max) => [...new Set(String(a || '').split(',').flatMap(s => { const m = s.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) return []; const L = []; for (let i = +m[1]; i <= Math.min(max, +(m[2] || m[1])); i++) if (i > 0) L.push(i); return L; }))];
async function addPlan(c, name, src) { const id = 'p' + uid(), w = c.width, h = c.height, b = await jpeg(c, .86); await put('blobs', b, id); V.plans.push({ id, name: name.slice(0, 60), w, h, ...(src ? { src } : {}) }); planAt = id; c.width = c.height = 0; }

// ---------- Photos and videos ----------
const jpeg = (c, q) => new Promise((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('This phone ran out of memory for that picture')), 'image/jpeg', q));
function image(blob) { return new Promise((ok, bad) => { const i = new Image(), u = URL.createObjectURL(blob); i.onload = () => { ok(i); setTimeout(() => URL.revokeObjectURL(u), 5000); }; i.onerror = () => { URL.revokeObjectURL(u); bad(new Error('That picture could not be opened')); }; i.src = u; }); }
function shrink(src, max) { const w = src.naturalWidth || src.videoWidth || src.width, h = src.naturalHeight || src.videoHeight || src.height, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return c; }
function frame(blob) {
  return new Promise(ok => {
    const v = document.createElement('video'), u = URL.createObjectURL(blob); let over = false;
    const end = c => { if (over) return; over = true; ok(c); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); };
    v.muted = v.playsInline = true; v.preload = 'auto'; v.onloadeddata = () => { v.currentTime = Math.min(.5, (v.duration || 1) / 2); }; v.onseeked = () => { try { end(v.videoWidth ? shrink(v, 1400) : null); } catch (e) { end(null); } }; v.onerror = () => end(null); setTimeout(() => end(null), 7000); v.src = u; v.load();
  });
}
// When a photo or video was really taken. The phone's own file date can be the moment it was picked.
async function taken(f, kind) {
  try {
    if (kind === 'photo') {
      const d = new DataView(await f.slice(0, 262144).arrayBuffer()); if (d.getUint16(0) !== 0xffd8) return 0;
      for (let i = 2; i + 10 < d.byteLength && d.getUint8(i) === 0xff; i += 2 + d.getUint16(i + 2)) {
        if (d.getUint8(i + 1) !== 0xe1 || d.getUint32(i + 4) !== 0x45786966) continue;
        const t = i + 10, le = d.getUint16(t) === 0x4949, u2 = o => d.getUint16(t + o, le), u4 = o => d.getUint32(t + o, le);
        const seek = (o, tag) => { for (let k = 0, n = u2(o); k < n; k++) if (u2(o + 2 + 12 * k) === tag) return u4(o + 10 + 12 * k); return 0; };
        const ex = seek(u4(4), 0x8769), at = ex && seek(ex, 0x9003); if (!at) return 0;
        const m = String.fromCharCode(...new Uint8Array(d.buffer, t + at, 19)).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
      }
    } else {
      for (let o = 0, n = 0; o + 16 < f.size && n < 40; n++) {
        const d = new DataView(await f.slice(o, o + 40).arrayBuffer()); let len = d.getUint32(0); const name = d.getUint32(4); if (len === 1) len = Number(d.getBigUint64(8));
        if (name === 0x6d6f6f76) { if (d.getUint32(12) !== 0x6d766864) return 0; const c = d.getUint8(16) ? Number(d.getBigUint64(20)) : d.getUint32(20), t = (c - 2082844800) * 1000; return t > 1e12 && t < Date.now() + 864e5 ? t : 0; }
        if (len < 8) return 0; o += len;
      }
    }
  } catch (e) { } return 0;
}
async function addMedia(n, files, snapped) {
  const v = V; let ok = 0, fresh = false; const got = [], pin = nextPin && nextPin.n === n ? nextPin.at : null;
  for (const f of files) {
    say(`Saving ${ok + 1} of ${files.length}…`, 60000);
    const id = 'm' + uid(), kind = /^video/.test(f.type) || /\.(mov|mp4|m4v|webm)$/i.test(f.name) ? 'video' : 'photo';
    const m = { id, visit: v.id, note: n ? n.id : '', kind, name: f.name, type: f.type || (kind === 'video' ? 'video/quicktime' : 'image/jpeg'), size: f.size, at: await taken(f, kind) || f.lastModified || Date.now(), off: 0, uri: '', done: '' };
    // Taken with "Take photo": not in the camera roll. A picture under two minutes old might not be either, so it gets offered.
    const age = Date.now() - m.at; m.roll = !snapped && (kind === 'video' || age > 12e4); if (kind === 'video' && age < 12e4) fresh = true;
    try {
      // The original is saved first and read back, so a thumbnail problem can never lose it.
      await tx(['blobs', 'media'], 'readwrite', t => { t.objectStore('blobs').put(f, id); t.objectStore('media').put(m); });
      const back = await get('blobs', id); if (!back || back.size !== f.size || !(await back.slice(0, 64).arrayBuffer()).byteLength) throw new Error('not kept');
    } catch (e) { await tx(['blobs', 'media'], 'readwrite', t => { t.objectStore('blobs').delete(id); t.objectStore('media').delete(id); }).catch(() => { }); say('This phone could not save ' + f.name + '. It may be out of storage.', 9000); await wait(3000); continue; }
    M.push(m); if (n) { n.media.push(id); got.push(id); } ok++; await save(true);
    try { const src = kind === 'video' ? await frame(f) : await image(f); if (src) { const big = shrink(src, 1400); await put('blobs', await jpeg(big, .8), id + ':v'); await put('blobs', await jpeg(shrink(big, 300), .75), id + ':t'); m.w = big.width; m.h = big.height; await put('media', m); } } catch (e) { }
  }
  if (pin && got.length) { addPin(n, pin, got); nextPin = null; await save(true); }
  if (ok && !fresh) say(plural(ok, 'file') + ' saved on this phone'); if (!n) { if (V === v) { matched = null; go({ v: 'sort' }); } } else if (view.v === 'note' && note === n) { stash(); draw(); }
  if (ok && fresh) say('Saved. If you recorded that video from this app instead of the Camera app, its quality is low and it is not in your camera roll.', 9000);
}
async function delMedia(ids) { await tx(['blobs', 'media'], 'readwrite', t => ids.forEach(i => { t.objectStore('media').delete(i);['', ':v', ':t'].forEach(s => t.objectStore('blobs').delete(i + s)); })); M = M.filter(m => !ids.includes(m.id)); }
async function wipe(v) { await delMedia((await mediaOf(v.id)).map(m => m.id)); await tx(['blobs', 'visits'], 'readwrite', t => { v.plans.forEach(p => t.objectStore('blobs').delete(p.id)); t.objectStore('visits').delete(v.id); }); }

// ---------- Upload ----------
const LETTER = { M: 'Mechanical', E: 'Electrical', P: 'Plumbing', F: 'Fire', O: 'Other' };
function fileName(m) { const n = V.notes.find(x => x.id === m.note), ext = (m.name.match(/\.(\w{2,5})$/) || [])[1] || (m.kind === 'video' ? 'mov' : 'jpg'); const p = n && pinsOf(n).length > 1 && pinFor(n, m.id), own = p ? n.media.filter(i => (pinFor(n, i) || {}).id === p.id) : n ? n.media : []; return `${n ? String(n.n).padStart(2, '0') + (p ? p.label.replace(/^\d+/, '') : '') + ' ' + LETTER[n.d] + ' ' + (own.indexOf(m.id) + 1) : 'Unsorted ' + new Date(m.at - new Date(m.at).getTimezoneOffset() * 6e4).toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.') + ' ' + m.id.slice(-4)}.${ext.toLowerCase()}`; }
const b64 = b => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => bad(new Error('A file on this phone could not be read')); r.readAsDataURL(b); });
const facts = v => JSON.stringify([v.project, v.by, v.date, v.present, v.scope, v.empty, v.summary, v.plans, Object.keys(v.out).sort(), v.notes.filter(full), ...(v.pano === 'yes' ? [tour(v)] : [])]);
async function digest(s) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('').slice(0, 24); }
function progress(t, part) { if ($('upt')) { $('upt').textContent = t; $('upf').style.width = Math.round(100 * part) + '%'; } }
async function upload() {
  if (up) return; await save(true);
  const job = up = { stop: false, wake() { if (this.nudge) this.nudge(); } }, v = V; let lock = null;
  const awake = async () => { try { if (!document.hidden && navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) { } };
  document.addEventListener('visibilitychange', awake); await awake(); await finishPage();
  // Tries again on its own while the app is open, waiting longer each time and right away when signal returns.
  const steady = async f => {
    for (let n = 0; ; n++) {
      if (job.stop) throw new Error('Paused. Tap Resume to carry on.');
      try { return await f(); } catch (e) {
        if (e.signedOut || job.stop || n >= 8 || (!e.net && !/busy|timed? ?out|limit|try again|server|service|lock/i.test(e.message))) throw e;
        progress('Waiting for signal. It will carry on by itself.', job.part || 0);
        await Promise.race([wait(Math.min(30000, 1500 * 2 ** n)), new Promise(r => job.nudge = r)]); job.nudge = null;
      }
    }
  };
  const visit = { id: v.id, date: v.date, type: v.type, project: v.project.id };
  // One file, in pieces. "s" remembers where it got to, and "keep" saves that on the phone.
  const send = async (s, blob, keep, tell) => {
    for (let tries = 0; ;) {
      if (!s.uri) { const r = await steady(() => server('begin', { visit, ...s.head })); s.folder = r.folder; if (r.done) { s.done = r.id; await keep(); return; } s.uri = r.uri; s.off = 0; await keep(); }
      else { const r = await steady(() => server('status', { uri: s.uri, total: blob.size })); if (r.done) { s.done = r.id; await keep(); return; } if (r.expired) { s.uri = ''; if (++tries > 3) throw new Error('Drive kept closing the upload. Try again.'); continue; } s.off = r.next; }
      while (!s.done) {
        tell(s.off);
        if (job.stop) throw new Error('Paused. Tap Resume to carry on.');
        const data = await b64(blob.slice(s.off, s.off + PIECE)); let r;
        try { r = await server('chunk', { uri: s.uri, start: s.off, total: blob.size, data }); } catch (e) { if (!e.net && !/busy|limit|service|server/i.test(e.message)) throw e; r = await steady(() => server('status', { uri: s.uri, total: blob.size })); }
        if (r.expired) { s.uri = ''; break; }
        if (r.done) { if (r.size && r.size !== blob.size) throw new Error('Drive received the wrong size. Try again.'); s.done = r.id; } else s.off = r.next;
        await keep();
      }
      if (s.done) { tell(blob.size); return; }
      if (++tries > 3) throw new Error('Drive kept closing the upload. Try again.');
    }
  };
  const once = async (kind, key, name, blob) => { const s = { head: { kind, key, name, mime: blob.type, size: blob.size } }; await send(s, blob, async () => { }, () => { }); return s; };
  let end = '';
  try {
    M = await mediaOf(v.id); const stamp = v.changed, L = waiting(M), total = L.reduce((n, m) => n + m.size, 0) || 1; let before = 0;
    for (let i = 0; i < L.length; i++) {
      const m = L[i], blob = await get('blobs', m.id); if (!blob) throw new Error('A photo is missing from this phone: ' + m.name);
      m.head = { kind: 'media', key: m.id, name: fileName(m), mime: m.type, size: m.size };
      await send(m, blob, () => put('media', m), off => { job.part = (before + off) / total; progress(`Sending ${i + 1} of ${L.length} (${mb(before + off)} of ${mb(total)})`, job.part); });
      v.folder = m.folder || v.folder; before += m.size;
    }
    // Notes may have been merged or renumbered since a photo went up, so its name in Drive follows.
    const old = M.filter(m => m.done && m.head && m.head.name !== fileName(m)); let stale = 0;
    for (let i = 0; i < old.length; i += 25) {
      progress('Renaming photos in Drive…', 1); const part = old.slice(i, i + 25);
      try { await steady(() => server('rename', { visit, items: part.map(m => ({ key: m.id, name: fileName(m) })) })); for (const m of part) { m.head.name = fileName(m); await put('media', m); } } catch (e) { if (!/unknown action/i.test(e.message)) throw e; stale = old.length; break; }
    }
    progress('Saving the notes…', 1);
    for (const p of v.plans) { const S = v.spots.filter(s => s.plan === p.id); if (!S.length) continue; const b = await spotMap(p, S), k = 'map-' + p.id.toLowerCase() + '-' + await digest(JSON.stringify(S)); if ((v.maps || []).includes(k)) continue; await once('media', k, '360 locations - ' + p.name + '.jpg', b); (v.maps = v.maps || []).push(k); }
    // A Windows shortcut to the 360 photos, beside the pictures. If the link changes, the earlier one is marked as old.
    const link = tour(v), way = link ? 'tour-' + (await digest(link)).toLowerCase().slice(0, 40) : '', was = v.shortcut;
    if ((was ? was.key + was.name : '') !== (way ? way + tourName(v) : '')) {
      progress('Adding the 360 link…', 1); const named = (key, name) => steady(() => server('rename', { visit, items: [{ key, name }] }));
      if (was && was.key !== way) await named(was.key, 'OLD LINK ' + was.name);
      if (way) { await once('media', way, tourName(v), new Blob(['[InternetShortcut]\r\nURL=' + link + '\r\n'], { type: 'application/x-ms-shortcut' })); await named(way, tourName(v)); }
      v.shortcut = way ? { key: way, name: tourName(v) } : null; await put('visits', v);
    }
    if (v.final && !gaps().length && live().length) {
      const h = await digest(facts(v));
      if (!v.report || v.report.hash !== h) {
        progress('Making the report…', 1); const rev = (v.report ? v.report.rev : 0) + 1, b = await makeReport(v, M, rev), key = 'report-' + v.id.slice(0, 20) + '-' + h;
        await once('report', key, reportName(v, rev), b); v.report = { rev, hash: h, at: Date.now() };
      }
    }
    const r = await steady(() => server('record', { visit, json: JSON.stringify({ ...v, uploadedBy: me.email, files: M.map(m => ({ note: m.note, name: fileName(m), drive: m.done, at: m.at })) }, null, 1) }));
    v.folder = r.folder; v.changed = v.changed === stamp ? stamp : v.changed; v.synced = stamp; await put('visits', v); end = stale ? 'Everything is in Drive, but ' + plural(stale, 'photo') + ' kept the old name. Update the Google script, then upload again.' : v.changed === stamp ? 'Everything is in Drive' : 'Uploaded. You changed something meanwhile, so upload once more.';
  } catch (e) { await put('visits', v).catch(() => { }); end = e.message; }
  up = null; document.removeEventListener('visibilitychange', awake); if (lock) lock.release().catch(() => { });
  if (view.v === 'finish') await finishPage(); say(end, 9000); ping();
}
async function spotMap(p, S) {
  const c = shrink(await image(await get('blobs', p.id)), 3000), x = c.getContext('2d'), r = c.width / 110;
  x.font = `700 ${r * 1.15}px Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
  S.forEach(s => { const X = s.x * c.width, Y = s.y * c.height; x.fillStyle = '#fff'; x.strokeStyle = '#0b3f7a'; x.lineWidth = r / 5; x.fillRect(X - r, Y - r, 2 * r, 2 * r); x.strokeRect(X - r, Y - r, 2 * r, 2 * r); x.fillStyle = '#0b3f7a'; x.fillText(s.n, X, Y); });
  return jpeg(c, .85);
}
const reportName = (v, rev) => `${v.date} ${TYPES[v.type]} - ${shortName(v)}${rev > 1 ? ' - Rev ' + (rev - 1) : ''}.pdf`.replace(/[\\/:*?"<>|]/g, ' ');
let shared = null;
async function preview() {
  say('Making the report…', 60000); await save(true); M = await mediaOf(V.id);
  const h = await digest(facts(V)), same = V.report && V.report.hash === h, rev = V.report ? V.report.rev + (same ? 0 : 1) : 1, b = await makeReport(V, M, rev, same ? V.report.at : 0);
  shared = new File([b], reportName(V, rev), { type: 'application/pdf' }); say('');
  $('full').innerHTML = '<div class="v"></div><div class="x"><button class="b" data-a="close">Close</button><button class="b p" data-a="share">Share the PDF</button></div>'; $('full').hidden = false;
  const lib = await pdfLib(), doc = await lib.getDocument({ data: new Uint8Array(await b.arrayBuffer()), isEvalSupported: false }).promise, box = document.querySelector('#full .v'), wide = Math.min(1400, box.clientWidth * Math.min(2, devicePixelRatio || 1));
  for (let n = 1; n <= doc.numPages && box.isConnected; n++) { const p = await doc.getPage(n), a = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: wide / a.width }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; const i = new Image(); i.alt = 'Page ' + n; i.src = c.toDataURL('image/jpeg', .85); i.style.width = '100%'; i.style.maxWidth = '900px'; c.width = 0; box.append(i); p.cleanup(); }
  doc.destroy();
}

// ---------- Taps and typing ----------
function newNote(d, extra) { const n = { id: 'n' + uid(), n: V.nextN++, d, topic: '', title: '', text: '', room: '', act: false, who: '', pin: null, media: [], at: Date.now(), ...extra }; V.notes.push(n); if (!V.scope.includes(d)) V.scope.push(d); note = n; save(); go({ v: 'note' }); }
function stash() { if (view.v !== 'note' || !note || !$('nx')) return; note.title = $('nt').value; note.text = $('nx').value; note.room = $('nr').value; note.act = $('na').checked; note.who = $('nw').value; }
function tidy() { const e = V.notes.filter(n => !full(n)); if (e.length) { V.notes = V.notes.filter(full); const top = Math.max(0, ...V.notes.map(n => n.n)); if (!V.report && !V.synced) V.nextN = top + 1; } }
async function openVisit(id) { V = await get('visits', id); if (!V) return go({ v: 'home' }); V.out = V.out || {}; lastSig = sig(V); M = await mediaOf(id); planAt = null; cam = null; spotMode = false; go({ v: 'plan' }); }
const acts = {
  async home() { if (up) return say('An upload is running. Pause it first.'); if (V) { tidy(); await save(true); } V = null; note = null; draft = null; go({ v: 'home' }); },
  visit() { draft = null; go({ v: view.from || 'plan' }); }, edit() { go({ v: 'edit', from: view.v }); },
  make() { draft = null; go({ v: 'make' }); }, open(d) { return openVisit(d.id); }, async toupload(d) { await openVisit(d.id); go({ v: 'finish' }); }, tab(d) { if (view.v === 'finish' && $('sm')) V.summary = $('sm').value; go({ v: d.k }); },
  update() { if (update) update.postMessage('update'); }, remail() { mail = ''; draw(); },
  choose(d) { draft.project = { id: d.id, name: d.n }; findN++; $('pj').value = d.n; $('found').innerHTML = foundHtml([]); },
  async drive() {
    if (!V.project.id) return say('Link this visit to its project folder first, under Details.');
    sheet('<b>Looking in Drive…</b><button class="k" data-a="nosheet">Cancel</button>'); let r;
    try { r = await server('plans', { project: V.project.id }); } catch (e) { $('sheet').hidden = true; throw new Error(/unknown action/i.test(e.message) ? 'The Google script needs its update before this works. Use "Choose from this device" for now.' : e.message); }
    if ($('sheet').hidden) return; const have = i => V.plans.some(p => p.src === i);
    sheet(r.files.length ? `<b>Which sheets?</b>${r.files.map(f => `<label class="ck"><input type="checkbox" data-df="${esc(f.id)}" data-n="${esc(f.name)}" data-z="${f.size}" data-m="${esc(f.mime)}" ${have(f.id) ? 'disabled' : ''}><span>${esc(f.name)}${have(f.id) ? ' <small>Already added</small>' : ''}</span></label>`).join('')}<button class="b p" data-a="getplans">Add them</button><button class="k" data-a="nosheet">Cancel</button>` : `<b>No plans found</b><p>${r.folder ? 'The project\'s floor plans folder is empty.' : 'This project has no "floor plans" folder inside Pictures.'} Save the PDFs there, then try again.</p><button class="b" data-a="nosheet">OK</button>`);
  },
  async getplans() {
    const L = [...document.querySelectorAll('[data-df]:checked')].map(x => ({ ...x.dataset })), files = []; if (!L.length) return say('Tick at least one sheet');
    $('sheet').hidden = true;
    for (const f of L) {
      const parts = []; let at = 0;
      while (at < +f.z || !at) { say(`Getting ${f.n}…`, 60000); let r, n = 0; for (; ;) try { r = await server('plan', { project: V.project.id, id: f.df, start: at }); break; } catch (e) { if (++n > 3 || e.signedOut) throw e; await wait(1500 * n); } const b = Uint8Array.from(atob(r.data), c => c.charCodeAt(0)); if (!b.length) break; parts.push(b); at += b.length; }
      if (at !== +f.z) throw new Error(f.n + ' did not arrive whole. Try again.'); const file = new File(parts, f.n, { type: f.m }); file.src = f.df; files.push(file);
    }
    await addPlans(files);
  },
  addplan() { $('pickplan').value = ''; $('pickplan').click(); }, spot() { spotMode = !spotMode; draw(); },
  unspot() { V.spots.pop(); save(); pins(); hint(); }, unplace() { note = placing.n; placing = null; go({ v: 'note' }); }, nosheet() { drop = null; $('sheet').hidden = true; if ($('world')) pins(); },
  pinnew(d) { const p = drop; drop = null; newNote(d.d, { pin: p }); }, new() { sheet(`<b>What is it about?</b>${V.scope.map(d => `<button class="b" data-a="plain" data-d="${d}">${DISC[d]}</button>`).join('')}<button class="k" data-a="nosheet">Cancel</button>`); },
  pinmore(d) { note = V.notes.find(n => n.id === d.id); nextPin = { n: note, at: drop }; drop = null; go({ v: 'note', from: 'plan' }); }, nonext() { stash(); nextPin = null; draw(); },
  pinphoto(d) { stash(); const p = pinFor(note, d.id); placing = { n: note, photo: d.id }; spotMode = false; if (p) planAt = p.plan; go({ v: 'plan' }); },
  async unpinphoto(d) { stash(); delete note.on[d.id]; clean(note); await save(true); $('full').hidden = true; $('full').innerHTML = ''; draw(); },
  merge() { stash(); save(); sheet(`<b>Move everything in note ${note.n} into</b>${V.notes.filter(n => n !== note && full(n)).sort((a, b) => a.n - b.n).map(n => `<button class="b" style="text-align:left" data-a="mergeinto" data-id="${n.id}">${n.n}. ${esc((n.title || n.text || DISC[n.d]).slice(0, 60))}</button>`).join('')}<button class="k" data-a="nosheet">Cancel</button>`); },
  async mergeinto(d) {
    const n = note, t = V.notes.find(x => x.id === d.id), words = n.text.trim(); if (!confirm(`Move note ${n.n}'s photos, pins and text into note ${t.n}? Note ${n.n} then goes away.`)) return;
    const own = n.media.filter(i => !(n.on || {})[i]), rest = n.media.filter(i => (n.on || {})[i]);
    for (const i of n.media) { const m = M.find(x => x.id === i); if (m) { m.note = t.id; await put('media', m); } } t.media.push(...n.media);
    if (n.pin) addPin(t, n.pin, own); for (const e of n.extra || []) addPin(t, e, rest.filter(i => n.on[i] === e.id));
    // A short line that only points at the other note ("see note 1") has done its job once the two are one.
    if (words && !(words.length < 80 && new RegExp('\\bnote\\s*(?:#|number|no\\.?)?\\s*' + t.n + '\\b', 'i').test(words))) t.text = [t.text.trim(), (n.title.trim() && n.title.trim() !== t.title.trim() ? n.title.trim() + ': ' : '') + words].filter(Boolean).join('\n');
    if (n.act) { t.act = true; t.who = t.who || n.who; } V.notes = V.notes.filter(x => x !== n); note = t; await save(true); go({ v: 'note', from: view.from }); say(`Note ${n.n} is now part of note ${t.n}`);
  },
  plain(d) { newNote(d.d); }, note(d) { note = V.notes.find(n => n.id === d.id); go({ v: 'note', from: 'notes' }); },
  topic(d) { const n = live().find(x => x.d === d.d && x.topic === d.t); if (n) { note = n; go({ v: 'note' }); } else { delete V.na[d.d + d.t]; newNote(d.d, { topic: d.t, title: d.t.split(':')[0] }); } },
  async notedone() { stash(); if (note.topic && !note.text.trim() && !note.media.length && note.title === note.topic.split(':')[0]) note.title = ''; nextPin = null; const P = pinsOf(note), to = view.from !== 'notes' && P.length ? 'plan' : 'notes'; if (P.length && !P.some(p => p.plan === planAt)) { cam = null; planAt = P[0].plan; } tidy(); await save(true); note = null; go({ v: to }); },
  disc(d) { stash(); note.d = d.k; if (!V.scope.includes(d.k)) V.scope.push(d.k); save(); document.querySelectorAll('[data-a=disc]').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === d.k)); },
  // The capture setting opens the camera for stills only, so no video can be recorded this way.
  snap() { stash(); save(true); const p = $('snap'); p.value = ''; p.click(); },
  async putback(d) { const w = fixed.did[d.i][0].toLowerCase(); stash(); note.asis = [...(note.asis || []), w]; for (const k in fixed.was) note[k] = fixed.was[k]; fixed = fixNote(note); await save(true); draw(); },
  async renumber() {
    if (!confirm('Renumber the notes 1 to ' + live().length + '? Pins, the report and photo names in Drive change to match at the next upload. Avoid this if someone already has the report.')) return;
    tidy(); live().forEach((n, i) => { n.n = i + 1; }); V.nextN = live().length + 1; await save(true); await finishPage(); say('Renumbered. Upload again to update Drive.', 6000);
  },
  async fixall() { for (const f of misheard()) fixNote(f.n); await save(true); await finishPage(); say('Corrected. Upload again to save a new revision of the report.', 7000); },
  shoot() { stash(); save(true); const p = $('pick'); p.accept = 'image/*,video/*'; p.value = ''; p.click(); },
  place() { stash(); save(); placing = { n: note }; spotMode = false; if (note.pin) planAt = note.pin.plan; go({ v: 'plan' }); },
  async delnote() { if (!confirm('Delete this note and its photos from this phone? Files already in Drive stay there.')) return; await delMedia(note.media); V.notes = V.notes.filter(n => n !== note); note = null; await save(true); go({ v: 'notes' }); },
  async media(d) { say(''); const m = M.find(x => x.id === d.id), u = await url(m.kind === 'video' ? m.id : m.id + ':v') || await url(m.id); $('full').innerHTML = `<div class="v one">${m.kind === 'video' ? `<video controls playsinline src="${u}"></video>` : `<img alt="" src="${u}">`}</div><div class="x">${V.plans.length ? `<button class="b" data-a="pinphoto" data-id="${m.id}">${(note.on || {})[m.id] ? 'Move its pin' : 'Give it its own pin'}</button>${(note.on || {})[m.id] ? `<button class="b" data-a="unpinphoto" data-id="${m.id}">Remove its pin</button>` : ''}` : ''}<button class="b" data-a="delmedia" data-id="${m.id}">Delete</button><button class="b" data-a="inout" data-id="${m.id}">${V.out[m.id] ? 'Put in report' : 'Leave out of report'}</button><button class="b p" data-a="close">Close</button></div>`; $('full').hidden = false; },
  async delmedia(d) { if (!confirm('Delete this from the note? If it was uploaded, the copy in Drive stays there.')) return; stash(); note.media = note.media.filter(i => i !== d.id); delete V.out[d.id]; clean(note); await delMedia([d.id]); await save(true); $('full').hidden = true; draw(); },
  many() { const p = $('pick'); p.accept = 'image/*,video/*'; p.value = ''; p.click(); }, sorting() { sel.clear(); matched = null; go({ v: 'sort' }); }, sorted() { matched = null; go({ v: 'notes' }); },
  roll() { sel = new Set(toCopy().map(m => m.id)); go({ v: 'roll' }); },
  pickroll(d, b) { sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id); b.setAttribute('aria-pressed', sel.has(d.id)); rollBar(); },
  async saveroll() {
    const ids = M.filter(m => sel.has(m.id) && rollFiles[m.id]).sort((a, b) => a.at - b.at).slice(0, BATCH).map(m => m.id), files = ids.map(i => rollFiles[i]);
    try { await navigator.share({ files }); } catch (e) { if (e.name === 'AbortError') return say('Nothing was saved.'); throw new Error('The share menu did not open. Try fewer at a time.'); }
    for (const id of ids) { const m = M.find(x => x.id === id); m.roll = m.saved = true; sel.delete(id); await put('media', m); }
    draw(); say('Done. Check your camera roll to be sure.', 6000);
  },
  pickph(d, b) { sel.has(d.id) ? sel.delete(d.id) : sel.add(d.id); b.setAttribute('aria-pressed', sel.has(d.id)); document.querySelectorAll('#sbar button').forEach(x => x.disabled = !sel.size || (x.dataset.a === 'tonote' && !V.notes.length)); },
  allph() { const L = loose(); sel = sel.size === L.length ? new Set() : new Set(L.map(m => m.id)); draw(); },
  tonote() { sheet(`<b>Put ${plural(sel.size, 'photo')} on</b>${V.notes.slice().sort((a, b) => a.n - b.n).map(n => `<button class="b" style="text-align:left" data-a="putnote" data-id="${n.id}">${n.n}. ${esc((n.title || n.text || DISC[n.d]).slice(0, 60))}</button>`).join('')}<button class="k" data-a="nosheet">Cancel</button>`); },
  async putnote(d) { const n = V.notes.find(x => x.id === d.id), k = sel.size; await attach([...sel], n); sel.clear(); $('sheet').hidden = true; draw(); say(plural(k, 'photo') + ' put on note ' + n.n); },
  topin() { sheet(`<b>What are these about?</b>${V.scope.map(d => `<button class="b" data-a="newfrom" data-d="${d}">${DISC[d]}</button>`).join('')}<button class="k" data-a="nosheet">Cancel</button>`); },
  async newfrom(d) { const ids = [...sel]; sel.clear(); newNote(d.d); await attach(ids, note); if (V.plans.length) { placing = { n: note }; spotMode = false; go({ v: 'plan' }); } else draw(); },
  async delph() { if (!confirm('Delete ' + plural(sel.size, 'photo') + ' from this app? Your camera roll keeps its own copies.')) return; await delMedia([...sel]); await save(true); sel.clear(); draw(); },
  // A photo goes to the last note started before it was taken, if that was within 15 minutes.
  async match() { const N = V.notes.slice().sort((a, b) => a.at - b.at), done = []; for (const m of loose()) { const n = N.filter(x => x.at <= m.at + 999 && m.at - x.at < 9e5).pop(); if (n) { await attach([m.id], n); done.push(m.id); } } sel.clear(); matched = done.length ? done : null; draw(); if (!done.length) say('No photo was taken within 15 minutes after a note was started.', 7000); },
  async unmatch() { for (const n of V.notes) { n.media = n.media.filter(i => !matched.includes(i)); clean(n); } await attach(matched, null); matched = null; draw(); },
  openpin() { go({ v: 'note' }); }, async inout(d) { stash(); if (V.out[d.id]) delete V.out[d.id]; else V.out[d.id] = true; await save(true); $('full').hidden = true; $('full').innerHTML = ''; draw(); },
  close() { $('full').hidden = true; $('full').innerHTML = ''; shared = null; },
  async share() { if (navigator.canShare && navigator.canShare({ files: [shared] })) { try { await navigator.share({ files: [shared] }); } catch (e) { if (e.name !== 'AbortError') fail('Sharing did not open. Try once more.'); } } else { const a = document.createElement('a'); a.href = URL.createObjectURL(shared); a.download = shared.name; a.click(); } },
  pano(d) { V.summary = $('sm').value; V.pano = d.k; save(); return finishPage(); },
  empty(d) { V.summary = $('sm').value; V.empty[d.d] = d.k; save(); return finishPage(); }, report() { V.summary = $('sm').value; return preview(); },
  upload() { V.summary = $('sm').value; if (V.final && gaps().length) V.final = false; return upload(); }, stop() { up.stop = true; up.wake(); progress('Pausing…', up.part || 0); },
  async wipe() { const m = await mediaOf(V.id), safe = V.synced === V.changed && !waiting(m).length; if (up) return say('An upload is running. Pause it first.'); if (!confirm(safe ? 'Everything is in Drive. Remove this visit from this phone?' : 'NOT EVERYTHING IS IN DRIVE. Removing this visit deletes the notes and photos that have not been uploaded. Remove it anyway?')) return; const gone = V; await wipe(V); V = null; ping(gone); go({ v: 'home' }); say('Removed from this phone'); },
  async people() { folk = null; go({ v: 'people' }); folk = await server('people'); if (view.v === 'people') draw(); },
  async pop(d) { if (d.o === 'block' && !confirm('Remove access for ' + d.e + '?')) return; folk = await server('people', { op: d.o, email: d.e }); if (view.v === 'people') draw(); say('Saved'); },
  async signout() { if (!confirm('Sign out on this phone? Visits stay on the phone, but you need a signal to sign back in.')) return; await server('signOut').catch(() => { }); setMe(null); mail = ''; go({ v: 'signin' }); }
};
document.addEventListener('click', async e => { if (e.target === $('sheet')) return acts.nosheet(); const t = e.target.closest('[data-a]'); if (!t) return; try { await acts[t.dataset.a](t.dataset, t); } catch (x) { fail(x); } });
document.addEventListener('submit', async e => {
  e.preventDefault(); const k = e.target.dataset.f, b = e.target.querySelector('button:not([type=button])'); b.disabled = true;
  try {
    if (k === 'mail') { const m = $('em').value.trim().toLowerCase(); await server('askCode', { email: m }); mail = m; draw(); }
    else if (k === 'code') { setMe(await server('useCode', { email: mail, code: $('cd').value })); mail = ''; go({ v: 'home' }); }
    else if (k === 'block') { folk = await server('people', { op: 'block', email: $('be').value }); draw(); say('Saved'); }
    else if (k === 'make') {
      const d = { by: $('by').value.trim(), project: draft.project, date: $('dt').value, present: $('pr').value.trim(), scope: [...document.querySelectorAll('[data-s]')].filter(c => c.checked).map(c => c.dataset.s) };
      d.project.name = $('pj').value.trim(); try { localStorage.setItem('visits-name', d.by); } catch (x) { } if (!d.scope.length) throw new Error('Tick at least one discipline'); if (!d.project.name) throw new Error('Type the project');
      if (view.v === 'edit') { const used = Object.keys(DISC).filter(x => by(x).length && !d.scope.includes(x)); if (used.length) throw new Error(DISC[used[0]] + ' already has notes, so it stays in'); if (V.folder && d.project.id !== V.project.id) throw new Error('Files for this visit are already in the first project folder'); Object.assign(V, d); await save(true); draft = null; go({ v: view.from || 'plan' }); }
      else { V = { id: 'v' + uid(), type: 'initial', created: Date.now(), changed: 0, synced: 0, out: {}, email: me.email, plans: [], notes: [], spots: [], na: {}, empty: {}, summary: '', final: false, report: null, nextN: 1, folder: '', ...d }; M = []; lastSig = ''; await save(true); draft = null; planAt = null; cam = null; spotMode = false; go({ v: 'plan' }); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { }); }
    }
  } catch (x) { fail(x); } b.disabled = false;
});
document.addEventListener('input', e => { const i = e.target; if (i.id === 'pj') return findProject(i.value); if (view.v === 'note' && ['nt', 'nx', 'nr', 'nw', 'na'].includes(i.id)) { stash(); $('whob').hidden = !note.act; save(); if (fixed) { fixed = null; words(); } } if (i.id === 'sm') { V.summary = i.value; save(); } });
document.addEventListener('change', async e => {
  const i = e.target;
  try {
    if (i.id === 'snap' && i.files.length) await addMedia(note, [...i.files], true);
    else if (i.id === 'pick' && i.files.length) await addMedia(view.v === 'note' ? note : null, [...i.files]);
    else if (i.id === 'pickplan' && i.files.length) await addPlans([...i.files]);
    else if (i.id === 'tour') { const u = webLink(i.value); if (u === null) return say('That does not look like a web link. Copy it again and paste it here.', 6000); V.summary = $('sm').value; V.pano = 'yes'; V.tour = u; await save(true); await finishPage(); if (u) say('Link saved. Upload to add it to Drive.'); }
    else if (i.id === 'fin') { V.final = i.checked; save(); }
    else if (i.dataset.na) { if (i.checked) V.na[i.dataset.na] = true; else delete V.na[i.dataset.na]; save(); }
    else if (i.id === 'ps') {
      if (i.value === 'd') { i.value = planAt; await acts.drive(); }
      else if (i.value === '+') { i.value = planAt; acts.addplan(); }
      else if (i.value === '-') {
        const P = V.plans.find(p => p.id === planAt), a = prompt('Sheet name. Clear it to remove the sheet.', P.name); i.value = planAt; if (a === null) return;
        if (a.trim()) P.name = a.trim().slice(0, 60); else if (onPlan(P.id).length || V.spots.some(s => s.plan === P.id)) return say('This sheet has pins, so it stays.'); else { V.plans = V.plans.filter(p => p !== P); await tx(['blobs'], 'readwrite', t => { t.objectStore('blobs').delete(P.id); }); planAt = null; }
        await save(true); draw();
      } else { planAt = i.value; cam = null; dropUrls(); draw(); }
    }
  } catch (x) { fail(x); }
});
let boxW = innerWidth; addEventListener('resize', () => { resettle(); if (innerWidth !== boxW && view.v === 'plan' && $('view')) { cam = null; draw(); } boxW = innerWidth; });

// An iPhone can leave the page shifted after the keyboard closes: the header then covers the top buttons and taps land off target.
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !/^(checkbox|radio|file)$/.test(document.activeElement.type);
function settle() { if (typing()) return; const v = window.visualViewport; if (scrollX || scrollY || document.documentElement.scrollTop || document.body.scrollTop || (v && v.offsetTop > 0 && v.scale === 1)) { scrollTo(0, 1); scrollTo(0, 0); document.documentElement.scrollTop = document.body.scrollTop = 0; } }
const resettle = () => [0, 80, 350, 800].forEach(t => setTimeout(settle, t));
document.addEventListener('focusout', resettle); addEventListener('scroll', () => setTimeout(settle, 60)); addEventListener('pageshow', resettle);
if (window.visualViewport) ['resize', 'scroll'].forEach(k => visualViewport.addEventListener(k, () => setTimeout(settle, 60)));

// ---------- Start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(r => {
  const check = () => { if (r.waiting && navigator.serviceWorker.controller) update = r.waiting; if (view.v === 'home' && !V) draw(); };
  navigator.serviceWorker.ready.then(() => { ready = true; check(); }); check();
  r.onupdatefound = () => { const w = r.installing; w.onstatechange = () => { if (w.state === 'installed' || w.state === 'activated') check(); }; };
  let had = !!navigator.serviceWorker.controller; navigator.serviceWorker.oncontrollerchange = () => { if (had) location.reload(); had = true; };
}).catch(() => { });
(async () => {
  let at = null; try { at = JSON.parse(localStorage.getItem('visits-at')); } catch (e) { }
  if (!me) return go({ v: 'signin' });
  // If the phone closed the app while the camera was open, come back to the same note.
  if (at && Date.now() - at.at < 36e5) { await openVisit(at.id).catch(() => go({ v: 'home' })); note = V && at.note && V.notes.find(n => n.id === at.note); if (note) go({ v: 'note' }); }
  else go({ v: 'home' });
})();
setTimeout(ping, 5000);
if (me && navigator.onLine && self.SITE_VISITS) server('me').then(u => { if (u.role !== me.role) { setMe({ ...me, role: u.role }); if (view.v === 'home') draw(); } }).catch(() => { });
