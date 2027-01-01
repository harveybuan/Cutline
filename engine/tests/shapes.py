"""Checks that pictures become shapes that stay sharp, with the built engine and pictures made here.
python3 engine/tests/shapes.py <cutline-engine>   (needs ffmpeg)"""
import json, os, shutil, subprocess, sys, tempfile, time, zlib, struct, math, base64
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
root = tempfile.mkdtemp(prefix='cutline-shapes-')
def file(name): return os.path.join(root, name)
bad = []
def ok(what, good, detail=''):
    print(('ok   ' if good else 'FAIL ') + what, '' if good else str(detail)[:600], flush=True)
    if not good: bad.append(what)
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')

# A logo with what is hard: a ring, a letter with a hole, thin and round parts, sharp corners, two colours that touch.
RED, DARK, GOLD, WHITE = (214, 40, 57), (29, 42, 68), (244, 180, 26), (255, 255, 255)
def color_at(x, y):
    """The colour of a place in a logo of 240 by 160, or none."""
    if (x - 60) ** 2 + (y - 60) ** 2 < 14 ** 2: return WHITE
    far = math.hypot(x - 60, y - 60)
    if 26 < far < 44: return RED if x < 60 else DARK
    if 120 <= x < 138 and 20 <= y < 100: return DARK
    if 138 <= x < 176 and 20 <= y < 66:
        inside = (x - 138) ** 2 / 20 ** 2 + (y - 43) ** 2 / 9 ** 2 < 1
        if (x < 153 or (x - 153) ** 2 + (y - 43) ** 2 < 23 ** 2) and not inside: return DARK
    if 20 <= x < 220 and 120 <= y < 124: return GOLD
    a, b = (x - 190) * 1.0, y - 60
    if 0 <= b < 40 and abs(a) < b / 2: return GOLD
    return None
def drawn(scale, over=4):
    """Pixels of the logo at a size, each the middle of several places, in light, as a screen shows them."""
    w, h, out = 240 * scale, 160 * scale, bytearray()
    line = lambda c: (c / 255 / 12.92) if c <= 10 else ((c / 255 + .055) / 1.055) ** 2.4
    lines = {c: tuple(map(line, c)) for c in (RED, DARK, GOLD, WHITE)}
    back = lambda v: round(255 * (12.92 * v if v <= .0031308 else 1.055 * v ** (1 / 2.4) - .055))
    for y in range(h):
        for x in range(w):
            first = color_at((x + .01) / scale, (y + .01) / scale); mixed = False
            for a, b in ((.99, .01), (.01, .99), (.99, .99), (.5, .5)):
                if color_at((x + a) / scale, (y + b) / scale) != first: mixed = True; break
            if not mixed: out += bytes((*first, 255)) if first else bytes(4); continue
            sum_, n = [0, 0, 0], 0
            for j in range(over):
                for i in range(over):
                    c = color_at((x + (i + .5) / over) / scale, (y + (j + .5) / over) / scale)
                    if c: n += 1; sum_ = [s + v for s, v in zip(sum_, lines[c])]
            out += bytes((*(back(s / n) for s in sum_), round(255 * n / over ** 2))) if n else bytes(4)
    return bytes(out)
def png(name, w, h, rgba):
    part = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    raw = b''.join(b'\0' + rgba[i * w * 4:(i + 1) * w * 4] for i in range(h))
    open(file(name), 'wb').write(b'\x89PNG\r\n\x1a\n' + part(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + part(b'IDAT', zlib.compress(raw)) + part(b'IEND', b''))
    return file(name)
small = drawn(1, 8); large = drawn(4, 4)
logo = png('logo.png', 240, 160, small)
over = bytearray(small)
for i in range(0, len(over), 4):
    a = over[i + 3] / 255
    for k in range(3): over[i + k] = round(over[i + k] * a + 255 * (1 - a))
    over[i + 3] = 255
paper = png('paper.png', 240, 160, bytes(over))

e = Engine(sys.argv[1], file('data'))
def sequence(path, w=960, h=640, seconds=6, **more):
    e.run('file.newProject', name='S', force=True)
    item = e.run('file.import', paths=[path])['items'][0]
    e.run('file.newSequence', name='S', width=w, height=h, fps=30, video=2, audio=1)
    return e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=int(seconds * T))['clips'][0]
def motion(clip, **values):
    index = [x['effect'] for x in e.ask('clip', clip=clip)['clip']['effects']].index('motion')
    for k, v in values.items(): e.run('effects.setParam', clip=clip, effect=index, param=k, value=v)
def clip_of(clip): return e.ask('clip', clip=clip)['clip']
def picture(at=.5, scale=1): return e.frame(at, scale)[5]
def apart(a, b):
    """How far two pictures are apart: on average, and the part of pixels that are clearly other ones."""
    d = [max(abs(a[i + k] - b[i + k]) for k in range(4)) for i in range(0, len(a), 4)]
    return sum(d) / len(d), sum(v > 48 for v in d) / len(d)

# 1. A logo, four times as large.
clip = sequence(logo); motion(clip, scale=400)
before = picture(); blurred = apart(before, large)
t = time.time(); seen = e.ask('shapes.trace', clip=clip, seconds=.5); took = time.time() - t
ok(f"a logo becomes {seen['shapes']} shapes in {len(seen['colors'])} colours ({took:.2f} s)", 5 <= seen['shapes'] <= 12 and len(seen['colors']) == 4 and seen['layers'] == seen['shapes'], {k: v for k, v in seen.items() if k != 'svg'})
ok('looking changes nothing', picture() == before)
made = e.ask('shapes.make', clip=clip, seconds=.5)
after = picture(); sharp = apart(after, large)
ok(f'at 400 % they are like the logo drawn at that size: {sharp[0]:.2f} and {sharp[1]:.2%} apart, the enlarged picture {blurred[0]:.2f} and {blurred[1]:.2%}', sharp[0] < 1.2 and sharp[1] < .01 and sharp[1] < blurred[1] / 3, (sharp, blurred))
open(file('after.rgba'), 'wb').write(after); open(file('large.rgba'), 'wb').write(large); open(file('before.rgba'), 'wb').write(before)
ok('the hole and what is around stay transparent', after[3::4][0] == 0 and after[3::4][960 * 4 * 45 + 4 * 145] == 0)
ok('each colour can be changed', all(x['effect'] == 'graphic_shape' for x in clip_of(clip)['effects'][3:]) and made['result']['layers'] == seen['layers'], [x['effect'] for x in clip_of(clip)['effects']])
ok('the clip keeps its size and place', [x for x in clip_of(clip)['effects'] if x['effect'] == 'motion'][0]['params']['scale']['value'] == {'Float': 400.0} and clip_of(clip)['start'] == 0, clip_of(clip)['effects'][0])
ok('the picture comes back with one request', e.ask('clip.restore', clip=clip)['result'] == {'clip': clip} and picture() == before)
e.run('edit.undo'); ok('and that can be undone', picture() == after); e.run('edit.undo'); ok('as can the shapes', picture() == before)

# 2. SVG.
e.ask('shapes.save', clip=clip, seconds=.5, path=file('logo.svg')); text = open(file('logo.svg')).read()
ok('the file has the curves', text.startswith('<svg ') and 'viewBox="0 0 240 160"' in text and 'C' in text and text.count('<path') == seen['shapes'] and text == seen['svg'] and len(text) < 9000, len(text))
refused('an original is never written over', lambda: e.ask('shapes.save', clip=clip, seconds=.5, path=logo), 'end in .svg')
refused('nor another file that is there', lambda: e.ask('shapes.save', clip=clip, seconds=.5, path=file('logo.svg')), 'already')
e.ask('shapes.save', clip=clip, seconds=.5, path=file('logo.svg'), agreed=e.ask('mark', path=file('logo.svg'))); ok('unless that was agreed to', open(file('logo.svg')).read() == text)
refused('nor anything that is no SVG', lambda: e.ask('shapes.save', clip=clip, seconds=.5, path=file('logo.fcproj')), 'end in .svg')
refused('nor is a folder that is not there', lambda: e.ask('shapes.save', clip=clip, seconds=.5, path=file('no/such.svg')), 'could not be written')

# 3. On paper, with and without it.
clip = sequence(paper)
whole, alone = (e.ask('shapes.trace', clip=clip, seconds=.5, alone=a) for a in (False, True))
e.ask('shapes.make', clip=clip, seconds=.5, alone=True); a = picture()[3::4]
middle = lambda x, y: a[(y + 240) * 960 + x + 360]
ok('without the paper around it, but with the white inside', middle(3, 3) == 0 and middle(60, 60) == 255 and middle(60, 25) == 255 and whole['shapes'] > alone['shapes'], (middle(3, 3), middle(60, 60), middle(60, 25), whole['shapes'], alone['shapes']))

# 4. Movement, turning, effects and masks.
clip = sequence(logo); motion(clip, scale=250, rotation=20)
e.run('effects.addKeyframe', clip=clip, effect=0, param='position', time=0, value=[300, 300]); e.run('effects.addKeyframe', clip=clip, effect=0, param='position', time=2 * T, value=[700, 340])
was = [picture(t) for t in (.2, 1, 1.9)]; e.ask('shapes.make', clip=clip, seconds=1); now = [picture(t) for t in (.2, 1, 1.9)]
far = [apart(a, b) for a, b in zip(was, now)]
ok('a clip that moves and is turned goes on moving as shapes', max(f[0] for f in far) < 4, far)

# 5. A frame of a video goes above it, where the clip is at that moment.
demo = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'docs', 'media', 'cutline-demo.mp4')
clip = sequence(demo); motion(clip, scale=40)
tracks = lambda: [[i['clip'] for i in t['items']] for t in e.run('sequence.inspect')['video']]
was = picture(2); t = time.time(); r = e.ask('shapes.make', clip=clip, seconds=2, kind='picture', colors=16)['result']; took = time.time() - t
new = clip_of(r['clip']); far = apart(was, picture(2))
ok(f"a frame of a video becomes {r['layers']} layers above it ({took:.1f} s), {far[0]:.1f} apart", not r['replaced'] and tracks()[:2] == [[clip], [r['clip']]] and new['start'] == 2 * T and new['duration'] == 4 * T and r['layers'] <= 80 and 0 < far[0] < 14, (r, far, tracks()))
ok('before and after it the video is as it was', picture(1.9)[3::4].count(255) > 0 and e.run('edit.undo') is not None and picture(2) == was)
e.ask('shapes.make', clip=clip, seconds=2, kind='picture'); again = e.ask('shapes.make', clip=clip, seconds=2, kind='ink')['result']
ok('a second one goes on a track above', len(tracks()) == 3 and tracks()[2] == [again['clip']], tracks())
many = e.ask('shapes.trace', clip=clip, seconds=2, kind='picture', colors=64, detail=90)
ok(f"of {many['shapes']} shapes the {many['dropped']} smallest are left out", many['layers'] <= 80 and many['shapes'] > 500 and len(many['svg']) > 100_000, {k: v for k, v in many.items() if k != 'svg'})
t = time.time(); [picture(2 + i / 30) for i in range(10)]; print(f'     a picture with them takes {(time.time() - t) * 100:.0f} ms')

clip = sequence(demo); motion(clip, scale=40)
e.run('effects.addKeyframe', clip=clip, effect=0, param='position', time=0, value=[300, 300]); e.run('effects.addKeyframe', clip=clip, effect=0, param='position', time=4 * T, value=[700, 340])
new = clip_of(e.ask('shapes.make', clip=clip, seconds=2, kind='picture')['result']['clip']); moves = lambda c, t: (e.frame(t, .5), e.ask('clip', clip=c)['now'][0]['position'])[1]
ok('the frame goes on moving with its clip', all(moves(clip, t) == moves(new['id'], t) for t in (2, 2.5, 3.5)) and new['source_in'] == 0, [(moves(clip, t), moves(new['id'], t)) for t in (2, 2.5, 3.5)])

# A glass plate over nothing, and speed.
glass = bytearray()
for y in range(160):
    for x in range(240): glass += bytes((30, 90, 200, 128) if 40 <= x < 120 and 30 <= y < 130 else (220, 50, 40, 255) if 140 <= x < 200 and 30 <= y < 130 else (0, 0, 0, 0))
clip = sequence(png('glass.png', 240, 160, bytes(glass))); was = picture(); r = e.ask('shapes.make', clip=clip, seconds=.5)['result']; far = apart(was, picture())
ok(f'what one can see through stays so ({far[0]:.2f} apart)', r['layers'] == 2 and far[0] < .3, (r, far))
e.run('edit.undo'); e.run('clip.speedDuration', clips=[clip], speed=200, ripple=False); speed = clip_of(clip)
e.ask('shapes.make', clip=clip, seconds=.5); e.ask('clip.restore', clip=clip); back = clip_of(clip)
ok('a clip that was faster comes back as fast as it was', back == speed, (back['speed'], speed['speed'], back['source_in'], speed['source_in']))

# 6. What a clip is not good for.
refused('a moment without the clip', lambda: e.ask('shapes.trace', clip=clip, seconds=9), 'not at this moment')
refused('a kind nobody knows', lambda: e.ask('shapes.trace', clip=clip, seconds=1, kind='x'), 'kind must be')
refused('too few colours', lambda: e.ask('shapes.trace', clip=clip, seconds=1, colors=1), 'from 2 to 64')
refused('a clip that is gone', lambda: e.ask('shapes.trace', clip=987654, seconds=1), 'gone')
clip = sequence(png('empty.png', 64, 64, bytes(64 * 64 * 4)))
refused('an empty picture', lambda: e.ask('shapes.make', clip=clip, seconds=.5), 'nothing to make shapes of')
e.run('graphics.newText', text='Ahoi', seconds=2, time=0, fontSize=200); title = e.run('state.inspect')['selection'][0]
was = picture(); r = e.ask('shapes.make', clip=title, seconds=.5)['result']; far = apart(was, picture())
ok(f'a title becomes shapes too ({far[0]:.2f} apart)', r['replaced'] and 3 <= r['layers'] <= 9 and far[0] < .8, (r, far))
e.run('timeline.setTrack', track='V2', locked=True)
refused('a locked track', lambda: e.ask('clip.restore', clip=title), 'locked')

print('all fine' if not bad else f'{len(bad)} wrong: {bad}')
e.close()
if '--keep' in sys.argv: print(root)
else: shutil.rmtree(root)
sys.exit(bool(bad))
