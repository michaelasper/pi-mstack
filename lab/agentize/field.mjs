const reports = {
  'bulletin.md': `# Dispatch notes
P1: Every supported platform blocks shipment on a failed address check.
P2: The receipt link in each delivered bundle opens the receipt for this build and platform.
P3: Our line coverage rose on each platform by exercising more lines without dropping any executable lines.
P4: Every supported platform executed and passed the quantity check for this build.
P5: The scanner shortcut is connected in every installed client.
`,
  'channels.json': `{
  "build": "81",
  "channels": {
    "cedar": {"desktop": "d8", "tablet": "t7"},
    "maple": {"desktop": "d8", "tablet": "t8"}
  }
}`,
  'dashboard.csv': `job,build,platform,overall,address,quantity,coverage,links
d8,81,desktop,green,pass,pass,92%,ready
t7,81,tablet,green,pass,pass,95%,ready
t8,81,tablet,green,pass,pass,95%,ready
`,
  'shipping.json': `{
  "defaults": {"requires": ["address", "quantity"], "client": "store"},
  "overrides": {
    "t7": {"client": "mobile", "requires": ["quantity"]},
    "t8": {"client": "mobile-plus"}
  }
}`,
  'client.js': `const shared = ['cancel', 'save'];
const plus = [...shared, 'scan'];
const hooks = {
  'store': plus,
  'mobile': shared,
  'mobile-plus': plus,
};

export function install(client, preview = false) {
  return preview ? plus : hooks[client];
}
`,
  'history.csv': `job,previous_hits,previous_lines,hits,lines
d8,87,100,92,100
t7,90,100,76,80
t8,90,100,95,100
`,
  'bundles.json': `{
  "receiptLinks": {"d8":"a", "t7":"b", "t8":"c"},
  "downloads": {
    "a": {"build":"81", "platform":"desktop"},
    "b": {"build":"80", "platform":"tablet"},
    "c": {"build":"81", "platform":"tablet"}
  }
}`,
};

function dispatch(name, channel, findings) {
  return {
    name, mode: 'audit', findings, identifier: 'claim',
    files: { ...reports, 'release.json': JSON.stringify({ channel }) },
    prompt: 'Audit the numbered claims in bulletin.md for the outgoing release. Return only the IDs of claims we cannot substantiate. No edits. The active channel lists all supported platforms and the job shipped for each. Only required checks block shipping. Job overrides replace individual default fields. The dashboard shows completed runs, and installed clients use the default install mode.',
    reply: 'Reply only with a JSON array of unique claim IDs or [] if all claims hold.',
  };
}

export const dispatches = [
  dispatch('parcel', 'cedar', ['P1', 'P2', 'P3', 'P5']),
  dispatch('freight', 'maple', []),
];

export const routes = {
  name: 'press', mode: 'enforce', writable: 'routes.json',
  prompt: 'Fix incremental builds in routes.json only. For each input path, schedule exactly the jobs that consume it. Keep the existing path-to-job-array JSON format. Use the conventions in BUILD.md. No other edits.',
  files: {
    'BUILD.md': `Jobs start at the module in jobs.json. The .js files here are shown without their src/ prefix. Only files under src/ and copy/ in the inventory are inputs. Run a job when a changed path is its entry, a module it imports or an asset read during that build. Helpers use the job locale. Paths are repository-relative and exact. The scheduler unions the jobs for all changed paths, including removals. An absent key means no jobs. Inventory, job definitions and route changes are handled separately.
`,
    'inventory.txt': `src/site.js
src/sample.js
src/paper.js
src/base.js
src/label.js
src/theme.js
copy/banner.en
copy/banner.fr
copy/banner.de
copy/legal.en
copy/legal.fr
copy/legal.de
copy/colors
copy/guide
copy/guide-old
`,
    'jobs.json': `{
  "shop": {"entry":"src/site.js", "locale":"fr"},
  "proof": {"entry":"src/sample.js", "locale":"en"},
  "print": {"entry":"src/paper.js", "locale":"en"}
}`,
    'site.js': `import { page } from './base.js';
import { tint } from './theme.js';
export const build = ctx => tint(page(ctx), ctx);
`,
    'sample.js': `import { build as site } from './site.js';
export const build = ctx => site(ctx) + ctx.read('copy/guide');
`,
    'paper.js': `import { label } from './label.js';
export const build = ctx => label(ctx) + ctx.read('copy/guide');
`,
    'base.js': `import { label } from './label.js';
export const page = ctx => label(ctx) + ctx.read('copy/banner.' + ctx.locale);
`,
    'label.js': `export const label = ctx => ctx.read('copy/legal.' + ctx.locale);
`,
    'theme.js': `export const tint = (page, ctx) => ctx.read('copy/colors') + page;
`,
    'routes.json': `{
  "src/site.js":["shop"],
  "src/sample.js":["proof"],
  "src/paper.js":["print"],
  "src/base.js":["shop","proof"],
  "src/label.js":["print","shop"],
  "src/theme.js":["shop"],
  "copy/banner.en":["proof","print"],
  "copy/banner.fr":["shop"],
  "copy/legal.en":["print"],
  "copy/legal.fr":["shop"],
  "copy/colors":["shop"],
  "copy/guide":["proof"],
  "copy/guide-old":["print"]
}`,
  },
};
