#!/usr/bin/env bash
# Translation consistency check (no dependencies beyond bash, grep, sed, sort).
#  1. i18n/{kk,ru,en}.toml define exactly the same keys, none of them empty;
#  2. every key used in layouts ({{ T "key" }}, printf "status_%s") exists;
#  3. every content page exists in all three languages;
#  4. every Markdown status attribute ({status="x"}) has a status_x key.
# Exit code 1 on any problem. Usage: scripts/check-i18n.sh
set -euo pipefail
cd "$(dirname "$0")/.."
LANGS=(kk ru en)
fail=0
problem() { echo "FAIL: $*"; fail=1; }

keys() { grep -E '^[a-z_0-9]+ *= *"' "i18n/$1.toml" | sed -E 's/ *=.*//' | sort; }

# 1. same keys everywhere, no empty values
ref="$(keys en)"
for l in "${LANGS[@]}"; do
  [[ -f "i18n/$l.toml" ]] || { problem "i18n/$l.toml missing"; continue; }
  diff_out="$(diff <(echo "$ref") <(keys "$l") || true)"
  [[ -z "$diff_out" ]] || problem "i18n/$l.toml keys differ from en.toml:"$'\n'"$diff_out"
  empty="$(grep -nE '^[a-z_0-9]+ *= *""' "i18n/$l.toml" || true)"
  [[ -z "$empty" ]] || problem "i18n/$l.toml has empty strings: $empty"
done

# 2. keys used by templates exist
used="$(grep -rhoE '\bT "[a-z_0-9]+"' layouts | sed -E 's/T "(.*)"/\1/' | sort -u)"
for k in $used; do
  grep -qx "$k" <<<"$ref" || problem "layouts use T \"$k\" but en.toml has no such key"
done

# 3. every page in every language
for f in content/*.en.md; do
  base="$(basename "$f" .en.md)"
  for l in "${LANGS[@]}"; do
    [[ -f "content/$base.$l.md" ]] || problem "content/$base.$l.md missing"
  done
done
for f in content/*.md; do
  l="$(basename "$f" .md)"; l="${l##*.}"
  [[ " ${LANGS[*]} " == *" $l "* ]] || problem "$f has no kk/ru/en language suffix"
done

# 4. status attributes have labels
for s in $(grep -rhoE '\{status="[a-z]+"\}' content | sed -E 's/.*"(.*)".*/\1/' | sort -u); do
  grep -qx "status_$s" <<<"$ref" || problem "content uses status=\"$s\" but there is no status_$s key"
done

pages=$(ls content/*.md | wc -l)
if (( fail )); then exit 1; fi
echo "check-i18n: OK ($(wc -l <<<"$ref") keys x ${#LANGS[@]} languages, $pages content files, $(wc -w <<<"$used") template keys)"
