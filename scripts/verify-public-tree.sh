#!/usr/bin/env bash
set -euo pipefail

repo_dir=$(git rev-parse --show-toplevel)
cd "$repo_dir"

forbidden=$(git ls-files | grep -E '(^|/)(current\.conf|init\.conf|passwd|apn\.secret|aeskey|Playwright\.sql.*|\.env(\..*)?)$' || true)
if [[ -n "$forbidden" ]]; then
  echo "Forbidden runtime files are tracked:" >&2
  echo "$forbidden" >&2
  exit 1
fi

if git grep -n -E '178\.217\.98\.63|91\.212\.150\.253' -- . ':!scripts/verify-public-tree.sh'; then
  echo "Production IP found in the public tree" >&2
  exit 1
fi

python3 - <<'PY'
import json
from pathlib import Path

path = Path("ops/init.conf.example")
conf = json.loads(path.read_text(encoding="utf-8"))
assert conf["HeaderAwareApn"]["secret"].startswith("REPLACE_ME")
assert conf["Alloha"]["token"].startswith("REPLACE_ME")
assert conf["Alloha"]["secret_token"].startswith("REPLACE_ME")
assert conf["Spectre"]["enable"] is False
assert conf["Phantom"]["enable"] is False

vibix_dir = Path("Modules/OnlineRUS/Vibix")
vibix_manifest = json.loads((vibix_dir / "manifest.json").read_text(encoding="utf-8"))
vibix_tree = vibix_manifest["tree"]
assert "HlsPlaylistRewriter.cs" in vibix_tree
assert all((vibix_dir / relative).is_file() for relative in vibix_tree)
PY

if [[ -n "${VERIFY_BASE_SHA:-}" ]] && git cat-file -e "${VERIFY_BASE_SHA}^{commit}" 2>/dev/null; then
  git diff --check "${VERIFY_BASE_SHA}..HEAD"
elif git rev-parse --verify HEAD^ >/dev/null 2>&1; then
  git diff --check HEAD^..HEAD
else
  git diff --check
fi
echo "public-tree verification passed"
