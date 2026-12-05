// Data layer. Two versions with the same functions:
// - Live: the Supabase project in config.js (database rules decide who sees what).
// - Demo: sample leads kept in the page only, for trying the app without an account.
// The app (app.js) only calls window.API.

(function () {
  const LEAD_COLS = 'id,created_at,updated_at,name,phone,phone10,email,city,requirement,source,campaign,meta_lead_id,assigned_to,assigned_at,created_by,status,sub_status,next_followup,followup_time,followup_type,followup_note,first_contact_at,last_contact_at,visited,visited_on,selection_done,quotation_given,quote_no,quote_amount,notes';

  function live(cfg) {
    const db = supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
    async function all(table, cols, order) {
      // Supabase returns at most 1000 rows per request, so read page by page.
      const out = [];
      for (let from = 0; ; from += 1000) {
        let q = db.from(table).select(cols).range(from, from + 999);
        if (order) q = q.order(order, { ascending: false });
        const rows = ok(await q);
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    }
    return {
      demo: false,
      async session() { return (await db.auth.getSession()).data.session; },
      onAuth(fn) { db.auth.onAuthStateChange((ev, s) => fn(ev, s)); },
      async signIn(email, password) { const { error } = await db.auth.signInWithPassword({ email, password }); if (error) throw new Error('Wrong email or password.'); },
      async signOut() { await db.auth.signOut(); },
      async signUp(email, password) {
        const res = await fetch(`${cfg.supabaseUrl}/functions/v1/staff-account`, {
          method: 'POST', headers: { 'content-type': 'application/json', apikey: cfg.supabaseKey },
          body: JSON.stringify({ action: 'signup', email, password }),
        }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : { error: 'No internet connection.' };
        if (!res?.ok) throw new Error(body.error || 'Could not create the account.');
      },
      async setPassword(email, password) {
        const s = (await db.auth.getSession()).data.session;
        const res = await fetch(`${cfg.supabaseUrl}/functions/v1/staff-account`, {
          method: 'POST', headers: { 'content-type': 'application/json', apikey: cfg.supabaseKey, authorization: `Bearer ${s?.access_token}` },
          body: JSON.stringify({ action: 'reset', email, password }),
        }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : { error: 'No internet connection.' };
        if (!res?.ok) throw new Error(body.error || 'Could not set the password.');
      },
      async me(email) {
        return ok(await db.from('staff').select('*').eq('email', email.toLowerCase()).eq('active', true).maybeSingle());
      },
      staff: () => all('staff', '*', null),
      options: async () => ok(await db.from('lead_options').select('*').order('status').order('sort')),
      leads: () => all('leads', LEAD_COLS, 'created_at'),
      async lead(id) { return ok(await db.from('leads').select(LEAD_COLS).eq('id', id).maybeSingle()); },
      async activity(id) { return ok(await db.from('lead_activity').select('*').eq('lead_id', id).order('at', { ascending: false }).order('id', { ascending: false })); },
      async addLead(row) { return ok(await db.from('leads').insert(row).select(LEAD_COLS).single()); },
      async updateLead(id, patch) { return ok(await db.from('leads').update(patch).eq('id', id).select(LEAD_COLS).single()); },
      async deleteLead(id) { ok(await db.from('leads').delete().eq('id', id)); },
      async log(id, kind, text, by) { ok(await db.from('lead_activity').insert({ lead_id: id, kind, text, by })); },
      async samePhone(phone) { return ok(await db.rpc('lead_same_phone', { p_phone: phone })); },
      async saveStaff(row) {
        if (row.id) { const { id, ...rest } = row; return ok(await db.from('staff').update(rest).eq('id', id).select().single()); }
        return ok(await db.from('staff').insert(row).select().single());
      },
      async addOption(o) { ok(await db.from('lead_options').insert(o)); },
      async updateOption(o) { const { status, label, ...rest } = o; ok(await db.from('lead_options').update(rest).eq('status', o.status).eq('label', o.label)); },
      async deleteOption(o) { ok(await db.from('lead_options').delete().eq('status', o.status).eq('label', o.label)); },
      async assignWaiting() { return ok(await db.rpc('lead_assign_waiting')); },
      async importMeta(r) {
        return ok(await db.rpc('lead_from_meta', { p_meta_id: r.meta_id || null, p_name: r.name, p_phone: r.phone || null,
          p_email: r.email || null, p_city: r.city || null, p_requirement: r.requirement || null, p_campaign: r.campaign || null,
          p_created: r.created || null }));
      },
      async metaSetup() { return ok(await db.rpc('meta_setup')); },
      async setAppSecret(v) { ok(await db.rpc('set_meta_app_secret', { p_value: v })); },
      async metaConnect(token) {
        const s = (await db.auth.getSession()).data.session;
        const res = await fetch(`${cfg.supabaseUrl}/functions/v1/meta-leads`, {
          method: 'POST', headers: { 'content-type': 'application/json', apikey: cfg.supabaseKey, authorization: `Bearer ${s?.access_token}` },
          body: JSON.stringify({ action: 'connect', token }),
        }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : { error: 'No internet connection.' };
        if (!res?.ok) throw new Error(body.error || 'Could not connect Meta.');
        return body;
      },
      callbackUrl: `${cfg.supabaseUrl}/functions/v1/meta-leads`,
      subscribe(fn) {
        try { db.channel('leads').on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, fn).subscribe(); } catch (e) { /* live updates are a bonus */ }
      },
    };
  }

  // ---------- Demo: same behaviour as the database triggers, kept in memory ----------
  function demo() {
    const uid = () => crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
    const iso = (d) => d.toISOString();
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const staff = [
      ['Kirti Garg', 'kirti@example.com', 'admin', false], ['Neha Kapoor', 'neha@example.com', 'coordinator', false],
      ['Rohit Sharma', 'rohit@example.com', 'sales', true], ['Pooja Verma', 'pooja@example.com', 'sales', true],
      ['Aman Gupta', 'aman@example.com', 'sales', true], ['Sunil Yadav', 'sunil@example.com', 'sales', true],
      ['Priya Jain', 'priya@example.com', 'sales', true],
    ].map(([full_name, email, role, in_rotation], i) => ({ id: 's' + i, full_name, email, role, in_rotation, active: true,
      phone: '', last_assigned_at: null, created_at: iso(day(-90 + i)) }));
    const options = [];
    const addOpts = (status, list) => list.forEach(([label, closes, color], i) => options.push({ status, label, closes, sort: i + 1, color: color || '#64748b' }));
    addOpts('positive', [['Hot: wants to buy soon', false, '#dc2626'], ['Warm: interested, comparing', false, '#f59e0b'], ['Cold: maybe later', false, '#2563eb'], ['Visit planned', false, '#0e7c74'], ['Order won', true, '#15803d']]);
    addOpts('negative', [['Not interested', true], ['Price too high', true], ['Bought elsewhere', true], ['Wrong number / fake', true], ['Outside our area', true], ['Order lost', true]]);
    addOpts('other', [['Did not answer', false, '#ea580c'], ['Switched off / not reachable', false, '#ea580c'], ['Asked to call back', false, '#ea580c'], ['Other work (job, supplier, etc.)', true]]);

    const names = ['Rajesh Kumar', 'Anita Sharma', 'Vikas Agarwal', 'Meena Gupta', 'Sanjay Mehta', 'Kavita Singh', 'Deepak Jain', 'Ritu Malhotra',
      'Arun Verma', 'Sunita Rao', 'Manoj Tiwari', 'Pankaj Bansal', 'Shalini Kapoor', 'Gaurav Saxena', 'Nisha Arora', 'Ajay Chauhan', 'Rekha Mittal',
      'Vivek Goyal', 'Pooja Khanna', 'Harish Bhatia', 'Komal Sethi', 'Rakesh Yadav', 'Seema Joshi', 'Nitin Aggarwal', 'Alka Dubey', 'Mohit Sinha',
      'Jyoti Pandey', 'Ramesh Choudhary', 'Swati Mishra', 'Tarun Ahuja', 'Preeti Kaushik', 'Ashok Garg', 'Divya Bhardwaj', 'Kunal Chopra', 'Megha Rastogi',
      'Sandeep Rawat', 'Payal Sood', 'Yogesh Kumar', 'Bhavna Thakur', 'Lalit Narang'];
    const needs = ['Bathroom tiles for 2 bathrooms', 'Full house flooring, 3BHK', 'Kitchen wall tiles', 'Italian marble look for living room',
      'Outdoor parking tiles', 'Bathroom fittings and tiles', 'Wooden finish floor tiles', 'Shop flooring, 800 sq ft', 'Villa project, all rooms', 'Staircase and balcony'];
    const campaigns = ['Diwali Offer – Bathroom', 'Large Slab Tiles – Reels', 'Showroom Visit Form', 'Kitchen Makeover'];
    const sales = staff.filter((s) => s.role === 'sales');
    const leads = [];
    const acts = [];
    let nextLead = 1, nextAct = 1;
    const act = (lead_id, kind, text, by, at) => acts.push({ id: nextAct++, lead_id, kind, text, by, at: at || iso(new Date()) });
    let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    names.forEach((name, i) => {
      const age = Math.floor(rnd() * 40);
      const created = day(-age); created.setHours(9 + Math.floor(rnd() * 10), Math.floor(rnd() * 60));
      const source = rnd() < .62 ? 'meta' : pick(['walkin', 'walkin', 'scouted', 'referral']);
      const owner = i === 3 || i === 11 ? null : sales[i % sales.length];
      const r = rnd();
      let status = 'new', sub = null;
      if (age > 0 || r > .5) {
        if (r < .45) { status = 'positive'; sub = pick(['Hot: wants to buy soon', 'Warm: interested, comparing', 'Warm: interested, comparing', 'Cold: maybe later', 'Visit planned', 'Order won']); }
        else if (r < .7) { status = 'negative'; sub = pick(['Not interested', 'Price too high', 'Bought elsewhere', 'Wrong number / fake', 'Outside our area']); }
        else if (r < .9) { status = 'other'; sub = pick(['Did not answer', 'Switched off / not reachable', 'Asked to call back']); }
      }
      if (!owner) { status = 'new'; sub = null; }
      const visited = status === 'positive' && (sub === 'Order won' || rnd() < .55);
      const selection = visited && (sub === 'Order won' || rnd() < .6);
      const quote = selection && (sub === 'Order won' || rnd() < .7);
      const contacted = status !== 'new';
      const firstContact = contacted ? new Date(created.getTime() + (0.3 + rnd() * 20) * 3600e3) : null;
      const open = status === 'positive' && sub !== 'Order won' || status === 'other' || (status === 'new' && owner);
      const fu = open && status !== 'new' ? ymd(day(Math.floor(rnd() * 16) - 5)) : null;
      const L = {
        id: nextLead++, created_at: iso(created), updated_at: iso(created), name,
        phone: '98' + String(10000000 + Math.floor(rnd() * 89999999)), email: null, city: pick(['Jaipur', 'Jaipur', 'Jaipur', 'Ajmer', 'Tonk', 'Sikar']),
        requirement: pick(needs), source, campaign: source === 'meta' ? pick(campaigns) : source === 'scouted' ? pick(['Site visit, Vaishali Nagar', 'Builder list']) : null,
        meta_lead_id: null, assigned_to: owner?.id || null, assigned_at: owner ? iso(created) : null, created_by: null,
        status, sub_status: sub, next_followup: fu, followup_time: fu && rnd() < .4 ? '11:30' : null,
        followup_type: fu && status === 'positive' && (sub === 'Visit planned' || rnd() < .3) ? (rnd() < .8 ? 'showroom' : 'site') : 'call',
        followup_note: fu ? pick(['Call after site check', 'Send catalogue first', 'Bring wife for selection', 'Wants price for 600x1200', null]) : null,
        first_contact_at: firstContact ? iso(firstContact) : null, last_contact_at: firstContact ? iso(firstContact) : null,
        visited, visited_on: visited ? ymd(day(-Math.floor(rnd() * age))) : null, selection_done: selection, quotation_given: quote,
        quote_no: quote ? 'GS/' + (100 + i) + '/26-27' : null, quote_amount: quote ? Math.round(40 + rnd() * 400) * 1000 : null, notes: null,
      };
      if (i === 7) L.phone = leads[2].phone;                       // a repeat enquiry, to show the duplicate flag
      leads.push(L);
      act(L.id, 'created', `Lead added (${({ meta: 'Meta ad', walkin: 'walk-in', scouted: 'scouted', referral: 'referral' })[source]}${L.campaign ? ', ' + L.campaign : ''})`, null, L.created_at);
      if (owner) act(L.id, 'assign', 'Given to ' + owner.full_name, 's1', L.created_at);
      if (firstContact) { act(L.id, 'call', 'Called', owner.id, iso(firstContact)); act(L.id, 'status', `Status: ${label(status)}${sub ? ' · ' + sub : ''}`, owner.id, iso(firstContact)); }
      if (visited) act(L.id, 'progress', 'Visited the showroom', owner.id, iso(new Date(firstContact.getTime() + 864e5)));
      if (quote) act(L.id, 'progress', `Quotation given ${L.quote_no}, ₹${L.quote_amount.toLocaleString('en-IN')}`, owner.id, iso(new Date(firstContact.getTime() + 2 * 864e5)));
      if (fu) act(L.id, 'followup', `Next follow-up ${fu}${L.followup_note ? ': ' + L.followup_note : ''}`, owner.id, L.last_contact_at);
    });
    leads.forEach((l) => { l.phone10 = l.phone.replace(/\D/g, '').slice(-10); });
    function label(s) { return ({ new: 'New', positive: 'Positive', negative: 'Negative', other: 'Unanswered / other' })[s] || s; }

    let me = staff[1];
    const isMgr = () => me.role === 'admin' || me.role === 'coordinator';
    const visible = (l) => isMgr() || l.assigned_to === me.id;
    const copy = (x) => JSON.parse(JSON.stringify(x));
    const wait = (x) => new Promise((r) => setTimeout(() => r(copy(x)), 60));
    function nextAgent() {
      const pool = staff.filter((s) => s.active && s.in_rotation)
        .sort((a, b) => (a.last_assigned_at || '').localeCompare(b.last_assigned_at || '') || a.created_at.localeCompare(b.created_at));
      if (!pool.length) return null;
      pool[0].last_assigned_at = iso(new Date());
      return pool[0].id;
    }
    function write(old, L) {
      const nm = (id) => staff.find((s) => s.id === id)?.full_name || 'a salesperson';
      if (L.assigned_to !== old.assigned_to) { L.assigned_at = iso(new Date()); act(L.id, 'assign', L.assigned_to ? 'Given to ' + nm(L.assigned_to) : 'Taken back (no one)', me.id); }
      if (L.status !== old.status || L.sub_status !== old.sub_status) act(L.id, 'status', `Status: ${label(L.status)}${L.sub_status ? ' · ' + L.sub_status : ''}`, me.id);
      if (old.status === 'new' && L.status !== 'new' && !L.first_contact_at) L.first_contact_at = iso(new Date());
      if (L.next_followup !== old.next_followup || L.followup_time !== old.followup_time || L.followup_type !== old.followup_type)
        act(L.id, 'followup', L.next_followup ? `Next: ${({ call: 'Call', showroom: 'Showroom visit / selection', site: 'Site visit' })[L.followup_type || 'call']} on ${L.next_followup}${L.followup_time ? ' ' + L.followup_time : ''}${L.followup_note ? ': ' + L.followup_note : ''}` : 'Follow-up cleared', me.id);
      if (L.visited !== old.visited) { L.visited_on = L.visited ? ymd(new Date()) : null; act(L.id, 'progress', L.visited ? 'Visited the showroom' : 'Showroom visit unmarked', me.id); }
      if (L.selection_done !== old.selection_done) act(L.id, 'progress', L.selection_done ? 'Selection done' : 'Selection unmarked', me.id);
      if (L.quotation_given !== old.quotation_given || L.quote_no !== old.quote_no || L.quote_amount !== old.quote_amount)
        act(L.id, 'progress', L.quotation_given ? `Quotation given${L.quote_no ? ' ' + L.quote_no : ''}${L.quote_amount ? ', ₹' + Number(L.quote_amount).toLocaleString('en-IN') : ''}` : 'Quotation unmarked', me.id);
      L.updated_at = iso(new Date());
    }
    function insert(row, meta) {
      const L = Object.assign({ email: null, city: null, requirement: null, campaign: null, meta_lead_id: null, status: 'new', sub_status: null,
        next_followup: null, followup_time: null, followup_type: 'call', followup_note: null, first_contact_at: null, last_contact_at: null, visited: false, visited_on: null,
        selection_done: false, quotation_given: false, quote_no: null, quote_amount: null, notes: null, source: 'walkin', assigned_to: null }, row);
      L.id = nextLead++; L.created_at = L.created_at || iso(new Date()); L.updated_at = iso(new Date());
      L.phone10 = (L.phone || '').replace(/\D/g, '').slice(-10);
      if (!meta && !isMgr()) L.assigned_to = me.id;
      else if (!L.assigned_to) L.assigned_to = nextAgent();
      L.assigned_at = L.assigned_to ? iso(new Date()) : null;
      L.created_by = meta ? null : me.id;
      leads.unshift(L);
      act(L.id, 'created', `Lead added (${({ meta: 'Meta ad', walkin: 'walk-in', scouted: 'scouted', referral: 'referral', other: 'other' })[L.source]}${L.campaign ? ', ' + L.campaign : ''})`, L.created_by);
      if (L.assigned_to) act(L.id, 'assign', 'Given to ' + staff.find((s) => s.id === L.assigned_to).full_name, L.created_by);
      return L;
    }
    const listeners = [];
    const changed = () => listeners.forEach((f) => setTimeout(f, 0));
    return {
      demo: true,
      demoStaff: staff,
      setDemoUser(id) { me = staff.find((s) => s.id === id) || me; },
      demoUser: () => me,
      async session() { return { user: { email: me.email } }; },
      onAuth() {}, async signIn() {}, async signOut() {}, async signUp() {},
      async setPassword() {},
      async me() { return copy(me); },
      staff: () => wait(staff),
      options: () => wait(options.slice().sort((a, b) => a.status.localeCompare(b.status) || a.sort - b.sort)),
      leads: () => wait(leads.filter(visible)),
      lead: (id) => wait(leads.find((l) => l.id === id && visible(l)) || null),
      activity: (id) => wait(acts.filter((a) => a.lead_id === id).sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)),
      async addLead(row) { const L = insert(row, false); changed(); return wait(L); },
      async updateLead(id, patch) {
        const L = leads.find((l) => l.id === id && visible(l));
        if (!L) throw new Error('Lead not found.');
        if (!isMgr() && 'assigned_to' in patch && patch.assigned_to !== L.assigned_to) throw new Error('Only the coordinator or an admin can give a lead to someone else.');
        const old = copy(L); Object.assign(L, patch); write(old, L); changed(); return wait(L);
      },
      async deleteLead(id) { const i = leads.findIndex((l) => l.id === id); if (i >= 0) leads.splice(i, 1); changed(); },
      async log(id, kind, text) {
        const at = iso(new Date()); act(id, kind, text, me.id, at);
        const L = leads.find((l) => l.id === id);
        if (L && ['call', 'whatsapp', 'visit'].includes(kind)) { L.last_contact_at = at; L.first_contact_at = L.first_contact_at || at; }
      },
      async samePhone(phone) {
        const p = (phone || '').replace(/\D/g, '').slice(-10);
        if (p.length < 10) return [];
        return wait(leads.filter((l) => l.phone10 === p).slice(0, 5).map((l) => ({ id: l.id, name: l.name, status: l.status, created_at: l.created_at,
          owner: staff.find((s) => s.id === l.assigned_to)?.full_name || null })));
      },
      async saveStaff(row) {
        if (me.role !== 'admin') throw new Error('Only an admin can change the team.');
        if (row.id) { const s = staff.find((x) => x.id === row.id); Object.assign(s, row); return wait(s); }
        const s = Object.assign({ id: uid(), active: true, in_rotation: true, last_assigned_at: null, created_at: iso(new Date()) }, row);
        staff.push(s); return wait(s);
      },
      async addOption(o) { options.push(Object.assign({ closes: false, sort: 99 }, o)); },
      async updateOption(o) { const x = options.find((y) => y.status === o.status && y.label === o.label); if (x) Object.assign(x, o); },
      async deleteOption(o) { const i = options.findIndex((y) => y.status === o.status && y.label === o.label); if (i >= 0) options.splice(i, 1); },
      async assignWaiting() {
        let n = 0;
        for (const L of leads.filter((l) => !l.assigned_to && l.status !== 'negative').reverse()) {
          const who = nextAgent(); if (!who) break; const old = copy(L); L.assigned_to = who; write(old, L); n++;
        }
        changed(); return n;
      },
      async importMeta(r) {
        if (r.meta_id) { const ex = leads.find((l) => l.meta_lead_id === r.meta_id); if (ex) return ex.id; }
        const L = insert({ name: r.name || 'Meta lead', phone: r.phone, email: r.email, city: r.city, requirement: r.requirement,
          campaign: r.campaign, source: 'meta', meta_lead_id: r.meta_id || null, created_at: r.created || undefined }, true);
        changed(); return L.id;
      },
      async metaSetup() { return { verify_token: 'demo-verify-token', intake_key: 'demo', pages: [], app_secret_set: false, log: [] }; },
      async setAppSecret() {},
      async metaConnect() { throw new Error('In the demo nothing connects to Meta.'); },
      callbackUrl: 'https://example.supabase.co/functions/v1/meta-leads',
      subscribe(fn) { listeners.push(fn); },
    };
  }

  const cfg = window.LEADS_CONFIG || {};
  window.API = cfg.demo || !window.supabase ? demo() : live(cfg);
})();
