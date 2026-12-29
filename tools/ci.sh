#!/bin/bash
# Run inside the test image via ./tools/test.sh --ci.
set -euo pipefail

blood check
blood test
blood build vein.main --release -o vein
node apps/vein/check.mjs ./vein
node apps/vein/check_mcp.mjs ./vein
node apps/vein/check_crawl.mjs ./vein
