// Garg Leads: the app. Screens are chosen by the address (#today, #leads, #lead-12, ...), so the
// phone's Back button works. All data goes through window.API (data.js).
{
const API = window.API;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
const asDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDay = (s) => s ? asDate(s).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
const fmtTime = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const money = (n) => n == null || n === '' ? '' : '₹' + Number(n).toLocaleString('en-IN');
const pct = (a, b) => b ? Math.round((100 * a) / b) + '%' : '–';
function ago(ts) {
  if (!ts) return '';
  const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  if (m < 60 * 24) return Math.round(m / 60) + ' h ago';
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : d < 31 ? d + ' days ago' : new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' });
}
const hours = (h) => h == null ? '–' : h < 1 ? Math.round(h * 60) + ' min' : h < 48 ? h.toFixed(h < 10 ? 1 : 0) + ' h' : Math.round(h / 24) + ' days';
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

const STATUS = { new: 'New', positive: 'Positive', negative: 'Negative', other: 'Unanswered / other' };
const SOURCE = { meta: 'Meta ad', walkin: 'Walk-in', scouted: 'Scouted', referral: 'Referral', other: 'Other' };

const S = { me: null, staff: [], byId: {}, options: [], leads: [], dup: new Set(), view: null, ready: false,
  f: { q: '', status: 'open', sub: '', source: '', person: '', flag: '', sort: 'new', shown: 150 },
  board: { source: 'meta', camp: '', period: '30', person: '' },
  person: '', calMonth: null, calDay: today(), period: '30', justCalled: null, known: null };
try { Object.assign(S.f, JSON.parse(localStorage.getItem('leads-filters') || '{}'), { shown: 150 }); } catch (e) { /* no storage */ }

const isMgr = () => S.me && (S.me.role === 'admin' || S.me.role === 'coordinator');
const isAdmin = () => S.me && S.me.role === 'admin';
const nameOf = (id) => S.byId[id]?.full_name || 'No one';
const closes = (l) => l.status === 'negative' || !!S.options.find((o) => o.status === l.status && o.label === l.sub_status && o.closes);
const isOpen = (l) => !closes(l);
const isWon = (l) => l.status === 'positive' && closes(l);
function phoneDigits(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '0') d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d;
}
const telHref = (p) => 'tel:+' + phoneDigits(p);
const waHref = (p) => 'https://wa.me/' + phoneDigits(p);

function toast(text, ms = 2200) {
  const t = $('toast'); t.textContent = text; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}
function fail(e) { console.error(e); toast(e?.message || 'Something went wrong. Check the internet and try again.', 4000); }

// ---------------- loading ----------------
async function loadAll() {
  const [staff, options, leads] = await Promise.all([API.staff(), API.options(), API.leads()]);
  S.staff = staff; S.byId = Object.fromEntries(staff.map((s) => [s.id, s])); S.options = options;
  setLeads(leads);
}
function setLeads(leads) {
  const count = {};
  leads.forEach((l) => { if (l.phone10 && l.phone10.length === 10) count[l.phone10] = (count[l.phone10] || 0) + 1; });
  S.dup = new Set(Object.keys(count).filter((k) => count[k] > 1));
  // a toast when a new lead is given to me while the app is open
  if (S.known) {
    const fresh = leads.filter((l) => !S.known.has(l.id) && l.assigned_to === S.me.id && l.created_by !== S.me.id);
    if (fresh.length) toast(fresh.length === 1 ? `New lead for you: ${fresh[0].name}` : `${fresh.length} new leads for you`, 4000);
  }
  S.known = new Set(leads.map((l) => l.id));
  S.leads = leads;
  badge();
}
let reloadTimer;
function reloadSoon() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try {
      setLeads(await API.leads());
      if (['today', 'leads', 'board', 'calendar', 'dash'].includes(S.view)) route();
    } catch (e) { /* next change will try again */ }
  }, 700);
}
function mine() { return S.leads.filter((l) => l.assigned_to === S.me.id); }
function badge() {
  if (!S.me) return;
  const t = today();
  const n = mine().filter((l) => isOpen(l) && ((l.next_followup && l.next_followup <= t) || l.status === 'new')).length;
  $('badge').hidden = !n; $('badge').textContent = n > 99 ? '99+' : n;
}

// ---------------- routing ----------------
const VIEWS = ['loading', 'login', 'today', 'leads', 'board', 'calendar', 'dash', 'team', 'lead', 'add'];
function showView(v) {
  S.view = v;
  VIEWS.forEach((x) => ($('v-' + x).hidden = x !== v));
  const inApp = !['loading', 'login'].includes(v);
  $('nav').hidden = !inApp; $('logout').hidden = !inApp || API.demo; $('refresh').hidden = !inApp;
  $('fab').hidden = !inApp || v === 'add' || v === 'lead' || v === 'team';
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.v === v));
  document.querySelectorAll('#nav .mgr').forEach((a) => (a.hidden = !isMgr()));
}
function route() {
  if (!S.ready) return;
  const h = location.hash.replace('#', '') || 'today';
  const m = /^lead-(\d+)$/.exec(h);
  if (m) return viewLead(Number(m[1]));
  const v = ['today', 'leads', 'board', 'calendar', 'dash', 'team', 'add'].includes(h) ? h : 'today';
  if ((v === 'dash' || v === 'team') && !isMgr()) { location.hash = '#today'; return; }
  const keepScroll = S.view === v;
  const y = window.scrollY;
  showView(v);
  ({ today: viewToday, leads: viewLeads, board: viewBoard, calendar: viewCalendar, dash: viewDash, team: viewTeam, add: viewAdd })[v]();
  if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ---------------- shared pieces ----------------
function personSelect(id, value, allLabel = 'Everyone') {
  const sales = S.staff.filter((s) => s.active);
  return `<select id="${id}"><option value="">${allLabel}</option>${sales.map((s) =>
    `<option value="${esc(s.id)}" ${value === s.id ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select>`;
}
const STATUS_COLOR = { new: '#0e7c74', positive: '#15803d', negative: '#64748b', other: '#ea580c' };
const FU = { call: { label: 'Call', long: 'Next call', color: '#0e7c74' },
  showroom: { label: 'Showroom visit', long: 'Coming to the showroom / selection', color: '#ea580c' },
  site: { label: 'Site visit', long: 'Site visit', color: '#2563eb' } };
function colorOf(l) {
  const o = l.sub_status && S.options.find((x) => x.status === l.status && x.label === l.sub_status);
  return /^#[0-9a-f]{6}$/i.test(o?.color || '') ? o.color : STATUS_COLOR[l.status] || '#64748b';
}
function statusPill(l) {
  const c = colorOf(l);
  return `<span class="pill" style="background:${c}1f;color:${c}"><i class="dot" style="background:${c}"></i>${esc(l.sub_status || STATUS[l.status])}</span>`;
}
const fuTag = (l) => l.next_followup && isOpen(l) && l.followup_type && l.followup_type !== 'call'
  ? `<span class="pill" style="background:${FU[l.followup_type].color}1f;color:${FU[l.followup_type].color}">${esc(FU[l.followup_type].label)}</span>` : '';
function flags(l) {
  return `<span class="flags" title="Visited, Selection, Quotation"><span class="flag ${l.visited ? 'on' : ''}">V</span><span class="flag ${l.selection_done ? 'on' : ''}">S</span><span class="flag ${l.quotation_given ? 'on' : ''}">Q</span></span>`;
}
function card(l, opt = {}) {
  const t = today();
  let when = '';
  if (opt.when === 'age') when = `<span class="when ${l.status === 'new' && Date.now() - new Date(l.assigned_at || l.created_at) > 3600e3 ? 'late' : ''}">${esc(ago(l.assigned_at || l.created_at))}</span>`;
  else if (l.next_followup && isOpen(l)) {
    const cls = l.next_followup < t ? 'late' : l.next_followup === t ? 'today' : '';
    when = `<span class="when ${cls}">${l.next_followup === t ? 'Today' : esc(fmtDay(l.next_followup))}${l.followup_time ? '<br>' + esc(fmtTime(l.followup_time)) : ''}</span>`;
  }
  const bits = [
    esc(SOURCE[l.source] || l.source) + (l.campaign ? ' · ' + esc(l.campaign) : ''),
    l.city ? esc(l.city) : '',
    isMgr() ? '👤 ' + esc(l.assigned_to ? nameOf(l.assigned_to) : 'Not given yet') : '',
  ].filter(Boolean);
  const note = l.next_followup && l.followup_note && isOpen(l) ? `<span>📝 ${esc(l.followup_note)}</span>` : l.requirement ? `<span>${esc(l.requirement)}</span>` : '';
  return `<li class="lead" style="border-left-color:${colorOf(l)}">
    <a class="main" href="#lead-${l.id}" style="color:inherit;text-decoration:none">
      <div class="name">${esc(l.name)} ${statusPill(l)} ${fuTag(l)} ${S.dup.has(l.phone10) ? '<span class="pill dup">Repeat number</span>' : ''}</div>
      <div class="meta">${bits.map((b) => `<span>${b}</span>`).join('')}${flags(l)}</div>
      <div class="meta">${note}</div>
    </a>
    ${when}
    ${l.phone ? `<span class="quick"><a class="qbtn call" href="${esc(telHref(l.phone))}" data-call="${l.id}" aria-label="Call ${esc(l.name)}">✆</a><a class="qbtn wa" href="${esc(waHref(l.phone))}" target="_blank" rel="noopener" data-wa="${l.id}" aria-label="WhatsApp ${esc(l.name)}">✉</a></span>` : ''}
  </li>`;
}
const list = (arr, opt) => arr.length ? `<ul class="list">${arr.map((l) => card(l, opt)).join('')}</ul>` : `<p class="empty">${esc(opt?.empty || 'Nothing here.')}</p>`;
const byFollow = (a, b) => (a.next_followup || '9').localeCompare(b.next_followup || '9') || (a.followup_time || '99').localeCompare(b.followup_time || '99');

// One tap on Call or WhatsApp is written on the lead's history, then the lead opens to record how it went.
document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-call],[data-wa]');
  if (!c) return;
  const id = Number(c.dataset.call || c.dataset.wa);
  const kind = c.dataset.call ? 'call' : 'whatsapp';
  API.log(id, kind, kind === 'call' ? 'Called' : 'WhatsApp message', S.me.id).catch(() => {});
  const l = S.leads.find((x) => x.id === id);
  if (l) l.last_contact_at = new Date().toISOString();
  S.justCalled = id;
  if (location.hash !== '#lead-' + id) setTimeout(() => (location.hash = '#lead-' + id), 400);
  else setTimeout(() => viewLead(id), 400);
});

// ---------------- Today ----------------
function scope() {
  if (!isMgr()) return mine();
  return S.person ? S.leads.filter((l) => l.assigned_to === S.person) : S.leads;
}
function viewToday() {
  const t = today();
  const L = scope().filter(isOpen);
  const overdue = L.filter((l) => l.next_followup && l.next_followup < t).sort(byFollow);
  const due = L.filter((l) => l.next_followup === t).sort(byFollow);
  const visits = due.filter((l) => l.followup_type !== 'call');
  const fresh = L.filter((l) => l.status === 'new' && l.assigned_to).sort((a, b) => (a.assigned_at || a.created_at).localeCompare(b.assigned_at || b.created_at));
  const nodate = L.filter((l) => l.status !== 'new' && !l.next_followup);
  const soon = L.filter((l) => l.next_followup > t && l.next_followup <= addDays(t, 7)).sort(byFollow);
  const waiting = isMgr() ? S.leads.filter((l) => !l.assigned_to && isOpen(l)) : [];
  const hello = new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  $('v-today').innerHTML = `
    <h1>${esc(hello)}, ${esc(S.me.full_name.split(' ')[0])}</h1>
    ${isMgr() ? `<label>Whose calls ${personSelect('t-person', S.person, 'Everyone')}</label>` : ''}
    <div class="stats">
      <a class="stat red" href="#t-overdue" style="color:inherit;text-decoration:none"><b>${overdue.length}</b><span>Overdue follow-ups</span></a>
      <a class="stat orange" href="#t-due" style="color:inherit;text-decoration:none"><b>${due.length}</b><span>Due today${visits.length ? ` (${visits.length} visit${visits.length > 1 ? 's' : ''})` : ''}</span></a>
      <a class="stat" href="#t-new" style="color:inherit;text-decoration:none"><b>${fresh.length}</b><span>New, not called yet</span></a>
      ${isMgr() ? `<a class="stat red" href="#t-wait" style="color:inherit;text-decoration:none"><b>${waiting.length}</b><span>Waiting for a salesperson</span></a>` : `<div class="stat"><b>${nodate.length}</b><span>Need a next date</span></div>`}
    </div>
    ${isMgr() && waiting.length ? `<h2 id="t-wait" class="red">Waiting for a salesperson <span class="count">${waiting.length}</span></h2>
      <div class="row" style="margin-bottom:8px"><button class="primary auto" id="hand-out" type="button">Hand all out in turn</button>
      <span class="muted small">Goes to the people marked “in rotation” on the Team screen, one each in turn.</span></div>
      <ul class="list">${waiting.map((l) => `<li class="lead s-new"><a class="main" href="#lead-${l.id}" style="color:inherit;text-decoration:none"><div class="name">${esc(l.name)} ${S.dup.has(l.phone10) ? '<span class="pill dup">Repeat number</span>' : ''}</div>
        <div class="meta"><span>${esc(SOURCE[l.source])}${l.campaign ? ' · ' + esc(l.campaign) : ''}</span><span>${esc(ago(l.created_at))}</span></div></a>
        <select data-give="${l.id}" style="width:auto;max-width:44%;margin:0"><option value="">Give to…</option>${S.staff.filter((s) => s.active).map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)}</option>`).join('')}</select></li>`).join('')}</ul>` : ''}
    <h2 id="t-overdue" class="red">Overdue <span class="count">${overdue.length}</span></h2>
    ${list(overdue, { empty: 'No overdue follow-ups. Well done.' })}
    ${visits.length ? `<h2 class="orange">Coming to the showroom or site visit today <span class="count">${visits.length}</span></h2>${list(visits)}` : ''}
    <h2 id="t-due" class="orange">${visits.length ? 'Calls due today' : 'Due today'} <span class="count">${due.length - visits.length}</span></h2>
    ${list(due.filter((l) => l.followup_type === 'call'), { empty: 'No calls due today.' })}
    <h2 id="t-new">New leads to call <span class="count">${fresh.length}</span></h2>
    ${list(fresh, { when: 'age', empty: 'Every new lead has been called.' })}
    ${nodate.length ? `<h2>Need a next follow-up date <span class="count">${nodate.length}</span></h2>${list(nodate.slice(0, 50))}` : ''}
    <h2>Next 7 days <span class="count">${soon.length}</span></h2>
    ${list(soon, { empty: 'Nothing planned for the next 7 days.' })}`;
  const p = $('t-person'); if (p) p.onchange = () => { S.person = p.value; viewToday(); };
  const h = $('hand-out'); if (h) h.onclick = async () => {
    h.disabled = true;
    try { const n = await API.assignWaiting(); toast(n ? `${n} lead${n > 1 ? 's' : ''} handed out` : 'Nobody is in the rotation. Turn it on for people on the Team screen.', 3500); setLeads(await API.leads()); viewToday(); }
    catch (e) { fail(e); h.disabled = false; }
  };
  document.querySelectorAll('[data-give]').forEach((sel) => (sel.onchange = async () => {
    if (!sel.value) return;
    try { await API.updateLead(Number(sel.dataset.give), { assigned_to: sel.value }); toast('Given to ' + nameOf(sel.value)); setLeads(await API.leads()); viewToday(); } catch (e) { fail(e); }
  }));
  document.querySelectorAll('#v-today a.stat').forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth' }); }));
}

// ---------------- Leads list ----------------
function filtered() {
  const f = S.f, q = f.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
  let L = isMgr() ? S.leads : mine();
  if (isMgr() && f.person) L = L.filter((l) => (f.person === 'none' ? !l.assigned_to : l.assigned_to === f.person));
  if (f.status === 'open') L = L.filter(isOpen);
  else if (f.status === 'closed') L = L.filter(closes);
  else if (f.status === 'won') L = L.filter(isWon);
  else if (f.status) L = L.filter((l) => l.status === f.status);
  if (f.sub) L = L.filter((l) => l.sub_status === f.sub);
  if (f.source) L = L.filter((l) => l.source === f.source);
  if (f.flag === 'visited') L = L.filter((l) => l.visited);
  if (f.flag === 'selection') L = L.filter((l) => l.selection_done);
  if (f.flag === 'quote') L = L.filter((l) => l.quotation_given);
  if (f.flag === 'novisit') L = L.filter((l) => l.status === 'positive' && !l.visited);
  if (f.flag === 'dup') L = L.filter((l) => S.dup.has(l.phone10));
  if (f.flag === 'stale') { const cut = Date.now() - 3 * 864e5; L = L.filter((l) => isOpen(l) && new Date(l.last_contact_at || l.created_at).getTime() < cut); }
  if (q) L = L.filter((l) => [l.name, l.city, l.requirement, l.campaign, l.notes, l.quote_no, l.email].some((v) => v && v.toLowerCase().includes(q)) || (qd.length >= 3 && (l.phone || '').replace(/\D/g, '').includes(qd)));
  const sorts = { new: (a, b) => b.created_at.localeCompare(a.created_at), old: (a, b) => a.created_at.localeCompare(b.created_at),
    follow: byFollow, updated: (a, b) => b.updated_at.localeCompare(a.updated_at), name: (a, b) => a.name.localeCompare(b.name) };
  return L.slice().sort(sorts[f.sort] || sorts.new);
}
function viewLeads() {
  const f = S.f;
  const subs = S.options.filter((o) => !f.status || o.status === f.status || ['open', 'closed', 'won'].includes(f.status));
  $('v-leads').innerHTML = `
    <h1>Leads</h1>
    <div class="filters">
      <input class="search" id="f-q" type="search" placeholder="Search name, phone, city, need, ad…" value="${esc(f.q)}" enterkeyhint="search">
      <select id="f-status">${[['open', 'Open leads'], ['', 'All leads'], ['new', 'New (not called)'], ['positive', 'Positive'], ['negative', 'Negative'], ['other', 'Unanswered / other'], ['won', 'Orders won'], ['closed', 'Closed (won, lost, negative)']]
        .map(([v, t]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select id="f-sub"><option value="">Any sub-status</option>${subs.map((o) => `<option ${f.sub === o.label ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
      <select id="f-source"><option value="">Any source</option>${Object.entries(SOURCE).map(([v, t]) => `<option value="${v}" ${f.source === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select id="f-flag">${[['', 'Any progress'], ['visited', 'Visited showroom'], ['novisit', 'Positive, not visited yet'], ['selection', 'Selection done'], ['quote', 'Quotation given'], ['stale', 'No contact in 3+ days'], ['dup', 'Repeat numbers']]
        .map(([v, t]) => `<option value="${v}" ${f.flag === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${isMgr() ? `<select id="f-person"><option value="">Everyone</option><option value="none" ${f.person === 'none' ? 'selected' : ''}>Not given yet</option>${S.staff.map((s) => `<option value="${esc(s.id)}" ${f.person === s.id ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select>` : ''}
      <select id="f-sort">${[['new', 'Newest first'], ['old', 'Oldest first'], ['follow', 'Next follow-up'], ['updated', 'Recently updated'], ['name', 'Name A–Z']]
        .map(([v, t]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <div id="f-out"></div>`;
  const out = () => {
    const L = filtered();
    $('f-out').innerHTML = `<p class="muted small">${L.length} lead${L.length === 1 ? '' : 's'}</p>${list(L.slice(0, f.shown), { empty: 'No leads match.' })}
      ${L.length > f.shown ? '<button class="secondary wide" id="f-more" type="button" style="margin-top:10px">Show more</button>' : ''}`;
    const more = $('f-more'); if (more) more.onclick = () => { f.shown += 150; out(); };
    try { localStorage.setItem('leads-filters', JSON.stringify({ ...f, shown: undefined })); } catch (e) { /* no storage */ }
  };
  $('f-q').oninput = () => { f.q = $('f-q').value; f.shown = 150; out(); };
  ['status', 'sub', 'source', 'flag', 'person', 'sort'].forEach((k) => {
    const el = $('f-' + k); if (!el) return;
    el.onchange = () => { f[k] = el.value; f.shown = 150; if (k === 'status') { f.sub = ''; viewLeads(); } else out(); };
  });
  out();
}

// ---------------- Calendar ----------------
function viewCalendar() {
  const t = today();
  if (!S.calMonth) S.calMonth = t.slice(0, 7);
  const [y, m] = S.calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(y, m - 1, 1 - ((first.getDay() + 6) % 7));       // weeks start on Monday
  const L = scope().filter((l) => isOpen(l) && l.next_followup);
  const per = {}, perV = {};
  L.forEach((l) => { const m = l.followup_type === 'call' ? per : perV; m[l.next_followup] = (m[l.next_followup] || 0) + 1; });
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const k = ymd(d), n = per[k] || 0, v = perV[k] || 0;
    if (i >= 35 && d.getMonth() !== m - 1) break;
    cells.push(`<button type="button" data-day="${k}" class="${d.getMonth() !== m - 1 ? 'out' : ''} ${k === t ? 'today' : ''} ${k === S.calDay ? 'sel' : ''}">
      <span>${d.getDate()}</span><span class="cnts">${n ? `<i class="${k < t ? 'late' : ''}" title="Calls">${n}</i>` : ''}${v ? `<i class="v" title="Visits">${v}</i>` : ''}</span></button>`);
  }
  const dayLeads = L.filter((l) => l.next_followup === S.calDay).sort(byFollow);
  const title = first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  $('v-calendar').innerHTML = `
    <div class="cal-head"><button class="secondary" id="c-prev" type="button" aria-label="Previous month">‹</button>
      <h1 style="margin:0">${esc(title)}</h1><button class="secondary" id="c-next" type="button" aria-label="Next month">›</button></div>
    ${isMgr() ? `<label style="margin-top:10px">Whose follow-ups ${personSelect('c-person', S.person)}</label>` : ''}
    <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('')}${cells.join('')}</div>
    <p class="row" style="margin-top:8px"><span class="muted small auto"><i class="key" style="background:var(--soft);color:var(--teal)">2</i> calls · <i class="key" style="background:#fff1e7;color:#ea580c">1</i> showroom or site visits</span><button class="link auto" id="c-today" type="button" style="margin-left:auto">Go to today</button></p>
    ${dayLeads.some((l) => l.followup_type !== 'call') ? `<h2 class="orange">${S.calDay === t ? 'Today' : esc(fmtDay(S.calDay))}: visits <span class="count">${dayLeads.filter((l) => l.followup_type !== 'call').length}</span></h2>${list(dayLeads.filter((l) => l.followup_type !== 'call'))}` : ''}
    <h2>${S.calDay === t ? 'Today' : esc(fmtDay(S.calDay))}: calls <span class="count">${dayLeads.filter((l) => l.followup_type === 'call').length}</span></h2>
    ${list(dayLeads.filter((l) => l.followup_type === 'call'), { empty: 'No calls on this day.' })}`;
  const move = (n) => { const d = new Date(y, m - 1 + n, 1); S.calMonth = ymd(d).slice(0, 7); viewCalendar(); };
  $('c-prev').onclick = () => move(-1); $('c-next').onclick = () => move(1);
  $('c-today').onclick = () => { S.calMonth = t.slice(0, 7); S.calDay = t; viewCalendar(); };
  document.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => { S.calDay = b.dataset.day; viewCalendar(); }));
  const p = $('c-person'); if (p) p.onchange = () => { S.person = p.value; viewCalendar(); };
}

// ---------------- Board: Meta (or any source) leads by result ----------------
function viewBoard() {
  const b = S.board;
  let L = isMgr() ? S.leads : mine();
  if (b.source) L = L.filter((l) => l.source === b.source);
  const camps = [...new Set(L.map((l) => l.campaign).filter(Boolean))].sort();
  if (b.camp) L = L.filter((l) => (l.campaign || '') === b.camp);
  if (isMgr() && b.person) L = L.filter((l) => l.assigned_to === b.person);
  if (b.period !== 'all') { const from = addDays(today(), -Number(b.period)); L = L.filter((l) => ymd(new Date(l.created_at)) >= from); }
  const cols = [['new', 'New, not called'], ['positive', 'Positive'], ['other', 'Unanswered / other'], ['negative', 'Negative']];
  const total = L.length || 1;
  const order = (st) => (x, y) => {
    const ix = (l) => { const i = S.options.findIndex((o) => o.status === st && o.label === l.sub_status); return i < 0 ? 999 : S.options[i].sort; };
    return ix(x) - ix(y) || y.created_at.localeCompare(x.created_at);
  };
  const mini = (l) => `<a class="bcard" href="#lead-${l.id}" style="border-left-color:${colorOf(l)}">
    <b>${esc(l.name)}</b>${l.sub_status ? `<span class="pill" style="background:${colorOf(l)}1f;color:${colorOf(l)}"><i class="dot" style="background:${colorOf(l)}"></i>${esc(l.sub_status)}</span>` : ''}
    <span class="muted small">${esc(l.campaign || SOURCE[l.source])}${isMgr() ? ' · ' + esc(l.assigned_to ? nameOf(l.assigned_to) : 'Not given') : ''}</span>
    ${l.next_followup && isOpen(l) ? `<span class="small ${l.next_followup < today() ? 'error' : 'muted'}">${esc(FU[l.followup_type || 'call'].label)}: ${esc(fmtDay(l.next_followup))}</span>` : ''}</a>`;
  const subCounts = (st, arr) => S.options.filter((o) => o.status === st).map((o) => [o, arr.filter((l) => l.sub_status === o.label).length]).filter(([, n]) => n);
  $('v-board').innerHTML = `
    <h1>Board</h1>
    <div class="filters">
      <select id="b-source"><option value="">All sources</option>${Object.entries(SOURCE).map(([v, t]) => `<option value="${v}" ${b.source === v ? 'selected' : ''}>${t} leads</option>`).join('')}</select>
      <select id="b-camp"><option value="">Every ad / campaign</option>${camps.map((c) => `<option ${b.camp === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select id="b-period">${[['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']].map(([v, t]) => `<option value="${v}" ${b.period === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${isMgr() ? personSelect('b-person', b.person) : ''}
    </div>
    <div class="stack-bar" role="img" aria-label="Share of leads by result">${cols.map(([st]) => { const n = L.filter((l) => l.status === st).length; return n ? `<span style="width:${(100 * n) / total}%;background:${STATUS_COLOR[st]}"></span>` : ''; }).join('')}</div>
    <p class="muted small">${L.length} lead${L.length === 1 ? '' : 's'} · ${cols.map(([st, lab]) => `${esc(lab.replace(', not called', ''))} ${pct(L.filter((l) => l.status === st).length, L.length)}`).join(' · ')}</p>
    <div class="board">${cols.map(([st, lab]) => {
      const arr = L.filter((l) => l.status === st).sort(order(st));
      const sc = subCounts(st, arr);
      return `<section class="bcol"><h3 style="border-top-color:${STATUS_COLOR[st]}">${esc(lab)} <span class="count">${arr.length}</span></h3>
        ${sc.length ? `<div class="subsum">${sc.map(([o, n]) => `<span><i class="dot" style="background:${o.color}"></i>${esc(o.label.split(':')[0])} ${n}</span>`).join('')}</div>` : ''}
        <div class="bcards">${arr.slice(0, 200).map(mini).join('') || '<p class="muted small center">None</p>'}</div></section>`;
    }).join('')}</div>`;
  [['b-source', 'source'], ['b-camp', 'camp'], ['b-period', 'period'], ['b-person', 'person']].forEach(([id, k]) => {
    const el = $(id); if (el) el.onchange = () => { b[k] = el.value; if (k === 'source') b.camp = ''; viewBoard(); };
  });
}

// ---------------- Dashboard ----------------
function bars(rows, cls = '') {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return `<div class="bars">${rows.map(([lab, n, extra]) => `<div class="bar-row"><span>${esc(lab)}</span><span class="track"><span class="fill ${cls}" style="display:block;width:${(100 * n) / max}%"></span></span><b>${n}${extra ? ' <span class="muted small">' + esc(extra) + '</span>' : ''}</b></div>`).join('') || '<p class="muted small">No data yet.</p>'}</div>`;
}
function viewDash() {
  const t = today();
  const periods = { 0: 'Today', 7: 'Last 7 days', 30: 'Last 30 days', month: 'This month', 90: 'Last 90 days', all: 'All time' };
  let from = '0000';
  if (S.period === 'month') from = t.slice(0, 7) + '-01';
  else if (S.period !== 'all') from = addDays(t, -Number(S.period));
  const inP = (l) => ymd(new Date(l.created_at)) >= from;
  const P = S.leads.filter(inP);
  const respH = (l) => l.first_contact_at ? Math.max(0, (new Date(l.first_contact_at) - new Date(l.assigned_at || l.created_at)) / 3600e3) : null;
  const k = (arr) => ({
    n: arr.length, called: arr.filter((l) => l.status !== 'new').length, pos: arr.filter((l) => l.status === 'positive').length,
    visited: arr.filter((l) => l.visited).length, sel: arr.filter((l) => l.selection_done).length, quote: arr.filter((l) => l.quotation_given).length,
    won: arr.filter(isWon).length, resp: median(arr.map(respH).filter((h) => h != null)),
    value: arr.filter((l) => l.quotation_given).reduce((s, l) => s + (Number(l.quote_amount) || 0), 0),
  });
  const K = k(P);
  const open = S.leads.filter(isOpen);
  const stale = open.filter((l) => l.status !== 'new' && Date.now() - new Date(l.last_contact_at || l.created_at) > 3 * 864e5)
    .sort((a, b) => (a.last_contact_at || a.created_at).localeCompare(b.last_contact_at || b.created_at));
  const now = {
    notCalled: open.filter((l) => l.status === 'new' && l.assigned_to).length,
    overdue: open.filter((l) => l.next_followup && l.next_followup < t).length,
    waiting: open.filter((l) => !l.assigned_to).length,
  };
  const people = S.staff.filter((s) => S.leads.some((l) => l.assigned_to === s.id) || (s.active && s.role === 'sales'));
  const rows = people.map((s) => {
    const mineP = P.filter((l) => l.assigned_to === s.id), mineOpen = open.filter((l) => l.assigned_to === s.id), x = k(mineP);
    return { s, x, notCalled: mineOpen.filter((l) => l.status === 'new').length, overdue: mineOpen.filter((l) => l.next_followup && l.next_followup < t).length };
  }).sort((a, b) => b.x.n - a.x.n);
  const group = (arr, key) => { const g = {}; arr.forEach((l) => { const v = key(l); if (v) (g[v] = g[v] || []).push(l); }); return g; };
  const bySource = group(P, (l) => SOURCE[l.source] || l.source);
  const byCamp = group(P.filter((l) => l.source === 'meta'), (l) => l.campaign || '(no ad name)');
  const lost = group(P.filter((l) => l.status === 'negative' || (l.status === 'other' && closes(l)) || (l.status === 'positive' && closes(l) && !isWon(l))), (l) => l.sub_status || 'No reason given');
  const posStage = group(P.filter((l) => l.status === 'positive'), (l) => l.sub_status || 'No sub-status');
  const unans = group(P.filter((l) => l.status === 'other'), (l) => l.sub_status || 'No sub-status');
  const entries = (g) => Object.entries(g).map(([a, arr]) => [a, arr.length]).sort((a, b) => b[1] - a[1]);
  $('v-dash').innerHTML = `
    <h1>Dashboard</h1>
    <div class="row"><label>Leads that came in <select id="d-period">${Object.entries(periods).map(([v, l]) => `<option value="${v}" ${String(S.period) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="stats">
      <div class="stat"><b>${K.n}</b><span>Leads in</span></div>
      <div class="stat"><b>${pct(K.called, K.n)}</b><span>Called (${K.called})</span></div>
      <div class="stat green"><b>${K.pos}</b><span>Positive (${pct(K.pos, K.n)})</span></div>
      <div class="stat"><b>${K.visited}</b><span>Visited showroom</span></div>
      <div class="stat"><b>${K.quote}</b><span>Quotations ${K.value ? '· ' + esc(money(K.value)) : ''}</span></div>
      <div class="stat green"><b>${K.won}</b><span>Orders won · ${pct(K.won, K.n)} conversion</span></div>
      <div class="stat orange"><b>${esc(hours(K.resp))}</b><span>Typical time to first call</span></div>
    </div>
    <h2>Right now</h2>
    <div class="stats">
      <a class="stat red" href="#today" style="color:inherit;text-decoration:none"><b>${now.overdue}</b><span>Overdue follow-ups</span></a>
      <a class="stat orange" href="#today" style="color:inherit;text-decoration:none"><b>${now.notCalled}</b><span>Given but not called</span></a>
      <a class="stat red" href="#today" style="color:inherit;text-decoration:none"><b>${now.waiting}</b><span>Waiting for a salesperson</span></a>
      <button class="stat" id="d-stale" type="button"><b>${stale.length}</b><span>Open, no contact in 3+ days</span></button>
    </div>
    <h2>Each salesperson</h2>
    <div class="box scroll" style="margin-top:0"><table>
      <thead><tr><th>Name</th><th>Leads</th><th>Not called</th><th>Overdue</th><th>Positive</th><th>Visited</th><th>Quote</th><th>Won</th><th>Conv.</th><th>First call</th></tr></thead>
      <tbody>${rows.map(({ s, x, notCalled, overdue }) => `<tr><td><button class="link" data-person="${esc(s.id)}" type="button">${esc(s.full_name)}</button></td><td>${x.n}</td>
        <td class="${notCalled ? 'bad' : ''}">${notCalled}</td><td class="${overdue ? 'bad' : ''}">${overdue}</td><td>${x.pos}</td><td>${x.visited}</td><td>${x.quote}</td><td>${x.won}</td><td>${pct(x.won, x.n)}</td><td>${esc(hours(x.resp))}</td></tr>`).join('')}</tbody>
    </table><p class="muted small" style="margin:8px 0 0">Leads, positive, visited, quote and won count leads that came in during the period. Not called and overdue are as of now.</p></div>
    <div class="dash-grid">
      <div class="box"><h3>From enquiry to order</h3><div class="funnel">${bars([['Leads in', K.n], ['Called', K.called], ['Positive', K.pos], ['Visited', K.visited], ['Selection', K.sel], ['Quotation', K.quote], ['Won', K.won]])}</div></div>
      <div class="box"><h3>Where leads came from</h3>${bars(Object.entries(bySource).map(([s, arr]) => [s, arr.length, `${arr.filter(isWon).length} won`]).sort((a, b) => b[1] - a[1]))}</div>
      <div class="box"><h3>Positive leads by stage</h3>${bars(entries(posStage), 'green')}</div>
      <div class="box"><h3>Why leads were lost</h3>${bars(entries(lost), 'red')}</div>
      <div class="box"><h3>Unanswered / other</h3>${bars(entries(unans), 'orange')}</div>
    </div>
    <h2>Which Meta ads bring buyers</h2>
    <div class="box scroll" style="margin-top:0"><table><thead><tr><th>Ad / campaign</th><th>Leads</th><th>Positive</th><th>Visited</th><th>Quote</th><th>Won</th><th>Negative</th></tr></thead>
      <tbody>${Object.entries(byCamp).sort((a, b) => b[1].length - a[1].length).map(([c, arr]) => { const x = k(arr); return `<tr><td>${esc(c)}</td><td>${x.n}</td><td>${x.pos} <span class="muted small">${pct(x.pos, x.n)}</span></td><td>${x.visited}</td><td>${x.quote}</td><td>${x.won}</td><td>${arr.filter((l) => l.status === 'negative').length}</td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">No Meta leads in this period.</td></tr>'}</tbody></table></div>
    <h2 id="d-stale-h">Open leads with no contact in 3+ days <span class="count">${stale.length}</span></h2>
    ${list(stale.slice(0, 40), { empty: 'Every open lead has been contacted in the last 3 days.' })}`;
  $('d-period').onchange = () => { S.period = $('d-period').value; viewDash(); };
  $('d-stale').onclick = () => $('d-stale-h').scrollIntoView({ behavior: 'smooth' });
  document.querySelectorAll('[data-person]').forEach((b) => (b.onclick = () => { S.f = { ...S.f, person: b.dataset.person, status: 'open', sub: '', flag: '', q: '' }; location.hash = '#leads'; }));
}

// ---------------- One lead ----------------
async function viewLead(id) {
  showView('lead');
  window.scrollTo(0, 0);
  const box = $('v-lead');
  if (!S.leads.some((l) => l.id === id)) box.innerHTML = '<p class="muted center">Opening…</p>';
  let l, acts;
  try { [l, acts] = await Promise.all([API.lead(id), API.activity(id)]); } catch (e) { box.innerHTML = '<p class="error">Could not open this lead. Check the internet and try again.</p>'; return; }
  if (S.view !== 'lead') return;
  if (!l) { box.innerHTML = '<p class="empty">This lead is not yours, or it was removed.</p>'; return; }
  const i = S.leads.findIndex((x) => x.id === id); if (i >= 0) S.leads[i] = l;
  const called = S.justCalled === id; S.justCalled = null;
  const t = today();
  const opts = (st) => S.options.filter((o) => o.status === st);
  const same = S.dup.has(l.phone10) ? S.leads.filter((x) => x.phone10 === l.phone10 && x.id !== l.id) : [];
  box.innerHTML = `
    <p style="margin:0 0 8px"><button class="link" id="l-back" type="button">‹ Back</button></p>
    <div class="lead-head">
      <h1>${esc(l.name)}</h1>
      <div class="phone">${esc(l.phone || 'No phone number')}</div>
      <div class="muted small">${esc(SOURCE[l.source])}${l.campaign ? ' · ' + esc(l.campaign) : ''} · came in ${esc(ago(l.created_at))}${l.city ? ' · ' + esc(l.city) : ''}</div>
      ${same.length ? `<p class="nudge" style="margin:8px 0 0">Same number as ${same.map((x) => `<a href="#lead-${x.id}">${esc(x.name)}</a> (${esc(x.assigned_to ? nameOf(x.assigned_to) : 'not given')})`).join(', ')}</p>` : ''}
      ${l.phone ? `<div class="actions"><a class="call" href="${esc(telHref(l.phone))}" data-call="${l.id}">✆ Call</a><a class="wa" href="${esc(waHref(l.phone))}" target="_blank" rel="noopener" data-wa="${l.id}">✉ WhatsApp</a></div>` : ''}
    </div>

    <div class="box" id="l-status">
      <h3>How did it go?</h3>
      ${isOpen(l) ? `<button class="primary wide" id="l-done" type="button" style="margin-bottom:12px">${l.status === 'new' ? 'Record the first call' : 'Follow-up done: record it and set the next date'}</button>` : ''}
      <div class="seg">${['positive', 'negative', 'other'].map((st) => `<button type="button" data-st="${st}" class="${st} ${l.status === st ? 'on' : ''}">${STATUS[st]}</button>`).join('')}</div>
      ${l.status !== 'new' ? `<div class="chips">${opts(l.status).map((o) => `<button type="button" class="chip ${l.sub_status === o.label ? 'on' : ''}" data-sub="${esc(o.label)}">${esc(o.label)}</button>`).join('')}</div>` : ''}
    </div>

    <div class="box">
      <h3>Next follow-up ${l.next_followup && l.next_followup < t && isOpen(l) ? '<span class="pill dup">Overdue</span>' : ''}</h3>
      <div class="seg" style="margin-bottom:10px">${Object.entries(FU).map(([k, f]) => `<button type="button" data-fut="${k}" class="${(l.followup_type || 'call') === k ? 'on' : ''}" style="${(l.followup_type || 'call') === k ? `background:${f.color};border-color:${f.color};color:#fff` : ''}">${esc(f.label)}</button>`).join('')}</div>
      <div class="chips" style="margin:0 0 10px">${[['Tomorrow', 1], ['In 2 days', 2], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14]].map(([lab, n]) => `<button type="button" class="chip" data-in="${n}">${lab}</button>`).join('')}</div>
      <div class="row"><label>Date <input type="date" id="l-fu" value="${esc(l.next_followup || '')}"></label><label>Time (optional) <input type="time" id="l-fut" value="${esc((l.followup_time || '').slice(0, 5))}"></label></div>
      <label>What to do <input id="l-fun" value="${esc(l.followup_note || '')}" placeholder="e.g. Send catalogue, confirm Sunday visit"></label>
      ${l.next_followup ? '<button class="link" id="l-fu-clear" type="button">Clear the follow-up</button>' : ''}
    </div>

    <div class="box">
      <h3>Progress</h3>
      <div class="checks">
        <label class="check"><input type="checkbox" id="l-visited" ${l.visited ? 'checked' : ''}> Visited the showroom ${l.visited_on ? `<small>${esc(fmtDay(l.visited_on))}</small>` : ''}</label>
        <label class="check"><input type="checkbox" id="l-sel" ${l.selection_done ? 'checked' : ''}> Selection done</label>
        <label class="check"><input type="checkbox" id="l-quote" ${l.quotation_given ? 'checked' : ''}> Quotation given</label>
      </div>
      <div class="row" id="l-quote-row" ${l.quotation_given ? '' : 'hidden'}><label>Quotation no. <input id="l-qno" value="${esc(l.quote_no || '')}"></label><label>Amount (₹) <input id="l-qamt" type="number" inputmode="numeric" min="0" value="${esc(l.quote_amount ?? '')}"></label></div>
    </div>

    <div class="box">
      <h3>Details</h3>
      ${isMgr() ? `<label>Salesperson <select id="l-owner"><option value="">Not given yet</option>${S.staff.filter((s) => s.active || s.id === l.assigned_to).map((s) => `<option value="${esc(s.id)}" ${l.assigned_to === s.id ? 'selected' : ''}>${esc(s.full_name)}</option>`).join('')}</select></label>`
        : `<p class="muted small" style="margin-top:0">Your lead${l.assigned_at ? ' since ' + esc(ago(l.assigned_at)) : ''}.</p>`}
      <div class="row"><label>Name <input id="l-name" value="${esc(l.name)}"></label><label>Phone <input id="l-phone" type="tel" value="${esc(l.phone || '')}"></label></div>
      <div class="row"><label>City / area <input id="l-city" value="${esc(l.city || '')}"></label><label>Source <select id="l-source">${Object.entries(SOURCE).map(([v, tx]) => `<option value="${v}" ${l.source === v ? 'selected' : ''}>${tx}</option>`).join('')}</select></label></div>
      <label>Looking for <input id="l-req" value="${esc(l.requirement || '')}" placeholder="e.g. bathroom tiles, 3BHK flat"></label>
      <label>Ad / campaign or where found <input id="l-camp" value="${esc(l.campaign || '')}"></label>
      <label>Notes <textarea id="l-notes" placeholder="Budget, family, site details…">${esc(l.notes || '')}</textarea></label>
    </div>

    <div class="box">
      <h3>History</h3>
      <div class="row"><label style="margin:0">Add a note <input id="l-note" placeholder="What was said"></label><button class="primary auto" id="l-note-add" type="button">Add</button></div>
      <ul class="timeline">${acts.map((a) => `<li class="k-${esc(a.kind)}"><div class="x">${esc(a.text)}</div><div class="t">${esc(ago(a.at))}${a.by ? ' · ' + esc(nameOf(a.by)) : ''} · ${esc(new Date(a.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</div></li>`).join('')}</ul>
    </div>
    ${isMgr() ? '<p class="center"><button class="link danger" id="l-del" type="button">Delete this lead</button></p>' : ''}`;

  const save = async (patch, msg = 'Saved') => {
    try {
      const nl = await API.updateLead(id, patch);
      const j = S.leads.findIndex((x) => x.id === id);
      if (j >= 0) S.leads[j] = nl; else S.leads.unshift(nl);
      setLeads(S.leads);
      toast(msg);
      return nl;
    } catch (e) { fail(e); viewLead(id); return null; }
  };
  const reopen = async (patch, msg) => { if (await save(patch, msg)) { const y = window.scrollY; await viewLead(id); window.scrollTo(0, y); } };
  $('l-back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#today'));
  box.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => {
    const st = b.dataset.st;
    if (st === l.status) return;
    followupSheet(l, () => viewLead(id), false, st);
  }));
  box.querySelectorAll('[data-sub]').forEach((b) => (b.onclick = () => {
    const sub = b.dataset.sub;
    const patch = { sub_status: l.sub_status === sub ? null : sub };
    const o = S.options.find((x) => x.status === l.status && x.label === sub);
    if (o?.closes && patch.sub_status) patch.next_followup = null;           // a finished lead needs no follow-up
    reopen(patch, o?.closes && patch.sub_status ? 'Saved. This lead is now closed.' : 'Saved');
  }));
  box.querySelectorAll('[data-fut]').forEach((b) => (b.onclick = () => reopen({ followup_type: b.dataset.fut }, FU[b.dataset.fut].long)));
  const done = $('l-done'); if (done) done.onclick = () => followupSheet(l, () => viewLead(id));
  if (called && isOpen(l)) followupSheet(l, () => viewLead(id), true);
  box.querySelectorAll('[data-in]').forEach((b) => (b.onclick = () => reopen({ next_followup: addDays(t, Number(b.dataset.in)) }, 'Follow-up set')));
  $('l-fu').onchange = () => reopen({ next_followup: $('l-fu').value || null }, 'Follow-up set');
  $('l-fut').onchange = () => save({ followup_time: $('l-fut').value || null });
  $('l-fun').onchange = () => save({ followup_note: $('l-fun').value.trim() || null });
  const clr = $('l-fu-clear'); if (clr) clr.onclick = () => reopen({ next_followup: null, followup_time: null, followup_note: null }, 'Follow-up cleared');
  $('l-visited').onchange = () => reopen({ visited: $('l-visited').checked });
  $('l-sel').onchange = () => reopen({ selection_done: $('l-sel').checked });
  $('l-quote').onchange = () => reopen({ quotation_given: $('l-quote').checked });
  $('l-qno').onchange = () => save({ quote_no: $('l-qno').value.trim() || null });
  $('l-qamt').onchange = () => save({ quote_amount: $('l-qamt').value === '' ? null : Number($('l-qamt').value) });
  const text = { 'l-phone': 'phone', 'l-city': 'city', 'l-req': 'requirement', 'l-camp': 'campaign', 'l-notes': 'notes' };
  Object.entries(text).forEach(([el, col]) => ($(el).onchange = () => save({ [col]: $(el).value.trim() || null })));
  $('l-name').onchange = () => { const v = $('l-name').value.trim(); if (v) save({ name: v }); };
  $('l-source').onchange = () => save({ source: $('l-source').value });
  const ow = $('l-owner'); if (ow) ow.onchange = () => reopen({ assigned_to: ow.value || null }, ow.value ? 'Given to ' + nameOf(ow.value) : 'Taken back');
  const addNote = async () => {
    const v = $('l-note').value.trim(); if (!v) return;
    try { await API.log(id, 'note', v, S.me.id); toast('Note added'); const y = window.scrollY; await viewLead(id); window.scrollTo(0, y); } catch (e) { fail(e); }
  };
  $('l-note-add').onclick = addNote;
  $('l-note').onkeydown = (e) => { if (e.key === 'Enter') addNote(); };
  const del = $('l-del'); if (del) del.onclick = () => confirmSheet(`Delete ${l.name}? This removes the lead and its history.`, 'Delete', async () => {
    try { await API.deleteLead(id); S.leads = S.leads.filter((x) => x.id !== id); setLeads(S.leads); toast('Deleted'); location.hash = '#leads'; } catch (e) { fail(e); }
  });
}

// After a call or a follow-up: what happened, and the next date. The next date is required unless the
// result closes the lead (order won, negative...), so no open lead is left without a follow-up.
function followupSheet(l, onDone, afterCall = false, preset = null) {
  const t = today();
  const st = { status: preset || (l.status === 'new' ? '' : l.status), sub: preset && preset !== l.status ? '' : l.status === 'new' ? '' : (l.sub_status || ''),
    type: l.followup_type || 'call', date: '', time: '', next: '' };
  const sh = sheet('<div id="fs"></div>');
  const closing = () => st.status === 'negative' || !!S.options.find((o) => o.status === st.status && o.label === st.sub && o.closes);
  const draw = () => {
    const subs = S.options.filter((o) => o.status === st.status);
    const ok = st.status && (closing() || st.date);
    sh.querySelector('#fs').innerHTML = `
      <h2 style="margin-top:0">${afterCall ? 'How did the call go?' : 'Follow-up done'} <span class="muted small" style="font-weight:400">${esc(l.name)}</span></h2>
      <div class="seg">${['positive', 'negative', 'other'].map((x) => `<button type="button" data-fs-st="${x}" class="${x} ${st.status === x ? 'on' : ''}">${STATUS[x]}</button>`).join('')}</div>
      ${st.status ? `<div class="chips">${subs.map((o) => `<button type="button" class="chip" data-fs-sub="${esc(o.label)}" style="${st.sub === o.label ? `background:${o.color};border-color:${o.color};color:#fff;font-weight:600` : `border-color:${o.color}55`}"><i class="dot" style="background:${st.sub === o.label ? '#fff' : o.color}"></i>${esc(o.label)}</button>`).join('')}</div>` : ''}
      <label style="margin-top:12px">What happened (optional) <input id="fs-what" placeholder="e.g. Wants 600x1200 matt, budget 2 lakh" value="${esc(st.what || '')}"></label>
      ${st.status && closing() ? '<p class="nudge">This closes the lead, so no next date is needed.</p>' : `
      <h3 style="margin:14px 0 8px">Next follow-up <span class="muted small" style="font-weight:400">(required)</span></h3>
      <div class="seg" style="margin-bottom:8px">${Object.entries(FU).map(([k, f]) => `<button type="button" data-fs-type="${k}" style="${st.type === k ? `background:${f.color};border-color:${f.color};color:#fff` : ''}">${esc(f.label)}</button>`).join('')}</div>
      <div class="chips" style="margin:0 0 8px">${[['Tomorrow', 1], ['In 2 days', 2], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14]].map(([lab, n]) => `<button type="button" class="chip ${st.date === addDays(t, n) ? 'on' : ''}" data-fs-in="${n}">${lab}</button>`).join('')}</div>
      <div class="row"><label>Date <input type="date" id="fs-date" min="${t}" value="${esc(st.date)}"></label><label>Time (optional) <input type="time" id="fs-time" value="${esc(st.time)}"></label></div>
      <label>What to do next <input id="fs-next" value="${esc(st.next)}" placeholder="${st.type === 'call' ? 'e.g. Send catalogue, then call' : 'e.g. Coming with family for selection'}"></label>`}
      <div class="row" style="margin-top:8px"><button class="secondary" type="button" data-fs-cancel>Later</button>
        <button class="primary" type="button" data-fs-save ${ok ? '' : 'disabled'}>${!st.status ? 'Pick how it went' : ok ? 'Save' : 'Pick the next date'}</button></div>`;
    const q = (sel) => sh.querySelectorAll(sel);
    const keep = () => { st.what = sh.querySelector('#fs-what').value; const n = sh.querySelector('#fs-next'); if (n) st.next = n.value; const tm = sh.querySelector('#fs-time'); if (tm) st.time = tm.value; };
    q('[data-fs-st]').forEach((b) => (b.onclick = () => { keep(); if (st.status !== b.dataset.fsSt) { st.status = b.dataset.fsSt; st.sub = ''; } draw(); }));
    q('[data-fs-sub]').forEach((b) => (b.onclick = () => {
      keep(); st.sub = st.sub === b.dataset.fsSub ? '' : b.dataset.fsSub;
      if (st.sub === 'Visit planned' && st.type === 'call') st.type = 'showroom';
      if (!st.date && st.status === 'other') st.date = addDays(t, 1);
      draw();
    }));
    q('[data-fs-type]').forEach((b) => (b.onclick = () => { keep(); st.type = b.dataset.fsType; draw(); }));
    q('[data-fs-in]').forEach((b) => (b.onclick = () => { keep(); st.date = addDays(t, Number(b.dataset.fsIn)); draw(); }));
    const d = sh.querySelector('#fs-date'); if (d) d.onchange = () => { keep(); st.date = d.value; draw(); };
    sh.querySelector('[data-fs-cancel]').onclick = () => sh.remove();
    sh.querySelector('[data-fs-save]').onclick = async (e) => {
      keep();
      if (!st.status || (!closing() && !st.date)) return;
      e.target.disabled = true;
      const patch = { status: st.status, sub_status: st.sub || null };
      if (closing()) Object.assign(patch, { next_followup: null, followup_time: null, followup_note: null });
      else Object.assign(patch, { next_followup: st.date, followup_time: st.time || null, followup_type: st.type, followup_note: st.next.trim() || null });
      try {
        if (st.what && st.what.trim()) await API.log(l.id, 'note', st.what.trim(), S.me.id);
        const nl = await API.updateLead(l.id, patch);
        const j = S.leads.findIndex((x) => x.id === l.id); if (j >= 0) S.leads[j] = nl;
        setLeads(S.leads);
        sh.remove();
        toast(closing() ? 'Saved. Lead closed.' : `Saved. Next: ${FU[st.type].label.toLowerCase()} on ${fmtDay(st.date)}`, 3000);
        onDone && onDone();
      } catch (err) { fail(err); e.target.disabled = false; }
    };
  };
  draw();
}

function sheet(html) {
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  back.addEventListener('click', (e) => { if (e.target === back) back.remove(); });
  document.body.appendChild(back);
  return back;
}
function confirmSheet(text, yes, fn) {
  const s = sheet(`<p>${esc(text)}</p><div class="row"><button class="secondary" type="button" data-no>Cancel</button><button class="primary" type="button" data-yes>${esc(yes)}</button></div>`);
  s.querySelector('[data-no]').onclick = () => s.remove();
  s.querySelector('[data-yes]').onclick = () => { s.remove(); fn(); };
}

// ---------------- Add a lead ----------------
function viewAdd() {
  $('v-add').innerHTML = `
    <h1>Add a lead</h1>
    <form id="a-form" class="box" style="margin-top:0">
      <div class="row"><label>Name <input name="name" required autocomplete="off"></label><label>Phone <input name="phone" id="a-phone" type="tel" inputmode="tel" autocomplete="off"></label></div>
      <p id="a-dup" class="nudge" hidden></p>
      <div class="row"><label>Source <select name="source" id="a-source">${Object.entries(SOURCE).map(([v, tx]) => `<option value="${v}" ${v === (isMgr() ? 'meta' : 'walkin') ? 'selected' : ''}>${tx}</option>`).join('')}</select></label>
        <label><span id="a-camp-l">Ad / campaign</span> <input name="campaign" autocomplete="off"></label></div>
      <div class="row"><label>City / area <input name="city"></label><label>Email (optional) <input name="email" type="email"></label></div>
      <label>Looking for <input name="requirement" placeholder="e.g. bathroom tiles, 3BHK flat"></label>
      ${isMgr() ? `<label>Give to <select name="assigned_to"><option value="">Decide later (waits on Today), or next in turn if turned on</option>${S.staff.filter((s) => s.active).map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)}</option>`).join('')}</select></label>`
        : '<p class="muted small">The lead will be yours.</p>'}
      <label>Next follow-up (optional) <input type="date" name="next_followup"></label>
      <label>Notes <textarea name="notes"></textarea></label>
      <button class="primary wide" type="submit">Save lead</button>
    </form>`;
  const f = $('a-form');
  const campLabel = () => ($('a-camp-l').textContent = { meta: 'Ad / campaign', scouted: 'Where found', referral: 'Referred by' }[$('a-source').value] || 'Campaign or note');
  $('a-source').onchange = campLabel; campLabel();
  let dupT;
  $('a-phone').oninput = () => {
    clearTimeout(dupT);
    dupT = setTimeout(async () => {
      const p = $('a-phone').value, el = $('a-dup');
      if (p.replace(/\D/g, '').length < 10) { el.hidden = true; return; }
      try {
        const same = await API.samePhone(p);
        el.hidden = !same.length;
        el.innerHTML = same.length ? 'This number is already in the app: ' + same.map((x) => `<b>${esc(x.name)}</b> (${esc(x.owner || 'not given yet')}, ${esc(STATUS[x.status] || x.status)}, ${esc(ago(x.created_at))})`).join('; ') + '. You can still save it.' : '';
      } catch (e) { el.hidden = true; }
    }, 350);
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(f));
    const row = {};
    for (const [k, v] of Object.entries(fd)) row[k] = String(v).trim() || null;
    if (!row.name) return;
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      const l = await API.addLead(row);
      S.leads.unshift(l); setLeads(S.leads);
      toast(l.assigned_to && l.assigned_to !== S.me.id ? 'Saved and given to ' + nameOf(l.assigned_to) : 'Lead saved');
      location.hash = '#lead-' + l.id;
    } catch (err) { fail(err); btn.disabled = false; }
  };
}

// ---------------- Team, import, sub-statuses ----------------
async function readText(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);     // Meta's own export is UTF-16
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}
function parseTable(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = (first.match(/\t/g) || []).length > (first.match(/,/g) || []).length ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const SYSTEM_COLS = new Set(['id', 'created_time', 'ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign_name', 'form_id', 'form_name',
  'is_organic', 'platform', 'lead_status', 'inbox_url', 'full_name', 'first_name', 'last_name', 'name', 'phone_number', 'phone', 'email', 'city', 'retailer_item_id', 'vehicle', 'lead_id']);
function metaRows(table) {
  const head = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const col = (r, ...names) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0 && r[i]) return r[i].trim(); } return ''; };
  return table.slice(1).map((r) => {
    const extra = head.map((h, i) => (!SYSTEM_COLS.has(h) && r[i] && r[i].trim() ? `${h.replace(/_/g, ' ').replace(/\?$/, '')}: ${r[i].trim()}` : '')).filter(Boolean);
    const name = col(r, 'full_name', 'name') || [col(r, 'first_name'), col(r, 'last_name')].filter(Boolean).join(' ');
    const created = col(r, 'created_time');
    return {
      meta_id: col(r, 'id', 'lead_id').replace(/^l:/, '') || null, name: name || 'Meta lead', phone: col(r, 'phone_number', 'phone').replace(/^p:/, ''),
      email: col(r, 'email') || null, city: col(r, 'city') || null, requirement: extra.join('; ') || null,
      campaign: col(r, 'ad_name') || col(r, 'campaign_name') || col(r, 'form_name') || null,
      created: created && !isNaN(new Date(created)) ? new Date(created).toISOString() : null,
    };
  }).filter((x) => x.phone || x.name !== 'Meta lead');
}
function pastedRows(text) {
  const phoneRe = /(?:\+?91[\s-]?)?0?[6-9]\d{4}[\s-]?\d{5}/;
  let blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length === 1) { const lines = blocks[0].split('\n').filter((x) => x.trim()); if (lines.length > 1 && lines.every((x) => phoneRe.test(x))) blocks = lines; }
  return blocks.map((b) => {
    const lines = b.split('\n').map((x) => x.replace(/^\[[^\]]*\]\s*[^:]*:\s*/, '').trim()).filter(Boolean);   // drop WhatsApp "[time] sender:" prefixes
    const all = lines.join('\n');
    const phone = (all.match(phoneRe) || [''])[0];
    const field = (re) => { const m = all.match(re); return m ? m[1].trim() : ''; };
    let name = field(/(?:full[\s_]?name|name)\s*[:\-–]\s*(.+)/i);
    if (!name) { const ln = lines.find((x) => !/\d{5}/.test(x) && x.length < 40); name = ln ? ln.replace(/[:\-–,]+$/, '').trim() : ''; }
    if (!name && phone) { const ln = lines.find((x) => phoneRe.test(x)); name = ln ? ln.replace(phoneRe, '').replace(/[:\-–,]/g, ' ').trim() : ''; }
    const city = field(/(?:city|location|area)\s*[:\-–]\s*(.+)/i);
    const rest = lines.filter((x) => !phoneRe.test(x) && !x.includes(name) && !/^(city|location|area|e-?mail)\s*[:\-–]/i.test(x)).join('; ');
    return { meta_id: null, name: name || 'Lead', phone, email: field(/e-?mail\s*[:\-–]\s*(\S+)/i) || null, city: city || null, requirement: rest || null, campaign: 'From WhatsApp', created: null };
  }).filter((x) => x.phone);
}
function importPreview(rows, where) {
  const known = new Set(S.leads.map((l) => l.phone10));
  rows.forEach((r) => { r.dup = known.has(r.phone.replace(/\D/g, '').slice(-10)); r.take = !r.dup; });
  const el = $(where);
  const draw = () => {
    const n = rows.filter((r) => r.take).length;
    el.innerHTML = `<div class="preview"><table><thead><tr><th>Add</th><th>Name</th><th>Phone</th><th>Ad / note</th></tr></thead><tbody>${rows.map((r, i) => `<tr>
      <td style="text-align:left"><input type="checkbox" data-take="${i}" ${r.take ? 'checked' : ''}></td><td>${esc(r.name)} ${r.dup ? '<span class="pill dup">Already in app</span>' : ''}</td>
      <td>${esc(r.phone)}</td><td style="white-space:normal;text-align:left">${esc(r.campaign || '')}${r.requirement ? '<br><span class="muted small">' + esc(r.requirement) + '</span>' : ''}</td></tr>`).join('')}</tbody></table></div>
      <button class="primary wide" type="button" id="${where}-go" ${n ? '' : 'disabled'}>Add ${n} lead${n === 1 ? '' : 's'}</button>
      <p class="muted small">New leads wait on Today for the coordinator to hand out (or go in turn to people marked “in turn” on the team list).</p>`;
    el.querySelectorAll('[data-take]').forEach((c) => (c.onchange = () => { rows[c.dataset.take].take = c.checked; draw(); }));
    $(where + '-go').onclick = async (e) => {
      const b = e.target; b.disabled = true;
      const todo = rows.filter((r) => r.take); let done = 0;
      try {
        for (const r of todo) { await API.importMeta(r); done++; b.textContent = `Adding… ${done} of ${todo.length}`; }
        toast(`${done} lead${done === 1 ? '' : 's'} added`, 3000);
        setLeads(await API.leads()); el.innerHTML = `<p class="muted">${done} added. See them on <a href="#today">Today</a>.</p>`;
      } catch (err) { fail(err); b.disabled = false; b.textContent = `Try again (${done} added so far)`; }
    };
  };
  if (!rows.length) { el.innerHTML = '<p class="error">No leads with a phone number were found.</p>'; return; }
  draw();
}
function staffForm(s) {
  const sh = sheet(`<h2 style="margin-top:0">${s ? 'Change ' + esc(s.full_name) : 'Add a person'}</h2>
    <form id="s-form">
      <label>Name <input name="full_name" required value="${esc(s?.full_name || '')}"></label>
      <label>Email (they sign in with this) <input name="email" type="email" required value="${esc(s?.email || '')}" ${s ? 'readonly' : ''}></label>
      <label>Phone <input name="phone" type="tel" value="${esc(s?.phone || '')}"></label>
      <label>Role <select name="role">${[['sales', 'Salesperson: sees only their own leads'], ['coordinator', 'Coordinator: sees all leads, hands them out'], ['admin', 'Admin: everything, plus the team list']]
        .map(([v, t]) => `<option value="${v}" ${(s?.role || 'sales') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" name="in_rotation" ${s?.in_rotation ? 'checked' : ''}> Gets new leads in turn (round robin)</label>
      ${s ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Can use the app (untick when someone leaves)</label>` : ''}
      <div class="row" style="margin-top:12px"><button class="secondary" type="button" data-cancel>Cancel</button><button class="primary" type="submit">Save</button></div>
    </form>
    ${s && !API.demo ? `<h2>Set a new password</h2><p class="muted small">For when someone forgets theirs. Tell them the new one.</p>
      <div class="row"><label style="margin:0">New password <input id="s-pw" type="text" minlength="8" autocomplete="off"></label><button class="secondary auto" id="s-pw-go" type="button">Set</button></div>` : ''}`);
  sh.querySelector('[data-cancel]').onclick = () => sh.remove();
  sh.querySelector('#s-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const row = { full_name: f.full_name.value.trim(), phone: f.phone.value.trim() || null, role: f.role.value, in_rotation: f.in_rotation.checked };
    if (s) { row.id = s.id; row.active = f.active.checked; } else row.email = f.email.value.trim().toLowerCase();
    try { await API.saveStaff(row); sh.remove(); toast(s ? 'Saved' : 'Added. They can now open the app and tap “First time here?”', 4500); await loadAll(); viewTeam(); } catch (err) { fail(err); }
  };
  const pw = sh.querySelector('#s-pw-go');
  if (pw) pw.onclick = async () => {
    const v = sh.querySelector('#s-pw').value;
    if (v.length < 8) return toast('Use at least 8 characters.');
    try { await API.setPassword(s.email, v); toast('Password set'); sh.remove(); } catch (err) { fail(err); }
  };
}
// Admin: connect Meta Lead Ads so leads arrive by themselves (see README "Connect Meta").
async function metaBox() {
  const el = $('meta-box'); if (!el) return;
  let m;
  try { m = await API.metaSetup(); } catch (e) { el.innerHTML = '<h3>Meta Lead Ads: automatic</h3><p class="error small">Could not load the Meta settings.</p>'; return; }
  const copy = (id, v) => `<div class="row" style="align-items:center;margin-bottom:8px"><input id="${id}" readonly value="${esc(v)}" style="margin:0;font-size:14px"><button class="secondary auto" type="button" data-copy="${id}">Copy</button></div>`;
  el.innerHTML = `<h3>Meta Lead Ads: automatic ${m.pages.length ? '<span class="pill positive">Connected</span>' : '<span class="pill other">Not connected yet</span>'}</h3>
    ${m.pages.length ? `<p class="small" style="margin-top:0">New leads from <b>${m.pages.map((p) => esc(p.name)).join(', ')}</b> come in by themselves within a minute.</p>` : '<p class="muted small" style="margin-top:0">Follow the steps I sent in the chat. These two values go into the Meta developer app (Webhooks):</p>'}
    <label style="margin:0">Callback URL</label>${copy('m-url', API.callbackUrl)}
    <label style="margin:0">Verify token</label>${copy('m-verify', m.verify_token || '')}
    <label>Token from Meta (system user token) <input id="m-token" type="password" autocomplete="off" placeholder="Paste here"></label>
    <button class="primary" id="m-connect" type="button">${m.pages.length ? 'Connect again' : 'Connect'}</button>
    <details style="margin-top:12px"><summary class="small">App secret (optional, extra safety)</summary>
      <p class="muted small">From the Meta app: App settings › Basic › App secret. ${m.app_secret_set ? 'One is saved.' : 'None saved yet.'}</p>
      <div class="row"><input id="m-secret" type="password" autocomplete="off" style="margin:0"><button class="secondary auto" id="m-secret-go" type="button">Save</button></div></details>
    ${m.log.length ? `<h3 style="margin:14px 0 6px">Latest from Meta</h3><ul class="timeline">${m.log.map((x) => `<li class="${x.ok ? '' : 'k-call'}"><div class="x">${x.ok ? '' : '⚠ '}${esc(x.detail)}${x.lead_id ? ` · <a href="#lead-${x.lead_id}">open</a>` : ''}</div><div class="t">${esc(ago(x.at))}</div></li>`).join('')}</ul>` : ''}`;
  el.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = async () => {
    const inp = $(b.dataset.copy); inp.select();
    try { await navigator.clipboard.writeText(inp.value); toast('Copied'); } catch (e) { toast('Select the text and copy it'); }
  }));
  $('m-connect').onclick = async (e) => {
    const t = $('m-token').value.trim(); if (!t) return toast('Paste the token from Meta first.');
    e.target.disabled = true; e.target.textContent = 'Connecting…';
    try {
      const r = await API.metaConnect(t);
      toast(r.ok ? `Connected: ${r.pages.join(', ')}` : 'Not connected: ' + (r.failed || []).join('; '), 6000);
    } catch (err) { fail(err); }
    metaBox();
  };
  $('m-secret-go').onclick = async () => {
    const v = $('m-secret').value.trim(); if (!v) return;
    try { await API.setAppSecret(v); toast('App secret saved'); metaBox(); } catch (err) { fail(err); }
  };
}

function viewTeam() {
  const team = S.staff.slice().sort((a, b) => Number(b.active) - Number(a.active) || a.full_name.localeCompare(b.full_name));
  const roleName = { admin: 'Admin', coordinator: 'Coordinator', sales: 'Salesperson' };
  const groups = [['positive', 'Positive'], ['negative', 'Negative'], ['other', 'Unanswered / other']];
  $('v-team').innerHTML = `
    <h1>Team and tools</h1>
    ${isAdmin() ? `<div class="box" id="meta-box"><h3>Meta Lead Ads: automatic</h3><p class="muted small" style="margin:0">Loading…</p></div>` : ''}
    <div class="box">
      <h3>Bring in Meta leads</h3>
      <p class="muted small" style="margin-top:0">Until Meta is connected directly: in Meta Business Suite open Leads Center (or the lead form) and download the leads as CSV, then pick the file here. Leads already in the app are skipped.</p>
      <input type="file" id="imp-file" accept=".csv,.tsv,.txt,text/csv">
      <div id="imp-out"></div>
    </div>
    <div class="box">
      <h3>Paste leads from WhatsApp</h3>
      <p class="muted small" style="margin-top:0">Copy the lead messages from WhatsApp and paste them here. Each lead needs a phone number; leave an empty line between leads.</p>
      <textarea id="paste-text" placeholder="Name: Rajesh Kumar&#10;Phone: 98765 43210&#10;City: Jaipur&#10;&#10;Name: …"></textarea>
      <button class="secondary" id="paste-go" type="button" style="margin-top:8px">Read the leads</button>
      <div id="paste-out"></div>
    </div>
    <div class="box">
      <h3>Team</h3>
      <p class="muted small" style="margin-top:0">Only people on this list can use the app. “In turn” means they get new Meta leads one by one (round robin).</p>
      ${team.map((s) => `<div class="staff-row ${s.active ? '' : 'off'}"><div class="main"><b>${esc(s.full_name)}</b><div class="muted small">${esc(roleName[s.role])} · ${esc(s.email)}${s.active ? '' : ' · switched off'}</div></div>
        ${s.is_owner ? '<span class="pill new">Owner</span>' : ''}${s.active && s.in_rotation ? '<span class="pill positive">In turn</span>' : ''}${isAdmin() ? `<button class="secondary auto" type="button" data-edit="${esc(s.id)}">Change</button>` : ''}</div>`).join('')}
      ${isAdmin() ? '<button class="primary" id="s-add" type="button" style="margin-top:12px">+ Add a person</button>' : '<p class="muted small">Ask an admin to add or change people.</p>'}
    </div>
    <div class="box">
      <h3>Sub-statuses</h3>
      <p class="muted small" style="margin-top:0">The choices under Positive, Negative and Unanswered / other, each with its colour (hot red, warm amber, cold blue). “Closes” takes the lead off the open lists (an order won or lost).</p>
      ${groups.map(([st, lab]) => `<h2 style="margin-top:14px">${lab}</h2>${S.options.filter((o) => o.status === st).map((o) => `<div class="opt-row">${isAdmin() ? `<input type="color" value="${esc(o.color || '#64748b')}" data-color="${esc(st)}|${esc(o.label)}" aria-label="Colour" style="width:40px;height:32px;padding:2px;margin:0;flex:none">` : `<i class="dot" style="background:${esc(o.color || '#64748b')}"></i>`}<span>${esc(o.label)}</span>
        ${isAdmin() ? `<label class="check small" style="min-height:0"><input type="checkbox" data-closes="${esc(st)}|${esc(o.label)}" ${o.closes ? 'checked' : ''}> Closes</label><button class="link danger" type="button" data-del-opt="${esc(st)}|${esc(o.label)}">Remove</button>` : (o.closes ? '<span class="pill">Closes</span>' : '')}</div>`).join('')}
        ${isAdmin() ? `<div class="row" style="margin-top:6px"><input placeholder="New choice" data-new-opt="${st}" style="margin:0"><button class="secondary auto" type="button" data-add-opt="${st}">Add</button></div>` : ''}`).join('')}
    </div>
    <div class="box"><h3>Put the app on your phone</h3><p class="muted small" style="margin:0">Open this page in Chrome (Android) or Safari (iPhone), then tap the menu and “Add to Home screen”. Everyone in the team can do the same.</p></div>`;
  if (isAdmin()) metaBox();
  $('imp-file').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { const table = parseTable(await readText(file)); importPreview(table.length > 1 ? metaRows(table) : [], 'imp-out'); } catch (err) { $('imp-out').innerHTML = '<p class="error">Could not read this file.</p>'; }
  };
  $('paste-go').onclick = () => importPreview(pastedRows($('paste-text').value), 'paste-out');
  const add = $('s-add'); if (add) add.onclick = () => staffForm(null);
  document.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => staffForm(S.byId[b.dataset.edit])));
  const split = (v) => { const i = v.indexOf('|'); return { status: v.slice(0, i), label: v.slice(i + 1) }; };
  document.querySelectorAll('[data-closes]').forEach((c) => (c.onchange = async () => {
    try { await API.updateOption({ ...split(c.dataset.closes), closes: c.checked }); S.options = await API.options(); toast('Saved'); } catch (e) { fail(e); }
  }));
  document.querySelectorAll('[data-color]').forEach((c) => (c.onchange = async () => {
    try { await API.updateOption({ ...split(c.dataset.color), color: c.value }); S.options = await API.options(); toast('Colour saved'); } catch (e) { fail(e); }
  }));
  document.querySelectorAll('[data-del-opt]').forEach((b) => (b.onclick = async () => {
    try { await API.deleteOption(split(b.dataset.delOpt)); S.options = await API.options(); viewTeam(); } catch (e) { fail(e); }
  }));
  document.querySelectorAll('[data-add-opt]').forEach((b) => (b.onclick = async () => {
    const st = b.dataset.addOpt, inp = document.querySelector(`[data-new-opt="${st}"]`), v = inp.value.trim(); if (!v) return;
    try { await API.addOption({ status: st, label: v, sort: 50 + S.options.filter((o) => o.status === st).length }); S.options = await API.options(); viewTeam(); } catch (e) { fail(e); }
  }));
}

// ---------------- sign in ----------------
let signingUp = false;
$('toggle-signup').onclick = () => {
  signingUp = !signingUp;
  $('login-btn').textContent = signingUp ? 'Create password and sign in' : 'Sign in';
  $('toggle-signup').textContent = signingUp ? 'I already have a password' : 'First time here? Create your password';
};
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, email = f.email.value.trim().toLowerCase(), pw = f.password.value;
  const err = $('login-error'); err.hidden = true;
  $('login-btn').disabled = true;
  try { if (signingUp) await API.signUp(email, pw); await API.signIn(email, pw); await start(); }
  catch (x) { err.textContent = x.message; err.hidden = false; }
  $('login-btn').disabled = false;
};
$('logout').onclick = async () => { await API.signOut(); S.me = null; S.ready = false; S.known = null; showView('login'); };
$('refresh').onclick = async () => { try { await loadAll(); route(); toast('Up to date'); } catch (e) { fail(e); } };

async function start() {
  const sess = await API.session();
  if (!sess) { showView('login'); return; }
  const me = await API.me(sess.user.email);
  if (!me) {
    showView('login');
    $('login-error').textContent = 'This email is not on the team list, or its access was switched off. Ask your admin.';
    $('login-error').hidden = false;
    await API.signOut();
    return;
  }
  S.me = me;
  $('who').textContent = `${me.full_name} · ${{ admin: 'Admin', coordinator: 'Coordinator', sales: 'Sales' }[me.role]}`;
  await loadAll();
  S.ready = true;
  route();
  if (!start.subscribed) { start.subscribed = true; API.subscribe(reloadSoon); }
}

if (API.demo) {
  $('demo-bar').hidden = false;
  const sel = $('demo-as');
  sel.innerHTML = API.demoStaff.map((s) => `<option value="${esc(s.id)}">${esc(s.full_name)} (${{ admin: 'admin', coordinator: 'coordinator', sales: 'salesperson' }[s.role]})</option>`).join('');
  sel.value = API.demoUser().id;
  sel.onchange = async () => { API.setDemoUser(sel.value); S.known = null; S.person = ''; S.f.person = ''; await start(); };
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.ready) reloadSoon(); });
start().catch((e) => { console.error(e); showView('login'); });
if ('serviceWorker' in navigator && !API.demo && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
