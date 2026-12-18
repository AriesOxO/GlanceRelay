"""Publish one complete release using artifacts built by the same Actions run."""
import hashlib
import json
import os
from pathlib import Path
import subprocess


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def verify_manifest(directory, name, packages, digests):
    lines = (directory / name).read_text().splitlines()
    entries = [line.split('  ', 1) for line in lines]
    if any(len(entry) != 2 for entry in entries) or sorted(entry[1] for entry in entries) != sorted(packages):
        raise SystemExit('校验清单内容不完整：' + name)
    for digest, package in entries:
        if digest.lower() != digests[package]:
            raise SystemExit('安装包 SHA-256 校验失败：' + package)


def publish():
    if os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('正式发布必须由 GitHub Actions 执行')
    root = Path(__file__).resolve().parents[1]
    os.chdir(root)
    config = json.loads((root / 'package.json').read_text())
    tag = os.environ['RELEASE_TAG']
    if tag != 'v' + config['version']:
        raise SystemExit('版本与标签不符')
    prefix = 'GlanceRelay-' + config['version']
    directory = root / 'verified'
    windows_android = [prefix + '-' + suffix for suffix in [
        'windows-x64.zip', 'windows-x64-lite.zip', 'windows-x64.exe', 'windows-x64-lite.exe',
        'windows-x64.msi', 'windows-x64-lite.msi', 'android-universal.apk', 'bundle.zip',
    ]]
    macos = [prefix + '-macos-' + arch + '.pkg' for arch in ['arm64', 'x64']]
    packages = sorted(windows_android + macos)
    checksum = prefix + '-SHA256SUMS.txt'
    mac_checksum = prefix + '-macos-SHA256SUMS.txt'
    if sorted(path.name for path in directory.iterdir()) != sorted(packages + [checksum, mac_checksum]):
        raise SystemExit('构建产物必须包含全部 Windows、Android、Mac 文件及两个原始校验清单')
    digests = {name: hashlib.sha256((directory / name).read_bytes()).hexdigest() for name in packages}
    verify_manifest(directory, checksum, windows_android, digests)
    verify_manifest(directory, mac_checksum, macos, digests)
    (directory / checksum).write_text(''.join(digests[name] + '  ' + name + '\n' for name in packages))
    names = packages + [checksum]
    digests[checksum] = hashlib.sha256((directory / checksum).read_bytes()).hexdigest()
    notes = root / '.github' / (tag + '.md')
    if not notes.is_file():
        raise SystemExit('缺少发布说明')
    releases = json.loads(gh('release', 'list', '--limit', '1000', '--json', 'tagName,isDraft'))
    existing = next((release for release in releases if release['tagName'] == tag), None)
    if existing and not existing['isDraft']:
        raise SystemExit('版本已公开发布，拒绝覆盖')
    title = '屏脉 GlanceRelay ' + tag
    if existing:
        draft = json.loads(gh('release', 'view', tag, '--json', 'assets'))
        if any(asset['name'] not in names for asset in draft['assets']):
            raise SystemExit('草稿存在本次构建以外的资产')
    else:
        gh('release', 'create', tag, '--verify-tag', '--draft', '--title', title, '--notes-file', str(notes))
    gh('release', 'upload', tag, *(str(directory / name) for name in names), '--clobber')
    draft = json.loads(gh('release', 'view', tag, '--json', 'assets,isDraft'))
    if not draft['isDraft'] or sorted(asset['name'] for asset in draft['assets']) != sorted(names):
        raise SystemExit('远端草稿状态或资产数量不符')
    for asset in draft['assets']:
        path = directory / asset['name']
        if asset['digest'] != 'sha256:' + digests[path.name] or asset['size'] != path.stat().st_size:
            raise SystemExit('远端文件完整性校验失败：' + path.name)
    gh('release', 'edit', tag, '--verify-tag', '--draft=false', '--latest', '--prerelease=false',
       '--title', title, '--notes-file', str(notes))
    release = json.loads(gh('release', 'view', tag, '--json', 'isDraft,url'))
    if release['isDraft']:
        raise SystemExit('发布未完成')
    print(f'GitHub Actions 全平台统一发布成功：{release["url"]}')
    print((directory / checksum).read_text())


if __name__ == '__main__':
    publish()
