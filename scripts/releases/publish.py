"""Build the graph and put it in the website theme's folder, tested. Cloud only.

  python3 scripts/releases/publish.py <theme repo>             a release update
  python3 scripts/releases/publish.py <theme repo> --accept    Thomas asked for this publish

Without --accept it refuses when anything beyond release updates differs from what is
online. It edits files only; committing and pushing the theme repo is the caller's step.
"""
import functools, http.server, json, os, re, shutil, subprocess, sys, tempfile, threading

BASE = '/wp-content/themes/tc-ventures-child-theme/assets/report-graph/'
theme, accept = sys.argv[1], '--accept' in sys.argv
live = os.path.join(theme, 'assets/report-graph')
mark = os.path.join(live, 'source.json')


def run(*a):
    return subprocess.run(a, check=True, capture_output=True, text=True).stdout


run('npm', 'run', 'validate')
now = json.loads(run('npx', 'tsx', 'scripts/releases/fingerprint.ts').strip().splitlines()[-1])
online = json.load(open(mark)) if os.path.exists(mark) else {}
if not accept and any(now[k] != online.get(k) for k in ('code', 'data')):
    sys.exit('NOT PUBLISHED: the folder holds other changes that were never put online. That publish is Thomas\'s call.')

site = tempfile.mkdtemp(prefix='graph-site-')
out = site + BASE
run('npx', 'vite', 'build', f'--base={BASE}', f'--outDir={out}')
index = open(out + 'index.html').read()
if 'noindex' not in index:
    index = index.replace('</head>', '  <meta name="robots" content="noindex, nofollow" />\n  </head>')
assert 'noindex' in index
open(out + 'index.html', 'w').write(index)
json.dump(now, open(out + 'source.json', 'w'))
os.makedirs(site + '/reports-graph')
shutil.copy(out + 'index.html', site + '/reports-graph/')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=site))
threading.Thread(target=server.serve_forever, daemon=True).start()
from playwright.sync_api import sync_playwright

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server'])
    page = b.new_page(viewport={'width': 1280, 'height': 800})
    page.on('pageerror', lambda e: errors.append(str(e)[:300]))
    page.goto(f'http://127.0.0.1:{server.server_port}/reports-graph/', wait_until='domcontentloaded')
    button = page.get_by_role('button', name='Explore')
    button.wait_for(timeout=90000)
    page.wait_for_timeout(35000)
    button.click(timeout=60000)
    page.wait_for_timeout(4000)
    shown = page.evaluate("(document.body.innerText.match(/[\\d,]+ of [\\d,]+ reports/i)||[''])[0]")
    b.close()
server.shutdown()
total = re.sub(r'\D', '', shown.split(' of ')[-1])
if errors or total != str(now['reports']):
    sys.exit(f'NOT PUBLISHED: the built page failed its test. Shown: {shown!r}. Errors: {errors}')

# The script's name carries its content hash; git keeps the replaced one.
new = set(os.listdir(out + 'assets'))
for f in os.listdir(live + '/assets'):
    if f not in new:
        os.remove(f'{live}/assets/{f}')
shutil.copytree(out, live, dirs_exist_ok=True)
css = os.path.join(theme, 'style.css')
text = open(css, newline='').read()
v = re.search(r'(?m)^Version: (\d+\.\d+\.)(\d+)', text)
text = text[:v.start()] + f'Version: {v[1]}{int(v[2]) + 1}' + text[v.end():]
open(css, 'w', newline='').write(text)
print(f"READY: {shown}, no page errors, theme version {v[1]}{int(v[2]) + 1}. Changed: assets/report-graph and style.css")
