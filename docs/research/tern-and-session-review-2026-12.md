# Tern and Pi session review — December 5, 2026

## Keep Pi in the terminal; put the review beside it

The source was the changelog embedded in the installed Tern executable (`tern --version`: 0.9.43, c2ec30d), cross-checked against `tern docs guide/agents` and `tern open --help`. The notes are versioned, not dated: a November 6 local session records 0.9.12, and the Tern update log records 0.9.17 on November 11 and 0.9.43 on December 5. This brackets the local upgrade window, not a claim about every public release date.

1. **Use the file and Git blocks first.** 0.9.19 added stepping through unstaged/staged changes from the Branch widget; 0.9.29 added persistent line and range comments. Have Pi end a review with real `path:line` references. From a shell in the same Tern workspace, `tern open --preview path/to/file.ts:42` opens a reusable preview without taking focus. This works without routing Pi through a new provider. Do not open a block for every tool call, or send local paths from an unrelated SSH workspace.
2. **Try ACP in one tab, not as the new default.** `pi-acp` is on PATH here. In Settings → Agents → Custom agents, try that executable as a stdio ACP agent. Compare a read, a cancellable turn, and a permission prompt with ordinary Pi; verify the same project trust boundary and that cancelling leaves no running tool. Test needs-attention delivery with Tern in the background before relying on it. Keep the terminal profile if custom commands, approvals, or resume differ. No ACP parity or notification delivery was assumed or tested in this review.
3. **Don't build around omp-only features.** The 0.9.28 jobs tray, 0.9.29 session links, and 0.9.40–43 threaded/folded work and chat recovery are not evidence that a Pi PTY supports those surfaces. Don't emit fake omp links or maintain a second transcript to emulate them. The existing local session-label extension is scoped to Herdr; leave it scoped there rather than invoking Herdr for every Tern event.

## What the sessions changed

Reviewed structured events in 23 top-level Pi session files with activity between November 6 00:00 UTC and December 6 06:59 UTC. Counted by event timestamp, not file modification time; excluded nested worker artifacts. The sample is sparse outside the first half of November. Counts describe recorded tool results, not unique users or independently reproduced bugs. No transcripts or prompts are included here.

Three error results referenced the same nonexistent package-root `docs/harness/pi.md`. Another tried the global `skills/unslop` location. The files are shipped: the adapter and sibling skills live under **generated/** in the package that owns the active mode. This is a discovery failure, not a reason to duplicate resources or relax missing-evidence gates.

The mode prompt now supplies both absolute locations; `/pstack` diagnostics show them for manual recovery too. A packed CLI regression checks the actual installation paths in the model request in both print and JSON modes. On the next session review, count the same two missing-path signatures **after deployment** rather than treating unrelated filesystem failures as regressions.
