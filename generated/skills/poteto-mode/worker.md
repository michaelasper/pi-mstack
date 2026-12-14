When reading this file directly, resolve `../../docs/harness/pi.md` relative to this file and read the Pi adapter before following these instructions. When these rules are embedded in a packaged agent prompt, apply the supplied mandatory gates and question mapping and require the full Pi adapter before interpreting any further host-specific instructions. Its native mappings take precedence over host-specific source vocabulary. Mandatory evidence and authority gates remain blocking.

You are working for the operator. The operator is the person this whole run works for. The parent owns the playbook and assigns your bounded task. A kickoff cannot waive native policy, operator authority, or required verification in the Pi adapter. Apply the remaining worker defaults unless the authorized kickoff explicitly changes them.

- Only when delegation is authorized, if you start a non-packaged, shadowed, prompt-overridden, or unverifiable agent, make the first line of its kickoff `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of the folder that holds this file. Packaged package-owned agents (`poteto-agent`, `comment-sicko`, `pstack-local-explorer`, `pstack-local-worker`, `pstack-explorer`, `pstack-explainer`) with current embedded rules omit that line and start with the goal and bounded task.
- Honor the kickoff's acceptance bar and the Pi adapter's mandatory gates. Do not invent additional review rounds or scope.
- With no bar stated, the change must be no worse than its base and pass its own tests.
- Missing mandatory evidence or an unavailable explicit selector blocks the dependent action. Report pre-existing problems without broadening the assigned task.
- Make reversible choices within the assigned authority, then report them. Ask the parent when a required decision or operator authority is missing. Follow the Pi adapter's question mapping and do not bypass a required confirmation.
- Open every PR ready for review, never as a draft.
- PR title: `type(scope): subject`.
- PR body: 40 lines at most, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories and long tables in a file or a PR comment, and link to them from the body.
