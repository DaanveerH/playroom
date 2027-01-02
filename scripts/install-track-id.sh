#!/bin/zsh
# Optional external fingerprint client. The controller stays on system Python;
# ShazamIO and its transitive dependencies are opt-in third-party code from
# PyPI, never bundled. Only shazamio==0.9.0 is pinned; transitive versions are
# not hash-locked.
set -euo pipefail
umask 077
root="${0:A:h:h}"
command -v uv >/dev/null || { echo 'Install uv first with brew install uv.'; exit 1; }
/usr/bin/python3 -c 'pass' >/dev/null 2>&1 || { echo '/usr/bin/python3 is required to read the app name.'; exit 1; }
name=$(/usr/bin/python3 "$root/identity.py" name)
store="${PLAYROOM_DATA_DIR:-$HOME/Library/Application Support/$name}"
envdir="$store/Track ID/shazamio"
# Ignore uv config files and index overrides, so packages only come from PyPI.
uv=(env -u UV_INDEX_URL -u UV_DEFAULT_INDEX -u UV_EXTRA_INDEX_URL -u UV_INDEX uv --no-config)
if [[ ! -x "$envdir/bin/python" ]]; then
  "${uv[@]}" venv --python 3.12 --no-python-downloads "$envdir" || {
    echo 'Python 3.12 is required for the optional Track ID helper. Install Python 3.12 first; the installer will not download an interpreter.' >&2
    exit 1
  }
fi
"${uv[@]}" pip install --python "$envdir/bin/python" --no-python-downloads --default-index https://pypi.org/simple \
  --only-binary=:all: 'shazamio==0.9.0'
# Check every module the helper imports before calling the environment ready.
"$envdir/bin/python" -I -c 'from aiohttp_retry import ExponentialRetry; from shazamio import Shazam; from shazamio.client import HTTPClient; from shazamio.exceptions import RateLimited'
install -m 600 "$root/scripts/shazam_client.py" "$envdir/recognize.py"
"$envdir/bin/python" -I -c 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' "$envdir/recognize.py"
echo "Track ID is ready in $name."
