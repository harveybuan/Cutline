"""Colours for the whole picture and for an object on one clip: each tool changes the one it is meant for, and a camera's
conversion happens once. python3 engine/tests/grades.py <cutline-engine>   (needs ffmpeg)"""
import glob, json, os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

T = 254_016_000_000; W, H = 1280, 720
root = tempfile.mkdtemp(prefix='cutline-grades-'); bad = []
def sh(*a): return subprocess.run(a, check=True, capture_output=True).stdout
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
film = os.path.join(root, 'ball.mp4')
ball = 'lt(hypot(X-640,Y-360),200)'
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f"color=black:s={W}x{H}:r=30:d=3,format=rgb24,geq=r='if({ball},200,64+X/40)':g='if({ball},110,104)':b='if({ball},60,120)'", '-c:v', 'libx264', '-crf', '8', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', film)
def table(name, f):
    path = os.path.join(root, name + '.cube')
    with open(path, 'w') as out: out.write('LUT_3D_SIZE 2\n' + ''.join('%g %g %g\n' % f(n & 1, n >> 1 & 1, n >> 2) for n in range(8)))
    return path
camera, swap = table('camera', lambda r, g, b: (r * .6, g * .6, b * .6)), table('swap', lambda r, g, b: (b, g, r))
e = Engine(sys.argv[1], os.path.join(root, 'data'))
e.run('file.newProject', name='G', force=True); item = e.run('file.import', paths=[film])['items'][0]
e.run('file.newSequence', name='S', width=W, height=H, fps=30, video=2, audio=1)
def place(): return e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=2 * T)['clips'][0]
def seen(): f = e.frame(1., 1.)[5]; return [tuple(f[(y * W + x) * 4:(y * W + x) * 4 + 3]) for x, y in ((640, 360), (120, 120))]
def exported():
    path = os.path.join(root, 'out.mp4'); e.ask('export', path=path, format='h264')
    while e.events.get(timeout=120).get('event') != 'exported': pass
    f = sh('ffmpeg', '-v', 'error', '-ss', '1', '-i', path, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,format=rgb24', '-f', 'rawvideo', '-')
    os.remove(path); return [tuple(f[(y * W + x) * 3:(y * W + x) * 3 + 3]) for x, y in ((640, 360), (120, 120))]
def near(a, b, by=3): return all(abs(x - y) <= by for p, q in zip(a, b) for x, y in zip(p, q))
def grades(c): return [(i, x) for i, x in enumerate(e.ask('clip', clip=c)['clip']['effects']) if x['effect'] == 'lumetri']
def value(x, name): return list(x['params'][name]['value'].values())[0]
def depth(): return e.run('history.list')['undo']
def colour(c, **more): return e.ask('object.mask', clip=c, seconds=1, clicks=[[420, 140, 2], [860, 580, 3]], use='colour', **more)['result']['effect']
def put(c, i, name, v): e.run('effects.setParam', clip=c, effect=i, param=name, value=v)
looks = e.ask('library')['looks']; mono = next(l['id'] for l in looks if l['id'].endswith('look-monochrome')); cam = next(l['id'] for l in looks if l['slot'] == 'camera')
grey = lambda p: max(p) - min(p) <= 2

c = place(); plain = seen(); e.run('lumetri.setInputLut', clip=c, path=camera); base = seen(); on = colour(c)
ok('an object gets colours of its own after the conversion', len(grades(c)) == 2 and near(seen(), base, 1))
steps = len(depth()); e.ask('library.apply', id=mono, clips=[c], slot='look', effect=on); now = seen()
ok('a look for the object leaves the rest', grey(now[0]) and near(now[1:], base[1:], 1), (base, now)); ok('the same in an export', near(exported(), now, 4), (exported(), now))
ok('in one step', len(depth()) == steps + 1); path = os.path.join(root, 'g.fcproj'); e.run('file.saveAs', path=path); e.run('file.open', path=path); ok('and after it is opened again', near(seen(), now, 1), seen())
put(c, on, 'look_intensity', 0); put(c, on, 'exposure', 1.5); bright = seen(); ok('so do its sliders', bright[0][0] > base[0][0] + 40 and near(bright[1:], base[1:], 1), bright)
e.ask('grade.save', clip=c, name='Object', seconds=1, effect=on); kept = json.load(open(glob.glob(os.path.join(root, 'data/Looks/Grades/*.json'))[0]))['values']
ok('its grade is the one that is saved', kept['exposure'] == {'Float': 1.5} and kept['input_lut'] == {'Text': ''}, (kept['exposure'], kept['input_lut']))
sheet = [e.ask('library.pictures', ids=[mono], clip=c, seconds=1, slot='look', **m)['url'] for m in ({}, {'effect': on})]; ok('its pictures in the library are its own', sheet[0] != sheet[1])
put(c, on, 'basic_on', False); ok('its sections leave the conversion on', near(seen()[1:], base[1:], 1), seen()); put(c, on, 'basic_on', True); put(c, on, 'exposure', 0)
e.ask('library.apply', id=mono, clips=[c], slot='look'); now = seen(); ok('a look for the whole picture reaches all of it, and keeps the conversion', all(map(grey, now)) and value(grades(c)[0][1], 'input_lut') != '', now); e.run('edit.undo')
refused('colours that are gone', lambda: e.ask('library.apply', id=mono, clips=[c], slot='look', effect=0), 'gone')
c2 = e.run('timeline.place', item=item, track='V2', time=3 * T, sourceIn=0, duration=T)['clips'][0]; e.ask('library.apply', id=mono, clips=[c, c2], slot='look', effect=on)
ok('on several clips only the first has that object', value(grades(c)[1][1], 'look_lut') != '' and value(grades(c)[0][1], 'look_lut') == '' and value(grades(c2)[0][1], 'look_lut') != ''); e.run('edit.undo')

# A saved grade with a camera table of its own, on an object and on what is converted elsewhere.
d = place(); e.run('lumetri.setInputLut', clip=d, path=swap); put(d, grades(d)[0][0], 'exposure', .5); saved = next(l['id'] for l in e.ask('grade.save', clip=d, name='With camera', seconds=1)['looks'] if l['name'] == 'With camera')
d = place(); e.run('lumetri.setInputLut', clip=d, path=camera); on = colour(d); put(d, on, 'exposure', .5); want = seen(); put(d, on, 'exposure', 0)
e.ask('library.apply', id=saved, clips=[d], effect=on); ok('a saved grade converts an object no second time', near(seen(), want, 1), (seen(), want)); ok('nor in an export', near(exported(), want, 4))
d = place(); e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut'); logged = seen(); on = colour(d); put(d, on, 'exposure', .5); want = seen(); put(d, on, 'exposure', 0)
e.ask('library.apply', id=saved, clips=[d], effect=on); ok('nor one that is read as D-Log', near(seen(), want, 1) and near(seen()[1:], logged[1:], 1), (seen(), want)); refused('a camera table on D-Log', lambda: e.ask('library.apply', id=cam, clips=[d], effect=on), 'converted already')
e.run('clip.interpretFootage', items=[item], colorSpace='rec709')

# A grade of the whole picture stays when an object gets one.
d = place(); e.run('effects.apply', clips=[d], effect='lumetri'); put(d, grades(d)[0][0], 'exposure', 1); want = seen(); on = colour(d)
ok('Colour on an object keeps the grade of the picture', near(seen(), want, 1) and len(grades(d)) == 2, (seen(), want)); put(d, on, 'exposure', -1); now = seen(); ok('and changes the object alone', now[0][0] < want[0][0] - 30 and near(now[1:], want[1:], 1), now)
ok('another object joins it', colour(d) == on and len(grades(d)) == 2)
d = place(); e.run('effects.apply', clips=[d], effect='lumetri'); i = grades(d)[0][0]; e.ask('object.mask', clip=d, seconds=1, clicks=[[420, 140, 2], [860, 580, 3]], use=i); ok('a grade that is chosen by number is still limited to it', len(grades(d)) == 1 and grades(d)[0][1]['masks'])

# A camera's table is for the whole picture, whoever puts it on.
for name, go in (('the library', lambda c: e.ask('library.apply', id=cam, clips=[c])), ('the library for the object', lambda c: e.ask('library.apply', id=cam, clips=[c], effect=colour(c))), ('the engine', lambda c: e.run('lumetri.setInputLut', clip=c, path=camera))):
    d = place(); reached = place(); go(reached); want = seen(); d = place(); on = colour(d)
    if name != 'the library for the object': put(d, on, 'contrast', 0)
    steps = len(depth()); go(d); now = grades(d); ok(f'a camera table from {name} converts the whole picture once', near(seen(), want, 2) and [bool(x.get('masks')) for _, x in now] == [False, True] and value(now[1][1], 'input_lut') == '', (seen(), want))
    if name == 'the library': ok('in one step', len(depth()) == steps + 1); e.run('edit.undo'); ok('that can be undone', len(grades(d)) == 1)
d = place(); on = colour(d); e.run('lumetri.setLook', clip=d, path=swap); ok('the engine’s own look is for the whole picture too', near(seen(), [p[::-1] for p in plain], 4), seen())
e.close(); shutil.rmtree(root)
print('all fine' if not bad else f'{len(bad)} failed'); sys.exit(1 if bad else 0)
