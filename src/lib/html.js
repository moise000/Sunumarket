/**
 * Gabarits HTML sûrs par défaut : toute valeur interpolée est échappée,
 * sauf si elle a été produite par html`…` ou explicitement marquée raw().
 */
export class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Raw(String(s ?? ''));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

function render(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Raw(out);
}

// ───────────── Formatage (français, fuseau Africa/Dakar = UTC) ─────────────
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayMonthFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthYearFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dakar',
});

export const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const toDate = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');

export const formatDate = (s) => (isIsoDate(String(s ?? '').slice(0, 10)) ? dateFmt.format(toDate(s)) : '');
export const formatDayMonth = (s) => (isIsoDate(String(s ?? '').slice(0, 10)) ? dayMonthFmt.format(toDate(s)) : '');
export const formatMonthYear = (s) => monthYearFmt.format(toDate(s));
export const formatDateTime = (s) => (s ? dateTimeFmt.format(new Date(String(s).replace(' ', 'T') + 'Z')) : '');
export const formatTime = (t) => (isTime(t) ? t.replace(':', 'h') : '');
export const dayNumber = (s) => String(Number(String(s).slice(8, 10)));
export const monthShort = (s) => new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(toDate(s)).replace('.', '');
export const todayISO = () => new Date().toISOString().slice(0, 10);

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}

export function slugify(s, max = 80) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
}

export function truncate(s, n = 160) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** Texte brut d'un fragment HTML (pour extraits, recherche, meta description). */
export function plainText(htmlStr) {
  return decodeEntities(String(htmlStr ?? '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

/** JSON pour <script type="application/ld+json"> : neutralise toute séquence </script>. */
export const jsonLd = (obj) => raw(JSON.stringify(obj).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, ''));

// ───────────── Assainisseur HTML (éditeur riche) ─────────────
const ALLOWED = {
  p: [], br: [], strong: [], b: [], em: [], i: [], u: [], s: [], h2: [], h3: [], h4: [],
  ul: [], ol: [], li: [], blockquote: [], hr: [], code: [], pre: [], div: [], span: [],
  a: ['href', 'title'], img: ['src', 'alt', 'title'],
  figure: [], figcaption: [], table: [], thead: [], tbody: [], tr: [], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'],
};
const VOID = new Set(['br', 'hr', 'img']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'textarea', 'select', 'svg', 'math', 'form', 'head', 'title']);
const TAG_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>|[^<]+|</g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function safeUrl(value, { img = false } = {}) {
  const v = decodeEntities(value).replace(/[\u0000- \u007f-\u009f]+/g, '');
  if (!v) return null;
  if (img) return /^(\/uploads\/[\w./-]+|https:\/\/[^\s]+)$/i.test(v) ? v : null;
  if (/^(https?:|mailto:|tel:)/i.test(v)) return v;
  if (/^(\/(?!\/)|#)/.test(v)) return v;
  return null;
}

export function sanitizeHtml(input) {
  const src = String(input ?? '');
  let out = '';
  const stack = [];
  let skipUntil = null;
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(src))) {
    const token = m[0];
    const tag = m[2]?.toLowerCase();
    if (skipUntil) {
      if (tag && m[1] === '/' && tag === skipUntil) skipUntil = null;
      continue;
    }
    if (token.startsWith('<!--')) continue;
    if (!tag) {
      out += token === '<' ? '&lt;' : token.replace(/&(?!#?\w+;)/g, '&amp;').replace(/>/g, '&gt;');
      continue;
    }
    const closing = m[1] === '/';
    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing && !token.endsWith('/>')) skipUntil = tag;
      continue;
    }
    if (!(tag in ALLOWED)) continue; // balise inconnue : on garde le contenu, pas la balise
    if (closing) {
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) continue;
      while (stack.length > idx) out += `</${stack.pop()}>`;
      continue;
    }
    const allowedAttrs = ALLOWED[tag];
    let attrs = '';
    let href = null;
    for (const a of (m[3] || '').matchAll(ATTR_RE)) {
      const name = a[1].toLowerCase();
      if (!allowedAttrs.includes(name)) continue;
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      if (name === 'href') { href = safeUrl(val); if (href) attrs += ` href="${esc(href)}"`; }
      else if (name === 'src') { const u = safeUrl(val, { img: true }); if (u) attrs += ` src="${esc(u)}"`; }
      else if (name === 'colspan' || name === 'rowspan') { if (/^\d{1,2}$/.test(val)) attrs += ` ${name}="${val}"`; }
      else attrs += ` ${name}="${esc(decodeEntities(val))}"`;
    }
    if (tag === 'img') {
      if (!/ src="/.test(attrs)) continue; // image sans source valide : supprimée
      out += `<img${attrs} loading="lazy" decoding="async">`;
      continue;
    }
    if (tag === 'a' && href && /^https?:/i.test(href)) attrs += ' target="_blank" rel="noopener noreferrer"';
    out += `<${tag}${attrs}>`;
    if (!VOID.has(tag)) stack.push(tag);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

/** Normalise une URL vidéo YouTube/Vimeo en URL d'intégration, ou null si non supportée. */
export function videoEmbedUrl(url) {
  const u = String(url ?? '').trim();
  let m = u.match(/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/i);
  if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  m = u.match(/^https:\/\/(?:www\.)?vimeo\.com\/(?:video\/)?(\d{6,12})/i);
  if (m) return `https://player.vimeo.com/video/${m[1]}`;
  return null;
}
export const videoThumb = (url) => {
  const m = String(url ?? '').match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : '';
};
