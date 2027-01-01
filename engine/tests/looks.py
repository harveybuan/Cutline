"""Checks the library of looks against the built engine: folders, pictures, applying, grades and the split view.
python3 engine/tests/looks.py <cutline-engine>   (needs ffmpeg to make the footage)"""
import base64, os, shutil, struct, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
root = tempfile.mkdtemp(prefix='cutline-looks-')
def sh(*a): return subprocess.run(a, check=True, capture_output=True).stdout
clip = os.path.join(root, 'clip.mp4')
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4,gblur=8', '-f', 'lavfi', '-i', 'sine=440:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip)
grey = os.path.join(root, 'grey.mp4')
sh('ffmpeg', '-v', 'error', '-i', clip, '-vf', 'hue=s=0.15,lutyuv=y=80+(val-16)*0.35', '-c:v', 'libx264', '-preset', 'ultrafast', '-an', grey)
luts = os.path.join(root, 'My LUTs'); os.makedirs(os.path.join(luts, 'Camera'))
SWAP = ''.join(f'{b} {g} {r}\n' for b in (0, 1) for g in (0, 1) for r in (0, 1))
def put(name, text): open(os.path.join(luts, name), 'w').write(text)
put('Swap.cube', 'LUT_3D_SIZE 2\n' + SWAP)
put('Camera/X S-Log3.cube', 'LUT_1D_SIZE 2\r\n0 0 0\r\n1 1 1\r\n')
put('Broken.cube', 'LUT_3D_SIZE 2\n0 0 0\n')
put('Set.ccc', '<C><ColorCorrection id="a"><SATNode><Saturation>0</Saturation></SATNode></ColorCorrection><ColorCorrection id="b"><Slope>2 2 2</Slope></ColorCorrection></C>')
numbers = [float(v) for line in SWAP.split('\n') for v in line.split()]
put('Adobe.look', '<look><LUT><size>"2"</size><data>"' + b''.join(struct.pack('<f', v) for v in numbers).hex().upper() + '"</data></LUT></look>')
bad = []
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
def fresh(data, film=clip):
    e = Engine(sys.argv[1], os.path.join(root, data))
    e.run('file.newProject', name='L', force=True)
    item = e.run('file.import', paths=[film])['items'][0]
    e.run('file.newSequence', name='S', width=640, height=360, fps=30, video=2, audio=2)
    return e, e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=3 * T)['clips']
def mean(e, x0=0, x1=640):
    f = e.frame(1., 1.)[5]
    px = [f[(y * 640 + x) * 4 + k] for y in range(0, 360, 9) for x in range(x0, x1, 7) for k in range(3)]
    return [sum(px[k::3]) / (len(px) / 3) for k in range(3)]
def same(a, b, by=1.5): return all(abs(x - y) < by for x, y in zip(a, b))

e, (v, a) = fresh('one')
first = e.ask('library')
own = [l for l in first['looks'] if l['kind'] == 'own']
ok('our own looks and the camera tables are there without any folder', len(own) == 12 and sum(l['slot'] == 'camera' for l in first['looks']) >= 9)
listed = e.ask('library.folder', add=luts)
def look(name, l=None): return next(x for x in (l or listed)['looks'] if x['name'] == name)
ok('a folder is listed with its files and the looks inside a collection', {'Swap', 'X S-Log3', 'Broken', 'Set: a', 'Set: b', 'Adobe'} <= {l['name'] for l in listed['looks']})
ok('a camera table is told from a look', look('X S-Log3')['slot'] == 'camera' and look('Swap')['slot'] == 'look')

ids = [look(n)['id'] for n in ('Swap', 'Broken', 'Set: a', 'Adobe')] + [l['id'] for l in own]
sheet = e.ask('library.pictures', ids=ids, clip=v, seconds=1, slot='look')
ok('a broken file does not stop the pictures of the others', len(sheet['drawn']) == 15 and '8 table rows' in sheet['failed'][ids[1]], sheet['failed'])
open(os.path.join(root, 'sheet.jpg'), 'wb').write(base64.b64decode(sheet['url'].split(',')[1]))
raw = sh('ffmpeg', '-v', 'error', '-i', os.path.join(root, 'sheet.jpg'), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
def cell(i):
    (w, h), cols = sheet['cell'], sheet['columns']; x, y = 4 + i % cols * (w + 4), 4 + i // cols * (h + 4)
    px = [raw[((y + j) * sheet['width'] + x + k) * 3 + c] for j in range(2, h - 2, 3) for k in range(2, w - 2, 3) for c in range(3)]
    return [sum(px[c::3]) / (len(px) / 3) for c in range(3)]

plain = mean(e)
e.ask('library.apply', id=look('Swap')['id'], clips=[v])
swapped = mean(e)
ok('a look changes the picture as its table says', same(swapped, plain[::-1], 3), (plain, swapped))
ok('its picture in the library shows the same', same(cell(0), swapped, 6) and same(cell(2), swapped, 6), (cell(0), cell(2), swapped))
e.ask('library.apply', id=look('Swap')['id'], clips=[v], strength=0)
ok('strength 0 shows the picture as it was', same(mean(e), plain), mean(e))
ok('a table is kept once', len(e.run('lut.list')['library']) == 1)
os.remove(os.path.join(luts, 'Swap.cube'))
e.ask('library.apply', id=look('Set: a')['id'], clips=[v]); m = mean(e)
ok('a CDL without saturation is grey', max(m) - min(m) < 1.5, m)
e.run('edit.undo'); e.run('edit.undo')
ok('each look is one step back, also after its file is gone', same(mean(e), swapped), mean(e))
refused('a file that is gone says so', lambda: e.ask('library.apply', id=look('Swap')['id'], clips=[v]), 'No such file')

e.run('effects.setParam', clip=v, effect='lumetri', param='exposure', value=.4)
kept = mean(e)
saved = e.ask('grade.save', clip=v, name='Mine', seconds=1)
ok('a grade is saved with its name', look('Mine', saved)['kind'] == 'grade')
refused('a LUT that a clip uses stays', lambda: e.run('lut.remove', id=e.run('lut.list')['library'][0]['id']), 'still use')
refused('a grade needs a name', lambda: e.ask('grade.save', clip=v, name=' ', seconds=1), 'name')
refused('a sound clip is refused', lambda: e.ask('library.apply', id=own[0]['id'], clips=[v, a]), 'picture')
e.run('timeline.setTrack', track='V1', locked=True)
refused('one wrong clip stops all of it', lambda: e.ask('library.apply', id=own[0]['id'], clips=[v, -1]), 'clip ids')
refused('a locked track is refused', lambda: e.ask('library.apply', id=own[0]['id'], clips=[v]), 'locked')
e.run('timeline.setTrack', track='V1', locked=False)
ok('nothing of a refused look stays', same(mean(e), kept))
e.ask('before', at=.5)
half = (mean(e, 0, 310), mean(e, 330, 640))
e.ask('before', at=0); all_graded = (mean(e, 0, 310), mean(e, 330, 640))
e.ask('before', at=1); none = (mean(e, 0, 310), mean(e, 330, 640))
ok('the split shows the plain picture on its first side only', same(half[0], none[0]) and same(half[1], all_graded[1]) and not same(half[0], all_graded[0], 4), (half, all_graded, none))
e.ask('before')
ok('and is gone when it is turned off', same(mean(e), kept))
ok('a colourful picture is not log footage', e.ask('grade.flat', clip=v, seconds=1) == {'flat': False})
e.close()

e, (v,) = fresh('one', grey)
again = e.ask('library')
ok('folders and grades are there after a restart', look('Mine', again)['kind'] == 'grade' and any(f['label'] == 'My LUTs' for f in again['folders']))
ok('grey, flat footage is noticed', e.ask('grade.flat', clip=v, seconds=1) == {'flat': True})
e.ask('library.apply', id=look('X S-Log3', again)['id'], clips=[v], slot='camera')
ok('and not once it has a camera look', e.ask('grade.flat', clip=v, seconds=1) == {'flat': False})
e.ask('library.apply', id=look('Mine', again)['id'], clips=[v])
detail = e.ask('clip', clip=v)['clip']['effects']
graded = next(x for x in detail if x['effect'] == 'lumetri')['params']
names = [l['ref'] for l in e.run('lut.list')['library']]
ok('a grade brings its table to another project', graded['look_lut']['value']['Text'] in names and graded['exposure']['value'] == {'Float': .4}, graded['look_lut'])
ok('a removed grade is gone', all(l['name'] != 'Mine' for l in e.ask('grade.remove', id=look('Mine', again)['id'])['looks']))
refused('a look that is not in the library is refused', lambda: e.ask('library.apply', id='file-0', clips=[v]), 'not in the library')
e.close(); shutil.rmtree(root)
print('all fine' if not bad else f'{len(bad)} failed'); sys.exit(1 if bad else 0)
