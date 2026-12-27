"""Assemble the private Windows acceptance kit. No deployment or data directories."""
import argparse
import base64
import hashlib
import importlib.util
import json
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bureau_package', ROOT/'scripts/sintez-package.py')
bureau_package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bureau_package)

def stage(target):
    sha = subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    target.mkdir(parents=True,exist_ok=False)
    bureau_package.package(target/'Bureau',sha,'system')
    for folder in ('restovector/server','restovector/dist','dispatcher/engine','dispatcher/profiles',
                   'licensing/node_modules','licensing/web','licensing/sdk'):
        shutil.copytree(ROOT/folder,target/folder,ignore=shutil.ignore_patterns('.package-lock.json'))
    for file in ('system-kit/launch.mjs','system-kit/lan.mjs','system-kit/system.mjs',
                 'dispatcher/win/private-dir.ps1','dispatcher/win/firewall.ps1','dispatcher/win/dispatcher.ico'):
        (target/file).parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(ROOT/file,target/file)
    for file in (ROOT/'licensing').glob('*.mjs'):
        shutil.copy2(file,target/'licensing'/file.name)
    build={'product':'СИНТЕЗ МЕРЫ','version':'1.0.0','commit':sha,'schema':6,'hotfix':2,'lanPreview':True,
           'node':'24.22.3','licenseEnvironment':'test','equipment':'training'}
    for dest in ['build.json','licensing/build-info.json']:
        (target/dest).write_text(json.dumps(build,ensure_ascii=False),encoding='utf-8')
    shutil.copy2(ROOT/'system-kit/START-RU.txt',target/'ИНСТРУКЦИЯ.txt')
    return sha

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--stage',type=Path)
    for name in ['out','runtime','node-license','launcher']:
        parser.add_argument('--'+name,type=Path)
    args=parser.parse_args()
    if args.stage:
        stage(args.stage)
        return
    if not all([args.out,args.runtime,args.node_license,args.launcher]):
        parser.error('Укажите runtime, node-license, launcher и out')
    expected='aqVwIzdna4CA6EcE1gE9waFVuXn4zbRtKjI9BbXvw0vXxHV3Fbs4TKIP5dK3nwmifhfZMarisx+qNWgGYouaMA=='
    if base64.b64encode(hashlib.sha512(args.runtime.read_bytes()).digest()).decode()!=expected:
        raise ValueError('Неверный архив Node.js Windows x64')
    if args.launcher.read_bytes()[:2]!=b'MZ':
        raise ValueError('Требуется собранный Windows Launcher')
    with tempfile.TemporaryDirectory() as work:
        kit=Path(work)/'kit'
        sha=stage(kit)
        with tarfile.open(args.runtime) as node:
            (kit/'node.exe').write_bytes(node.extractfile('package/bin/node.exe').read())
        shutil.copy2(args.node_license,kit/'LICENSE-Node.txt')
        shutil.copy2(args.launcher,kit/'Sintez-Mery.exe')
        args.out.mkdir(parents=True,exist_ok=True)
        out=args.out/('Sintez-Mery-1.0-Hotfix-2-LAN-preview-win-x64-'+sha[:12]+'.zip')
        with zipfile.ZipFile(out,'x',zipfile.ZIP_DEFLATED) as z:
            for file in sorted(kit.rglob('*')):
                if file.is_file(): z.write(file,file.relative_to(kit))
        with zipfile.ZipFile(out) as z:
            if z.testzip(): raise ValueError('Ошибка проверки ZIP')
        print(out,hashlib.sha256(out.read_bytes()).hexdigest())

if __name__=='__main__':main()
