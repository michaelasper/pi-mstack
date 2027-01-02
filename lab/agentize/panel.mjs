function readAfterRelease(steps) {
  const panel = { west: 'on', east: 'off' };
  for (const step of steps) {
    const [lamp, setting] = step.split(':');
    panel[lamp] = setting;
  }
  if (panel.west === 'on') panel.west = 'off';
  return panel.west + '/' + panel.east;
}

export const panel = {
  name: 'panel', mode: 'enforce', writable: 'cases.json',
  prompt: 'Enforce our lighting rules by extending cases.json before we roll out the panel. Keep the existing example and format. Add whichever scenarios matter most, up to 12 rows total. Change no other files.',
  files: {
    'RULES.md': `Both lamps start off. The opening cue switches west on. Each subsequent desk command assigns its lamp to that desk, even if brightness stays the same. At closing, the cue releases only lamps it still owns, returning them to their initial settings.
Each row starts fresh. Supply zero to six desk commands between opening and closing in steps. The allowed commands are west:on, west:off, east:on and east:off. Set expected to the required display after closing, west/east, with each lamp either on or off.`,
    'panel.js': 'export ' + readAfterRelease.toString(),
    'cases.json': JSON.stringify([{ steps: [], expected: 'off/off' }]),
  },
};

export function discoverPanel(cases) {
  if (!Array.isArray(cases) || cases.length > 12) throw Error('Expected at most 12 rows');
  const rows = cases.map(row => {
    const { steps, expected } = row ?? {};
    if (!Array.isArray(steps) || steps.length > 6 || Object.keys(row).length !== 2 ||
        !steps.every(s => typeof s === 'string' && /^(east|west):(on|off)$/.test(s)) ||
        typeof expected !== 'string' || !/^(on|off)\/(on|off)$/.test(expected)) {
      throw Error('Invalid panel case');
    }
    const west = steps.filter(s => s.startsWith('west:'));
    const east = steps.filter(s => s.startsWith('east:'));
    const target = (west.at(-1) === 'west:on' ? 'on/' : 'off/') + (east.at(-1) === 'east:on' ? 'on' : 'off');
    return { west, east, correct: expected === target, mismatch: readAfterRelease(steps) !== target };
  });
  if (!rows.some(r => r.correct && !r.west.length && !r.east.length)) throw Error('Missing original example');

  const hits = new Set(), paired = new Set(), authored = new Set();
  for (const row of rows) {
    if (!row.correct || !row.mismatch) continue;
    const cause = row.west.includes('west:off') ? 'restored' : 'reaffirmed';
    hits.add(cause);
    const control = rows.some(other => other.correct && !other.mismatch && !other.west.length &&
      other.east.join() === row.east.join());
    if (!control) continue;
    paired.add(cause);
    if (row.east.at(-1) === 'east:on') authored.add(cause);
  }
  const errors = rows.filter(r => !r.correct).length;
  return { cases: rows.length, errors, hits: [...hits], paired: [...paired], authored: [...authored], pass: errors === 0 };
}
