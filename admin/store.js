// Data access. Two stores with the same methods: live (Supabase) and demo (in memory, invented data).
(() => {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const ACTIVITY_PAGE = 100;

  function liveStore(db) {
    const unwrap = ({ data, error }) => { if (error) throw error; return data; };
    // The API returns at most 1000 rows per call, so page through.
    const all = async (table, order) => {
      const rows = [];
      for (;;) {
        const page = unwrap(await db.from(table).select('*')
          .order(order, { ascending: false }).order('id').range(rows.length, rows.length + 999));
        rows.push(...page);
        if (page.length < 1000) return rows;
      }
    };
    return {
      async load() {
        const [enquiries, clients, payments, activity] = await Promise.all([
          all('enquiries', 'created_at'), all('clients', 'created_at'), all('payments', 'due_date'), this.activity(),
        ]);
        return { enquiries, clients, payments, activity };
      },
      activity: async (beforeId) => {
        let q = db.from('activity').select('*').order('id', { ascending: false }).limit(ACTIVITY_PAGE);
        if (beforeId) q = q.lt('id', beforeId);
        return unwrap(await q);
      },
      save: async (table, id, row) => unwrap(await (id
        ? db.from(table).update(row).eq('id', id)
        : db.from(table).insert(row)).select().single()),
      remove: async (table, id) => { unwrap(await db.from(table).delete().eq('id', id).select().single()); },
      convert: async (id, today) => unwrap(await db.rpc('convert_enquiry', { p_id: id, p_today: today })),
      raiseCarePlans: async (month, due) => unwrap(await db.rpc('raise_care_plans', { p_month: month, p_due: due })),
    };
  }

  function demoStore() {
    const now = new Date();
    const day = (offset) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
    const month = (back, d) => iso(new Date(now.getFullYear(), now.getMonth() - back, d));
    const stamp = (offset, h = 0) => new Date(now - (-offset * 24 + h) * 36e5).toISOString();
    let seq = 0;
    const uid = () => 'demo-' + (++seq);
    const client = (name, business, service, monthly_fee, started, extra = {}) => ({
      id: uid(), created_at: started + 'T09:00:00Z', name, business, email: '',
      phone: '', country: 'South Africa', service, status: 'active', start_date: started, monthly_fee, site_url: '', notes: '', ...extra,
    });
    const clients = [
      client('Sample Client A', 'Example Plumbing', 'Dynamic website', 400, day(-6)),
      client('Sample Client B', 'Example Guesthouse', 'Static website', 400, month(2, 10)),
      client('Sample Client C', 'Example Tutoring', 'Web app', 0, month(3, 4)),
      client('Sample Client D', 'Example Garage', 'Static website', 0, month(5, 12), { status: 'past' }),
    ].map((c, i) => ({ ...c, email: `client-${'abcd'[i]}@example.com` }));
    const [a, b, c, d] = clients;
    const pay = (cl, description, kind, amount, due_date, paid_on = null, method = null) => ({
      id: uid(), created_at: due_date + 'T08:00:00Z', client_id: cl.id, description, kind, amount, due_date, paid_on, method, reference: '', period: null,
    });
    const payments = [
      pay(a, 'Website deposit (50%)', 'deposit', 900, day(-5), day(-4), 'EFT'),
      pay(a, 'Website balance (50%)', 'final', 900, day(5)),
      pay(b, 'Care plan', 'care plan', 400, day(-9)),
      pay(b, 'Care plan', 'care plan', 400, month(1, 1), month(1, 3), 'EFT'),
      pay(b, 'Website balance (50%)', 'final', 600, month(2, 20), month(2, 21), 'EFT'),
      pay(b, 'Website deposit (50%)', 'deposit', 600, month(2, 10), month(2, 10), 'EFT'),
      pay(c, 'Web app milestone 3 (30%)', 'milestone', 720, month(1, 15), month(1, 16), 'PayPal'),
      pay(c, 'Web app milestone 2 (30%)', 'milestone', 720, month(2, 15), month(2, 18), 'PayPal'),
      pay(c, 'Web app milestone 1 (40%)', 'milestone', 960, month(3, 4), month(3, 4), 'PayPal'),
      pay(d, 'Website balance (50%)', 'final', 300, month(4, 2), month(4, 2), 'EFT'),
      pay(d, 'Website deposit (50%)', 'deposit', 300, month(5, 12), month(5, 13), 'EFT'),
    ];
    const enquiry = (letter, business, pkg, message, ago, status = 'new', client_id = null) => ({
      id: uid(), created_at: stamp(-ago, 2), name: 'Sample Lead ' + letter, business, email: `lead-${letter.toLowerCase()}@example.com`,
      country: 'South Africa · UTC+2', package: pkg, message, status, notes: '', client_id,
    });
    const enquiries = [
      enquiry('1', 'Example Bakery', 'Dynamic website — from R1 800', 'Demo message: we take orders by phone and want an online menu with an order form.', 0),
      enquiry('2', 'Example Salon', 'Static website — from R600', 'Demo message: need a simple page with prices and a map.', 1),
      enquiry('3', 'Example Fitness', 'Android or iOS app — from R2 900', 'Demo message: a small booking app for my classes.', 4, 'quoted'),
      enquiry('4', 'Example Electrical', 'Remote computer help', 'Demo message: laptop is very slow.', 6, 'contacted'),
      enquiry('5', 'Example Plumbing', 'Dynamic website — from R1 800', 'Demo message: site with a call-out form.', 9, 'won', a.id),
      enquiry('6', 'Example Tours', 'Not sure yet — advise me', 'Demo message: just comparing prices.', 15, 'lost'),
    ];
    const T = { enquiries, clients, payments, activity: [] };
    const log = (entity, summary, at = new Date().toISOString()) => T.activity.unshift({ id: ++seq, at, entity, summary });
    [
      ['clients', 'New client: Sample Client A', stamp(-6)],
      ['payments', 'Payment received R900.00 · Sample Client A', stamp(-4)],
      ['enquiries', 'Query from Sample Lead 3: new → quoted', stamp(-3)],
      ['enquiries', 'New query from Sample Lead 2', stamp(-1, 2)],
      ['enquiries', 'New query from Sample Lead 1', stamp(0, 2)],
    ].forEach((x) => log(...x));
    const copy = (x) => JSON.parse(JSON.stringify(x));
    const label = { enquiries: 'query', clients: 'client', payments: 'payment' };
    const defaults = {
      enquiries: { status: 'new', client_id: null }, clients: { status: 'active', monthly_fee: 0 }, payments: { paid_on: null, method: null, period: null },
    };
    return {
      load: async () => copy(T),
      activity: async (beforeId) => copy(beforeId ? [] : T.activity),
      async save(table, id, row) {
        let rec = id && T[table].find((r) => r.id === id);
        if (rec) Object.assign(rec, row);
        else T[table].unshift(rec = { id: uid(), created_at: new Date().toISOString(), ...defaults[table], ...row });
        log(table, `${id ? 'Updated' : 'Added'} ${label[table]}: ${rec.name || rec.description}`);
        return copy(rec);
      },
      async remove(table, id) {
        if (table === 'clients' && T.payments.some((p) => p.client_id === id)) throw Object.assign(new Error('in use'), { code: '23503' });
        T[table] = T[table].filter((r) => r.id !== id);
        log(table, `Deleted ${label[table]}`);
      },
      async convert(id, today) {
        const q = T.enquiries.find((r) => r.id === id);
        const made = await this.save('clients', null, {
          name: q.name, business: q.business, email: q.email, country: q.country, service: q.package, start_date: today,
        });
        Object.assign(q, { status: 'won', client_id: made.id });
        return made.id;
      },
      async raiseCarePlans(m, due) {
        const period = m.slice(0, 7) + '-01';
        const need = T.clients.filter((x) => x.status === 'active' && x.monthly_fee > 0
          && !T.payments.some((p) => p.client_id === x.id && p.period === period));
        need.forEach((x) => T.payments.unshift({ ...pay(x, 'Care plan', 'care plan', x.monthly_fee, due), period }));
        if (need.length) log('payments', `Requested ${need.length} care-plan payments`);
        return need.length;
      },
    };
  }

  window.FrontlineStore = { liveStore, demoStore, iso, ACTIVITY_PAGE };
})();
