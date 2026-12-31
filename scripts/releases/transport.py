"""Carry the repo between Thomas's computer and a cloud session, safely.

  computer:  python3 scripts/releases/transport.py pack            -> _to_delete/release-check/out.tgz
  cloud:     python3 transport.py unpack out.tgz <dir>
  cloud:     python3 scripts/releases/transport.py diff in.tgz     (run in <dir>)
  computer:  python3 scripts/releases/transport.py apply <YYYY-MM-DD>   reads _to_delete/release-check/in.tgz

`apply` refuses the whole batch if any file changed on the computer since `pack`,
and copies each original to _to_delete/release-check/<date>/ before writing.
Nothing is deleted. No git.
"""
import hashlib, io, json, os, shutil, sys, tarfile

PACK = ['src', 'scripts', 'public', 'playbook', 'release-log', 'package.json', 'package-lock.json',
        'tsconfig.json', 'index.html', 'vite.config.ts', 'START-HERE.md', 'HANDOFF.md', 'CLAUDE.md',
        'PLAYBOOK.md', 'PLAYBOOK-CORPUS.md']
# What a release check may change. Anything else in the bundle is refused.
MAY_CHANGE = ('src/data/', 'release-log/', 'public/corpus-data.json')
BOX = '_to_delete/release-check'
BASE = '.transport-base.json'
sha = lambda b: hashlib.sha256(b).hexdigest()


def read(p):
    with open(p, 'rb') as f:
        return f.read()


def files():
    for top in PACK:
        if os.path.isfile(top):
            yield top
        for root, dirs, names in os.walk(top):
            dirs[:] = [d for d in dirs if d not in ('__pycache__', 'node_modules')]
            for n in names:
                yield os.path.join(root, n).replace(os.sep, '/')


def write_tar(path, blobs):
    with tarfile.open(path, 'w:gz') as t:
        for name, b in blobs.items():
            info = tarfile.TarInfo(name)
            info.size = len(b)
            t.addfile(info, io.BytesIO(b))


def allowed(p):
    return p.startswith(MAY_CHANGE) and '..' not in p.split('/')


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'pack':
        os.makedirs(BOX, exist_ok=True)
        blobs = {p: read(p) for p in files()}
        write_tar(f'{BOX}/out.tgz', blobs)
        print(len(blobs), 'files packed')
    elif cmd == 'unpack':
        src, dest = sys.argv[2:4]
        os.makedirs(dest)
        with tarfile.open(src) as t:
            t.extractall(dest, filter='data')
        os.chdir(dest)
        with open(BASE, 'w') as f:
            json.dump({p: sha(read(p)) for p in files()}, f)
        print('unpacked to', dest)
    elif cmd == 'diff':
        with open(BASE) as f:
            base = json.load(f)
        blobs, manifest = {}, {}
        for p in files():
            b = read(p)
            if base.get(p) != sha(b):
                if not allowed(p):
                    sys.exit(f'{p} changed, and a release check may not change it')
                blobs[p] = b
                manifest[p] = [base.get(p), sha(b)]
        blobs['manifest.json'] = json.dumps(manifest).encode()
        write_tar(sys.argv[2], blobs)
        print(len(manifest), 'changed:', *manifest, sep='\n  ')
    elif cmd == 'apply':
        with tarfile.open(f'{BOX}/in.tgz') as t:
            manifest = json.load(t.extractfile('manifest.json'))
            new = {p: t.extractfile(p).read() for p in manifest}
        for p, (old, want) in manifest.items():
            if not allowed(p) or sha(new[p]) != want:
                sys.exit(f'REFUSED, nothing written: bad bundle entry {p}')
            if (sha(read(p)) if os.path.exists(p) else None) != old:
                sys.exit(f'REFUSED, nothing written: {p} changed on the computer since pack')
        keep = f'{BOX}/{sys.argv[2]}'
        n = 1
        while os.path.exists(keep):
            n += 1
            keep = f'{BOX}/{sys.argv[2]}-{n}'
        for p in manifest:
            if os.path.exists(p):
                os.makedirs(os.path.dirname(f'{keep}/{p}'), exist_ok=True)
                shutil.copyfile(p, f'{keep}/{p}')
        for p, b in new.items():
            os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
            with open(p, 'wb') as f:
                f.write(b)
        bad = [p for p, (_, want) in manifest.items() if sha(read(p)) != want]
        print('WRITE FAILED: ' + ', '.join(bad) if bad else f'{len(manifest)} written and verified; originals in {keep}')
    else:
        sys.exit(__doc__)


main()
