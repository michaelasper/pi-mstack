---
name: agentize-codebase
description: Use when a repository needs strict language-specific coding standards for agents, a lint debt assessment, or enforceable style rules with tests, CI and a behavior-preserving refactor.
---

# Agentize a codebase

Make the next agent’s mistakes cheap to detect. A rule needs a way to prove it works, not just a paragraph in a prompt.

## Choose the boundary

Honor an explicit choice and scope. Otherwise ask once and wait: “Should I **audit** with temporary checks and show the cost first, or **enforce** the rules, install the checks and refactor the code?” Treat “show me first” as audit. If instructions conflict, clarify before writing.

- **Audit:** Build and run candidate checks in a disposable copy outside the project. Return the report and reproducible config or patch in the response. Do not change the original checkout, Git metadata, dependencies, CI or agent instructions. Stop after the report and offer enforcement. A large count is not permission to fix it.
- **Enforce:** Measure first, then implement the guide, tests, gates and cleanup in the agreed scope. Do not publish, push, change public behavior or upgrade language targets without separate approval.

For either path, respect repository instructions and existing edits. Inspect scripts before running them. Keep caches, installs and generated output isolated during trials. Do not copy secrets, use live services or upload private code. Ask before unapproved installs, external writes or costly runs. If isolation or tooling is unavailable, report the gap instead of falling back to an in-place audit.

## Research the actual codebase

1. Map workspaces, languages (including SQL, scripts and config), framework boundaries, pinned compilers/runtimes, lockfiles, supported versions, existing rules, verification commands and CI. Sample hot paths, tests and repeated review corrections. Identify owned, generated and vendored files by provenance; keep generators and integration checks covered. State which revision and local edits the trial represents.
2. For **each scoped language**, consult version-matched primary sources: official language idioms, compiler diagnostics, framework guidance and the installed linter’s rule catalog. Cite links or local documentation paths, versions and relevant sections. Check applicability against real examples here. Record why a recommendation fits, conflicts or is deferred. If offline, use installed references; label unverified proposals and keep them out of blocking gates.
3. Propose a strict policy for correctness, types, errors, resource lifetimes, concurrency, module boundaries, tests and formatting where relevant. Include domain invariants from the project. Prefer compiler → existing formatter/linter → focused static check or behavioral test → explicit **review**. Avoid overlapping tools. Evaluate strict presets rule by rule; document disabled rules and trade-offs. Do not equate enabling every switch with rigor.

## Build the trial and measure

Run current checks unchanged, then candidate checks with fixes disabled on the same snapshot. Generate real config, not a list of suggested tools. Apply only the proposed checks to the trial copy; never carry temporary fixtures or trial edits into the measured snapshot. Use the repository’s runner and pinned toolchain. Prove the candidate visits intended files with a known violation and a passing control in the disposable copy. Verify the expected diagnostic, not merely a nonzero exit.

Report commands, versions, elapsed time, exit status and coverage. Separate existing failures, new diagnostics, excluded paths, flaky tests and checks that could not run. Reproduce suspected flakes without retrying to green. For each workspace and rule give affected files, finding counts, severity, representative file:line and remedy. Separate safe mechanical fixes from judgment calls; estimate cleanup by batch. Never count a crashed or empty scan as clean.

**Audit stops here.** Return the trial artifacts as text, research citations, findings and proposed rollout. Ask whether to proceed with enforcement.

## Enforce: build one source of truth

Extend the existing guide or create `docs/reference/style-guide.md`. Link it and the fast verification command from the repository’s agent instructions. Put the rule ID in custom diagnostics with a concrete correction. Map native diagnostics to IDs without rewriting their output.

| ID | Scope and requirement | Exact check | Evidence | Exception |
| --- | --- | --- | --- | --- |
| PY01 | Owned Python: compare with `None` using `is` or `is not` | `ruff check` · `E711` | [Ruff E711](https://docs.astral.sh/ruff/rules/none-comparison/) | Use framework null predicates for overloaded equality |

This illustrative row assumes `E711` is enabled. In a real guide, cite the installed version and record the exact invocation and configuration path. Do not extend this rule to booleans or other singletons.

Example policy test: under the project config, `if value == None:` must report `E711`; `if value is None:` must not. Use complete valid fixtures and assert the rule and location. A query expression overloading `==` may need the framework’s null predicate instead. Never bulk-rewrite that case.

- Assign stable IDs. Record scope, rationale and source, exact active rule, script or named test, and any narrow exception with reason, owner and removal condition. For review-only rules specify who checks what and when. Promote repeated review feedback to a regression check.
- Test new checks with failing and passing fixtures through the real configuration. Cover tricky lookalikes, exclusions and workspace overrides. For presets verify effective membership and representative diagnostics. Keep intentionally bad samples outside production scans without hiding them from policy tests.
- Add a drift check in both directions: reject guide entries pointing to absent or disabled checks and active policy changes missing from the guide. Compare effective rules per scope (including preset expansion and overrides) against a documented inventory. Validate named tests and scripts actually resolve. Test by disabling a rule and by adding an undocumented one in a disposable copy. Explicitly distinguish review notes and documented opt-outs.
- Pin compatible tools through existing manifests and locks. Provide one deterministic, non-mutating verification entry point used locally and by CI, including policy tests and drift checks. Keep autofix separate. Preserve existing gates.

## Refactor and prove the result

Protect behavior with characterization tests first. Separate mechanical fixes from semantic edits. Work in small batches by rule and workspace; inspect diffs, rerun targeted tests and remeasure after each. Never reset user work, edit generated output directly, relax rules, delete tests or add blanket suppressions to get green.

Aim for zero findings. If blocked, report the remaining violations and ask before reducing scope or adopting a temporary baseline. A baseline must reject new findings by stable identity and multiplicity, not totals; remove resolved entries, test that swapping one violation for another fails, and document ownership and expiry. Do not silently accept new debt or install a known-red required gate.

Run full verification, build and relevant tests from a clean isolated copy of the final changes. Report before/after counts on comparable scope, changed paths, exact reproduction commands, remaining exceptions and unverified behavior. Distinguish local results from CI results. If proof is missing, say what remains blocked.
