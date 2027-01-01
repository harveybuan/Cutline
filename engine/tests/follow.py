"""Checks that masks follow their object, with the built engine, the model, and clips in which the right answer is known.
python3 engine/tests/follow.py <cutline-engine>   (needs ffmpeg to make the clips)"""
import json, os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
W, H, FPS, LONG = 1280, 720, 30, 2
w, h = W // 4, H // 4
root = tempfile.mkdtemp(prefix='cutline-follow-')
demo = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'docs', 'media', 'cutline-demo.mp4')
def sh(*a, **k): return subprocess.run(a, check=True, capture_output=True, **k).stdout
def file(name): return os.path.join(root, name)

# An object with parts, in front of a picture that moves too. The same film in black and white says where it is.
def bird(white):
    parts = [(130, 130, 90, 60, (200, 90, 50)), (210, 75, 42, 38, (230, 150, 70)), (105, 145, 60, 22, (120, 60, 40)), (225, 68, 7, 7, (20, 20, 20)), (258, 83, 13, 7, (240, 200, 60)), (38, 98, 38, 17, (150, 70, 50))]
    out = bytearray()
    for y in range(200):
        for x in range(275):
            c = None
            for cx, cy, rx, ry, colour in parts:
                if ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1: c = colour
            out += bytes((*(((255,) * 3) if white else c), 255)) if c else bytes(4)
    return bytes(out)
for name, white in (('bird.png', False), ('white.png', True)):
    sh('ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '275x200', '-i', '-', '-frames:v', '1', file(name), input=bird(white))
sh('ffmpeg', '-v', 'error', '-ss', '33', '-i', demo, '-frames:v', '1', '-vf', 'crop=1000:560:300:140,scale=1480:830', file('back.png'))
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=1480x830', '-frames:v', '1', file('black.png'))
def film(name, x, y, turn, hide=''):
    made = []
    for back, front, end in (('back.png', 'bird.png', '.mp4'), ('black.png', 'white.png', '-truth.mp4')):
        graph = f"[0]crop={W}:{H}:x='t*60':y=50[b];[1]rotate='{turn}':ow=340:oh=340:c=none[o];[b][o]overlay=x='{x}':y='{y}'"
        if hide: graph += f",drawbox=x={hide}:y=0:w=400:h={H}:c={'black' if 'truth' in end else '0x30483a'}:t=fill"
        sh('ffmpeg', '-v', 'error', *[a for p in (back, front) for a in ('-loop', '1', '-framerate', str(FPS), '-i', file(p))], '-t', str(LONG), '-filter_complex', graph + ',format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', file(name + end))
        made.append(file(name + end))
    raw = sh('ffmpeg', '-v', 'error', '-i', made[1], '-vf', f'scale={w}:{h}:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-')
    return made[0], [raw[i:i + w * h] for i in range(0, len(raw), w * h)]
turns = film('turns', '40+t*380', '180+90*sin(t*4)', '0.9*sin(t*2.6)')
hides = film('hides', '20+t*440', '190', '0.1*sin(t*5)', hide='470')
leaves = film('leaves', '300+t*900', '190', '0')

bad = []
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
e = Engine(sys.argv[1], file('data'))
def sequence(film, **more):
    e.run('file.newProject', name='F', force=True)
    item = e.run('file.import', paths=[film])['items'][0]
    e.run('file.newSequence', name='S', width=W, height=H, fps=FPS, video=3, audio=1)
    return e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=LONG * T)['clips'][0]
def at(i): return (i + .01) / FPS
def picture(i): return e.frame(at(i), .25)[5]
def alpha(i): return picture(i)[3::4]
def same(seen, truth):
    both = either = 0
    for a, b in zip(seen, truth):
        a, b = a > 127, b > 127
        both += a and b; either += a or b
    return both / either if either else 1.
def middle(mask):
    on = [(i % w, i // w) for i, v in enumerate(mask) if v > 127]
    return (sum(x for x, _ in on) / len(on) * 4, sum(y for _, y in on) / len(on) * 4) if on else None
def around(truth):
    on = [(i % w, i // w) for i, v in enumerate(truth) if v > 127]
    xs, ys = [p[0] for p in on], [p[1] for p in on]
    return [[min(xs) * 4 - 8, min(ys) * 4 - 8, 2], [max(xs) * 4 + 12, max(ys) * 4 + 12, 3]]
def mask(clip, truth, i, use='cutout', **more): return e.ask('object.mask', clip=clip, seconds=at(i), clicks=around(truth[i]), use=use, **more)['result']
def job(number): return next(j for j in e.run('jobs.list') if j['id'] == number)
def finish(number):
    while not job(number)['finished']: time.sleep(.05)
    return job(number)
def follow(clip, made, i, direction='forward', **more):
    begun = e.ask('object.follow', clip=clip, effect=made['effect'], mask=made['mask'], seconds=at(i), direction=direction, **more)
    return begun, finish(begun['job'])
def masks(clip): return [m for x in e.ask('clip', clip=clip)['clip']['effects'] for m in x.get('masks', [])]
def undo(): return e.ask('state')['undo']

film, truth = turns
clip = sequence(film)
made = mask(clip, truth, 30); before = undo()
refused('a mask that does not move has nothing to go along with', lambda: e.ask('object.center', clip=clip, effect=made['effect'], mask=made['mask']), 'Follow its object first')
start = time.time(); begun, done = follow(clip, made, 30, 'both'); took = time.time() - start
ok(f'an object that turns is followed both ways ({begun["frames"]} frames in {took:.1f} s)', begun['frames'] == 59 and done['result'].get('frames') == 59 and done['status'] == 'Followed the object.', done)
right = [same(alpha(i), truth[i]) for i in range(0, 60, 5)]
ok(f'and covered rightly: {sum(right) / len(right):.1%}, at worst {min(right):.1%}', min(right) > .92, right)
size = len(json.dumps(masks(clip))) / LONG * 10 / 1e6
ok(f'ten seconds like this would add {size:.2f} MB', size < 2, size)
e.run('edit.undo'); ok('one undo takes it back', undo() == before, undo())
e.run('edit.redo')

kept = [alpha(i) for i in (3, 12, 20)]
_, done = follow(clip, made, 25)
ok('following again from a frame leaves the other side alone', [alpha(i) for i in (3, 12, 20)] == kept and same(alpha(50), truth[50]) > .92, done)

# Somebody goes on with something else.
def begin(i=10, direction='forward'): return e.ask('object.follow', clip=clip, effect=made['effect'], mask=made['mask'], seconds=at(i), direction=direction)['job']
number = begin()
refused('a second one at the same time', begin, 'Another object')
while job(number)['done'] < 8: time.sleep(.02)
e.run('jobs.cancel', job=number); done = finish(number)
ok('stopping keeps what was found', 'Stopped' in done['status'] and 'kept' in done['status'], done)
before, number = undo(), begin()
e.run('masks.translate', clip=clip, effect=made['effect'], mask=made['mask'], time=0, delta=[3, 0]); e.run('edit.undo')
e.run('effects.setParam', clip=clip, effect='motion', param='scale', value=90)
done = finish(number); ok('other changes meanwhile do not matter', 'error' not in done['result'], done); e.run('edit.undo'); e.run('edit.undo')
number = begin(); e.run('masks.remove', clip=clip, effect=made['effect'], mask=made['mask']); now = undo(); done = finish(number)
ok('when the mask is gone meanwhile nothing is written', 'nothing was written' in str(done['result']) and undo() == now, done); e.run('edit.undo')
e.ask('play'); number = begin(); time.sleep(.6); waited = job(number)['done'] == 0; e.ask('pause'); done = finish(number)
ok('it waits while the edit plays', waited and 'error' not in done['result'], (waited, done))
e.run('timeline.setTrack', track='V1', locked=True); refused('a locked track', begin, 'locked'); e.run('timeline.setTrack', track='V1', locked=False)
refused('the end of the clip', lambda: begin(59), 'no more frames')
helpers = lambda: subprocess.run(['pgrep', '-P', str(e.p.pid)], capture_output=True, text=True).stdout.split()
ok('its helper is gone when it is done', len(helpers()) <= 1, helpers())

# A title beside it.
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=0x0000ff:s=60x60', '-frames:v', '1', file('mark.png'))
e.run('edit.undo'); clip = sequence(film); plain = picture(40); made = mask(clip, truth, 30, use='track')
start = time.time(); follow(clip, made, 30, 'both'); took = (time.time() - start) / 59 * 1000
ok(f'track only changes nothing in the picture ({took:.0f} ms a frame, with starting the helper)', picture(40) == plain)
mark = e.run('file.import', paths=[file('mark.png')])['items'][0]
title, = e.run('timeline.place', item=mark, track='V2', time=0, sourceIn=0, duration=LONG * T)['clips']
e.run('effects.setParam', clip=title, effect='motion', param='position', value=[700, 120])
before = undo(); e.ask('object.attach', clip=clip, effect=made['effect'], mask=made['mask'], seconds=at(30), to=title)
def blue(i): p = picture(i); return middle([255 if b > 170 and r < 90 and g < 90 else 0 for r, g, b in zip(p[0::4], p[1::4], p[2::4])])
def beside(i): a, b = blue(i), middle(truth[i]); return a[0] - b[0], a[1] - b[1]
far = [beside(i) for i in range(0, 60, 6)]; first = beside(30)
off = max(max(abs(a[0] - first[0]), abs(a[1] - first[1])) for a in far)
ok(f'a title keeps its place beside it, within {off:.0f} pixels', off < 14 and abs(blue(30)[0] - 700) < 6, far)
e.run('edit.undo'); ok('as one undo step', undo() == before)
refused('a clip with itself', lambda: e.ask('object.attach', clip=clip, effect=made['effect'], mask=made['mask'], seconds=at(30), to=clip), 'itself')
e.run('effects.setParam', clip=title, effect='opacity', param='opacity', value=0)

e.ask('object.center', clip=clip, effect=made['effect'], mask=made['mask'], zoom=2)
def orange(i): p = picture(i); return middle([255 if r > 165 and b < 75 and 60 < g < 125 else 0 for r, g, b in zip(p[0::4], p[1::4], p[2::4])]), min(p[3::4])
seen = [orange(i) for i in range(0, 60, 6)]
ok('kept in the middle, without an edge in the picture', all(a == 255 for _, a in seen) and all(abs(m[0] - W / 2) < 130 and abs(m[1] - H / 2) < 110 for m, _ in seen[3:8]), seen)

film, truth = hides
clip = sequence(film); made = mask(clip, truth, 0)
_, done = follow(clip, made, 0)
there = [sum(v > 127 for v in t) for t in truth]
gone = [i for i in range(60) if there[i] == 0]
right = [same(alpha(i), truth[i]) for i in range(0, 60, 4) if there[i] > 500]
empty = [sum(v > 127 for v in alpha(i)) for i in gone[3:-2]]
ok(f'behind something it has no mask, and after that it has one again: {min(right):.1%} at worst', len(gone) > 6 and min(right) > .85 and len(empty) > 3 and max(empty) < 40, (right, empty, gone))
ok('and that is told', 'not in the picture from 0:' in done['status'], done['status'])

film, truth = leaves
clip = sequence(film); made = mask(clip, truth, 0, outside=True)
_, done = follow(clip, made, 0)
there = [sum(v > 127 for v in t) for t in truth]; gone = there.index(0)
rest = [same([255 - v for v in alpha(i)], truth[i]) for i in range(0, gone - 4, 3)]
ok(f'everything else, until it leaves: {min(rest):.1%} at worst', min(rest) > .85, rest)
ok('then the whole picture is there', min(alpha(gone + 3)) == 255 and min(alpha(59)) == 255 and 'not in the picture' in done['status'], done['status'])

# Backwards and twice as fast: the picture is another one at each moment, and the mask must be that of this picture.
film, truth = turns
clip = sequence(film)
e.run('clip.speedDuration', clips=[clip], speed=200, reverse=True, ripple=False)
def best(seen): return max(range(60), key=lambda k: same(seen, truth[k]))
def shown(i): p = picture(i); return best([255 if r > 150 and b < 110 and g < 160 else 0 for r, g, b in zip(p[0::4], p[1::4], p[2::4])])
looks = {i: shown(i) for i in (1, 5, 10, 16, 22, 28)}
made = e.ask('object.mask', clip=clip, seconds=at(10), clicks=around(truth[looks[10]]), use='cutout')['result']
_, done = follow(clip, made, 10, 'both')
right = {i: (looks[i], best(alpha(i)), same(alpha(i), truth[looks[i]])) for i in looks}
ok(f'backwards and twice as fast, each mask is that of its picture: {min(r[2] for r in right.values()):.1%} at worst', all(a == b and v > .9 for a, b, v in right.values()), (right, done))

# Slowed down, every picture is shown several times and the mask waits with it.
clip = sequence(film); e.run('clip.speedDuration', clips=[clip], speed=25, ripple=False); made = mask(clip, truth, 0)
start = time.time(); begun, done = follow(clip, made, 0); took = time.time() - start
waits = [same(alpha(4 * k + j), truth[k]) for k in (3, 8, 13) for j in range(4)]
ok(f'four times slower: {begun["frames"]} frames in {took:.0f} s, {min(waits):.1%} at worst', begun['frames'] > 200 and min(waits) > .9, waits)

# Somebody works on while it is followed.
clip = sequence(film); made = mask(clip, truth, 0); follow(clip, made, 0)
later = [alpha(i) for i in range(26, 60, 3)]
_, done = follow(clip, made, 25, 'backward')
ok('following back leaves what comes later as it was', [alpha(i) for i in range(26, 60, 3)] == later and same(alpha(10), truth[10]) > .9, done)
number = begin(20); e.run('masks.translate', clip=clip, effect=made['effect'], mask=made['mask'], time=int(50 * T / FPS), delta=[40, 0])
now = undo(); corrected = alpha(50); done = finish(number)
ok('a correction somewhere else meanwhile is not overwritten', 'nothing was written' in str(done['result']) and undo() == now and alpha(50) == corrected, done)
saved = file('copy.fcproj'); e.run('file.saveAs', path=saved)
number = begin(20)
while job(number)['done'] < 3: time.sleep(.02)
e.run('file.open', path=saved, force=True); now, were = undo(), masks(clip); start = time.time()
while len(helpers()) > 1 and time.time() - start < 20: time.sleep(.05)
ended = time.time() - start; time.sleep(.3)
ok(f'nor is another project that was opened, and the work ends at once ({ended:.1f} s)', undo() == now and masks(clip) == were and ended < 3, (now, undo(), ended))

# Turned, and kept in the middle: no edge in any picture.
clip = sequence(film); e.run('effects.setParam', clip=clip, effect='motion', param='rotation', value=25)
made = e.ask('object.mask', clip=clip, seconds=at(30), clicks=around(truth[30]), use='track')['result']; follow(clip, made, 30, 'both')
e.ask('object.center', clip=clip, effect=made['effect'], mask=made['mask'], zoom=1.3)
edges = [min(alpha(i)) for i in range(0, 60, 4)]
ok('a turned clip shows no edge either', min(edges) == 255, edges)

# The same in one step, on an object that leaves nothing else in the picture changed.
clip = sequence(film); made = mask(clip, truth, 30, 'track')
refused('a crop that is too close', lambda: follow(clip, made, 30, 'both', zoom=20), 'zoom must be')
_, done = follow(clip, made, 30, 'both', zoom=2)
seen = [orange(i) for i in range(0, 60, 6)]
ok('following and keeping it in the middle is one request', 'goes along with it' in done['status'] and all(a == 255 for _, a in seen) and all(abs(m[0] - W / 2) < 130 and abs(m[1] - H / 2) < 110 for m, _ in seen[3:8]), (done, seen))
ok('which can be undone step by step', undo() == 'Keep object in the middle' and e.run('edit.undo') is not None and undo() == 'Follow object', undo())
here = e.run('project.inspect')['activeSequence']; number = e.ask('object.follow', clip=clip, effect=made['effect'], mask=made['mask'], seconds=at(30), direction='both', zoom=1.5)['job']
e.run('file.newSequence', name='Another', width=W, height=H, fps=FPS, video=1, audio=1); done = finish(number); e.run('sequence.open', item=here)
ok('also when another sequence was opened meanwhile', 'goes along with it' in done['status'] and undo() is not None and min(min(alpha(i)) for i in (5, 55)) == 255, done)
e.close(); shutil.rmtree(root)
print('all fine' if not bad else f'{len(bad)} failed'); sys.exit(1 if bad else 0)
