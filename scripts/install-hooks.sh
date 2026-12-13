#!/usr/bin/env bash
set -euo pipefail
hook="$(git rev-parse --git-path hooks)/pre-push"
printf '#!/usr/bin/env bash\nexec "%s/scripts/check-no-private.sh"\n' "$(git rev-parse --show-toplevel)" > "$hook"
chmod +x "$hook"
printf 'Installed pre-push leak gate at %s\n' "$hook"
