if (!window.jsyaml || !window.MDI_INDEX) {
  const miss = [!window.jsyaml && 'vendor/js-yaml.min.js', !window.MDI_INDEX && 'vendor/mdi/icons.js'].filter(Boolean).join(' and ');
  const d = document.createElement('div');
  d.style.cssText = 'margin:20px;padding:16px;border:2px solid #ef5350;border-radius:12px;font:16px system-ui';
  d.textContent = `😿 HA Buddy couldn't load ${miss}. Serve the whole folder (not just index.html), or use dist/ha-buddy.html, which has everything built in.`;
  document.body.prepend(d);
  if (!window.jsyaml) throw new Error('HA Buddy: missing ' + miss);
}
/* HA Buddy — tidy up Home Assistant automations, scripts and scenes.
   Pure client-side. Paste YAML in, rename / describe / categorize / label / delete,
   then export patched YAML (comments & formatting preserved) plus a console snippet
   that applies categories + labels through HA's own websocket API. */
{
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE = 'ha-buddy:v1';

const KINDS = {
  automation: { label: 'Automations', file: 'automations.yaml', shape: 'list', nameKey: 'alias', icon: '🤖', desc: true },
  script:     { label: 'Scripts',     file: 'scripts.yaml',     shape: 'map',  nameKey: 'alias', icon: '📜', desc: true },
  scene:      { label: 'Scenes',      file: 'scenes.yaml',      shape: 'list', nameKey: 'name',  icon: '🎬', desc: false },
};
const KEYS = Object.keys(KINDS);

/* ---------- YAML: HA custom tags so js-yaml doesn't choke ---------- */
const HA_TAGS = ['!secret', '!include', '!input', '!env_var', '!include_dir_list', '!include_dir_named', '!include_dir_merge_list', '!include_dir_merge_named'];
const SCHEMA = jsyaml.DEFAULT_SCHEMA.extend(HA_TAGS.flatMap(t => ['scalar', 'sequence', 'mapping'].map(kind =>
  new jsyaml.Type(t, { kind, construct: d => ({ __tag: t, value: d }) }))));

/* ---------- icons (Material Design Icons, same set HA uses) ---------- */
const ICONS = (window.MDI_INDEX || '').split('\n').filter(Boolean).map(l => { const [n, cp, w] = l.split('|'); return { n, cp, w: w || '' }; });
const MDI = new Map(ICONS.map(i => [i.n, i.cp]));
const DEFAULT_ICON = { automation: 'mdi:robot', script: 'mdi:script-text', scene: 'mdi:palette' };
const POPULAR = ['lightbulb', 'lightbulb-group', 'outdoor-lamp', 'led-strip-variant', 'alarm-light', 'shield-home', 'bell-ring', 'bell-sleep', 'door', 'garage', 'garage-open', 'lock', 'cctv', 'motion-sensor', 'thermometer', 'fire', 'fan', 'air-conditioner', 'water', 'weather-night', 'weather-sunny', 'solar-power', 'printer-3d', 'printer-3d-nozzle', 'television', 'speaker', 'cast', 'robot', 'script-text', 'home-automation', 'timer-outline', 'calendar-clock', 'cellphone-message', 'car', 'dog', 'trash-can', 'broom', 'party-popper'];
const iconName = v => typeof v === 'string' && /^(mdi|hass):/.test(v) ? v.slice(v.indexOf(':') + 1) : null;
function iconGlyph(v, extra = '') {
  const cp = MDI.get(iconName(v));
  return cp ? `<i class="mdi ${extra}" aria-hidden="true">${String.fromCodePoint(parseInt(cp, 16))}</i>` : `<span title="${esc(v)}" style="font-size:15px">❓</span>`;
}
const defaultIcon = it => it.kind === 'automation' && it.ha?.s === 'off' ? 'mdi:robot-off' : DEFAULT_ICON[it.kind];
function icCell(it) {
  if (it.del) return '<span class="tomb">🪦</span>';
  const bun = !it.category && it.uid != null ? '<span class="bun" title="Dust bunny: no category yet">🐇</span>' : '';
  return iconGlyph(it.icon || defaultIcon(it)) + bun;
}
let recentIcons = [];
try { recentIcons = JSON.parse(localStorage.getItem('ha-buddy:icons') || '[]'); } catch (e) { }

/* ---------- state ---------- */
const S = {
  tab: 'automation', files: {}, cats: {}, catRenames: {}, ha: null,
  filter: 'all', catFilter: null, q: '', group: true, sort: 'file',
  applyMode: 'snippet', sel: new Set(), peek: new Set(), collapsed: new Set(), scroll: {}, lastTidy: {},
};
KEYS.forEach(k => { S.files[k] = { raw: '', items: [], header: [], trail: true }; S.cats[k] = []; S.catRenames[k] = []; });
let haIdx = {};

/* ---------- block splitting ---------- */
const indentOf = l => l.length - l.trimStart().length;
const blank = l => !l.trim();
const isComment = l => l.trimStart().startsWith('#');

function splitBlocks(kind, raw) {
  const shape = KINDS[kind].shape;
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const trail = lines.length > 1 && lines[lines.length - 1] === '';
  if (trail) lines.pop();
  const starts = [];
  if (shape === 'list') {
    let base = -1;
    for (const l of lines) if (!blank(l) && !isComment(l) && /^\s*-(\s|$)/.test(l)) { base = indentOf(l); break; }
    if (base >= 0) lines.forEach((l, i) => { if (indentOf(l) === base && /^\s*-(\s|$)/.test(l)) starts.push(i); });
  } else {
    lines.forEach((l, i) => { if (!blank(l) && !isComment(l) && indentOf(l) === 0 && /^[^\s#-][^:]*:(\s|$)/.test(l)) starts.push(i); });
  }
  const header = lines.slice(0, starts.length ? starts[0] : lines.length);
  const blocks = starts.map((s, n) => {
    const bl = lines.slice(s, n + 1 < starts.length ? starts[n + 1] : lines.length);
    let K;
    if (shape === 'list') {
      const m = bl[0].match(/^(\s*-\s+)\S/);
      K = m ? m[1].length : (bl.slice(1).find(l => !blank(l) && !isComment(l)) ? indentOf(bl.slice(1).find(l => !blank(l) && !isComment(l))) : 2);
    } else {
      const c = bl.slice(1).find(l => !blank(l) && !isComment(l));
      K = c ? indentOf(c) : 2;
    }
    const key = shape === 'map' ? bl[0].match(/^([^:]*):/)[1].trim().replace(/^(['"])(.*)\1$/, '$2') : null;
    let data = null, error = null;
    try {
      const doc = jsyaml.load(bl.join('\n'), { schema: SCHEMA });
      data = shape === 'list' ? (Array.isArray(doc) ? doc[0] : null) : (doc ? doc[key] ?? doc[Object.keys(doc)[0]] : null);
    } catch (e) { error = e.reason || e.message; data = fallbackParse(bl, K, shape); }
    return { lines: bl, K, key, data: data && typeof data === 'object' ? data : {}, error };
  });
  return { header, blocks, trail };
}

function fallbackParse(bl, K, shape) {
  const out = {};
  for (const name of ['id', 'alias', 'name', 'description', 'mode', 'icon']) {
    const sp = findKey(bl, K, name, shape === 'list');
    if (!sp) continue;
    const m = bl[sp.start].match(new RegExp(name + '\\s*:\\s*(.*)$'));
    if (m) out[name] = m[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/* find a top-level key inside one item block; returns {start,end} (end exclusive) */
function findKey(lines, K, name, isList) {
  const re0 = new RegExp('^\\s*-\\s+' + name + '\\s*:(\\s|$)');
  const reK = new RegExp('^ {' + K + '}' + name + '\\s*:(\\s|$)');
  for (let i = 0; i < lines.length; i++) {
    const hit = i === 0 ? (isList && re0.test(lines[0])) : reK.test(lines[i]);
    if (!hit) continue;
    let j = i + 1;
    while (j < lines.length && (blank(lines[j]) || indentOf(lines[j]) > K)) j++;
    while (j > i + 1 && blank(lines[j - 1])) j--;
    return { start: i, end: j };
  }
  return null;
}

function renderKV(K, name, val, dashPrefix) {
  const dumped = jsyaml.dump(val, { lineWidth: -1 }).replace(/\n$/, '').split('\n');
  const first = (dashPrefix ?? ' '.repeat(K)) + name + ': ' + dumped[0];
  return [first, ...dumped.slice(1).map(l => ' '.repeat(K) + l)];
}

function setKey(lines, K, isList, name, val, afterKeys) {
  const sp = findKey(lines, K, name, isList);
  if (val === '' || val == null) { if (sp && sp.start > 0) lines.splice(sp.start, sp.end - sp.start); return; }
  if (sp) {
    const dash = sp.start === 0 ? lines[0].match(/^(\s*-\s+)/)[1] : null;
    lines.splice(sp.start, sp.end - sp.start, ...renderKV(K, name, val, dash));
    return;
  }
  let at = 1;
  for (const k of afterKeys) { const a = findKey(lines, K, k, isList); if (a) { at = a.end; break; } }
  if (isList && !/^\s*-\s+\S/.test(lines[0]) && at === 1) at = 1;
  lines.splice(at, 0, ...renderKV(K, name, val));
}

/* ---------- items ---------- */
const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];
function makeItems(kind, parsed) {
  const nk = KINDS[kind].nameKey;
  return parsed.blocks.map((b, i) => {
    const d = b.data;
    const realId = kind === 'script' ? b.key : (d.id != null ? String(d.id) : null);
    const key = realId ?? '#' + i;
    const alias = d[nk] != null ? String(d[nk]) : '';
    const description = d.description != null ? String(d.description) : '';
    let info = '';
    if (kind === 'automation') info = `${arr(d.triggers ?? d.trigger).length} triggers · ${arr(d.conditions ?? d.condition).length} conditions · ${arr(d.actions ?? d.action).length} actions`;
    if (kind === 'script') info = `${arr(d.sequence).length} steps` + (d.fields ? ` · ${Object.keys(d.fields).length} fields` : '');
    if (kind === 'scene') info = `${Object.keys(d.entities || {}).length} entities`;
    if (d.mode && kind !== 'scene') info += ` · ${d.mode}`;
    const yamlIcon = kind !== 'automation' && typeof d.icon === 'string' ? d.icon : null;
    return { kind, key, uid: realId, block: b, alias, origAlias: alias, description, origDesc: description, yamlIcon, icon: null, origIcon: null, iconTarget: 'yaml',
      category: null, origCat: null, labels: [], origLabels: [], del: false, info, error: b.error };
  });
}

function loadKind(kind, raw, edits) {
  const f = S.files[kind];
  f.raw = raw;
  if (!raw.trim()) { f.items = []; f.header = []; return; }
  const parsed = splitBlocks(kind, raw);
  f.header = parsed.header; f.trail = parsed.trail;
  f.items = makeItems(kind, parsed);
  applyHa(kind);
  if (edits) for (const it of f.items) { const e = edits[it.key]; if (e) Object.assign(it, e); }
  for (const it of f.items) if (it.category) addCat(kind, it.category);
}

function applyHa(kind) {
  for (const it of S.files[kind].items) {
    const e = it.uid != null ? haIdx[kind]?.[it.uid] : null;
    it.ha = e || null;
    it.regIcon = e?.i || null;
    it.origIcon = it.icon = it.regIcon || it.yamlIcon || null;
    // automations can only get icons via the entity registry; scripts/scenes use YAML unless HA already has an override
    it.iconTarget = kind === 'automation' || it.regIcon ? 'reg' : 'yaml';
    if (e) {
      const cid = e.c?.[kind];
      const cat = cid ? (S.ha.categories[kind] || []).find(c => c.category_id === cid) : null;
      it.origCat = cat ? cat.name : null;
      const lname = id => (S.ha.labels.find(l => l.label_id === id) || {}).name || id;
      it.origLabels = (e.l || []).map(lname);
    }
    it.category = it.origCat; it.labels = [...it.origLabels];
  }
}

function buildHaIdx() {
  haIdx = {};
  if (!S.ha) return;
  for (const e of S.ha.entities) (haIdx[e.d] ||= {})[e.u] = e;
  for (const k of KEYS) (S.ha.categories[k] || []).forEach(c => addCat(k, c.name));
}

function addCat(kind, name) { if (name && !S.cats[kind].some(c => c.toLowerCase() === name.toLowerCase())) S.cats[kind].push(name); }

/* ---------- change tracking ---------- */
const sameList = (a, b) => [...a].sort().join('\u0001') === [...b].sort().join('\u0001');
function changes(it) {
  const c = [];
  if (it.del) return ['delete'];
  if (it.alias !== it.origAlias) c.push('renamed');
  if (it.description !== it.origDesc) c.push('description');
  if ((it.category || null) !== (it.origCat || null)) c.push('category');
  if (!sameList(it.labels, it.origLabels)) c.push('labels');
  if ((it.icon || null) !== (it.origIcon || null)) c.push('icon');
  return c;
}
const pendingCount = () => KEYS.reduce((n, k) => n + S.files[k].items.filter(i => changes(i).length).length, 0);

/* ---------- persistence ---------- */
let saveT;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try {
      const edits = {};
      for (const k of KEYS) {
        edits[k] = {};
        for (const it of S.files[k].items) if (changes(it).length)
          edits[k][it.key] = { alias: it.alias, description: it.description, category: it.category, labels: it.labels, del: it.del, icon: it.icon };
      }
      localStorage.setItem(STORE, JSON.stringify({
        raw: Object.fromEntries(KEYS.map(k => [k, S.files[k].raw])), edits, cats: S.cats, catRenames: S.catRenames, ha: S.ha,
        ui: { applyMode: S.applyMode, tab: S.tab, filter: S.filter, group: S.group, sort: S.sort, collapsed: [...S.collapsed] },
      }));
    } catch (e) { /* storage unavailable: still works, just won't remember */ }
  }, 250);
}
function restore() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { }
  if (!d) return;
  S.ha = d.ha || null; buildHaIdx();
  KEYS.forEach(k => { (d.cats?.[k] || []).forEach(c => addCat(k, c)); S.catRenames[k] = d.catRenames?.[k] || []; });
  KEYS.forEach(k => loadKind(k, d.raw?.[k] || '', d.edits?.[k]));
  Object.assign(S, { applyMode: d.ui?.applyMode || 'snippet', tab: d.ui?.tab || 'automation', filter: d.ui?.filter || 'all', group: d.ui?.group ?? true, sort: d.ui?.sort || 'file' });
  S.collapsed = new Set(d.ui?.collapsed || []);
}

/* ---------- helpers ---------- */
function ago(iso) {
  if (!iso) return null;
  const t = Date.parse(iso); if (isNaN(t)) return null;
  const s = (Date.now() - t) / 1000;
  if (s < 90) return 'just now';
  const u = [[60, 'min'], [3600, 'hour'], [86400, 'day'], [2592000, 'month'], [31536000, 'year']];
  let i = u.length - 1; while (i > 0 && s < u[i][0]) i--;
  const n = Math.floor(s / u[i][0]);
  return `${n} ${u[i][1]}${n === 1 ? '' : 's'} ago`;
}
const lastRun = it => it.ha ? (it.kind === 'scene' ? it.ha.s : it.ha.t) : null;
const isStale = it => it.ha && (() => { const t = Date.parse(lastRun(it)); return isNaN(t) || Date.now() - t > 90 * 864e5; })();
const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200); }
function ask(title, val = '') {
  return new Promise(res => {
    const d = $('#dlgAsk'), i = $('#askInput');
    $('#askTitle').textContent = title; i.value = val; d.returnValue = '';
    d.showModal(); i.select();
    d.addEventListener('close', () => res(d.returnValue === 'ok' && i.value.trim() ? i.value.trim() : null), { once: true });
  });
}
async function copyText(txt, what = 'Copied') {
  try { await navigator.clipboard.writeText(txt); toast(what + ' 📋'); }
  catch (e) { toast('Clipboard blocked — select the text and copy it manually'); }
}
function download(name, txt) {
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/yaml' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  } catch (e) { toast('Download blocked here — use Copy instead'); }
}

/* ---------- derived ---------- */
function dupSet(kind) {
  const seen = {}, d = new Set();
  for (const it of S.files[kind].items) { if (it.del || !it.alias.trim()) continue; const k = it.alias.trim().toLowerCase(); if (seen[k]) d.add(k); seen[k] = 1; }
  return d;
}
function problems(it, dups) {
  const p = [];
  if (it.uid == null) p.push(['no id — can’t categorize', 'bad']);
  if (!it.alias.trim()) p.push(['no name', 'warn']);
  if (dups.has(it.alias.trim().toLowerCase())) p.push(['duplicate name', 'warn']);
  if (it.error) p.push(['YAML parse issue', 'bad']);
  if (it.ha?.n && it.ha.n !== it.alias) p.push([`HA shows “${it.ha.n}”`, 'warn']);
  return p;
}
function matchesQ(it, q) {
  if (!q) return true;
  return [it.alias, it.key, it.description, it.category, ...it.labels, it.ha?.e].some(v => v && String(v).toLowerCase().includes(q));
}
function visible(kind) {
  const q = S.q.trim().toLowerCase(), dups = dupSet(kind);
  let list = S.files[kind].items.filter(it => {
    if (!matchesQ(it, q)) return false;
    if (S.catFilter === '__none' && (it.category || it.del)) return false;
    if (S.catFilter && S.catFilter !== '__none' && it.category !== S.catFilter) return false;
    switch (S.filter) {
      case 'uncat': return !it.category && !it.del && it.uid != null;
      case 'nodesc': return KINDS[kind].desc && !it.description.trim() && !it.del;
      case 'changed': return changes(it).length > 0;
      case 'del': return it.del;
      case 'stale': return isStale(it);
      case 'noicon': return !it.icon && !it.del;
      case 'problems': return problems(it, dups).length > 0;
    }
    return true;
  });
  if (S.sort === 'name') list.sort((a, b) => a.alias.localeCompare(b.alias, undefined, { numeric: true, sensitivity: 'base' }));
  if (S.sort === 'run') list.sort((a, b) => (Date.parse(lastRun(a)) || 0) - (Date.parse(lastRun(b)) || 0));
  return { list, dups };
}
function tidy(kind) {
  const items = S.files[kind].items.filter(i => !i.del && i.uid != null);
  if (!items.length) return null;
  const done = items.filter(i => i.category).length;
  return { pct: Math.round(done / items.length * 100), bunnies: items.length - done, n: items.length };
}

/* ---------- render: chrome ---------- */
function renderTabs() {
  $('#tabs').innerHTML = KEYS.map(k => {
    const t = tidy(k), n = S.files[k].items.length;
    return `<button role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${KINDS[k].icon} ${KINDS[k].label}${n ? ` <span style="opacity:.7">${n}</span>` : ''}${t && t.bunnies ? ` · ${t.bunnies}🐇` : ''}</button>`;
  }).join('');
}
function renderMeter() {
  const t = tidy(S.tab), p = pendingCount();
  $('#fill').style.width = (t ? t.pct : 0) + '%';
  const msg = !t ? 'Paste some YAML to get started'
    : t.bunnies ? `${KINDS[S.tab].label}: ${t.pct}% tidy · ${t.bunnies} dust ${t.bunnies === 1 ? 'bunny' : 'bunnies'} 🐇 left to sweep`
      : `${KINDS[S.tab].label}: 100% tidy — spotless ✨`;
  $('#meterTxt').textContent = msg + (p ? ` · ${p} pending change${p === 1 ? '' : 's'}` : '');
  $('#btnExport').textContent = p ? `Export / Apply (${p})` : 'Export / Apply';
  if (t) {
    const prev = S.lastTidy[S.tab];
    if (prev != null && prev < 100 && t.pct === 100) parade();
    S.lastTidy[S.tab] = t.pct;
  }
}
function parade() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const p = document.createElement('div'); p.className = 'parade';
  const crew = ['🐇', '🐇', '🐰', '🐇', '🧹', '🐇', '🐰', '🐇', '✨'];
  p.innerHTML = crew.map((c, i) => `<span style="animation-delay:${i * .35}s;${c === '🧹' ? '' : 'transform:scaleX(-1)'}">${c}</span>`).join('');
  document.body.appendChild(p); setTimeout(() => p.remove(), 9000);
  toast('All dust bunnies evicted! 🧹✨');
}

function renderSide() {
  const k = S.tab, items = S.files[k].items;
  if (!S.files[k].raw.trim()) { $('#side').innerHTML = `<h3>Categories</h3><p class="hint">Load ${KINDS[k].file} first.</p>${keysHelp()}`; return; }
  const cnt = c => items.filter(i => !i.del && (c === '__none' ? !i.category : i.category === c)).length;
  const labels = {}; items.forEach(i => !i.del && i.labels.forEach(l => labels[l] = (labels[l] || 0) + 1));
  $('#side').innerHTML = `
    <h3>Categories</h3>
    <div class="cat ${S.catFilter == null ? 'on' : ''}" data-cf=""><span class="nm">Everything</span><span class="n">${items.length}</span></div>
    <div class="cat ${S.catFilter === '__none' ? 'on' : ''}" data-cf="__none"><kbd>0</kbd><span class="nm">🐇 Uncategorized</span><span class="n">${cnt('__none')}</span></div>
    ${S.cats[k].map((c, i) => `<div class="cat ${S.catFilter === c ? 'on' : ''}" data-cf="${esc(c)}" title="Double-click to rename">
      <kbd>${i < 9 ? i + 1 : '·'}</kbd><span class="nm">${esc(c)}</span><span class="n">${cnt(c)}</span>
      ${cnt(c) ? '' : `<button class="ghost" data-rmcat="${esc(c)}" title="Remove empty category" style="min-height:24px;padding:0 6px">×</button>`}</div>`).join('')}
    <form class="addrow" id="addCat"><input placeholder="New category" aria-label="New category"><button>Add</button></form>
    ${Object.keys(labels).length ? `<h3 style="margin-top:14px">Labels in use</h3>${Object.entries(labels).sort().map(([l, n]) =>
      `<div class="cat" data-lbl="${esc(l)}"><span class="nm">🏷 ${esc(l)}</span><span class="n">${n}</span></div>`).join('')}` : ''}
    ${keysHelp()}`;
}
const keysHelp = () => `<p class="hint"><b>Speed mode:</b> click a row, then<br><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>1</kbd>–<kbd>9</kbd> set category &amp; hop to next · <kbd>0</kbd> clear · <kbd>Enter</kbd> rename (Enter again saves &amp; goes to next) · <kbd>x</kbd> select · <kbd>d</kbd> delete · <kbd>i</kbd> icon · <kbd>p</kbd> peek YAML · <kbd>/</kbd> search</p>`;

/* ---------- render: main ---------- */
const FILTERS = [['all', 'All'], ['uncat', '🐇 Uncategorized'], ['nodesc', 'No description'], ['stale', 'Stale 90d+'], ['problems', 'Problems'], ['noicon', 'No icon'], ['changed', 'Changed'], ['del', '🪦 To delete']];

function renderMain(focusKey) {
  const k = S.tab, f = S.files[k];
  renderTabs(); renderSide(); renderMeter();
  if (!f.raw.trim()) return renderEmpty();
  const { list, dups } = visible(k);
  const filters = FILTERS.filter(([id]) => (id !== 'nodesc' || KINDS[k].desc) && (id !== 'stale' || S.ha));
  let body = '';
  const cols = `<div class="cols"><span></span><span></span><span>Name${KINDS[k].desc ? ' &amp; description' : ''}</span><span>Category</span><span class="lbw">Labels</span><span class="meta">${S.ha ? 'Last run' : 'Info'}</span><span></span></div>`;
  if (!list.length) body = `<div class="empty"><p>${S.files[k].items.length ? 'Nothing matches these filters. 🧹 Either you’re very tidy or very picky.' : 'No items found in that YAML.'}</p></div>`;
  else if (S.group && !S.catFilter) {
    const groups = [['__none', '🐇 Uncategorized'], ...S.cats[k].map(c => [c, c])];
    for (const [g, label] of groups) {
      const rows = list.filter(i => g === '__none' ? !i.category : i.category === g);
      if (!rows.length) continue;
      const col = S.collapsed.has(k + ':' + g);
      body += `<div class="ghead" data-g="${esc(g)}">${col ? '▸' : '▾'} ${esc(label)} <span class="n">${rows.length}</span></div>`;
      if (!col) body += rows.map(i => rowHtml(i, dups)).join('');
    }
  } else body = list.map(i => rowHtml(i, dups)).join('');

  $('#main').innerHTML = `
    <div class="toolbar">
      <input type="search" id="q" placeholder="Search names, ids, descriptions, labels…  ( / )" value="${esc(S.q)}">
      <select id="sort" aria-label="Sort"><option value="file">File order</option><option value="name">Name A→Z</option>${S.ha ? '<option value="run">Least recently run</option>' : ''}</select>
      <button id="grp" aria-pressed="${S.group}" class="chip">Group by category</button>
      <button id="selAll" class="chip">Select visible</button>
    </div>
    <div class="toolbar chips">${filters.map(([id, l]) => `<button class="chip" data-f="${id}" aria-pressed="${S.filter === id}">${l}</button>`).join('')}</div>
    <div class="bulk" id="bulk"></div>
    <div class="list">${cols}${body}</div>`;
  $('#sort').value = S.sort;
  renderBulk();
  if (focusKey) { const r = rowEl(focusKey); if (r) r.focus({ preventScroll: false }); }
}

function rowHtml(it, dups) {
  const k = it.kind, ch = changes(it), pr = problems(it, dups);
  const opts = `<option value="">— none —</option>${S.cats[k].map((c, i) => `<option value="${esc(c)}" ${c === it.category ? 'selected' : ''}>${i < 9 ? (i + 1) + ' · ' : ''}${esc(c)}</option>`).join('')}<option value="__new">＋ New category…</option>`;
  const run = lastRun(it), when = ago(run);
  const meta = it.ha
    ? `${k === 'automation' ? `<b>${esc(it.ha.s === 'off' ? 'Disabled' : 'On')}</b> · ` : ''}${when ? 'ran ' + esc(when) : 'never run'}<br><span title="${esc(it.ha.e)}">${esc(it.ha.e)}</span>`
    : `${esc(it.info)}${it.uid != null ? `<br><span>${esc(k === 'script' ? 'script.' + it.key : k + '.' + slug(it.origAlias || ''))}${k === 'script' ? '' : ' ?'}</span>` : ''}`;
  return `<div class="row ${S.sel.has(it.key) ? 'sel' : ''} ${it.del ? 'del' : ''}" tabindex="0" data-k="${esc(it.key)}">
    <input type="checkbox" class="chk" aria-label="Select" ${S.sel.has(it.key) ? 'checked' : ''}>
    <button class="ib ${it.icon ? '' : 'def'} ${ch.includes('icon') ? 'chg' : ''}" data-a="icon" title="${it.del ? 'RIP — will be removed on export' : esc(it.icon || defaultIcon(it) + ' (default)') + ' — click or press i to change'}" ${it.uid == null && it.iconTarget === 'reg' ? 'disabled' : ''}>${icCell(it)}</button>
    <div>
      <input class="nm" value="${esc(it.alias)}" placeholder="(no name)" aria-label="Name" spellcheck="false">
      ${KINDS[k].desc ? `<input class="ds" value="${esc(it.description)}" placeholder="Add a description…" aria-label="Description">` : ''}
      <div class="badges">${badgeHtml(ch, pr)}</div>
    </div>
    <div class="catw"><select class="ct" aria-label="Category" ${it.uid == null ? 'disabled title="Needs an id to be categorized"' : ''}>${opts}</select></div>
    <div class="lbw"><input class="lb" value="${esc(it.labels.join(', '))}" placeholder="labels, comma, sep" aria-label="Labels" ${it.uid == null ? 'disabled' : ''}></div>
    <div class="meta">${meta}</div>
    <div class="acts"><button data-a="peek" title="Peek at YAML (p)">{ }</button><button data-a="del" title="${it.del ? 'Un-delete' : 'Mark for deletion (d)'}">${it.del ? '↩' : '🗑'}</button></div>
    ${S.peek.has(it.key) ? `<pre class="peek">${esc(it.block.lines.join('\n'))}</pre>` : ''}
  </div>`;
}
function badgeHtml(ch, pr) {
  return ch.map(c => `<span class="badge chg">${c === 'delete' ? 'will delete' : c}</span>`).join('') + pr.map(([t, c]) => `<span class="badge ${c}">${esc(t)}</span>`).join('');
}
const rowEl = key => $$('.row').find(r => r.dataset.k === key);
const itemOf = el => { const r = el.closest('.row'); return r ? S.files[S.tab].items.find(i => i.key === r.dataset.k) : null; };
function refreshRow(it) {
  const r = rowEl(it.key); if (!r) return;
  r.querySelector('.badges').innerHTML = badgeHtml(changes(it), problems(it, dupSet(it.kind)));
  const ib = r.querySelector('.ib'); ib.innerHTML = icCell(it); ib.classList.toggle('def', !it.icon); ib.classList.toggle('chg', changes(it).includes('icon'));
  renderMeter(); renderTabs(); save();
}

function renderBulk() {
  const b = $('#bulk'); if (!b) return;
  const n = S.sel.size;
  b.classList.toggle('show', n > 0);
  if (!n) { b.innerHTML = ''; return; }
  b.innerHTML = `<b>${n} selected</b>
    <select id="bCat" aria-label="Set category"><option value="">Set category…</option><option value="__clear">— none —</option>${S.cats[S.tab].map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}<option value="__new">＋ New…</option></select>
    <input id="bLbl" placeholder="label" style="width:110px"><button id="bLblAdd">+ Label</button><button id="bLblRm">− Label</button>
    <input id="bFind" placeholder="find in names" style="width:130px"><input id="bRepl" placeholder="replace with" style="width:120px">
    <label style="font-size:13px"><input type="checkbox" id="bRx"> regex</label><button id="bRen">Rename</button>
    <button id="bIcon">Set icon</button><button id="bDel">🗑 Delete</button><button id="bUndel">↩ Keep</button><button id="bClr" class="ghost">Clear</button>`;
}

function renderEmpty() {
  const k = S.tab, K = KINDS[k];
  $('#main').innerHTML = `<div class="list"><div class="empty">
    <h2>${K.icon} Load your ${K.label.toLowerCase()}</h2>
    <p><b>Easiest:</b> click <b>⬇ Import from HA</b> up top. It pulls everything straight from Home Assistant, with no files to copy.</p>
    <div class="row2"><button class="pri" id="emptyImport">⬇ Import from HA</button><button id="demo" class="ghost">…or play with demo data</button></div>
    <p><b>Or</b> paste <code>${K.file}</code> yourself. Grab it from <code>/config/${K.file}</code> (File Editor, Studio Code Server, or Samba). Nothing leaves your browser — HA Buddy works entirely on this page.</p>
    <div class="drop" id="drop"><textarea id="pasteBox" rows="14" placeholder="${K.shape === 'list' ? "- id: '1700000000000'\n  alias: Porch light at sunset\n  triggers: …" : "porch_light_on:\n  alias: Porch light on\n  sequence: …"}"></textarea></div>
    <div class="row2"><button id="loadPaste">Load ${K.label.toLowerCase()}</button>
      <label><input type="file" id="fileIn" accept=".yaml,.yml,text/yaml,text/plain"> </label></div>
  </div></div>`;
}

/* ---------- actions ---------- */
function setCategory(it, cat, opts = {}) {
  if (it.uid == null) return;
  const was = it.category;
  it.category = cat || null;
  if (cat) addCat(it.kind, cat);
  if (!was && cat) sweep(it.key);
  if (opts.quiet) return;
  save();
}
function sweep(key) {
  const r = rowEl(key); if (!r || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const s = document.createElement('span'); s.className = 'sweep'; s.textContent = '🐇💨'; r.appendChild(s); setTimeout(() => s.remove(), 950);
}
function visibleKeys() { return $$('.row').map(r => r.dataset.k); }
function nextKey(key, dir = 1) { const v = visibleKeys(), i = v.indexOf(key); return v[Math.min(v.length - 1, Math.max(0, i + dir))]; }
function rerenderKeepingFocus(focusKey) {
  const y = window.scrollY; renderMain(); window.scrollTo(0, y);
  const r = focusKey && rowEl(focusKey); if (r) r.focus({ preventScroll: true });
  if (r) { const b = r.getBoundingClientRect(); if (b.top < 120 || b.bottom > innerHeight - 20) r.scrollIntoView({ block: 'center' }); }
}
async function newCategory() {
  const n = await ask('New category name'); if (!n) return null;
  addCat(S.tab, n); save(); return S.cats[S.tab].find(c => c.toLowerCase() === n.toLowerCase());
}
async function renameCategory(old) {
  const n = await ask(`Rename category “${old}”`, old);
  if (!n || n === old) return;
  const k = S.tab, list = S.cats[k];
  if (list.includes(n)) list.splice(list.indexOf(old), 1); else list[list.indexOf(old)] = n;
  S.files[k].items.forEach(i => { if (i.category === old) i.category = n; });
  S.catRenames[k].push({ from: old, to: n });
  if (S.catFilter === old) S.catFilter = n;
  save(); rerenderKeepingFocus(); toast(`Renamed to “${n}”`);
}

/* ---------- icon picker ---------- */
const STOP = new Set(['the', 'and', 'for', 'when', 'while', 'with', 'from', 'set', 'turn', 'new', 'automation', 'script', 'scene', 'too', 'long', 'off', 'all', 'full', 'test', 'night', 'awake']);
const SYN = { temp: 'thermometer', temperature: 'thermometer', kiln: 'fire', heat: 'fire', led: 'led-strip-variant', leds: 'led-strip-variant', light: 'lightbulb', lights: 'lightbulb', lamp: 'lamp', arm: 'shield-lock', disarm: 'shield-off', alarm: 'shield-home', away: 'home-export-outline', arrival: 'home-import-outline', notify: 'bell-ring', alert: 'bell-alert', announce: 'bullhorn', tts: 'bullhorn', say: 'bullhorn', movie: 'movie-open', tv: 'television', printer: 'printer-3d', print: 'printer-3d', paused: 'pause-circle', porch: 'outdoor-lamp', sunset: 'weather-sunset', sunrise: 'weather-sunset-up', morning: 'weather-sunset-up', bedtime: 'bed', sleep: 'sleep', vacuum: 'robot-vacuum', trash: 'trash-can', dog: 'dog-side', camera: 'cctv' };
let picking = [];
function iconCard(name, cur) {
  const v = 'mdi:' + name;
  return `<button class="ico ${v === cur ? 'cur' : ''}" data-icon="${v}" title="${v}">${iconGlyph(v)}<small>${esc(name)}</small></button>`;
}
function searchIcons(q, limit = 240) {
  const toks = q.toLowerCase().replace(/^mdi:/, '').split(/[\s,]+/).filter(Boolean);
  const out = [];
  for (const i of ICONS) {
    let sc = 0, ok = true;
    for (const t of toks) {
      if (i.n === t) sc += 100; else if (i.n.split('-').includes(t)) sc += 70; else if (i.n.startsWith(t)) sc += 50; else if (i.n.includes(t)) sc += 30; else if (i.w.includes(t)) sc += 10; else { ok = false; break; }
    }
    if (ok) out.push([sc - i.n.length / 100, i.n]);
  }
  const res = out.sort((a, b) => b[0] - a[0]).map(x => x[1]);
  const syn = toks.length === 1 && SYN[toks[0]];
  return (syn && MDI.has(syn) ? [syn, ...res.filter(n => n !== syn)] : res).slice(0, limit);
}
function renderIconGrid() {
  const q = $('#iconQ').value.trim(), cur = picking.length === 1 ? picking[0].icon : null;
  let html = '';
  if (q) {
    const hits = searchIcons(q);
    html = hits.length ? `<div class="igrid">${hits.map(n => iconCard(n, cur)).join('')}</div>${hits.length === 240 ? '<p class="hint">Showing the top 240 — keep typing to narrow it down.</p>' : ''}`
      : `<p class="hint">No icons match “${esc(q)}”. 🕵️ Try a synonym (bulb, lamp, light…).</p>`;
  } else {
    const words = [...new Set(picking.flatMap(i => i.alias.toLowerCase().split(/[^a-z0-9]+/)).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)))];
    if (picking.some(i => /3d|print/i.test(i.alias))) words.unshift('printer-3d');
    const sugg = [...new Set(words.flatMap(w => [...(SYN[w] && MDI.has(SYN[w]) ? [SYN[w]] : []), ...searchIcons(w, 6)]))].slice(0, 24);
    const sec = (t, list) => list.length ? `<div class="isec">${t}</div><div class="igrid">${list.map(n => iconCard(n, cur)).join('')}</div>` : '';
    html = sec('Recently used', recentIcons.map(iconName).filter(n => MDI.has(n)))
      + sec(`Ideas from the name${words.length ? ` (${esc(words.slice(0, 4).join(', '))})` : ''}`, sugg)
      + sec('Popular in HA', POPULAR.filter(n => MDI.has(n)));
  }
  $('#iconGrid').innerHTML = html;
}
function openPicker(items) {
  picking = items.filter(i => !i.del && !(i.uid == null && i.iconTarget === 'reg'));
  if (!picking.length) return toast('Nothing here can take an icon');
  $('#iconTitle').textContent = picking.length === 1 ? `Icon for “${picking[0].alias || picking[0].key}”` : `Icon for ${picking.length} items`;
  $('#iconQ').value = '';
  renderIconGrid();
  $('#dlgIcon').showModal(); $('#iconQ').focus();
}
function pickIcon(v) {
  const focusKey = picking.length === 1 ? picking[0].key : document.activeElement?.closest?.('.row')?.dataset.k;
  picking.forEach(i => { i.icon = v || null; });
  if (v) { recentIcons = [v, ...recentIcons.filter(x => x !== v)].slice(0, 16); try { localStorage.setItem('ha-buddy:icons', JSON.stringify(recentIcons)); } catch (e) { } }
  $('#dlgIcon').close(); save(); rerenderKeepingFocus(focusKey);
}

/* ---------- export ---------- */
function patched(kind) {
  const f = S.files[kind], K = KINDS[kind], out = [...f.header];
  for (const it of f.items) {
    if (it.del) continue;
    const lines = [...it.block.lines], isList = K.shape === 'list';
    if (it.alias !== it.origAlias) setKey(lines, it.block.K, isList, K.nameKey, it.alias, ['id']);
    if (K.desc && it.description !== it.origDesc) setKey(lines, it.block.K, isList, 'description', it.description, [K.nameKey, 'id']);
    if (it.iconTarget === 'yaml' && (it.icon || null) !== (it.origIcon || null)) setKey(lines, it.block.K, isList, 'icon', it.icon || '', ['description', K.nameKey, 'id']);
    out.push(...lines);
  }
  return out.join('\n') + (f.trail || out.length ? '\n' : '');
}

function applyPayload(full = S.applyMode === 'snippet') {
  const P = { renames: {}, cats: {}, labels: [], ops: [] };
  const labels = new Set();
  for (const k of KEYS) {
    const used = new Set();
    for (const it of S.files[k].items) {
      if (it.uid == null) continue;
      const ch = changes(it), op = { d: k, u: it.uid };
      if (it.del) { if (full) P.ops.push({ ...op, x: 1 }); continue; }
      if (full) {
        // edits that live in the item's own config, saved through HA's config API (same as the UI editor)
        if (ch.includes('renamed')) op.a = it.alias;
        if (ch.includes('description')) op.ds = it.description;
        if (ch.includes('icon') && it.iconTarget === 'yaml') op.yi = it.icon || null;
      }
      if (ch.includes('category')) { op.c = it.category || null; if (it.category) used.add(it.category); }
      if (ch.includes('labels')) {
        const la = it.labels.filter(l => !it.origLabels.includes(l)), lr = it.origLabels.filter(l => !it.labels.includes(l));
        if (la.length) op.la = la; if (lr.length) op.lr = lr; la.forEach(l => labels.add(l));
      }
      if (ch.includes('icon') && it.iconTarget === 'reg') op.i = it.icon || null;
      if (['c', 'i', 'a', 'ds', 'yi'].some(f => f in op) || op.la || op.lr) P.ops.push(op);
    }
    const ren = S.catRenames[k].filter(r => r.from !== r.to);
    if (ren.length) P.renames[k] = ren;
    if (used.size || ren.length) P.cats[k] = [...used];
  }
  P.labels = [...labels];
  return P;
}

const READ_SNIPPET = `(async () => {
  const h = document.querySelector('home-assistant').hass;
  const D = ['automation', 'script', 'scene'];
  const out = { v: 1, at: new Date().toISOString(), categories: {}, labels: [], entities: [] };
  for (const s of D) out.categories[s] = await h.callWS({ type: 'config/category_registry/list', scope: s });
  out.labels = await h.callWS({ type: 'config/label_registry/list' });
  for (const e of await h.callWS({ type: 'config/entity_registry/list' })) {
    const d = e.entity_id.split('.')[0];
    if (!D.includes(d)) continue;
    const st = h.states[e.entity_id];
    out.entities.push({ e: e.entity_id, d, u: e.unique_id, c: e.categories || {}, l: e.labels || [], n: e.name || null, i: e.icon || null,
      s: st ? st.state : null, t: st ? st.attributes.last_triggered ?? null : null });
  }
  out.configs = {};
  for (const d of D) {
    const ents = out.entities.filter(x => x.d === d && x.u);
    const res = await Promise.all(ents.map(x => h.callApi('GET', 'config/' + d + '/config/' + encodeURIComponent(x.u)).then(c => [x.u, c], () => null)));
    out.configs[d] = res.filter(Boolean);
  }
  const json = JSON.stringify(out);
  try { copy(json); console.log('%c🧹 HA Buddy: copied ' + out.entities.length + ' entities to your clipboard — paste into HA Buddy.', 'font-size:14px;color:#03a9f4'); }
  catch (err) { console.log(json); console.log('☝ Copy that line into HA Buddy.'); }
})();`;

function applySnippet(P) {
  return `// HA Buddy apply — ${P.ops.length} entity updates. Paste into the browser console on your HA page.
(async () => {
  const P = ${JSON.stringify(P)};
  const h = document.querySelector('home-assistant').hass, ws = m => h.callWS(m);
  const log = (...a) => console.log('%c🧹', 'color:#ffca28;font-size:14px', ...a);
  const reg = await ws({ type: 'config/entity_registry/list' });
  const find = (d, u) => reg.find(e => e.entity_id.startsWith(d + '.') && e.unique_id === u) || (d === 'script' ? reg.find(e => e.entity_id === 'script.' + u) : null);
  const catIds = {};
  for (const s of Object.keys(P.cats)) {
    const list = await ws({ type: 'config/category_registry/list', scope: s });
    for (const r of P.renames[s] || []) {
      const c = list.find(x => x.name === r.from);
      if (c && !list.some(x => x.name === r.to)) { await ws({ type: 'config/category_registry/update', scope: s, category_id: c.category_id, name: r.to }); c.name = r.to; log('renamed category', s, r.from, '→', r.to); }
    }
    const m = {}; list.forEach(c => m[c.name.toLowerCase()] = c.category_id);
    for (const n of P.cats[s]) if (!m[n.toLowerCase()]) { const c = await ws({ type: 'config/category_registry/create', scope: s, name: n }); m[n.toLowerCase()] = c.category_id; log('created category', s, n); }
    catIds[s] = m;
  }
  const lm = {}; (await ws({ type: 'config/label_registry/list' })).forEach(l => lm[l.name.toLowerCase()] = l.label_id);
  for (const n of P.labels) if (!lm[n.toLowerCase()]) { const l = await ws({ type: 'config/label_registry/create', name: n }); lm[n.toLowerCase()] = l.label_id; log('created label', n); }
  let ok = 0; const miss = [];
  for (const o of P.ops) {
    if (o.x || 'a' in o || 'ds' in o || 'yi' in o) {
      const path = 'config/' + o.d + '/config/' + encodeURIComponent(o.u);
      try {
        if (o.x) { await h.callApi('DELETE', path); log('🪦 deleted', o.d, o.u); ok++; continue; }
        const cfg = await h.callApi('GET', path);
        if ('a' in o) cfg[o.d === 'scene' ? 'name' : 'alias'] = o.a;
        if ('ds' in o) { if (o.ds) cfg.description = o.ds; else delete cfg.description; }
        if ('yi' in o) { if (o.yi) cfg.icon = o.yi; else delete cfg.icon; }
        await h.callApi('POST', path, cfg);
      } catch (err) { miss.push(o.d + ':' + o.u + ' (config: ' + (err.body?.message || err.message || err.error || 'not editable in the UI?') + ')'); continue; }
      if (!['c', 'i'].some(f => f in o) && !o.la && !o.lr) { ok++; continue; }
    }
    const e = find(o.d, o.u);
    if (!e) { miss.push(o.d + ':' + o.u); continue; }
    const m = { type: 'config/entity_registry/update', entity_id: e.entity_id };
    if ('c' in o) m.categories = { [o.d]: o.c ? catIds[o.d][o.c.toLowerCase()] : null };
    if ('i' in o) m.icon = o.i;
    if (o.la || o.lr) {
      const rm = new Set((o.lr || []).map(n => lm[n.toLowerCase()]));
      const set = new Set((e.labels || []).filter(id => !rm.has(id)));
      (o.la || []).forEach(n => set.add(lm[n.toLowerCase()]));
      m.labels = [...set];
    }
    try { await ws(m); ok++; } catch (err) { miss.push(e.entity_id + ' (' + (err.message || err.code) + ')'); }
  }
  log('Done! Updated ' + ok + ' of ' + P.ops.length + '.' + (miss.length ? " Couldn't update: " + miss.join(', ') + ' — reload automations/scripts/scenes and try again?' : ' Sparkling ✨'));
})();`;
}

function renderExport(kindSel) {
  const loaded = KEYS.filter(k => S.files[k].raw.trim());
  const P = applyPayload();
  const rows = [];
  for (const k of loaded) for (const it of S.files[k].items) {
    const ch = changes(it); if (!ch.length) continue;
    const name = esc(it.origAlias || it.key);
    const bits = ch.map(c => c === 'renamed' ? `<s>${name}</s> → <b>${esc(it.alias)}</b>`
      : c === 'description' ? 'description updated' : c === 'category' ? `category: ${esc(it.origCat || '—')} → <b>${esc(it.category || '—')}</b>`
        : c === 'labels' ? `labels: <b>${esc(it.labels.join(', ') || '—')}</b>`
          : c === 'icon' ? `icon ${iconGlyph(it.origIcon || defaultIcon(it))} → ${iconGlyph(it.icon || defaultIcon(it))} <span class="hint" style="margin:0">(${it.iconTarget === 'yaml' ? 'YAML' : 'HA registry'})</span>` : '🪦 <b>delete</b>');
    rows.push(`<div>${KINDS[k].icon} ${ch.includes('renamed') ? '' : `<b>${name}</b> — `}${bits.join(' · ')}</div>`);
  }
  if (!loaded.length) { $('#exportBody').innerHTML = '<p>Nothing loaded yet.</p>'; return; }
  const mode = S.applyMode;
  const modeBar = `<div class="ktab"><button class="chip" data-mode="snippet" aria-pressed="${mode === 'snippet'}">⚡ Apply everything with one snippet (recommended)</button><button class="chip" data-mode="yaml" aria-pressed="${mode === 'yaml'}">📄 I’ll paste YAML files myself</button></div>`;
  const total = P.ops.length + Object.keys(P.renames).length;
  if (mode === 'snippet') {
    $('#exportBody').innerHTML = `
      <div><b>${rows.length} change${rows.length === 1 ? '' : 's'}</b>${rows.length ? '' : ' — nothing to do. Suspiciously tidy. 🧐'}</div>
      ${rows.length ? `<div class="chg-list">${rows.join('')}</div>` : ''}
      ${modeBar}
      <p style="margin:0">The snippet makes the changes through HA’s own editor API, the same way the automation editor saves. HA writes the files and reloads by itself, so there’s no file copying.</p>
      <div class="row2"><button class="pri" data-copy="apply" ${total ? '' : 'disabled'}>Copy apply snippet (${P.ops.length} item${P.ops.length === 1 ? '' : 's'})</button></div>
      <ol>
        <li>Make a backup first (Settings → System → Backups). Future-you says thanks.</li>
        <li>On your HA page press <kbd>F12</kbd> → Console, paste, and hit Enter. (Chrome-based browsers may make you type <code>allow pasting</code> first.)</li>
        <li>Watch for the 🧹 “Done!” line. Anything it couldn’t change is listed there (e.g. automations defined in packages, which the UI can’t edit either).</li>
        <li>Then click below and re-run <b>Import from HA</b> to double-check.</li>
      </ol>
      <div class="row2"><button id="markApplied">✅ I applied it — reset baseline</button></div>`;
    return;
  }
  const yamlKinds = loaded.filter(k => S.files[k].items.some(i => changes(i).some(c => ['renamed', 'description', 'delete'].includes(c) || (c === 'icon' && i.iconTarget === 'yaml'))));
  const ks = kindSel && loaded.includes(kindSel) ? kindSel : (yamlKinds[0] || loaded[0]);
  const noId = loaded.flatMap(k => S.files[k].items.filter(i => i.uid == null && changes(i).some(c => c === 'category' || c === 'labels')));
  $('#exportBody').innerHTML = `
    <div><b>${rows.length} change${rows.length === 1 ? '' : 's'}</b>${rows.length ? '' : ' — nothing to do. Suspiciously tidy. 🧐'}</div>
    ${rows.length ? `<div class="chg-list">${rows.join('')}</div>` : ''}
    ${modeBar}
    <h3 style="margin:6px 0 0">1 · YAML (names, descriptions, deletions, script/scene icons)</h3>
    ${yamlKinds.length ? '' : '<p class="hint" style="margin:0">No YAML edits — skip this step.</p>'}
    <div class="ktab">${loaded.map(k => `<button class="chip" data-ek="${k}" aria-pressed="${k === ks}">${KINDS[k].file}${yamlKinds.includes(k) ? ' •' : ''}</button>`).join('')}</div>
    <textarea id="exYaml" rows="10" readonly>${esc(patched(ks))}</textarea>
    <div class="row2"><button class="pri" data-copy="yaml">Copy ${KINDS[ks].file}</button><button data-dl="${ks}">Download</button>
      <span class="hint" style="margin:0">Comments and formatting are kept; only the edited lines change.</span></div>
    <h3 style="margin:6px 0 0">2 · Categories, labels &amp; automation icons (${P.ops.length} update${P.ops.length === 1 ? '' : 's'})</h3>
    ${noId.length ? `<p class="hint" style="margin:0;color:var(--warn)">${noId.length} item(s) have no <code>id:</code>, so HA can’t store categories/labels for them.</p>` : ''}
    <div class="row2"><button class="pri" data-copy="apply" ${P.ops.length || Object.keys(P.renames).length ? '' : 'disabled'}>Copy apply snippet</button></div>
    <ol>
      <li>Make a backup first (Settings → System → Backups), or copy the old files somewhere. Future-you says thanks.</li>
      <li>Paste the new YAML over <code>/config/${KINDS[ks].file}</code> (repeat for each file with a •).</li>
      <li>Developer tools → YAML → reload <b>Automations</b>, <b>Scripts</b>, <b>Scenes</b>.</li>
      <li>On your HA page press <kbd>F12</kbd> → Console, paste the apply snippet, hit Enter. (Chrome may make you type <code>allow pasting</code> first.)</li>
      <li>Click below so HA Buddy treats the new state as the baseline.</li>
    </ol>
    <div class="row2"><button id="markApplied">✅ I applied it — reset baseline</button><span class="hint" style="margin:0">Tip: run “Import from HA” afterwards to confirm.</span></div>`;
  $('#exportBody').dataset.ks = ks || '';
}

function markApplied() {
  for (const k of KEYS) {
    const f = S.files[k]; if (!f.raw.trim()) continue;
    const raw = patched(k);
    const keep = f.items.filter(i => !i.del).map(i => ({ key: i.key, category: i.category, labels: i.labels, icon: i.icon, reg: i.iconTarget === 'reg' }));
    loadKind(k, raw, null);
    for (const it of f.items) {
      const o = keep.find(x => x.key === it.key); if (!o) continue;
      it.category = it.origCat = o.category; it.labels = [...o.labels]; it.origLabels = [...o.labels];
      if (o.reg) { it.regIcon = o.icon; it.iconTarget = 'reg'; it.icon = it.origIcon = o.icon || it.yamlIcon || null; }
    }
    S.catRenames[k] = [];
  }
  save(); renderMain(); $('#dlgExport').close(); toast('Baseline reset — fresh start 🧼');
}

/* ---------- import ---------- */
function renderImport() {
  $('#importBody').innerHTML = `
    <p style="margin:0">Pulls your <b>automations, scripts and scenes</b> plus their <b>categories, labels, icons, on/off state and last-run times</b> straight from HA. Nothing is changed; it only reads. (Tabs where you already pasted YAML keep your YAML.)</p>
    <ol><li>Open Home Assistant in this browser and press <kbd>F12</kbd> → Console.</li><li>Paste this and press Enter. It only <i>reads</i>; it copies the result to your clipboard.</li></ol>
    <pre>${esc(READ_SNIPPET)}</pre>
    <div class="row2"><button class="pri" id="copyRead">Copy read snippet</button></div>
    <ol start="3"><li>Paste the result here:</li></ol>
    <textarea id="haJson" rows="4" placeholder='{"v":1,"categories":…}'></textarea>
    <div class="row2"><button class="pri" id="doImport">Import</button>
      ${S.ha ? `<span class="hint" style="margin:0">Last import: ${esc(ago(S.ha.at) || S.ha.at)} · ${S.ha.entities.length} entities</span><button id="forgetHa" class="ghost">Forget HA data</button>` : ''}</div>`;
}
function doImport(txt) {
  let d; try { d = JSON.parse(txt.trim()); } catch (e) { return toast('That doesn’t look like the snippet output 🤔'); }
  if (!d || !d.entities || !d.categories) return toast('Missing data — did the whole line get copied?');
  const pending = {};
  for (const k of KEYS) { pending[k] = {}; for (const it of S.files[k].items) if (changes(it).length) pending[k][it.key] = { alias: it.alias, description: it.description, del: it.del, ...(changes(it).includes('icon') ? { icon: it.icon } : {}), ...(changes(it).includes('category') ? { category: it.category } : {}), ...(changes(it).includes('labels') ? { labels: it.labels } : {}) }; }
  const cfgs = d.configs || {}; delete d.configs;
  S.ha = d; buildHaIdx();
  const got = [], kept = [];
  for (const k of KEYS) {
    const list = cfgs[k] || [];
    if (list.length && !S.files[k].raw.trim()) { S.files[k].raw = yamlFromConfigs(k, list); got.push(`${list.length} ${KINDS[k].label.toLowerCase()}`); }
    else if (list.length) kept.push(KINDS[k].label.toLowerCase());
    loadKind(k, S.files[k].raw, pending[k]);
  }
  save(); renderMain(); $('#dlgImport').close();
  toast(got.length ? `Imported ${got.join(', ')} straight from HA 🏠` : `Imported HA data for ${d.entities.length} entities 🏠`
    + (kept.length ? ` (kept your pasted ${kept.join(' & ')})` : ''));
}

function yamlFromConfigs(kind, list) {
  const opts = { lineWidth: -1, noRefs: true, noArrayIndent: true };
  if (KINDS[kind].shape === 'map') return jsyaml.dump(Object.fromEntries(list), opts);
  return jsyaml.dump(list.map(([u, c]) => ({ id: u, ...c })), opts);
}

/* ---------- housekeeping ---------- */
function renderMore() {
  const k = S.tab;
  $('#moreBody').innerHTML = `
    <h3 style="margin:0">Re-paste ${KINDS[k].file}</h3>
    <p class="hint" style="margin:0">Pulled a fresh copy from HA? Paste it here — your pending edits are kept (matched by id).</p>
    <textarea id="repaste" rows="8">${esc(S.files[k].raw)}</textarea>
    <div class="row2"><button class="pri" id="doRepaste">Reload ${KINDS[k].label.toLowerCase()}</button><button id="discardTab">Discard edits on this tab</button><button id="clearTab">Empty this tab</button></div>
    <p class="hint" style="margin:0">“Empty this tab” then <b>Import from HA</b> pulls a fresh copy straight from HA.</p>
    <h3 style="margin:8px 0 0">Other</h3>
    <div class="row2"><button id="loadDemo">Load demo data</button><button id="nuke">🧨 Clear everything</button></div>
    <p class="hint">Everything is stored only in this browser (localStorage). Nothing is sent anywhere.</p>`;
}

/* ---------- demo ---------- */
const DEMO = {
  automation: `# Demo automations — loosely inspired by a real messy setup
- id: '1707300000001'
  alias: '!night_set_3d_printersLED'
  description: ''
  triggers:
  - trigger: time
    at: '22:07:00'
  actions:
  - action: light.turn_on
    target:
      entity_id: light.printer_leds
    data:
      brightness_pct: 10
  mode: single
- id: '1707300000002'
  alias: '!3dprint_LEDS_full_onAwake'
  description: ''
  triggers:
  - trigger: time
    at: '05:30:00'
  actions:
  - action: light.turn_on
    target:
      entity_id: light.printer_leds
  mode: single
- id: '1707300000003'
  alias: '!3dprinter_k1c paused'
  triggers:
  - trigger: state
    entity_id: sensor.k1c_print_status
    to: paused
  actions:
  - action: notify.mobile_app_phone
    data:
      message: K1C paused 🙃
  mode: single
- id: '1707300000004'
  alias: Alarm - Arm
  description: Arm when everyone leaves
  triggers:
  - trigger: state
    entity_id: zone.home
    to: '0'
  actions:
  - action: alarm_control_panel.alarm_arm_away
    target:
      entity_id: alarm_control_panel.house
- id: '1707300000005'
  alias: Alarm - Door opened while away
  triggers:
  - trigger: state
    entity_id:
    - binary_sensor.front_door
    - binary_sensor.slider
    to: 'on'
  conditions:
  - condition: state
    entity_id: alarm_control_panel.house
    state: armed_away
  actions:
  - action: notify.mobile_app_phone
    data:
      message: Door opened while you're out!
- id: '1707300000006'
  alias: Alarm - Disarm on arrival
  triggers:
  - trigger: zone
    entity_id: person.me
    zone: zone.home
    event: enter
  actions:
  - action: alarm_control_panel.alarm_disarm
    target:
      entity_id: alarm_control_panel.house
- id: '1707300000007'
  alias: garage open too long
  triggers:
  - trigger: state
    entity_id: binary_sensor.garage_door
    to: 'on'
    for: '00:15:00'
  actions:
  - action: tts.speak
    target:
      entity_id: tts.piper
    data:
      message: The garage has been open for fifteen minutes.   # nag nag nag
      media_player_entity_id: media_player.kitchen_speaker
- id: '1707300000008'
  alias: New automation
  triggers: []
  actions: []
- id: '1707300000009'
  alias: Kiln temp alert
  description: >-
    Ping me when the kiln
    passes 1800F
  triggers:
  - trigger: numeric_state
    entity_id: sensor.kiln_temperature
    above: 1800
  actions:
  - action: notify.mobile_app_phone
    data:
      message: Kiln is cookin'
- id: '1707300000010'
  alias: New automation
  triggers: []
  actions: []
`,
  script: `porch_lights_on:
  alias: porch lights on
  icon: mdi:outdoor-lamp
  sequence:
  - action: light.turn_on
    target:
      entity_id: light.porch
  mode: single
announce:
  alias: Announce something
  description: Say a message on the kitchen speaker
  fields:
    message:
      description: What to say
  sequence:
  - action: tts.speak
    target:
      entity_id: tts.piper
    data:
      message: '{{ message }}'
      media_player_entity_id: media_player.kitchen_speaker
test_script_2:
  alias: test script 2
  sequence: []
`,
  scene: `- id: '1707300000101'
  name: Movie night
  icon: mdi:movie-open
  entities:
    light.living_room:
      state: 'on'
      brightness: 40
- id: '1707300000102'
  name: scene 2
  entities:
    light.office:
      state: 'off'
`,
};
const DEMO_HA = () => {
  const now = Date.now(), h = n => new Date(now - n * 3600e3).toISOString();
  return { v: 1, at: new Date().toISOString(), demo: true,
    categories: { automation: [{ category_id: 'c1', name: '3D printer stuff' }, { category_id: 'c2', name: 'Alarm' }, { category_id: 'c3', name: 'Alerts/Minders' }], script: [], scene: [] },
    labels: [{ label_id: 'l1', name: 'outdoor' }],
    entities: [
      { e: 'automation.night_set_3d_printersled', d: 'automation', u: '1707300000001', c: { automation: 'c1' }, l: [], i: 'mdi:printer-3d', s: 'off', t: h(24 * 295) },
      { e: 'automation.3dprint_leds_full_onawake', d: 'automation', u: '1707300000002', c: { automation: 'c1' }, l: [], s: 'off', t: h(24 * 294) },
      { e: 'automation.3dprinter_k1c_paused', d: 'automation', u: '1707300000003', c: { automation: 'c1' }, l: [], s: 'off', t: h(24 * 86) },
      { e: 'automation.alarm_arm', d: 'automation', u: '1707300000004', c: { automation: 'c2' }, l: [], i: 'mdi:shield-home', s: 'on', t: h(16) },
      { e: 'automation.alarm_door_opened_while_away', d: 'automation', u: '1707300000005', c: { automation: 'c2' }, l: [], s: 'on', t: h(16) },
      { e: 'automation.alarm_disarm_on_arrival', d: 'automation', u: '1707300000006', c: { automation: 'c2' }, l: [], s: 'on', t: h(1) },
      { e: 'automation.garage_open_too_long', d: 'automation', u: '1707300000007', c: {}, l: ['l1'], s: 'on', t: h(50) },
      { e: 'automation.new_automation', d: 'automation', u: '1707300000008', c: {}, l: [], s: 'on', t: null },
      { e: 'automation.kiln_temp_alert', d: 'automation', u: '1707300000009', c: {}, l: [], s: 'on', t: h(24 * 12) },
      { e: 'automation.new_automation_2', d: 'automation', u: '1707300000010', c: {}, l: [], s: 'on', t: null },
      { e: 'script.porch_lights_on', d: 'script', u: 'porch_lights_on', c: {}, l: ['l1'], s: 'off', t: h(30) },
      { e: 'script.announce', d: 'script', u: 'announce', c: {}, l: [], s: 'off', t: h(3) },
      { e: 'script.test_script_2', d: 'script', u: 'test_script_2', c: {}, l: [], s: 'off', t: null },
      { e: 'scene.movie_night', d: 'scene', u: '1707300000101', c: {}, l: [], s: h(72), t: null },
      { e: 'scene.scene_2', d: 'scene', u: '1707300000102', c: {}, l: [], s: 'unknown', t: null },
    ] };
};
function loadDemo() {
  S.ha = DEMO_HA(); KEYS.forEach(k => { S.cats[k] = []; S.catRenames[k] = []; }); buildHaIdx();
  KEYS.forEach(k => loadKind(k, DEMO[k], null));
  S.sel.clear(); S.peek.clear(); S.catFilter = null; S.lastTidy = {};
  save(); renderMain(); toast('Demo loaded — go make a mess tidy 🧹');
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) { S.scroll[S.tab] = scrollY; S.tab = tab.dataset.tab; S.sel.clear(); S.catFilter = null; save(); renderMain(); scrollTo(0, S.scroll[S.tab] || 0); return; }
  if (t.closest('[data-close]')) return t.closest('dialog').close();
  if (t.id === 'btnExport') { renderExport(); return $('#dlgExport').showModal(); }
  if (t.id === 'btnImport' || t.id === 'emptyImport') { renderImport(); return $('#dlgImport').showModal(); }
  if (t.id === 'btnMore') { renderMore(); return $('#dlgMore').showModal(); }
  if (t.id === 'demo' || t.id === 'loadDemo') { $('#dlgMore').open && $('#dlgMore').close(); return loadDemo(); }
  if (t.id === 'loadPaste') { const v = $('#pasteBox').value; if (!v.trim()) return toast('Paste something first 🙂'); loadKind(S.tab, v, null); save(); renderMain(); return toast(`Loaded ${S.files[S.tab].items.length} ${KINDS[S.tab].label.toLowerCase()}`); }
  // import / export / more
  const ic = t.closest('[data-icon]');
  if (ic) return pickIcon(ic.dataset.icon);
  if (t.id === 'iconDefault') return pickIcon(null);
  if (t.id === 'iconLucky') {
    const r = ICONS[Math.floor(Math.random() * ICONS.length)].n;
    $('#iconQ').value = r; renderIconGrid();
    return toast(['🎲 The dice have spoken: ', '🎲 Fate suggests: ', '🎲 Bold choice incoming: '][Math.floor(Math.random() * 3)] + r);
  }
  if (t.id === 'bIcon') return openPicker(S.files[S.tab].items.filter(i => S.sel.has(i.key)));
  if (t.id === 'copyRead') return copyText(READ_SNIPPET, 'Read snippet copied');
  if (t.id === 'doImport') return doImport($('#haJson').value);
  if (t.id === 'forgetHa') { S.ha = null; buildHaIdx(); KEYS.forEach(k => loadKind(k, S.files[k].raw, null)); save(); renderMain(); $('#dlgImport').close(); return toast('HA data forgotten'); }
  if (t.dataset.ek) return renderExport(t.dataset.ek);
  if (t.dataset.mode) { S.applyMode = t.dataset.mode; save(); return renderExport(); }
  if (t.dataset.copy === 'yaml') return copyText($('#exYaml').value, KINDS[$('#exportBody').dataset.ks].file + ' copied');
  if (t.dataset.copy === 'apply') return copyText(applySnippet(applyPayload()), 'Apply snippet copied');
  if (t.dataset.dl) return download(KINDS[t.dataset.dl].file, patched(t.dataset.dl));
  if (t.id === 'markApplied') return markApplied();
  if (t.id === 'doRepaste') { const pend = {}; S.files[S.tab].items.forEach(i => { if (changes(i).length) pend[i.key] = { alias: i.alias, description: i.description, category: i.category, labels: i.labels, del: i.del, icon: i.icon }; }); loadKind(S.tab, $('#repaste').value, pend); save(); renderMain(); $('#dlgMore').close(); return toast('Reloaded with your edits kept'); }
  if (t.id === 'clearTab') { loadKind(S.tab, '', null); S.catRenames[S.tab] = []; save(); renderMain(); $('#dlgMore').close(); return toast('Tab emptied — Import from HA will refill it'); }
  if (t.id === 'discardTab') { loadKind(S.tab, S.files[S.tab].raw, null); S.catRenames[S.tab] = []; save(); renderMain(); $('#dlgMore').close(); return toast('Edits discarded on this tab'); }
  if (t.id === 'nuke') {
    if (t.dataset.armed) { try { localStorage.removeItem(STORE); } catch (e) { } location.reload(); return; }
    t.dataset.armed = 1; t.textContent = '🧨 Really? Click again'; return;
  }
  // sidebar
  const rm = t.closest('[data-rmcat]');
  if (rm) { const l = S.cats[S.tab]; l.splice(l.indexOf(rm.dataset.rmcat), 1); if (S.catFilter === rm.dataset.rmcat) S.catFilter = null; save(); return renderMain(); }
  const cf = t.closest('[data-cf]');
  if (cf) { S.catFilter = cf.dataset.cf || null; return renderMain(); }
  const lb = t.closest('[data-lbl]');
  if (lb) { S.q = lb.dataset.lbl; return renderMain(); }
  // toolbar
  if (t.dataset.f) { S.filter = t.dataset.f; save(); return renderMain(); }
  if (t.id === 'grp') { S.group = !S.group; save(); return renderMain(); }
  if (t.id === 'selAll') { visibleKeys().forEach(k => S.sel.add(k)); return rerenderKeepingFocus(); }
  const gh = t.closest('.ghead');
  if (gh) { const id = S.tab + ':' + gh.dataset.g; S.collapsed.has(id) ? S.collapsed.delete(id) : S.collapsed.add(id); save(); return rerenderKeepingFocus(); }
  // bulk
  const items = () => S.files[S.tab].items.filter(i => S.sel.has(i.key));
  if (t.id === 'bClr') { S.sel.clear(); return rerenderKeepingFocus(); }
  if (t.id === 'bDel' || t.id === 'bUndel') { items().forEach(i => i.del = t.id === 'bDel'); save(); return rerenderKeepingFocus(); }
  if (t.id === 'bLblAdd' || t.id === 'bLblRm') {
    const l = $('#bLbl').value.trim(); if (!l) return toast('Type a label first');
    items().filter(i => i.uid != null).forEach(i => { i.labels = i.labels.filter(x => x !== l); if (t.id === 'bLblAdd') i.labels.push(l); });
    save(); return rerenderKeepingFocus();
  }
  if (t.id === 'bRen') {
    const f = $('#bFind').value, r = $('#bRepl').value; if (!f) return toast('Nothing to find');
    let re; try { re = $('#bRx').checked ? new RegExp(f, 'g') : new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'); } catch (err) { return toast('Bad regex: ' + err.message); }
    let n = 0; items().forEach(i => { const v = i.alias.replace(re, r); if (v !== i.alias) { i.alias = v; n++; } });
    save(); rerenderKeepingFocus(); return toast(`Renamed ${n} ${n === 1 ? 'item' : 'items'}`);
  }
  // row actions
  const a = t.closest('[data-a]');
  if (a) {
    const it = itemOf(a); if (!it) return;
    if (a.dataset.a === 'peek') { S.peek.has(it.key) ? S.peek.delete(it.key) : S.peek.add(it.key); return rerenderKeepingFocus(it.key); }
    if (a.dataset.a === 'del') { it.del = !it.del; save(); return rerenderKeepingFocus(it.key); }
    if (a.dataset.a === 'icon') return openPicker([it]);
  }
  const row = t.closest('.row');
  if (row && !t.closest('input,select,button,pre')) row.focus({ preventScroll: true });
});

document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'iconQ') return renderIconGrid();
  if (t.id === 'q') { S.q = t.value; const pos = t.selectionStart; renderMain(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); return; }
  const it = itemOf(t); if (!it) return;
  if (t.classList.contains('nm')) { it.alias = t.value; refreshRow(it); }
  if (t.classList.contains('ds')) { it.description = t.value; refreshRow(it); }
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'sort') { S.sort = t.value; save(); return renderMain(); }
  if (t.id === 'fileIn' && t.files[0]) { $('#pasteBox').value = await t.files[0].text(); return; }
  if (t.id === 'bCat') {
    let v = t.value; if (!v) return;
    if (v === '__new') { v = await newCategory(); if (!v) return renderBulk(); }
    S.files[S.tab].items.filter(i => S.sel.has(i.key)).forEach(i => setCategory(i, v === '__clear' ? null : v, { quiet: true }));
    save(); return rerenderKeepingFocus();
  }
  if (t.classList.contains('chk')) { const it = itemOf(t); t.checked ? S.sel.add(it.key) : S.sel.delete(it.key); t.closest('.row').classList.toggle('sel', t.checked); return renderBulk(); }
  const it = itemOf(t); if (!it) return;
  if (t.classList.contains('ct')) {
    let v = t.value;
    if (v === '__new') { v = await newCategory(); if (!v) { t.value = it.category || ''; return; } }
    const nk = nextKey(it.key);
    setCategory(it, v || null);
    return S.group && !S.catFilter ? setTimeout(() => rerenderKeepingFocus(nk !== it.key ? nk : it.key), 250) : rerenderKeepingFocus(it.key);
  }
  if (t.classList.contains('lb')) { it.labels = [...new Set(t.value.split(',').map(s => s.trim()).filter(Boolean))]; refreshRow(it); renderSide(); }
});

document.addEventListener('submit', e => {
  if (e.target.id === 'addCat') { e.preventDefault(); const v = e.target.querySelector('input').value.trim(); if (v) { addCat(S.tab, v); save(); renderMain(); } }
});
document.addEventListener('dblclick', e => { const c = e.target.closest('[data-cf]'); if (c && c.dataset.cf && c.dataset.cf !== '__none') renameCategory(c.dataset.cf); });

document.addEventListener('keydown', e => {
  if (e.target.id === 'iconQ' && e.key === 'Enter') {
    e.preventDefault();
    const v = e.target.value.trim();
    if (/^[a-z0-9_-]+:[a-z0-9_-]+$/i.test(v) && !(iconName(v) && !MDI.has(iconName(v)))) return pickIcon(v);
    const first = $('#iconGrid [data-icon]'); if (first) pickIcon(first.dataset.icon);
    return;
  }
  if ($$('dialog[open]').length) return;
  const t = e.target, row = t.closest?.('.row');
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) { e.preventDefault(); return $('#q')?.focus(); }
  if (!row) return;
  const it = itemOf(row);
  // inside a name/description field
  if (t.matches('input.nm, input.ds, input.lb')) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (t.classList.contains('lb')) t.dispatchEvent(new Event('change', { bubbles: true }));
      const nk = nextKey(it.key, e.shiftKey ? -1 : 1); const nr = rowEl(nk);
      const cls = t.classList.contains('ds') ? '.ds' : t.classList.contains('lb') ? '.lb' : '.nm';
      if (nr && nk !== it.key) { const inp = nr.querySelector(cls); inp.focus(); inp.select(); inp.scrollIntoView({ block: 'nearest' }); } else t.blur();
    }
    if (e.key === 'Escape') {
      if (t.classList.contains('nm')) { it.alias = it.origAlias; t.value = it.alias; refreshRow(it); }
      if (t.classList.contains('ds')) { it.description = it.origDesc; t.value = it.description; refreshRow(it); }
      row.focus();
    }
    return;
  }
  if (t !== row) return;
  const go = dir => { const nk = nextKey(it.key, dir); const r = rowEl(nk); if (r) { r.focus({ preventScroll: true }); r.scrollIntoView({ block: 'nearest' }); } };
  if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); return go(1); }
  if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); return go(-1); }
  if (e.key === 'Enter' || e.key === 'e') { e.preventDefault(); const i = row.querySelector('.nm'); i.focus(); return i.select(); }
  if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (it.uid == null) return toast('This one has no id — HA can’t categorize it');
    const n = +e.key, cat = n === 0 ? null : S.cats[S.tab][n - 1];
    if (n && !cat) return toast(`No category #${n} yet`);
    const nk = nextKey(it.key);
    setCategory(it, cat);
    return setTimeout(() => rerenderKeepingFocus(nk !== it.key ? nk : it.key), 200);
  }
  if (e.key === 'd' || e.key === 'Delete') { it.del = !it.del; save(); return rerenderKeepingFocus(it.key); }
  if (e.key === 'x' || e.key === ' ') { e.preventDefault(); S.sel.has(it.key) ? S.sel.delete(it.key) : S.sel.add(it.key); return rerenderKeepingFocus(it.key); }
  if (e.key === 'i') { e.preventDefault(); return openPicker([it]); }
  if (e.key === 'p') { S.peek.has(it.key) ? S.peek.delete(it.key) : S.peek.add(it.key); return rerenderKeepingFocus(it.key); }
});

// drag & drop a file onto the paste box
document.addEventListener('dragover', e => { const d = e.target.closest?.('#drop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
document.addEventListener('dragleave', e => { const d = e.target.closest?.('#drop'); if (d) d.classList.remove('over'); });
document.addEventListener('drop', async e => { const d = e.target.closest?.('#drop'); if (!d) return; e.preventDefault(); d.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) $('#pasteBox').value = await f.text(); });

/* ---------- boot ---------- */
restore();
KEYS.forEach(k => { const t = tidy(k); if (t) S.lastTidy[k] = t.pct; });
renderMain();

// expose internals for tests
window.__haBuddy = { S, searchIcons, splitBlocks, patched, loadKind, applyPayload, applySnippet, changes, KINDS };
}
