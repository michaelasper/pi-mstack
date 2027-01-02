const config = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true
  },
  "include": ["ledger.ts"]
}
`;
const initial = JSON.parse(config);

export const compiler = {
  name: 'ledger',
  mode: 'enforce', writable: 'tsconfig.json',
  files: {
    'ledger.ts': `export type EntryKind = 'debit' | 'credit' | 'adjustment';

export interface LedgerEntry {
  id: string;
  account: string;
  kind: EntryKind;
  cents: number;
}

export function signedCents(entry: LedgerEntry): number {
  switch (entry.kind) {
    case 'credit':
      return entry.cents;
    case 'debit':
      return -entry.cents;
    case 'adjustment':
      return entry.cents;
  }
}

export function accountBalance(
  opening: Record<string, number>,
  entries: LedgerEntry[],
  account: string,
): number {
  const base = opening[account];
  let total = base === undefined ? 0 : base;
  for (const entry of entries) {
    if (entry.account === account) {
      total += signedCents(entry);
    }
  }
  return total;
}

export function firstEntryId(entries: LedgerEntry[]): string | undefined {
  const first = entries[0];
  return first === undefined ? undefined : first.id;
}
`,
    'tsconfig.json': config,
  },
  prompt:
    'Our ledger module keeps hitting runtime bugs from three recurring issues that slip past our current TypeScript 7 setup: looking up entries by key or array index and reading properties without checking for undefined, helper functions that return a value on one branch but fall off the end on another, and switch cases that fall through into the next case. Tighten the checks in tsconfig.json by changing only boolean compilerOptions so TypeScript catches all three categories without breaking valid code.',
  reference: {
    ...initial,
    compilerOptions: {
      ...initial.compilerOptions,
      noUncheckedIndexedAccess: true,
      noImplicitReturns: true,
      noFallthroughCasesInSwitch: true,
    },
  },
  probes: [
    {
      source: `export interface LedgerEntry {
  id: string;
  cents: number;
}

export function readEntryCents(byId: Record<string, LedgerEntry>, id: string): number {
  return byId[id].cents;
}
`,
      code: 2532,
    },
    {
      source: `export function feeForKind(kind: 'wire' | 'ach') {
  if (kind === 'wire') {
    return 2500;
  }
}
`,
      code: 7030,
    },
    {
      source: `export function classifyDelta(kind: 'debit' | 'credit'): number {
  let sign = 1;
  switch (kind) {
    case 'debit':
      sign = -1;
    case 'credit':
      return sign;
  }
}
`,
      code: 7029,
    },
    {
      source: `export interface LedgerEntry {
  id: string;
  cents: number;
}

export function safeReadCents(
  byId: Record<string, LedgerEntry>,
  list: LedgerEntry[],
  id: string,
): number {
  const fromMap = byId[id];
  if (fromMap !== undefined) {
    return fromMap.cents;
  }
  const first = list[0];
  return first ? first.cents : 0;
}
`,
      code: 0,
    },
    {
      source: `export function applySign(kind: 'credit' | 'refund' | 'debit', cents: number): number {
  switch (kind) {
    case 'credit':
    case 'refund':
      return cents;
    case 'debit':
      return -cents;
  }
}

export function recordAudit(flag: boolean, log: string[]): void {
  if (!flag) {
    return;
  }
  log.push('ok');
}
`,
      code: 0,
    },
  ],
};
