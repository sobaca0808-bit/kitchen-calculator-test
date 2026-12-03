"""Append Kitchen Bureau without modifying any byte of the preceding Pages tree."""
import importlib.util
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

shared = Path(__file__).parents[1] / 'sintez-vue/assemble.py'
spec = importlib.util.spec_from_file_location('archive_tools', shared)
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)
tar, receipt, candidate, site, report = map(Path, sys.argv[1:6])
source = sys.argv[6]
tools.restore_archive(tar,site)
before = tools.tree(site)
previous = json.loads(receipt.read_bytes())
assert previous['url'] == tools.URL
public = {**previous['preserved_https'], **previous['release_https']}
assert public and all(before.get(k)==v for k,v in public.items())
route = 'bureau-1-2'
target = site / route
target.mkdir()  # A pre-existing route requires separate review.
with ZipFile(candidate) as archive:
    version=json.loads(archive.read('pwa-version.json'))
    assert version['source_commit']==source and version['target']=='bureau-12'
    assert version['manifest_id']=='/kitchen-calculator-test/bureau-1-2/'
    assert all('-bureau-12-' in n for n in [*version['storage_names'].values(),version['presentation_key']])
    expected=set(version['files'])|{'pwa-version.json','START.txt'}
    assert len(archive.namelist())==len(expected) and set(archive.namelist())==expected
    for name in sorted(expected):
        path=tools.safe_path(target,name)
        path.parent.mkdir(parents=True,exist_ok=True)
        with archive.open(name) as src,path.open('xb') as dest:
            shutil.copyfileobj(src,dest)
        if name in version['files']:
            assert tools.sha(path)==version['files'][name]
zipname='kitchen-bureau-1.2.0.zip'
shutil.copyfile(candidate,target/zipname)
added={f'{route}/{n}':v for n,v in tools.tree(target).items()}
assert before.keys().isdisjoint(added)
assert tools.tree(site)=={**before,**added}
report.write_text(json.dumps(dict(source_commit=source,url=tools.URL,preserved_https=public,release_https=added,
    preserved_files=len(before),zip_bytes=candidate.stat().st_size,zip_sha256=tools.sha(candidate)),indent=2))
