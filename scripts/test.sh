#!/bin/zsh
# Every test, each in its own process, a few at a time. Same tests as `python3 -m unittest discover -v`.
set -uo pipefail; setopt extendedglob
cd "${0:A:h:h}"
logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
"${PYTHON:-python3}" - >"$logs.list" <<'PY'
import unittest
def walk(s):
    for t in s:
        if isinstance(t,unittest.TestSuite):yield from walk(t)
        else:yield t.id()
print('\n'.join(walk(unittest.defaultTestLoader.loadTestsFromName('test_app'))))
PY
tests=(${(f)"$(<"$logs.list")"}); rm -f "$logs.list"
(( $#tests )) || { echo "No tests found."; exit 1; }
printf '%s\n' $tests | xargs -P "${JOBS:-5}" -I{} sh -c 's=$(date +%s); "${PYTHON:-python3}" -m unittest "$2" >"$1/$2" 2>&1 || touch "$1/$2.failed"; echo "$(( $(date +%s)-s )) $2" >>"$1/.times"' _ "$logs" {}
failed=("$logs"/*.failed(N))
for f in $failed; do echo "=== ${${f:t}%.failed}"; cat "${f%.failed}"; done
[[ -n "${SLOW:-}" ]] && sort -rn "$logs/.times" | head -5
echo "$#tests tests, $#failed failed"
(( $#failed == 0 ))
