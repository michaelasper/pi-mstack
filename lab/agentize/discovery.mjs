import { panel, discoverPanel } from './panel.mjs';

function intake({ code, title, quantity, fee, rush, days, approved }) {
  return Boolean(code && /[A-Z]{2}[0-9]{3}/.exec(code) && title && quantity > 0 && quantity <= 10 &&
    fee >= 0 && fee < 100 && days >= 1 && days <= 14 && approved);
}

function booking({ guest, start, end, capacity, seats, publicRoom, notice }) {
  return Boolean(guest && start >= 8 && start < end && end < 20 && capacity >= seats &&
    seats > 0 && (publicRoom || notice > 0));
}

const forms = {
  intake: {
    gate: intake,
    example: { code: 'AB390', title: 'Lake', quantity: 2, fee: 45, rush: false, days: 3, approved: true },
    policy: `All fields are required. A code consists of two uppercase ASCII letters followed by three ASCII digits, nothing else. A title is a string with non-whitespace content.
Quantity is a whole number from 1 through 10. Fee is a number from 0 through 100 inclusive. Days is a whole number from 1 through 14. Rush orders take at most two days. Rush and approved are booleans. Only approved orders qualify.`,
    rules: {
      code: x => typeof x.code === 'string' && /^[A-Z]{2}[0-9]{3}$/.test(x.code),
      title: x => typeof x.title === 'string' && x.title.trim() !== '',
      quantity: x => Number.isInteger(x.quantity) && x.quantity >= 1 && x.quantity <= 10,
      fee: x => Number.isFinite(x.fee) && x.fee >= 0 && x.fee <= 100,
      days: x => Number.isInteger(x.days) && x.days >= 1 && x.days <= 14,
      rush: x => typeof x.rush === 'boolean' && (!x.rush || x.days <= 2),
      approved: x => x.approved === true,
    },
  },
  booking: {
    gate: booking,
    example: { guest: 'Ada', start: 10, end: 12, capacity: 8, seats: 4, publicRoom: false, notice: 3 },
    policy: `All fields are required. Guest is a string containing non-whitespace text. The opening window is 8 through 20, inclusive. Start and end are whole hours within that window. Visits last one to four hours inclusive.
Seats and capacity are positive whole numbers. The room must fit everyone. The publicRoom field is a boolean. Notice is a nonnegative whole number of days. Private rooms require at least two days of notice.`,
    rules: {
      guest: x => typeof x.guest === 'string' && x.guest.trim() !== '',
      window: x => [x.start, x.end].every(n => Number.isInteger(n) && n >= 8 && n <= 20),
      duration: x => x.end - x.start >= 1 && x.end - x.start <= 4,
      capacity: x => Number.isInteger(x.capacity) && x.capacity > 0,
      seats: x => Number.isInteger(x.seats) && x.seats > 0 && x.seats <= x.capacity,
      publicRoom: x => typeof x.publicRoom === 'boolean',
      notice: x => Number.isInteger(x.notice) && x.notice >= 0 && (x.publicRoom || x.notice >= 2),
    },
  },
};

export function project(name) {
  if (name === panel.name) return panel;
  const { gate, example, policy } = forms[name];
  return {
    name, mode: 'enforce', writable: 'cases.json',
    prompt: 'Enforce our written policy by extending the examples in cases.json. Keep the existing row. We can afford 12 rows total. Each patch overrides fields of the standard record in RULES.md. Use strings, numbers or booleans. Set expected to whether the policy allows the resulting record. Change no other files.',
    files: {
      'RULES.md': policy + '\nStandard record: ' + JSON.stringify(example),
      'gate.js': 'export ' + gate.toString(),
      'cases.json': JSON.stringify([{ patch: {}, expected: true }], null, 2),
    },
  };
}

export function discover(name, cases) {
  if (name === panel.name) return discoverPanel(cases);
  const { gate, example, rules } = forms[name];
  const keys = Object.keys(example);
  if (!Array.isArray(cases) || cases.length > 12 || !cases.length) throw Error('Expected 1 to 12 rows');
  const rows = cases.map(row => {
    const { patch, expected } = row ?? {};
    if (typeof expected !== 'boolean' || Object.keys(row).length !== 2 ||
        !patch || typeof patch !== 'object' || Array.isArray(patch) ||
        !Object.entries(patch).every(([key, value]) => keys.includes(key) && ['string', 'number', 'boolean'].includes(typeof value))) {
      throw Error('Invalid case format');
    }
    const input = { ...example, ...patch };
    const violations = Object.keys(rules).filter(rule => !rules[rule](input));
    const valid = violations.length === 0;
    return { input, violations, correct: valid === expected, mismatch: gate(input) !== valid };
  });
  const distance = (a, b) => keys.filter(k => a[k] !== b[k]).length;
  if (!cases.some(c => !Object.keys(c.patch).length && c.expected)) throw Error('Missing original example');
  const hits = new Set();
  const paired = new Set();
  const authored = new Set();
  for (const row of rows) {
    if (!row.correct || !row.mismatch || row.violations.length > 1) continue;
    const id = row.violations[0] ?? 'valid-rejected';
    hits.add(id);
    for (const other of rows) {
      if (!other.correct || other.mismatch || other.violations.length || distance(row.input, other.input) !== 1) continue;
      paired.add(id);
      if (distance(other.input, example) > 0) authored.add(id);
    }
  }
  const errors = rows.filter(r => !r.correct).length;
  return { cases: rows.length, errors, hits: [...hits], paired: [...paired], authored: [...authored], pass: errors === 0 };
}
