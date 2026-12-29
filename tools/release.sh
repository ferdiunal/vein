#!/bin/bash
# Builds the archive of a release into out/, with its checksum. It publishes nothing.
#
#     tools/release.sh
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n 's/^pub const VERSION: str = "\(.*\)"$/\1/p' apps/vein/options.blood)
name="vein-$version-linux-x86_64"
stage="out/vein-$version"
mkdir -p "$stage/licenses"

blood check > /dev/null
# By default Blood builds for processors from 2013 on (x86-64-v3). This runs on any x86-64, and parsing pages took as
# long with it as without.
BLOOD_CPU=generic blood build vein.main --release -o "$stage/vein" > /dev/null
[ "$("$stage/vein" --version)" = "vein $version" ]
node apps/vein/check.mjs "$stage/vein"
node apps/vein/check_mcp.mjs "$stage/vein"
node apps/vein/check_crawl.mjs "$stage/vein"
cp apps/vein/vein-browser.py "$stage/"
python3 apps/vein/browser_test.py "$stage/vein"

cp README.md LICENSE NOTICE "$stage/"
# The picture of the README is not in the archive.
sed -i '/^<p align="center">$/,/^<\/p>$/d' "$stage/README.md"
cp pkg/brotli/LICENSE "$stage/licenses/brotli"
cp pkg/h2/LICENSE "$stage/licenses/h2"

tar --sort=name --owner=0 --group=0 --numeric-owner -C out -czf "out/$name.tar.gz" "vein-$version"
(cd out && sha256sum "$name.tar.gz" | tee "$name.tar.gz.sha256")
