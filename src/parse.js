// "Describe the cut" -> style numbers. A small rule-based parser that speaks barber:
// clipper guards, inches, fades, styles, colours. No AI model, runs instantly offline.
import { STYLES, COLORS } from './hair.js';

const GUARD_CM = { 0: 0.05, 0.5: 0.15, 1: 0.3, 1.5: 0.45, 2: 0.6, 3: 1.0, 4: 1.3, 5: 1.6, 6: 1.9, 7: 2.2, 8: 2.5 };
const WORDNUM = { zero: 0, half: 0.5, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

function num(s) {
  if (s == null) return null;
  if (s in WORDNUM) return WORDNUM[s];
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
}

function lengthCm(n, unit) {
  if (n == null) return null;
  if (!unit) return null;
  if (/^(in|inch|inches|")$/.test(unit)) return n * 2.54;
  if (/^(cm|centimet)/.test(unit)) return n;
  if (/^(mm|millimet)/.test(unit)) return n / 10;
  return null;
}

// Find a length near a keyword ("2 inches on top", "#2 on the sides", "number 3 sides").
function lengthFor(text, words) {
  const w = `(?:${words.join('|')})`;
  const N = '(\\d+(?:\\.\\d+)?|zero|half|one|two|three|four|five|six|seven|eight|nine|ten|twelve)';
  const U = '(inches|inch|in|"|cm|centimet\\w*|mm|millimet\\w*)';
  let m = text.match(new RegExp(`${N}\\s*${U}\\s*(?:long\\s*)?(?:on|at|for|in)?\\s*(?:the\\s*)?${w}`));
  if (m) return lengthCm(num(m[1]), m[2]);
  m = text.match(new RegExp(`${w}\\s*(?:at|to|is|=|:)?\\s*(?:about\\s*)?${N}\\s*${U}`));
  if (m) return lengthCm(num(m[1]), m[2]);
  m = text.match(new RegExp(`(?:#|no\\.?\\s*|number\\s*|guard\\s*)${N}\\s*(?:guard\\s*)?(?:on|at|for)?\\s*(?:the\\s*)?${w}`));
  if (m) { const g = num(m[1]); return GUARD_CM[g] ?? g * 0.32; }
  m = text.match(new RegExp(`${w}\\s*(?:at|to|with|on)?\\s*(?:a\\s*)?(?:#|no\\.?\\s*|number\\s*)${N}`));
  if (m) { const g = num(m[1]); return GUARD_CM[g] ?? g * 0.32; }
  return null;
}

export function parseCut(input) {
  const text = ' ' + input.toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ') + ' ';
  const notes = [];
  let base = 'crew';
  const has = (re) => re.test(text);
  if (has(/buzz|shaved|clean ?shave|military/)) base = 'buzz';
  if (has(/crew/)) base = 'crew';
  if (has(/crop|french crop|textur/)) base = 'fade';
  if (has(/quiff|pompadour|pomp\b|volume on top/)) base = 'quiff';
  if (has(/slick|slicked|swept back|comb(ed)? back/)) base = 'slick';
  if (has(/side ?part|parted|comb ?over/)) base = 'sidepart';
  if (has(/curl|curly|perm|afro|coil/)) base = 'curly';
  if (has(/long|shoulder|flow|surfer|grow(n)? out/)) base = 'long';
  if (has(/layer/)) base = 'layers';
  if (has(/waist|very long|mermaid/)) base = 'layers';
  if (has(/beach wave|long wav|waves/) && !has(/short/)) base = 'waves';
  if (has(/\bbob\b|\blob\b|chin length|chin-length/)) base = has(/bang|fringe/) ? 'bobbangs' : 'bob';
  if (has(/pixie/)) base = 'pixie';
  if (has(/curtain/)) base = 'curtain';
  if (has(/pony ?tail|\bpony\b|tied back|tied up/)) base = 'ponytail';
  if (has(/\bbun\b|top ?knot|man ?bun/)) base = 'bun';
  if (has(/mullet|business in the front/)) base = 'mullet';
  const st = { ...STYLES[base] };
  notes.push(`Base: ${st.name}`);

  if (has(/skin fade|bald fade|zero fade|drop fade|high fade/)) { st.fade = 1; st.side = Math.min(st.side, 1.0); notes.push('Fade: skin, blended up'); }
  else if (has(/mid fade|low fade|\bfade\b/)) { st.fade = Math.max(st.fade, 0.8); st.side = Math.min(st.side, 1.2); notes.push('Fade: blended'); }
  else if (has(/taper/)) { st.fade = Math.max(st.fade, 0.5); notes.push('Taper on the neckline'); }
  if (has(/no fade|scissor/)) { st.fade = 0; notes.push('No fade'); }

  const top = lengthFor(text, ['top', 'on top', 'the top', 'fringe', 'front']);
  if (top != null) { st.top = top; notes.push(`Top: ${top.toFixed(1)} cm`); }
  const side = lengthFor(text, ['sides', 'side', 'the sides', 'around the ears']);
  if (side != null) { st.side = side; notes.push(`Sides: ${side.toFixed(1)} cm`); }
  const back = lengthFor(text, ['back', 'the back', 'neck', 'nape']);
  if (back != null) { st.back = back; notes.push(`Back: ${back.toFixed(1)} cm`); }
  if (side != null && back == null && base !== 'mullet') st.back = side;

  if (has(/short(er)? (on |at )?(the )?sides|tight (on |at )?(the )?sides/) && side == null) { st.side = Math.min(st.side, 0.7); st.back = Math.min(st.back, 0.7); notes.push('Sides: short'); }
  if (has(/longer on top|long on top|length on top/) && top == null) { st.top = Math.max(st.top, 6); notes.push('Top: longer'); }
  if (has(/messy|tousled|textur/)) { st.messy = Math.max(st.messy, 0.7); notes.push('Texture: messy'); }
  if (has(/neat|clean|sharp/)) st.messy = Math.min(st.messy, 0.15);
  const longish = st.group === 'long';
  if (has(/curtain/) && base !== 'curtain') { st.bang = 10; st.bangComb = 'curtain'; notes.push('Curtain bangs'); }
  else if (has(/bangs|fringe/) && longish && !st.bang) { st.bang = 7.5; st.bangComb = 'blunt'; notes.push('Bangs'); }
  else if (has(/forward|fringe|bangs/) && !longish) { st.comb = 'forward'; notes.push('Styled forward'); }
  if (has(/waist/)) { st.top = 45; st.side = 42; st.back = 52; notes.push('Waist length'); }
  if (has(/lob|collarbone/)) { st.top = 22; st.side = 20; st.back = 19; notes.push('Long bob'); }
  if (has(/middle part|centre part|center part/)) { st.comb = st.comb === 'tie' ? 'tie' : 'part'; notes.push('Middle part'); }
  if (has(/low pony|low bun/)) { st.tieY = 1.5; notes.push('Tied low'); }
  if (has(/high pony|high bun/)) { st.tieY = st.tie === 'bun' ? 12 : 8; notes.push('Tied high'); }
  if (has(/spik|up\b|stand/)) { st.comb = 'up'; st.lift = Math.max(st.lift, 0.75); notes.push('Styled up'); }
  if (longish && has(/curl|curly|coil/)) { st.curl = 0.5; st.lift = 0.15; notes.push('Curls'); }
  if (has(/wavy|waves/)) { st.curl = Math.max(st.curl, 0.25); notes.push('Wavy'); }

  let color = null;
  for (const [name, hex] of Object.entries(COLORS).sort((a, b) => b[0].length - a[0].length)) {
    if (color) break;
    if (text.includes(' ' + name) || (name === 'grey' && /gray|silver/.test(text)) || (name === 'blonde' && /blond\b/.test(text)) || (name === 'platinum' && /bleach/.test(text))) { color = hex; notes.push(`Colour: ${name}`); }
  }
  st.name = top != null || side != null || has(/fade|taper/) ? `Custom ${st.name.toLowerCase()}` : st.name;
  return { style: st, color, notes };
}
