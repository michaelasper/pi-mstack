#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
skill=skills/agentize-codebase/SKILL.md
[[ $(git branch --show-current) == autoresearch/* ]]
git diff --exit-code HEAD -- . ":(exclude)$skill"
test -z "$(git ls-files --others --exclude-standard)"
mkdir -p .auto/runs
dir=$(mktemp -d .auto/runs/round.XXXXXXXX)
echo "Evidence: $dir"
cp "$skill" "$dir/guide.md"
rc=0
node lab/agentize/run.mjs openai-codex/gpt-6.3-astra:xhigh "$dir/intake" intake 3 > "$dir/cells.jsonl" || rc=$?
if ((rc > 1)); then exit "$rc"; fi
node lab/agentize/measure.mjs "$dir/intake"
echo "METRIC guide_bytes=$(wc -c < "$dir/guide.md" | tr -d ' ')"
