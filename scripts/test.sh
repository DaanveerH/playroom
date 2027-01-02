#!/bin/zsh
# Every test: Python unittest, Node JS suites, and native Swift audio engine tests (on macOS).
set -uo pipefail; setopt extendedglob
cd "${0:A:h:h}"
logs=$(mktemp -d); trap 'rm -rf "$logs"' EXIT
"${PYTHON:-python3}" - >"$logs.list" <<'PY'
import unittest
def walk(s):
    for t in s:
        if isinstance(t,unittest.TestSuite):yield from walk(t)
        else:yield t.id()
print('\n'.join(walk(unittest.defaultTestLoader.discover('.'))))
PY
tests=(${(f)"$(<"$logs.list")"}); rm -f "$logs.list"
(( $#tests )) || { echo "No tests found."; exit 1; }
printf '%s\n' $tests | xargs -P "${JOBS:-5}" -I{} sh -c 's=$(date +%s); "${PYTHON:-python3}" -m unittest "$2" >"$1/$2" 2>&1 || touch "$1/$2.failed"; echo "$(( $(date +%s)-s )) $2" >>"$1/.times"' _ "$logs" {}
failed=("$logs"/*.failed(N))
for f in $failed; do echo "=== ${${f:t}%.failed}"; cat "${f%.failed}"; done
[[ -n "${SLOW:-}" ]] && sort -rn "$logs/.times" | head -5
echo "$#tests Python tests, $#failed failed"
rc=$(( $#failed == 0 ? 0 : 1 ))

if command -v node >/dev/null 2>&1; then
  js_total=0; js_failed=0
  for js in scripts/test-*.js; do
    [[ -f "$js" ]] || continue
    js_total=$((js_total + 1))
    if ! node "$js" >"$logs/js.out" 2>&1; then
      echo "=== $js"; cat "$logs/js.out"
      js_failed=$((js_failed + 1)); rc=1
    fi
  done
  echo "$js_total JS suites, $js_failed failed"
fi

if [[ "$(uname)" == "Darwin" && -x /usr/bin/swiftc && -f scripts/test-mixvoice.swift ]]; then
  if /usr/bin/swiftc -O LocalAudio.swift scripts/test-mixvoice.swift -o "$logs/test-mixvoice" -framework AVFoundation >"$logs/swift.out" 2>&1 \
     && "$logs/test-mixvoice" >>"$logs/swift.out" 2>&1; then
    echo "1 Swift MixVoice suite, 0 failed"
  else
    echo "=== scripts/test-mixvoice.swift"; cat "$logs/swift.out"
    rc=1
  fi
fi

exit $rc
