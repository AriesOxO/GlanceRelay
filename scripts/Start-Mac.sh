#!/bin/bash
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_arch="$(uname -m)"
if [ "$task_arch" = x86_64 ]; then task_arch=x64; fi
task_app="$task_root/artifacts/macos-$task_arch/GlanceRelay.app"
if [ ! -d "$task_app" ]; then
    printf '%s\n' '请先运行 ./scripts/Build-Mac.sh。' >&2
    exit 1
fi
open "$task_app" --args "$@"
