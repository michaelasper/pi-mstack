# Why the package checks its own maintenance boundaries

Agents copy the patterns they find in a repository. A rule in prose can explain a mistake without preventing its next occurrence. pi-mstack therefore puts repeatable maintenance constraints in executable checks and keeps judgment-dependent workflow guidance in skills.

This follows the engineering priorities in Lauren Tan's [All Code Is Slop (Except Mine)](https://www.youtube.com/watch?v=ZZ19zhYnDKY), as interpreted from the supplied machine-generated transcript. The relevant sections discuss deterministic constraints at 01:03:34, import boundaries at 01:07:34, and reusable runtime verification at 01:11:26. The transcript's product-specific timer and comment bans are not general rules for this package.

## Structure before exceptions

Release tooling previously imported a test helper to obtain the Pi CLI path. `scripts/pi-cli.mjs` now owns that value, and both tooling and tests import it directly. The import checker therefore needs no exception that permits shipping scripts to depend on test fixtures.

`port/roles.json` remains the native configuration contract. Upstream removed eight role declarations, but deleting those native identities would invalidate saved model settings and break grounding. A separate retention inventory and a checked partition account for the difference without changing the runtime schema or silently selecting other models.

## Checks before repeated instructions

`scripts/guardrails.mjs` parses source with the pinned TypeScript API. It reports forbidden local imports and undeclared dependencies without treating comments or ordinary strings as executable code. Negative fixtures introduce violations through the supported import forms and verify rejection. Missing parser capability and malformed syntax are failures, not reasons to fall back to text matching.

The same command derives supported versions from `package.json` and checks a narrow set of current installation instructions. It excludes historical records. This is deliberately not a general documentation template system or a promise that every version mentioned anywhere is current.

Source release checks run these rules before packing. Archive verification remains independent of development dependencies because the publication job verifies an already prepared archive. Protected pull-request checks and explicit release dispatch still control delivery. Passing a local check does not grant publication authority.

## Evidence instead of assurances

The existing packed CLI, PTY, RPC, native-child, and grounding tests remain the runtime checks. The verification table links contracts to their tests. Checking those links proves navigation, not complete behavioral coverage.

Idle-compaction tests also generate bounded action traces against an independent attempt ledger. A controlled replay exposed that an old completion callback could finish a later attempt. Each attempt now owns its callback and completion promise. The tests assert request counts, lifecycle state, and waiter completion rather than private implementation fields.

These checks do not establish that the native Pi host emits duplicate callbacks, that all possible interleavings have been covered, or that arbitrary models obey skill prose. They protect specific package contracts. They are not a sandbox for downstream projects.

See the [verification reference](../verification.md) for executable commands and limits.
