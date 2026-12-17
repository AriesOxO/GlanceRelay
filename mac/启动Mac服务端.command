#!/bin/bash
set -e
task_root="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v python3 >/dev/null; then
  echo "请先安装 Python 3.10 或以上版本。"
  exit 1
fi
python3 -m venv "$task_root/.tools/mac-env"
"$task_root/.tools/mac-env/bin/python" -m pip install -r "$task_root/server/requirements.txt"
if [ "${1:-}" = "--sensors" ]; then
  task_state="$HOME/Library/Application Support/PulseDesk"
  "$task_root/.tools/mac-env/bin/python" "$task_root/server/monitor.py" --state "$task_state" --prepare
  exec sudo "$task_root/.tools/mac-env/bin/python" "$task_root/server/monitor.py" --state "$task_state"
fi
exec "$task_root/.tools/mac-env/bin/python" "$task_root/server/monitor.py"
