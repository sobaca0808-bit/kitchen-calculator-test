"""Build only from payload files, manifests and a pinned Windows node distribution."""
import argparse
import base64
import hashlib
import json
import subprocess
import tarfile
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
def main():
    args = argparse.ArgumentParser()
    for name in ('runtime','node-license','out'):
        args.add_argument('--'+name, type=Path, required=True)
    opt = args.parse_args()
    sha = subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
    if base64.b64encode(hashlib.sha512(opt.runtime.read_bytes()).digest()).decode() != 'aqVwIzdna4CA6EcE1gE9waFVuXn4zbRtKjI9BbXvw0vXxHV3Fbs4TKIP5dK3nwmifhfZMarisx+qNWgGYouaMA==':
        raise ValueError('Неверный архив Node.js Windows x64')
    opt.out.mkdir(exist_ok=True,parents=True)
    target=opt.out/f'SM-Restaurant-Trial-win-x64-{sha[:12]}.zip'
    bureau=root/'dist'
    info=json.loads((bureau/'pwa-version.json').read_text(encoding='utf-8'))
    if info['source_commit']!=sha: raise ValueError('Бюро собрано из другой ревизии')
    with zipfile.ZipFile(target,'x',zipfile.ZIP_DEFLATED) as z, tarfile.open(opt.runtime) as node:
        z.writestr('node.exe',node.extractfile('package/bin/node.exe').read())
        z.write(opt.node_license,'LICENSE-Node.txt')
        for area in ('server','dist'):
            for f in sorted((root/'restovector'/area).rglob('*')):
                if f.is_file(): z.write(f,f.relative_to(root/'restovector'))
        for name,expected in info['files'].items():
            f=bureau/name
            if not f.resolve().is_relative_to(bureau.resolve()) or hashlib.sha256(f.read_bytes()).hexdigest()!=expected:
                raise ValueError('Сборка Бюро не соответствует манифесту')
            z.write(f,'Bureau/'+name)
        z.write(bureau/'pwa-version.json','Bureau/pwa-version.json')
        for f in (root/'restaurant-kit/windows').glob('*.cmd'):
            z.writestr(f.name,f.read_text().replace('\n','\r\n').encode('ascii'))
        z.write(root/'restaurant-kit/START-RU.md','START-RU.md')
        z.writestr('build.json',json.dumps({'product':'SM Restaurant Trial','version':'1.0.0','commit':sha,'schema':4,'equipment':'test adapters','node':'24.22.3'}))
    with zipfile.ZipFile(target) as z:
        if z.testzip(): raise ValueError('Ошибка проверки архива')
    checksum=hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix('.sha256').write_text(checksum+'  '+target.name+'\n',encoding='ascii')
    print(target,checksum)
if __name__=='__main__': main()
