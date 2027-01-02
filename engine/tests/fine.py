"""Fine edges: hair that an outline lacks is found by its colour, the same in an export, and nothing changes without it.
python3 engine/tests/fine.py <cutline-engine>   (needs ffmpeg)"""
import os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

T = 254_016_000_000; W, H = 1280, 720
root = tempfile.mkdtemp(prefix='cutline-fine-'); bad = []
def sh(*a): return subprocess.run(a, check=True, capture_output=True).stdout
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: bad.append(what)
# A body with upright hairs on its head, before a wall of two shades.
body, hair = 'between(X,440,839)*between(Y,260,599)', 'between(X,440,839)*between(Y,220,259)*lt(mod(X,20),6)'
film = os.path.join(root, 'hair.mp4'); it = f'gt({body}+{hair},0)'; wall = '30*mod(floor(X/40)+floor(Y/40),2)'
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f"color=black:s={W}x{H}:r=30:d=1,format=rgb24,geq=r='if({it},200,70+{wall})':g='if({it},110,130+{wall})':b='if({it},50,170+{wall})'", '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', film)
def belongs(x, y): return 440 <= x < 840 and (260 <= y < 600 or 220 <= y < 260 and x % 20 < 6)
near = [(x, y) for y in range(190, 300) for x in range(430, 850)]; truth = [belongs(x, y) for x, y in near]
e = Engine(sys.argv[1], os.path.join(root, 'data'))
e.run('file.newProject', name='F', force=True); item = e.run('file.import', paths=[film])['items'][0]
e.run('file.newSequence', name='S', width=W, height=H, fps=30, video=1, audio=1)
c = e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=T)['clips'][0]
def seen(): return e.frame(.5, 1.)[5]
def off(f): return sum(abs(f[(y * W + x) * 4 + 3] / 255 - t) for (x, y), t in zip(near, truth)) / len(near)
def fine(v, effect): e.run('masks.set', clip=c, effect=effect, mask=0, fine=v)
def depth(): return len(e.run('history.list')['undo'])
def held(): return [m['fine'] for m in e.run('masks.list', clip=c)['masks']]
def line(effect):
    e.run('masks.add', clip=c, effect=effect, path=[[440, 260], [840, 260], [840, 600], [440, 600]]); e.run('masks.set', clip=c, effect=effect, mask=0, feather=0)
line('opacity'); plain = seen()
fine(0, 'opacity'); ok('0 is the plain outline', seen() == plain)
steps = depth(); fine(50, 'opacity'); hairy = seen(); ok('hair is found', off(hairy) < off(plain) / 3, (off(hairy), off(plain))); print('     off by', round(off(plain), 4), 'then', round(off(hairy), 4))
ok('in one step', depth() == steps + 1); e.run('edit.undo'); ok('that can be undone', seen() == plain); e.run('edit.redo')
ok('far from the line nothing changes', all(hairy[i:i + 4] == plain[i:i + 4] for i in ((450 * W + 640) * 4, (80 * W + 100) * 4)))
# The panel sets all masks of an object in one step, also while it is dragged.
e.run('masks.add', clip=c, effect='opacity', shape='ellipse', center=[640, 430], size=[80, 80]); e.run('masks.set', clip=c, effect='opacity', mask=1, mode='subtract'); steps = depth()
for n, v in enumerate((10, 20, 30)):
    for m in (0, 1): e.run('masks.set', clip=c, effect='opacity', mask=m, fine=v, merge='panel:fine', begin=not n and not m)
ok('a drag over several masks is one step', depth() == steps + 1 and held() == [30., 30.], (depth() - steps, held()))
for _ in range(3): e.run('edit.undo')
ok('and goes back whole', seen() == hairy, held())
# Colours that are limited to the mask reach the hair, and the wall stays.
start = depth(); e.run('masks.set', clip=c, effect='opacity', mask=0, mode='none'); before = seen(); e.run('effects.apply', clips=[c], effect='lumetri'); line('lumetri'); e.run('masks.set', clip=c, effect='lumetri', mask=0, fine=50); e.run('effects.setParam', clip=c, effect='lumetri', param='exposure', value=-3)
after = seen(); change = lambda x, y: before[(y * W + x) * 4] - after[(y * W + x) * 4]; ok('an effect reaches the hair and not the wall', change(643, 240) > 60 and abs(change(653, 240)) < 8, (change(643, 240), change(653, 240)))
while depth() > start: e.run('edit.undo')
ok('and is taken back', seen() == hairy and len(held()) == 1, held())
path = os.path.join(root, 'f.fcproj'); e.run('file.saveAs', path=path); e.run('file.open', path=path); ok('it is kept in the file', seen() == hairy and held() == [50.], held())
out = os.path.join(root, 'out.mp4'); e.ask('export', path=out, format='h264')
while e.events.get(timeout=120).get('event') != 'exported': pass
f = sh('ffmpeg', '-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,format=rgb24', '-f', 'rawvideo', '-')
e.run('file.newProject', name='X', force=True)
def light(f, n, x, y): return sum(f[(y * W + x) * n:(y * W + x) * n + 3]) / 3
where = [(x, y) for y in range(200, 290, 3) for x in range(430, 850, 2)]; apart = sum(abs(light(f, 3, x, y) - light(hairy, 4, x, y)) for x, y in where) / len(where)
plainly = sum(abs(light(f, 3, x, y) - light(plain, 4, x, y)) for x, y in where) / len(where); ok('an export has the same edges', apart < 6 and apart < plainly / 3, (apart, plainly))
e.close(); shutil.rmtree(root)
print('all fine' if not bad else f'{len(bad)} failed'); sys.exit(1 if bad else 0)
