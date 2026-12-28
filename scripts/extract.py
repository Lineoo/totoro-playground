#!/usr/bin/env python3
"""从微信小程序 .wxapkg 重新生成 app/ 和 packages/。

默认从 flatpak 微信的数据目录查找 wx8e8598deed63f9b1 的最新版本，
也可以直接指定某个版本目录。
"""
import argparse
import hashlib
import json
import os
import shutil
import struct
import sys
from pathlib import Path

APPID_DEFAULT = 'wx8e8598deed63f9b1'
FLATPAK_WECHAT = Path.home() / '.var/app/com.tencent.WeChat'
PROJECT_ROOT = Path(__file__).resolve().parent.parent


def decrypt_wxapkg(data: bytes, appid: str) -> bytes:
    if data[:6] != b'V1MMWX':
        if data[:1] == b'\xbe':
            return data
        raise ValueError('不支持的包格式：既不是 V1MMWX 加密包，也不是明文 wxapkg')
    if len(data) < 1030:
        raise ValueError('V1MMWX 包太短')

    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    # V1MMWX: 前 1024 字节用 AES-256-CBC，余下按 appid 倒数第二个字符异或
    key = hashlib.pbkdf2_hmac('sha1', appid.encode(), b'saltiest', 1000, 32)
    decryptor = Cipher(algorithms.AES(key), modes.CBC(b'the iv: 16 bytes')).decryptor()
    head = decryptor.update(data[6:1030]) + decryptor.finalize()
    pad = head[-1]
    if not 1 <= pad <= 16 or head[-pad:] != bytes([pad]) * pad:
        raise ValueError('AES 解密后 padding 异常，appid 可能不对')
    head = head[:-pad]
    xor_key = ord(appid[-2])
    body = bytes(b ^ xor_key for b in data[1030:])
    plain = head + body
    if plain[:1] != b'\xbe' or plain[13:14] != b'\xed':
        raise ValueError('解密结果不是合法 wxapkg，appid 可能不对')
    return plain


def unpack_wxapkg(plain: bytes):
    if plain[:1] != b'\xbe' or plain[13:14] != b'\xed':
        raise ValueError('不是合法 wxapkg')
    _, index_len, _ = struct.unpack('>III', plain[1:13])
    index = plain[14:14 + index_len]
    count = struct.unpack('>I', index[:4])[0]
    pos = 4
    files = []
    for _ in range(count):
        name_len = struct.unpack('>I', index[pos:pos + 4])[0]
        pos += 4
        name = index[pos:pos + name_len].decode('utf-8')
        pos += name_len
        offset, size = struct.unpack('>II', index[pos:pos + 8])
        pos += 8
        files.append((name, plain[offset:offset + size]))
    return files


def safe_destination(root: Path, name: str) -> Path:
    rel = name.lstrip('/').replace('\\', '/')
    dest = (root / rel).resolve()
    root_resolved = root.resolve()
    if dest != root_resolved and root_resolved not in dest.parents:
        raise ValueError('包内路径越界：' + name)
    return dest


def version_key(path: Path):
    try:
        return (0, -int(path.name), path.stat().st_mtime)
    except ValueError:
        return (1, 0, -path.stat().st_mtime)


def find_source(appid: str):
    candidates = []
    patterns = [
        f'.xwechat/radium/users/*/applet/packages/{appid}/*',
        f'xwechat_files/*/applet/packages/{appid}/*',
        f'**/applet/packages/{appid}/*',
    ]
    seen = set()
    for pattern in patterns:
        for path in FLATPAK_WECHAT.glob(pattern):
            if not path.is_dir():
                continue
            if not any(path.glob('*.wxapkg')):
                continue
            key = str(path.resolve())
            if key in seen:
                continue
            seen.add(key)
            candidates.append(path)
    if not candidates:
        raise SystemExit('没找到原始包目录，请用 --source 指定 packages/<appid>/<version>')
    candidates.sort(key=version_key)
    return candidates[0]


def sha256_file(path: Path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description='从微信小程序 .wxapkg 重新生成 app/ 和 packages/')
    parser.add_argument('--source', help='原始版本目录，里面是多个 .wxapkg；默认自动找 flatpak 微信的最新版本')
    parser.add_argument('--output', default=str(PROJECT_ROOT), help='输出目录，默认是本脚本所在项目的根目录')
    parser.add_argument('--appid', default=APPID_DEFAULT, help='小程序 AppID，默认 ' + APPID_DEFAULT)
    parser.add_argument('--force', action='store_true', help='覆盖已存在的 app/ 和 packages/')
    args = parser.parse_args()

    source = Path(args.source).expanduser() if args.source else find_source(args.appid)
    source = source.resolve()
    if not source.is_dir():
        raise SystemExit('源目录不存在：' + str(source))
    packages = sorted(source.glob('*.wxapkg'))
    if not packages:
        raise SystemExit('源目录里没有 .wxapkg：' + str(source))

    output = Path(args.output).expanduser().resolve()
    output.mkdir(parents=True, exist_ok=True)
    app_dir = output / 'app'
    packages_dir = output / 'packages'
    if (app_dir.exists() or packages_dir.exists()) and not args.force:
        raise SystemExit('app/ 或 packages/ 已存在，加 --force 后覆盖')

    if app_dir.exists():
        shutil.rmtree(app_dir)
    if packages_dir.exists():
        shutil.rmtree(packages_dir)
    app_dir.mkdir(parents=True)
    packages_dir.mkdir(parents=True)

    for pkg in packages:
        shutil.copy2(pkg, packages_dir / pkg.name)

    file_count = 0
    for pkg in packages:
        try:
            plain = decrypt_wxapkg(pkg.read_bytes(), args.appid)
            files = unpack_wxapkg(plain)
        except Exception as e:
            raise SystemExit(f'{pkg.name}: {e}')
        for name, content in files:
            dest = safe_destination(app_dir, name)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content)
            file_count += 1
        print(f'已解包 {pkg.name}: {len(files)} 个文件')

    info = {
        'appid': args.appid,
        'version': source.name,
        'source': str(source),
        'packages': [
            {
                'name': pkg.name,
                'size': pkg.stat().st_size,
                'sha256': sha256_file(pkg),
            }
            for pkg in packages
        ],
        'extractedFiles': file_count,
    }
    (output / 'extract-info.json').write_text(
        json.dumps(info, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(f'原始包: {len(packages)} 个，已复制到 {packages_dir}')
    print(f'源码: {file_count} 个文件，已写入 {app_dir}')
    print(f'清单: {output / "extract-info.json"}')


if __name__ == '__main__':
    main()
