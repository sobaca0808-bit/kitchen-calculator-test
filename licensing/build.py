"""Package an already-built Bureau with the local activation gate. No deployment."""
import argparse
import base64
import hashlib
import json
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

root = Path(__file__).resolve().parent
repo = root.parent
runtime_sha512 = 'aqVwIzdna4CA6EcE1gE9waFVuXn4zbRtKjI9BbXvw0vXxHV3Fbs4TKIP5dK3nwmifhfZMarisx+qNWgGYouaMA=='
runtime_version = '24.22.3'

def put_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')

def template(dest, stamp):
    dist = repo / 'dist'
    manifest = json.loads((dist/'pwa-version.json').read_text(encoding='utf-8'))
    if manifest.get('source_commit') != stamp['commit'] or manifest.get('target') != 'bureau-12':
        raise ValueError('Пересоберите Кухонное бюро из текущего Git-коммита.')
    dest.mkdir()
    for name, checksum in manifest['files'].items():
        src = (dist / name).resolve()
        if not src.is_relative_to(dist.resolve()) or hashlib.sha256(src.read_bytes()).hexdigest() != checksum:
            raise ValueError('Файл Бюро не соответствует манифесту: ' + name)
        rel = src.relative_to(dist.resolve())
        if rel.parts[0] in ('assets', 'icons', 'js') or rel.as_posix() == 'styles.css':
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, target)
    html = (dist / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<script[^>]+src="js/(?:sintez-)?pwa\.js[^"]*"[^>]*></script>', '', html)
    put_json(dest / 'workspace.json', html)
    (dest / 'sdk').mkdir()
    for name in ['guard.mjs', 'license.mjs']:
        shutil.copy(root / 'sdk' / name, dest / 'sdk')
    for name in ['index.html', 'license.css']:
        shutil.copy(root / 'sdk' / name, dest)
    shutil.copy(dest/'index.html',dest/'presentation.html')
    manifest = json.loads((dist/'manifest.webmanifest').read_text(encoding='utf-8'))
    manifest['id'] = './'
    put_json(dest/'manifest.webmanifest', manifest)
    put_json(dest/'build-info.json', {**stamp,'product':'СМ — Кухонное бюро','version':'1.2.0'})

def archive(source, target):
    with zipfile.ZipFile(target,'x',zipfile.ZIP_DEFLATED) as z:
        for p in sorted(source.rglob('*')):
            if p.is_file(): z.write(p,p.relative_to(source))
    return hashlib.sha256(target.read_bytes()).hexdigest()

if __name__ == '__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--out',required=True,type=Path)
    args.add_argument('--runtime',type=Path)
    args.add_argument('--node-license',type=Path)
    args.add_argument('--template-only',action='store_true')
    a=args.parse_args()
    sha=subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip()
    stamp={'product':'СМ — Центр управления лицензированием','version':'0.1.0','commit':sha,'builtAt':datetime.now(timezone.utc).isoformat(),'channel':'test','api':1,'schema':2,'support':'Владелец установки / СМ помощник','changes':'Первичная выдача, автономный допуск, управление, архивирование.'}
    if a.template_only:
        template(a.out,stamp)
    else:
        if not a.runtime or base64.b64encode(hashlib.sha512(a.runtime.read_bytes()).digest()).decode()!=runtime_sha512:
            raise SystemExit('Нужен проверенный npm-архив node-win-x64@'+runtime_version)
        if not a.node_license or not a.node_license.is_file():
            raise SystemExit('Нужен LICENSE из дистрибутива Node.js')
        a.out.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            package=Path(tmp)/'center';package.mkdir()
            for item in ['sdk','web','docs','windows','package.json','package-lock.json','node_modules','START.txt',*sorted(p.name for p in root.glob('*.mjs'))]:
                src=root/item
                if src.is_dir():shutil.copytree(src,package/item,ignore=shutil.ignore_patterns('.bin','.package-lock.json'))
                else:shutil.copy(src,package)
            for cmd in (root/'windows').glob('*.cmd'):shutil.copy(cmd,package)
            put_json(package/'build-info.json',stamp)
            template(package/'client-template',stamp)
            with tarfile.open(a.runtime) as compressed:
                (package/'node.exe').write_bytes(compressed.extractfile('package/bin/node.exe').read())
            shutil.copy(a.node_license,package/'LICENSE-Node.txt')
            suffix=sha[:12];files={}
            for name,src in [('SM-Licensing-win-x64',package),('SM-Bureau-client-template',package/'client-template')]:
                fname=f'{name}-{suffix}.zip';files[fname]=archive(src,a.out/fname)
            put_json(a.out/f'release-{suffix}.json',{**stamp,'files':files,'node':runtime_version})
            (a.out/f'SHA256-{suffix}.txt').write_text(''.join(f'{v}  {k}\n' for k,v in files.items()),encoding='ascii')
