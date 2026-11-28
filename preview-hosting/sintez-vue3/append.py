"""Replace only the previously verified integration route in the complete Pages tree."""
import importlib.util
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location('vue_archive', Path(__file__).parents[1] / 'sintez-vue/assemble.py')
archive_tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(archive_tools)

folder = 'sintez-vue3'
zipname = 'sintez-mery-vue3.zip'


def append(previous_tar, previous_report, zip_path, site, report, source):
    previous = json.loads(previous_report.read_bytes())
    assert previous['source_commit'] == 'f86c1d537353aa134f37d29f01c3cea60d6eda2e'
    assert previous['url'] == archive_tools.URL
    preserved = previous['preserved_https']
    old_route = previous['release_https']
    assert old_route and all(name.startswith(folder + '/') for name in old_route)
    assert preserved.keys().isdisjoint(old_route)
    before_https = {**preserved, **old_route}
    assert 'sintez-vue/sintez-mery-vue.zip' in preserved and len(preserved) == 1223
    archive_tools.restore_archive(previous_tar, site)
    before = archive_tools.tree(site)
    assert all(before.get(name) == digest for name, digest in before_https.items())
    target = site / folder
    archived_route = {name: digest for name, digest in before.items() if name.startswith(folder + '/')}
    assert archived_route == old_route, 'Unknown files in integration route'
    shutil.rmtree(target)
    target.mkdir()
    with ZipFile(zip_path) as package:
        version = json.loads(package.read('pwa-version.json'))
        assert version['source_commit'] == source and version['target'] == 'vue-integration'
        assert version['manifest_id'] == '/kitchen-calculator-test/sintez-vue3/'
        assert all(key.startswith('kitchen-calculator-vue-integration-') for key in
                   [*version['storage_names'].values(), version['presentation_key']])
        expected = set(version['files']) | {'pwa-version.json'}
        assert zipname not in expected and len(package.namelist()) == len(expected)
        assert set(package.namelist()) == expected
        for name in sorted(expected):
            path = archive_tools.safe_path(target, name)
            path.parent.mkdir(parents=True, exist_ok=True)
            with package.open(name) as src, path.open('xb') as dest:
                shutil.copyfileobj(src, dest)
            if name != 'pwa-version.json':
                assert archive_tools.sha(path) == version['files'][name], name
    shutil.copyfile(zip_path, target / zipname)
    added = {folder + '/' + n: h for n, h in archive_tools.tree(target).items()}
    untouched = {name: digest for name, digest in before.items() if name not in old_route}
    assert untouched.keys().isdisjoint(added)
    assert archive_tools.tree(site) == {**untouched, **added}
    report.write_text(json.dumps(dict(source_commit=source, url=previous['url'], before_https=before_https,
        preserved_https=preserved, release_https=added, zip_sha256=archive_tools.sha(zip_path)), indent=2))


if __name__ == '__main__':
    append(*(Path(arg) for arg in sys.argv[1:6]), sys.argv[6])
