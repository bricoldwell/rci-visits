'use strict';
// Trade words win when dictation could have meant either. Each rule is [what was heard, what is meant]; the
// pattern leaves out the everyday uses it would get wrong. Add a line here when dictation misses a new one.
const NUM = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const UNIT = '(?:\\s*-?\\s*(?:v|volts?|amps?|tons?|cfm|gpm|kw|kva|hp|btu\\w*|in\\.|inch(?:es)?|feet|foot|ft|x\\s*\\d+|by\\s*\\d+|phase|poles?|percent|of|more|other|extra|%|"|\')(?![a-z]))';
const TAGS = 'AHU|ACCU|FCU|RTU|VAV|DOAS|ERV|HRV|MAU|EWH|ATS|MDP|CU|EF';
const TRADE = [
  // AHU 6, ahu six, A.H.U. #6 and "a h you 6" all become AHU-6. Sizes such as "AHU 5 ton" are left alone.
  [/\ba\.?\s?h\.?\s?(?:u\b\.?|you\b(?=\s*(?:number\s*|#\s*)?\d))/gi, 'AHU'],
  [new RegExp('(?<![#\\d]\\s?)\\b(' + TAGS + ')(?:\\s+(?:number|no\\.?)\\s*|\\s*#\\s*|\\s+dash\\s+|\\s*-\\s*|\\s*)(\\d{1,2}[a-h]?|' + NUM.join('|') + ')\\b(?!\\.\\d|\\d)(?!' + UNIT + ')', 'gi'), (w, t, n) => t.toUpperCase() + '-' + (NUM.indexOf(n.toLowerCase()) + 1 || n.toUpperCase())],
  [/\b(cfm|gpm|vfd|gfci|afci|mep|ahu|rtu|fcu|vav|erv|doas)\b/g, w => w.toUpperCase()],
  [/\b(?<!\b(?:i|we|you|they|to|can|living|family|land|charitable|in)\s)trust(?=(?:s|es)?\b)(?!\s+(?:that|the|this|me|us|you|him|her|them|it|in|fund|account|deed|company|agreement))/gi, 'truss'],
  [/\btrusss\b/gi, 'trusses'],
  [/\b(single|vent|sanitary|waste|soil|drain|plumbing|common|main|storm|onto an?|into an?) stock(?=s?\b)/gi, '$1 stack'], [/\bstock vent\b/gi, 'stack vent'],
  [/\bwide (?=(?:together|into)\b)/gi, 'wyed '],
  [/(?<!\bto\s)\bduck(?=s?\b|work)(?!\s+(?:under|down|below|beneath|out|your|my|his|her|head))/gi, 'duct'],
  [/\bwaist\b(?!\s*-?\s*(?:high|height|level|deep))/gi, 'waste'],
  [/\bcondens(?:ation|ed)(?=\s+(?:lines?|drains?|pumps?|pans?|pip\w+|risers?)\b)/gi, 'condensate'],
  [/\bromax\b/gi, 'Romex'], [/\b(?:see|sea)\s?-?p\.?v\.?c\b/gi, 'CPVC'], [/\bback flow\b/gi, 'backflow'], [/\brough top(?=\s+(?:unit|ahu|equipment|condens|exhaust))/gi, 'rooftop'],
  [/\blead her(?=s?\b)/gi, 'leader'], [/\b(floor|wall|sanitary|grade|exterior|the|an?) clean out(?=s?\b)(?!\s+(?:of|the))/gi, '$1 cleanout'],
  [/\bdampener(?=s?\b)/gi, 'damper'], [/\b(electrical|metal|pvc|rigid|flex|flexible|emt|empty) conduct(?=s?\b)/gi, '$1 conduit'],
  [/\b(floor|ceiling|bar|steel|roof|wood|engineered) (?:joyce|joys|choice|choices|joist)(?=s?\b)/gi, '$1 joist'], [/\blentil(?=s?\b)/gi, 'lintel'], [/\bphalange(?=s?\b)/gi, 'flange'],
  [/\bhose (?:bid|bit|bed)(?=s?\b)/gi, 'hose bib'], [/\bpea trap(?=s?\b)/gi, 'P-trap'], [/\b(mop|floor|hand|kitchen|utility|bar|service|laundry) sync(?=s?\b)/gi, '$1 sink'],
  [/\bgait valve(?=s?\b)/gi, 'gate valve'], [/\bbowl valve(?=s?\b)/gi, 'ball valve'], [/\bchaise(?=s?\b)/gi, 'chase'], [/\b(?:defuser)(?=s?\b)/gi, 'diffuser'], [/\bplan um\b/gi, 'plenum'], [/\bmany fold\b/gi, 'manifold'],
  [/\bfir(?:red)? (down|out)\b/gi, 'furred $1'], [/\b(drop(?:ped)?(?: the| that)?|above the|below the|vaulted|coffered|tray|hard|act) sealing(?=s?\b)/gi, '$1 ceiling'], [/\bsealing (?=(?:height|joist|grid|tile|plenum|cavity))/gi, 'ceiling '],
  [/\b(roof|overflow|parapet|balcony) (?:supper|scuffer)(?=s?\b)/gi, '$1 scupper'], [/\b(concrete|floor|roof|structural|tension) slap(?=s?\b)/gi, '$1 slab'], [/\b(supply|return|vent|plumbing|duct|water|sprinkler|drain) razor(?=s?\b)/gi, '$1 riser'],
  [/\b(vent|gas|exhaust|generator|boiler) (?:flu|flew)\b/gi, '$1 flue'], [/\bflu (?=(?:pipe|vent)\b)/gi, 'flue '], [/\b(supply|return|air|transfer|exhaust) grill(?=s?\b)/gi, '$1 grille'], [/\b(?:soffet|sophet|sofit)(?=s?\b)/gi, 'soffit']
];
// Returns the corrected text and a list of what changed. "keep" holds wordings someone chose to leave as heard.
function trade(text, keep) {
  const did = []; let s = String(text || '');
  for (const [find, to] of TRADE) s = s.replace(find, (...a) => {
    const w = a[0], g = a.slice(1).filter(x => typeof x === 'string').slice(0, -1); if ((keep || []).includes(w.toLowerCase())) return w;
    let r = typeof to === 'function' ? to(w, ...a.slice(1)) : to.replace(/\$(\d)/g, (m, i) => a[+i]);
    if (/^[A-Z][a-z]/.test(w) && /^[a-z]/.test(r)) r = r[0].toUpperCase() + r.slice(1);
    if (r !== w) did.push([w.trim(), r.trim()]); return r;
  });
  return { text: s, did };
}
if (typeof module !== 'undefined') module.exports = { trade };
