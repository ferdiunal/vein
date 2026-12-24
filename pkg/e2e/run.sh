#!/bin/bash
# End-to-end and load checks against a local site. Everything stays on 127.0.0.1.
#
#     pkg/e2e/run.sh PROGRAM [SECONDS] [CONNECTIONS...]
#
# Without SECONDS only the end-to-end part runs. It ends with 1 when any page was wrong.
set -u
here=$(cd "$(dirname "$0")" && pwd)
program=$(realpath "$1"); seconds=${2:-0}; shift; [ $# -gt 0 ] && shift
work=$(mktemp -d "${TMPDIR:-/tmp}/vein-e2e.XXXXXX")
node "$here/server.mjs" "$work/port" &
server=
trap '[ -n "$server" ] && kill "$server"; rm -r "${work:?}"' EXIT
for _ in $(seq 100); do [ -s "$work/port" ] && break; sleep 0.1; done
read -r port server < <(cat "$work/port"; echo) || exit 1
failed=0

echo "== end to end: all 240 pages, one at a time and 32 at once"
"$program" visit "$port" 0 1 240 2>&1 || failed=1
"$program" visit "$port" 0 32 960 2>&1 || failed=1

for connections in "$@"; do
    echo "== load: $connections connections, 16 requests each, $seconds s"
    pids=()
    for i in $(seq "$connections"); do
        "$program" load "$port" $((i * 37)) 16 "$seconds" > "$work/$i" 2>&1 & pids+=($!)
    done
    for p in "${pids[@]}"; do wait "$p" || failed=1; done
    cat "$work"/[0-9]* | awk -v s="$seconds" '
        /^pages/ { n += $2; bad += $4; wire += $8; p50 += $10; k++
                   if ($12 > p99) p99 = $12; if ($14 > top) top = $14; if ($16 > mem) mem = $16; next }
        { print "  " $0 }
        END { printf "%d pages checked, %d faults, %.0f pages/s, %.1f MB, median %.1f ms, worst p99 %.1f ms, slowest %.1f ms, most memory %.0f MB (%d programs)\n",
              n, bad, n / s, wire / 1e6, p50 / k / 1000, p99 / 1000, top / 1000, mem / 1024, k }'
    rm -f "${work:?}"/[0-9]*
done
exit $failed
