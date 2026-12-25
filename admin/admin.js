(() => {
  'use strict';
  const { liveStore, demoStore, iso, ACTIVITY_PAGE } = window.FrontlineStore;
  const app = document.getElementById('app');
  const sheet = document.getElementById('sheet');
  const toastEl = document.getElementById('toast');
  const cfg = window.FRONTLINE_DB || {};
  const DEMO = window.FRONTLINE_DEMO === true || new URLSearchParams(location.search).has('demo');

  // Refuse to run inside someone else's page (clickjacking).
  if (!DEMO && window.top !== window.self) return;

  // ---------- small helpers ----------
  // Every value goes in as a text node or attribute, never as HTML: form input comes from strangers.
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat().filter((c) => c != null && c !== false));
    return n;
  };
  const svg = (tag, attrs = {}, ...kids) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    n.append(...kids);
    return n;
  };
  const ICONS = {
    overview: 'M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z',
    queries: 'M4 5h16v11H9l-5 4z',
    clients: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5',
    payments: 'M3 6h18v12H3zM3 10h18M7 15h4',
    history: 'M12 7v5l3.5 2M12 21a9 9 0 1 0-9-9M3 7v5h5',
  };
  const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));

  const today = () => iso(new Date());
  const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const money = (v) => {
    const [whole, cents] = Math.abs(Number(v)).toFixed(2).split('.');
    return 'R' + whole.replace(/\B(?=(\d{3})+$)/g, '\u00a0') + (cents === '00' ? '' : ',' + cents);
  };
  const asDate = (s) => (s.length === 10 ? new Date(s + 'T00:00') : new Date(s));
  const shortDate = (s) => {
    const d = asDate(s);
    const opts = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-ZA', opts);
  };
  const ago = (s) => {
    const mins = Math.max(0, Math.round((Date.now() - new Date(s)) / 6e4));
    if (mins < 60) return `${mins} min ago`;
    if (mins < 1440) return `${Math.floor(mins / 60)} h ago`;
    const days = Math.floor(mins / 1440);
    return days < 14 ? `${days} day${days > 1 ? 's' : ''} ago` : shortDate(s);
  };
  const sum = (rows) => rows.reduce((t, p) => t + Number(p.amount), 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const mailto = (to, subject, body) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  let toastTimer;
  const toast = (msg, bad) => {
    // An open dialog covers the page, so the message has to live inside it.
    (sheet.open ? sheet : document.body).append(toastEl);
    toastEl.textContent = msg;
    toastEl.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = ''; }, bad ? 6000 : 2600);
  };
  const explain = (err) => {
    if (err.code === '23503') return 'This client has payments on record. Set the status to Past instead.';
    if (/fetch|network/i.test(err.message || '')) return "Can't reach the database. Check your connection.";
    return err.message || 'Something went wrong.';
  };
  // Runs an async action with its button locked, and reports any failure.
  const run = async (btn, fn) => {
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (err) { console.error(err); toast(explain(err), true); } finally { if (btn) btn.disabled = false; }
  };

  // ---------- state ----------
  let store;
  let signOut = null;
  let data = { enquiries: [], clients: [], payments: [], activity: [] };
  let moreHistory = false;
  const ui = { tab: 'overview', search: '', filter: { queries: 'open', clients: 'active', payments: 'unpaid' } };

  const clientOf = (id) => data.clients.find((c) => c.id === id);
  const isOpen = (q) => !['won', 'lost'].includes(q.status);
  const payState = (p) => (p.paid_on ? 'paid' : p.due_date < today() ? 'overdue' : 'due');

  const refresh = async () => {
    data = await store.load();
    moreHistory = data.activity.length === ACTIVITY_PAGE;
    render();
  };

  // ---------- shared pieces ----------
  const PILL = {
    new: 'New', contacted: 'Contacted', quoted: 'Quoted', won: 'Won', lost: 'Lost',
    active: 'Active', paused: 'Paused', past: 'Past', paid: 'Paid', due: 'Due', overdue: 'Overdue',
  };
  const pill = (s) => el('span', { class: 'pill pill--' + s }, PILL[s]);
  const row = ({ title, sub, value, state, note, open }) => el('li', {},
    el('button', { class: 'row', type: 'button', onclick: open },
      el('span', { class: 'row__main' }, el('strong', {}, title), el('span', { class: 'row__sub' }, sub)),
      el('span', { class: 'row__side' }, value && el('b', { class: 'num' }, value), state && pill(state), note && el('span', { class: 'row__sub' }, note))));
  const list = (rows, empty) => (rows.length ? el('ul', { class: 'list' }, rows) : el('p', { class: 'empty' }, empty));

  const enquiryRow = (q) => row({
    title: q.name, sub: [q.business, q.package].filter(Boolean).join(' · '), state: q.status, note: ago(q.created_at), open: () => openEnquiry(q),
  });
  const clientRow = (c) => row({
    title: c.name, sub: [c.business, c.service].filter(Boolean).join(' · '),
    value: Number(c.monthly_fee) > 0 ? money(c.monthly_fee) + '/mo' : null, state: c.status, open: () => openClient(c),
  });
  const paymentRow = (p) => row({
    title: clientOf(p.client_id)?.name || 'Client', sub: p.description, value: money(p.amount), state: payState(p),
    note: p.paid_on ? shortDate(p.paid_on) : 'due ' + shortDate(p.due_date), open: () => openPayment(p),
  });

  const searchable = (fields) => {
    const t = ui.search.trim().toLowerCase();
    return !t || fields.some((f) => String(f || '').toLowerCase().includes(t));
  };
  const toolbar = (tab, filters, onAdd, addLabel, extra) => el('div', { class: 'toolbar' },
    el('div', { class: 'toolbar__row' },
      el('input', {
        type: 'search', placeholder: 'Search', 'aria-label': 'Search ' + tab, value: ui.search,
        oninput: (e) => { ui.search = e.target.value; renderList(); },
      }),
      el('button', { class: 'btn btn--solid', type: 'button', onclick: onAdd }, addLabel)),
    el('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, Object.entries(filters).map(([key, [label, test]]) => {
      const n = data[tab === 'queries' ? 'enquiries' : tab].filter(test).length;
      return el('button', {
        class: 'chip', type: 'button', 'aria-pressed': String(ui.filter[tab] === key),
        onclick: () => { ui.filter[tab] = key; render(); },
      }, `${label} ${n}`);
    })), extra);

  // ---------- screens ----------
  const QUERY_FILTERS = { open: ['Open', isOpen], new: ['New', (q) => q.status === 'new'], closed: ['Closed', (q) => !isOpen(q)], all: ['All', () => true] };
  const CLIENT_FILTERS = { active: ['Active', (c) => c.status === 'active'], paused: ['Paused', (c) => c.status === 'paused'], past: ['Past', (c) => c.status === 'past'], all: ['All', () => true] };
  const PAYMENT_FILTERS = { unpaid: ['Unpaid', (p) => !p.paid_on], overdue: ['Overdue', (p) => payState(p) === 'overdue'], paid: ['Paid', (p) => !!p.paid_on], all: ['All', () => true] };

  const listFor = {
    queries: () => list(data.enquiries.filter(QUERY_FILTERS[ui.filter.queries][1])
      .filter((q) => searchable([q.name, q.business, q.email, q.package, q.message])).map(enquiryRow),
    'No queries here. New ones from your website form show up automatically.'),
    clients: () => list(data.clients.filter(CLIENT_FILTERS[ui.filter.clients][1])
      .filter((c) => searchable([c.name, c.business, c.email, c.service])).map(clientRow),
    'No clients here. Add one, or open a query and tap Make client.'),
    payments: () => {
      const rows = data.payments.filter(PAYMENT_FILTERS[ui.filter.payments][1])
        .filter((p) => searchable([clientOf(p.client_id)?.name, clientOf(p.client_id)?.business, p.description, p.reference, p.kind]));
      const unpaid = rows.filter((p) => !p.paid_on).sort((a, b) => a.due_date.localeCompare(b.due_date));
      const paid = rows.filter((p) => p.paid_on).sort((a, b) => b.paid_on.localeCompare(a.paid_on));
      return el('div', {},
        rows.length > 0 && el('p', { class: 'total' }, plural(rows.length, 'payment', 'payments'), ' · ', el('b', { class: 'num' }, money(sum(rows)))),
        list([...unpaid, ...paid].map(paymentRow), 'No payments here.'));
    },
  };
  const renderList = () => document.getElementById('list')?.replaceChildren(listFor[ui.tab]());

  const chart = () => {
    const now = new Date();
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
      const key = iso(d).slice(0, 7);
      return {
        label: d.toLocaleDateString('en-ZA', { month: 'short' }), full: d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }),
        total: sum(data.payments.filter((p) => p.paid_on?.startsWith(key))),
      };
    });
    const max = Math.max(...months.map((m) => m.total));
    if (!max) return el('p', { class: 'empty' }, 'Payments you mark as paid will chart here.');
    const W = 360, H = 170, base = 142, top = 24, slot = W / 6, bar = 24;
    const tip = el('p', { class: 'chart__tip num', 'aria-live': 'polite' });
    const show = (m) => tip.replaceChildren(m.full + ' ', el('b', {}, money(m.total)));
    show(months[5]);
    const peak = months.findIndex((m) => m.total === max);
    const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'group', 'aria-label': 'Money received per month, last 6 months' },
      svg('line', { x1: 0, x2: W, y1: base, y2: base, class: 'chart__axis' }));
    months.forEach((m, i) => {
      const h = m.total ? Math.max(4, (m.total / max) * (base - top)) : 0;
      const x = i * slot + (slot - bar) / 2, y = base - h, r = Math.min(4, h);
      const parts = [svg('rect', { x: i * slot, y: 0, width: slot, height: H, class: 'chart__hit' })];
      if (h) parts.push(svg('path', { class: 'chart__bar', d: `M${x} ${base}V${y + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${base}z` }));
      const text = svg('text', { x: i * slot + slot / 2, y: H - 10, class: 'chart__label' }); text.textContent = m.label; parts.push(text);
      if (h && (i === 5 || i === peak)) { const v = svg('text', { x: i * slot + slot / 2, y: y - 7, class: 'chart__value' }); v.textContent = money(m.total); parts.push(v); }
      const group = svg('g', { tabindex: 0, role: 'img', 'aria-label': `${m.full}: ${money(m.total)}`, class: 'chart__slot' }, ...parts);
      ['pointerenter', 'focus', 'click'].forEach((ev) => group.addEventListener(ev, () => show(m)));
      g.append(group);
    });
    return el('div', {}, tip, g);
  };

  const go = (tab, filter) => {
    ui.tab = tab; ui.search = '';
    if (filter) ui.filter[tab] = filter;
    render(); window.scrollTo(0, 0);
  };

  const screens = {
    overview: () => {
      const month = today().slice(0, 7);
      const fresh = data.enquiries.filter((q) => q.status === 'new');
      const openQ = data.enquiries.filter(isOpen);
      const active = data.clients.filter((c) => c.status === 'active');
      const joined = data.clients.filter((c) => c.start_date.startsWith(month)).length;
      const received = data.payments.filter((p) => p.paid_on?.startsWith(month));
      const unpaid = data.payments.filter((p) => !p.paid_on).sort((a, b) => a.due_date.localeCompare(b.due_date));
      const late = unpaid.filter((p) => payState(p) === 'overdue');
      const recurring = active.reduce((t, c) => t + Number(c.monthly_fee), 0);
      const tile = (label, value, note, tab, filter, alert) => el('button', { class: 'tile' + (alert ? ' tile--alert' : ''), type: 'button', onclick: () => go(tab, filter) },
        el('span', { class: 'tile__label' }, label), el('b', { class: 'tile__value' }, value), el('span', { class: 'tile__note' }, note));
      const soon = unpaid.filter((p) => payState(p) === 'due' && p.due_date <= addDays(7));
      const attention = [...late.map(paymentRow), ...fresh.map(enquiryRow), ...soon.map(paymentRow)];
      return [
        el('div', { class: 'tiles' },
          tile('Open queries', openQ.length, fresh.length ? `${fresh.length} not answered` : 'all answered', 'queries', 'open'),
          tile('Active clients', active.length, joined ? `${joined} new this month` : 'none new this month', 'clients', 'active'),
          tile('Received this month', money(sum(received)), recurring ? `${money(recurring)}/mo in care plans` : plural(received.length, 'payment', 'payments'), 'payments', 'paid'),
          tile('Still owed to you', money(sum(unpaid)), late.length ? `${money(sum(late))} overdue` : 'nothing overdue', 'payments', 'unpaid', late.length)),
        el('div', { class: 'split' },
          el('section', { class: 'panel' }, el('h2', {}, 'Needs attention'),
            list(attention.slice(0, 8), 'All clear: no new queries or late payments.'),
            attention.length > 8 && el('p', { class: 'total' }, `+${attention.length - 8} more in Queries and Payments`)),
          el('section', { class: 'panel' }, el('h2', {}, 'Money received'), chart())),
      ];
    },
    queries: () => [toolbar('queries', QUERY_FILTERS, () => openEnquiry(), 'Add query'), el('div', { id: 'list' }, listFor.queries())],
    clients: () => [toolbar('clients', CLIENT_FILTERS, () => openClient(), 'Add client'), el('div', { id: 'list' }, listFor.clients())],
    payments: () => [toolbar('payments', PAYMENT_FILTERS, () => openPayment(), 'Add payment',
      el('div', { class: 'toolbar__row toolbar__row--links' },
        el('button', { class: 'link', type: 'button', onclick: raiseCarePlans }, "Request this month's care plans"),
        el('button', { class: 'link', type: 'button', onclick: exportCsv }, 'Export CSV'))),
    el('div', { id: 'list' }, listFor.payments())],
    history: () => {
      const days = new Map();
      data.activity.forEach((a) => {
        const k = iso(new Date(a.at));
        if (!days.has(k)) days.set(k, []);
        days.get(k).push(a);
      });
      if (!days.size) return [el('p', { class: 'empty' }, 'Everything you or your site does is logged here.')];
      const name = (k) => (k === today() ? 'Today' : k === addDays(-1) ? 'Yesterday' : shortDate(k));
      const kind = { enquiries: 'queries', clients: 'clients', payments: 'payments' };
      return [
        ...[...days].map(([k, items]) => el('section', { class: 'day' }, el('h2', {}, name(k)),
          el('ul', { class: 'log' }, items.map((a) => el('li', {}, icon(kind[a.entity] || 'history'), el('span', {}, a.summary),
            el('time', { class: 'num', datetime: a.at }, new Date(a.at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }))))))),
        moreHistory && el('button', {
          class: 'btn', type: 'button',
          onclick: (e) => run(e.currentTarget, async () => {
            const older = await store.activity(data.activity.at(-1).id);
            moreHistory = older.length === ACTIVITY_PAGE;
            data.activity.push(...older); render();
          }),
        }, 'Load older'),
      ];
    },
  };

  const raiseCarePlans = (e) => run(e.currentTarget, async () => {
    const due = data.clients.filter((c) => c.status === 'active' && Number(c.monthly_fee) > 0).length;
    if (!due) return toast('No active client has a monthly fee set.');
    const n = await store.raiseCarePlans(today(), addDays(7));
    await refresh();
    toast(n ? `${plural(n, 'payment', 'payments')} added, due ${shortDate(addDays(7))}` : "This month's are already added");
  });

  const exportCsv = () => {
    // A leading = + - @ would run as a formula in Excel, so neutralise it.
    const cell = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
    const head = ['Client', 'Business', 'Description', 'Type', 'Amount (ZAR)', 'Due', 'Paid', 'Method', 'Reference', 'Status'];
    const rows = data.payments.map((p) => {
      const c = clientOf(p.client_id) || {};
      return [c.name, c.business, p.description, p.kind, p.amount, p.due_date, p.paid_on, p.method, p.reference, payState(p)];
    });
    const blob = new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `frontline-payments-${today()}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const TABS = { overview: 'Overview', queries: 'Queries', clients: 'Clients', payments: 'Payments', history: 'History' };
  const render = () => {
    const fresh = data.enquiries.filter((q) => q.status === 'new').length;
    document.title = `${fresh ? `(${fresh}) ` : ''}${TABS[ui.tab]} · Frontline Admin`;
    app.className = 'shell';
    app.replaceChildren(
      el('nav', { class: 'nav', 'aria-label': 'Sections' },
        el('p', { class: 'brand' }, 'frontline.'),
        Object.entries(TABS).map(([key, label]) => el('button', {
          type: 'button', class: 'nav__item', 'aria-current': ui.tab === key ? 'page' : null, onclick: () => go(key),
        }, icon(key), el('span', {}, label), key === 'queries' && fresh > 0 && el('b', { class: 'badge', 'aria-label': `${fresh} new` }, fresh)))),
      el('main', {},
        el('header', { class: 'top' }, el('h1', {}, TABS[ui.tab]),
          DEMO && el('span', { class: 'demo' }, 'Demo data'),
          el('button', { class: 'link', type: 'button', onclick: (e) => run(e.currentTarget, async () => { await refresh(); toast('Up to date'); }) }, 'Refresh'),
          signOut && el('button', { class: 'link', type: 'button', onclick: signOut }, 'Sign out')),
        screens[ui.tab]().filter(Boolean)));
  };

  // ---------- edit sheets ----------
  const openSheet = (title, ...body) => {
    sheet.replaceChildren(
      el('header', { class: 'sheet__head' }, el('h2', { id: 'sheet-title' }, title),
        el('button', { class: 'link', type: 'button', onclick: () => sheet.close() }, 'Close')),
      ...body.flat().filter(Boolean));
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
  };
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  sheet.addEventListener('close', () => document.body.append(toastEl));

  const SERVICES = ['Static website', 'Dynamic website', 'Web app', 'Android or iOS app', 'Remote computer help', 'Not sure yet'];
  const opt = (value, label = cap(value)) => ({ value, label });
  const field = (f, value) => {
    const id = 'f-' + f.name;
    const common = { id, name: f.name, required: f.required, maxlength: f.max };
    let input;
    if (f.options) {
      const options = f.options.some((o) => o.value === (value ?? '')) || value == null ? f.options : [opt(value, value), ...f.options];
      input = el('select', common, options.map((o) => el('option', { value: o.value }, o.label)));
      input.value = value ?? options[0]?.value ?? '';
    } else if (f.type === 'textarea') input = el('textarea', { ...common, rows: 3, value });
    else input = el('input', { ...common, type: f.type || 'text', value, min: f.min, step: f.type === 'number' ? '0.01' : null, inputmode: f.type === 'number' ? 'decimal' : null, placeholder: f.hint });
    return el('div', { class: 'field' + (f.wide ? ' field--wide' : '') }, el('label', { for: id }, f.label), input);
  };
  const editForm = (table, rec, fields, seed = {}, after) => {
    const source = rec || seed;
    const save = el('button', { class: 'btn btn--solid', type: 'submit' }, 'Save');
    return el('form', {
      class: 'form',
      onsubmit: (e) => {
        e.preventDefault();
        const input = new FormData(e.currentTarget);
        const out = {};
        fields.forEach((f) => {
          const v = String(input.get(f.name) ?? '').trim();
          out[f.name] = f.type === 'number' ? Number(v || 0) : v || null;
        });
        run(save, async () => {
          await store.save(table, rec?.id, out);
          await refresh(); sheet.close(); toast('Saved');
          if (after) after();
        });
      },
    }, fields.map((f) => field(f, source[f.name])), el('div', { class: 'form__end field--wide' }, save, rec && deleteButton(table, rec)));
  };
  // Two taps: the first arms the button, the second deletes.
  const deleteButton = (table, rec) => {
    let armed = false;
    return el('button', {
      class: 'link link--danger', type: 'button',
      onclick: (e) => {
        const btn = e.currentTarget;
        if (!armed) { armed = true; btn.textContent = "Tap again to delete. Can't be undone."; return; }
        run(btn, async () => { await store.remove(table, rec.id); await refresh(); sheet.close(); toast('Deleted'); });
      },
    }, 'Delete');
  };

  const openEnquiry = (q) => {
    const fields = [
      ...(q ? [] : [
        { name: 'name', label: 'Name', required: true, max: 120 }, { name: 'business', label: 'Business', max: 160 },
        { name: 'email', label: 'Email', type: 'email', required: true, max: 200 },
        { name: 'package', label: 'Service', options: SERVICES.map((s) => opt(s, s)) },
        { name: 'message', label: 'What they need', type: 'textarea', wide: true, max: 5000 }]),
      { name: 'status', label: 'Status', options: ['new', 'contacted', 'quoted', 'won', 'lost'].map((s) => opt(s)) },
      { name: 'notes', label: 'Private notes', type: 'textarea', wide: true, max: 5000 },
    ];
    if (!q) return openSheet('Add query', editForm('enquiries', null, fields));
    const made = clientOf(q.client_id);
    openSheet(q.name,
      el('dl', { class: 'facts' }, [['Business', q.business], ['Email', q.email], ['Location', q.country], ['Wants', q.package], ['Received', new Date(q.created_at).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })]]
        .filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))),
      q.message && el('blockquote', {}, q.message),
      el('div', { class: 'actions' },
        el('a', { class: 'btn btn--solid', href: mailto(q.email, `Your website enquiry${q.business ? ': ' + q.business : ''}`, `Hi ${q.name.split(' ')[0]},\n\nThanks for getting in touch.\n\n`) }, 'Reply by email'),
        made ? el('button', { class: 'btn', type: 'button', onclick: () => openClient(made) }, 'Open client')
          : el('button', {
            class: 'btn', type: 'button',
            onclick: (e) => run(e.currentTarget, async () => { const id = await store.convert(q.id, today()); await refresh(); openClient(clientOf(id)); toast('Client created'); }),
          }, 'Make client')),
      editForm('enquiries', q, fields));
  };

  const openClient = (c) => {
    const fields = [
      { name: 'name', label: 'Name', required: true, max: 120 }, { name: 'business', label: 'Business', max: 160 },
      { name: 'email', label: 'Email', type: 'email', max: 200 }, { name: 'phone', label: 'Phone', type: 'tel', max: 40 },
      { name: 'service', label: 'Service', options: SERVICES.map((s) => opt(s, s)) },
      { name: 'status', label: 'Status', options: ['active', 'paused', 'past'].map((s) => opt(s)) },
      { name: 'start_date', label: 'Client since', type: 'date', required: true },
      { name: 'monthly_fee', label: 'Care plan per month (R)', type: 'number', min: 0 },
      { name: 'site_url', label: 'Website', type: 'url', max: 300, hint: 'https://', wide: true },
      { name: 'notes', label: 'Private notes', type: 'textarea', wide: true, max: 5000 },
    ];
    if (!c) return openSheet('Add client', editForm('clients', null, fields, { start_date: today(), monthly_fee: 0 }));
    const pays = data.payments.filter((p) => p.client_id === c.id);
    const paid = pays.filter((p) => p.paid_on), owed = pays.filter((p) => !p.paid_on);
    openSheet(c.name,
      el('div', { class: 'actions' },
        c.email && el('a', { class: 'btn btn--solid', href: mailto(c.email, '', `Hi ${c.name.split(' ')[0]},\n\n`) }, 'Email'),
        /^https?:\/\//i.test(c.site_url || '') && el('a', { class: 'btn', href: c.site_url, target: '_blank', rel: 'noopener noreferrer' }, 'Open site'),
        el('button', { class: 'btn', type: 'button', onclick: () => openPayment(null, c.id) }, 'Add payment')),
      el('h3', {}, 'Payments'),
      el('p', { class: 'total' }, 'Paid ', el('b', { class: 'num' }, money(sum(paid))), ' · Owed ', el('b', { class: 'num' }, money(sum(owed)))),
      pays.length > 0 && list(pays.map(paymentRow)),
      el('h3', {}, 'Details'), editForm('clients', c, fields));
  };

  const METHODS = ['EFT', 'Card', 'PayPal', 'Wise', 'Cash'];
  const openPayment = (p, clientId) => {
    if (!data.clients.length) return toast('Add a client first.', true);
    const fields = [
      { name: 'client_id', label: 'Client', wide: true, options: data.clients.map((c) => opt(c.id, c.business ? `${c.name} · ${c.business}` : c.name)) },
      { name: 'description', label: 'For', required: true, max: 200, wide: true, hint: 'Website deposit (50%)' },
      { name: 'amount', label: 'Amount (R)', type: 'number', required: true, min: '0.01' },
      { name: 'kind', label: 'Type', options: ['deposit', 'final', 'milestone', 'care plan', 'support', 'other'].map((k) => opt(k)) },
      { name: 'due_date', label: 'Due', type: 'date', required: true },
      { name: 'paid_on', label: 'Paid on (blank = unpaid)', type: 'date' },
      { name: 'method', label: 'Method', options: [opt('', 'Not set'), ...METHODS.map((m) => opt(m, m))] },
      { name: 'reference', label: 'Reference', max: 120 },
    ];
    if (!p) return openSheet('Add payment', editForm('payments', null, fields, { client_id: clientId, due_date: addDays(7) }));
    const c = clientOf(p.client_id);
    const how = el('select', { 'aria-label': 'How it was paid' }, METHODS.map((m) => el('option', { value: m }, m)));
    openSheet(`${money(p.amount)} · ${c?.name || 'Client'}`,
      !p.paid_on && el('div', { class: 'actions' }, how,
        el('button', {
          class: 'btn btn--solid', type: 'button',
          onclick: (e) => run(e.currentTarget, async () => { await store.save('payments', p.id, { paid_on: today(), method: how.value }); await refresh(); sheet.close(); toast(`${money(p.amount)} received`); }),
        }, 'Mark paid today'),
        c?.email && el('a', { class: 'btn', href: mailto(c.email, `Payment reminder: ${p.description}`, `Hi ${c.name.split(' ')[0]},\n\nA quick reminder that ${money(p.amount).replace(/\u00a0/g, ' ')} for "${p.description}" ${payState(p) === 'overdue' ? 'was' : 'is'} due on ${shortDate(p.due_date)}.\n\nIf you've already paid, please ignore this.\n\nKind regards\nAdriaan\nFrontline Digital`) }, 'Email reminder')),
      editForm('payments', p, fields));
  };

  // ---------- sign in ----------
  const gate = (title, ...body) => {
    document.title = 'Frontline Admin';
    app.className = 'gate';
    app.replaceChildren(el('div', { class: 'gate__card' }, el('p', { class: 'brand' }, 'frontline.'), el('h1', {}, title), ...body));
  };
  const setup = () => gate('Not connected yet',
    el('p', {}, 'Add your Supabase URL and publishable key to supabase-config.js, then reload.'),
    el('a', { class: 'btn btn--solid', href: '?demo' }, 'Try it with demo data'));

  const startLive = () => {
    const db = window.supabase.createClient(cfg.url, cfg.key);
    let userId = null, recovering = false;
    signOut = async () => { if (sheet.open) sheet.close(); await db.auth.signOut({ scope: 'local' }); };

    const signIn = () => {
      const email = field({ name: 'email', label: 'Email', type: 'email', required: true });
      const pass = field({ name: 'password', label: 'Password', type: 'password', required: true });
      email.querySelector('input').autocomplete = 'username';
      pass.querySelector('input').autocomplete = 'current-password';
      const btn = el('button', { class: 'btn btn--solid', type: 'submit' }, 'Sign in');
      gate('Sign in', el('form', {
        class: 'form form--single',
        onsubmit: (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          run(btn, async () => {
            const { error } = await db.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
            if (error) throw error;
          });
        },
      }, email, pass, btn),
      el('button', {
        class: 'link', type: 'button',
        onclick: (e) => run(e.currentTarget, async () => {
          const input = email.querySelector('input');
          if (!input.reportValidity()) return;
          const { error } = await db.auth.resetPasswordForEmail(input.value, { redirectTo: location.origin + location.pathname });
          if (error) throw error;
          toast('If that account exists, a reset link is on its way.');
        }),
      }, 'Forgot password?'));
    };

    const newPassword = () => {
      const pass = field({ name: 'password', label: 'New password (12+ characters)', type: 'password', required: true });
      Object.assign(pass.querySelector('input'), { autocomplete: 'new-password', minLength: 12 });
      const btn = el('button', { class: 'btn btn--solid', type: 'submit' }, 'Set password');
      gate('Choose a new password', el('form', {
        class: 'form form--single',
        onsubmit: (e) => {
          e.preventDefault();
          const password = new FormData(e.currentTarget).get('password');
          run(btn, async () => {
            const { error } = await db.auth.updateUser({ password });
            if (error) throw error;
            recovering = false; await enter();
          });
        },
      }, pass, btn));
    };

    const enter = async () => {
      gate('Loading…');
      try {
        const { data: ok, error } = await db.rpc('is_admin');
        if (error) throw error;
        if (!ok) return gate('No access', el('p', {}, "This account isn't an admin. Run make-admin.sql with this email."), el('button', { class: 'btn', type: 'button', onclick: signOut }, 'Sign out'));
        store = liveStore(db);
        await refresh();
      } catch (err) {
        console.error(err);
        gate("Couldn't load", el('p', {}, explain(err)), el('button', { class: 'btn btn--solid', type: 'button', onclick: enter }, 'Try again'),
          el('button', { class: 'link', type: 'button', onclick: signOut }, 'Sign out'));
      }
    };

    // Supabase calls inside this callback can deadlock, so defer them.
    db.auth.onAuthStateChange((event, session) => setTimeout(() => {
      if (event === 'PASSWORD_RECOVERY') { recovering = true; userId = session?.user.id; return newPassword(); }
      if (recovering) return;
      const next = session?.user.id || null;
      if (event !== 'INITIAL_SESSION' && next === userId) return; // token refresh
      userId = next;
      if (next) enter();
      else { data = { enquiries: [], clients: [], payments: [], activity: [] }; signIn(); }
    }));

    // Pick up new queries when you come back to the tab, unless you're mid-edit.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && store && userId && !sheet.open && app.className === 'shell' && !ui.search) refresh().catch(console.error);
    });
  };

  if (DEMO) { store = demoStore(); refresh(); } else if (!cfg.url || !cfg.key) setup(); else startLive();
})();
