"""H.264 with full colour (4:4:4), which FFmpeg decodes for the engine: python3 engine/tests/chroma.py <engine>
Every picture is the right one in any order, originals stay as they are, and what cannot be read is not called missing.
Needs ffmpeg with libx264 and numpy."""
import hashlib, os, shutil, subprocess, sys, tempfile, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

root = tempfile.mkdtemp(prefix='cutline-chroma-'); failed = []; W, H, N = 320, 180, 150
def ok(what, good, detail=''):
    print('ok  ' if good else 'FAIL', what, detail, flush=True)
    if not good: failed.append(what)
def film(name, pixels='yuv444p', *more, codec='libx264', range='tv', source=f'testsrc2=s={W}x{H}:r=30:d=5'):
    path = os.path.join(root, name + '.mp4')
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-vf', f'scale=out_color_matrix=bt709:out_range={range},format={pixels}', '-c:v', codec, '-crf', '8', '-g', '24', '-bf', '3',
        *(['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', range] if codec == 'libx264' else []), *more, path], check=True)
    return path
def pictures(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=rgb24', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(int)
def helpers(): return subprocess.run(['pgrep', '-P', str(e.p.pid), 'ffmpeg'], capture_output=True, text=True).stdout.split()
def start(**env):
    global e
    e = Engine(sys.argv[1], tempfile.mkdtemp(dir=root))
def adopt(path, seconds=5):
    project = {'Id': 'p', 'Name': 'Edit', 'Width': W, 'Height': H, 'In': 0, 'Out': 0, 'Assets': [{'Id': 'a', 'Name': 'Screen', 'Duration': seconds, 'Width': W, 'Height': H, 'HasAudio': False, 'Peaks': []}],
        'Clips': [{'Id': 'c', 'AssetId': 'a', 'Track': 1, 'Start': 0, 'Offset': 0, 'Duration': seconds, 'Volume': 1, 'FadeIn': 0, 'FadeOut': 0, 'X': .5, 'Y': .5, 'Scale': 1, 'Text': '', 'Color': '#ffffff', 'FontSize': 72}]}
    e.ask('adopt', project=project, paths={'a': path})
def seen(n):
    _, w, h, _, _, rgba = e.frame((n + .5) / 30, 1)
    return np.frombuffer(rgba, np.uint8).reshape(h, w, 4)[:, :, :3].astype(int)
def status(): return [m['status'] for m in e.run('media.status') if m['path']][0]
def which(shown, real):
    gaps = np.abs(real - shown).mean((1, 2, 3)); return int(gaps.argmin()), float(gaps.min())
def check(name, path, order, limit=1.5):
    real = pictures(path); wrong, worst = [], 0
    for n in order:
        got, gap = which(seen(n), real); worst = max(worst, gap)
        if got != n or gap > limit: wrong.append((n, got, round(gap, 2)))
    ok(name, not wrong and len(real) == N and status() == 'online', wrong or 'mean difference at most %.2f of 255' % worst)
def export(name):
    path = os.path.join(root, name + '.mp4'); e.ask('export', path=path, format='h264')
    while (event := e.events.get(timeout=90)).get('event') != 'exported': pass
    return event.get('error') or path
def refusal():
    try: return export('no')
    except RuntimeError as why: return str(why)
def digest(path): return hashlib.sha256(open(path, 'rb').read()).hexdigest()

mixed = [0, 149, 59, 1, 100, 148, 23, 24, 25, 47, 48, 12, 11, 10, 33, 5, 58]
full = film('full'); before = digest(full)
start(); adopt(full); seen(2); children = helpers(); ok('FFmpeg decodes it', len(children) > 0, children)
check('4:4:4, one after the other', full, range(N)); check('backwards', full, range(N - 1, -1, -7)); check('and anywhere', full, mixed)
out = export('out'); real = pictures(full)
ok('an export has every picture', os.path.isfile(out), out)
if os.path.isfile(out):
    made = pictures(out); found = [which(p, real) for p in made]
    ok('each in its place', [f[0] for f in found] == list(range(N)), 'mean difference at most %.1f' % max(f[1] for f in found))
saved = os.path.join(root, 'edit.fcproj'); e.run('file.saveAs', path=saved); e.run('file.open', path=saved)
check('the same when the edit is opened again', full, mixed)
ok('the original is untouched', digest(full) == before)
gone = full + '.away'; os.rename(full, gone); why = refusal()
ok('a file that is gone is missing, and asked for', status() == 'missing' and 'your own file' in why, (status(), why))
os.rename(gone, full); e.run('file.open', path=saved); check('and is back with its file', full, [3, 40])
children = helpers(); e.close(); time.sleep(.5)
ok('nothing stays behind', not [c for c in children if subprocess.run(['kill', '-0', c], capture_output=True).returncode == 0], children)

start()
for name, path in (('10 bits', film('ten', 'yuv444p10le')), ('full range', film('wide', range='pc')), ('10 bits in full range', film('tenwide', 'yuv444p10le', range='pc')),
        ('open groups of pictures', film('open', 'yuv444p', '-x264-params', 'open-gop=1:keyint=24')), ('many reordered pictures', film('deep', 'yuv444p', '-bf', '8', '-refs', '8', '-b_strategy', '2')),
        ('lossless', film('exact', 'yuv444p', '-qp', '0'))):
    adopt(path); check(name, path, mixed)
half = film('half', 'yuv420p'); adopt(half); idle = helpers(); check('4:2:0 as always', half, mixed, 4); ok('without another FFmpeg', set(helpers()) <= set(idle), (idle, helpers()))
rgb = film('rgb', 'rgb24', codec='libx264rgb'); adopt(rgb); seen(0); seen(5); why = refusal()
ok('RGB is refused, not shown in wrong colours', status() == 'unreadable' and 'RGB' in why and 'your own file' not in why, (status(), why))
e.close()

# Damage that FFmpeg notices: a picture is a right one or an obvious placeholder, and the engine goes on.
# H.264 cannot notice all of it. Such a picture is in its place, with a flaw.
start(); real = pictures(full); data = bytearray(open(full, 'rb').read())
body = data.index(b'mdat'); size = len(data)
for n, place in enumerate((.3, .5)):
    broken = bytearray(data); at = body + int((size - body) * place * .9); broken[at:at + 400] = bytes((i * 37 + 11) % 256 for i in range(400))
    path = os.path.join(root, f'broken{n}.mp4'); open(path, 'wb').write(broken); adopt(path); bad, good, slow = [], 0, 0
    for i in range(0, N, 3):
        begun = time.time()
        try: shown = seen(i)
        except Exception: continue
        finally: slow = max(slow, time.time() - begun)
        got, gap = which(shown, real)
        if gap < 1.5 and got == i: good += 1
        elif gap < 8: bad.append((i, got, round(gap, 2)))
    why = refusal(); ok(f'damage {n}: no wrong picture passes for a right one', not bad and good, (bad, good, f'{slow:.1f} s'))
    ok(f'damage {n}: the export fails and says so', not os.path.isfile(why) and 'your own file' not in why and 'missing' not in why, why)
fast = film('front', 'yuv444p', '-movflags', '+faststart'); short = open(fast, 'rb').read(); path = os.path.join(root, 'short.mp4'); open(path, 'wb').write(short[:len(short) * 6 // 10]); adopt(path)
cut = pictures(fast)
ok('a file cut short shows what it has', all(which(seen(n), cut)[0] == n for n in (2, 60)) and status() == 'online')
ok('and the engine goes on', e.ask('state') is not None); e.close()

# A damaged clip that is looked at is no reason for an export of another one to fail.
long = os.path.join(root, 'long.mp4'); subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', long], check=True)
for name, clean in (('4:2:0', long), ('4:4:4', full)):
    start(); adopt(clean, 20 if clean == long else 5)
    broken = e.run('file.import', paths=[os.path.join(root, 'broken0.mp4')])['items'][0]
    path = os.path.join(root, f'clean {name}.mp4'); e.ask('export', path=path, format='h264')
    for n in range(24, 72): e.ask('picture', item=broken, seconds=(n + .5) / 30, width=W)
    early = [v for v in list(e.events.queue) if v.get('event') == 'exported']
    while (event := e.events.get(timeout=90)).get('event') != 'exported': pass
    ok(f'a clean {name} export goes on beside a damaged clip', 'error' not in event and os.path.isfile(path), (event.get('error'), 'looked at during the export' if not early else 'export was faster'))
    e.close()

# An FFmpeg that hangs, and one that cannot run. The engine takes the one beside it first.
place = os.path.join(root, 'place'); os.makedirs(place); program = os.path.join(place, 'cutline-engine'); beside = os.path.join(place, 'ffmpeg')
shutil.copy(sys.argv[1], program); sys.argv[1] = program
open(beside, 'w').write('#!/bin/sh\nexec sleep 1000\n'); os.chmod(beside, 0o755)
start(); adopt(full); begun = time.time(); shown = seen(0); took = time.time() - begun
ok('a hanging FFmpeg is given up', took < 18 and which(shown, real)[1] > 8, f'{took:.0f} s'); ok('and ended', not subprocess.run(['pgrep', '-P', str(e.p.pid)], capture_output=True).stdout); e.close()
os.chmod(beside, 0o644); start(); adopt(full); seen(0); why = refusal(); ok('the page is told', e.ask('state').get('unreadable') == 1)
ok('without a working FFmpeg the file is unreadable, not missing', status() == 'unreadable' and 'FFmpeg' in why and 'your own file' not in why, why); adopt(half); check('and 4:2:0 needs none', half, [3, 70], 4); e.close()
shutil.rmtree(root)
print('FAILED: ' + ', '.join(failed) if failed else 'All good.'); sys.exit(bool(failed))
