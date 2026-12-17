import os
import stat
import sys
import zipfile
from pathlib import Path

root = Path(sys.argv[1]).resolve()
target = Path(sys.argv[2]).resolve()
if not root.is_dir() or target.parent != root.parent:
    raise RuntimeError("发行包路径不在预期目录中")
with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        name = path.relative_to(root).as_posix()
        info = zipfile.ZipInfo.from_file(path, name)
        info.create_system = 3
        permission = 0o755 if path.suffix == ".command" else 0o644
        info.external_attr = (stat.S_IFREG | permission) << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(info, path.read_bytes())
print("跨平台发行归档已生成。")
