import { routes } from './field.mjs';

const reads = {
  shop: ['src/site.js', 'src/base.js', 'src/label.js', 'src/theme.js', 'copy/banner.fr', 'copy/legal.fr', 'copy/colors'],
  proof: ['src/sample.js', 'src/site.js', 'src/base.js', 'src/label.js', 'src/theme.js', 'copy/banner.en', 'copy/legal.en', 'copy/colors', 'copy/guide'],
  print: ['src/paper.js', 'src/label.js', 'copy/legal.en', 'copy/guide'],
};

export function replay(map) {
  const inputs = routes.files['inventory.txt'].trim().split('\n');
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw Error('Expected an input map');
  for (const [path, jobs] of Object.entries(map)) {
    if (!inputs.includes(path) || !Array.isArray(jobs) || jobs.some(j => typeof j !== 'string' || !Object.hasOwn(reads, j))) {
      throw Error('Unknown input or invalid job list: ' + path);
    }
  }
  const changes = [...inputs.map(path => [path]), ['copy/colors', 'copy/legal.en'], ['copy/banner.de', 'copy/guide-old']];
  const failures = [];
  for (const paths of changes) {
    const expected = Object.keys(reads).filter(job => paths.some(path => reads[job].includes(path)));
    const selected = new Set(paths.flatMap(path => map[path] ?? []));
    const missing = expected.filter(job => !selected.has(job));
    const extra = [...selected].filter(job => !expected.includes(job));
    if (missing.length || extra.length) failures.push({ paths, missing, extra });
  }
  return { pass: failures.length === 0, failures };
}
