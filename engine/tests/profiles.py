"""Sources a camera recorded in a profile of its own: python3 engine/tests/profiles.py <engine>
They are converted once, the same after the edit is opened again and in an export, and grades stay free.
Needs ffmpeg."""
import base64, os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

root = tempfile.mkdtemp(prefix='cutline-profiles-'); failed = []; W, H = 320, 180
def ok(what, good, detail=''):
    print('ok  ' if good else 'FAIL', what, detail, flush=True)
    if not good: failed.append(what)
def patch(name, y, u, v):
    path = os.path.join(root, name + '.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=black:s={W}x{H}:r=30:d=2,format=yuv420p10le', '-vf', f'setrange=tv,lutyuv=y={y}:u={u}:v={v}',
        '-c:v', 'libx264', '-qp', '1', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', path], check=True); return path
def pixel(path):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-ss', '0.5', '-i', path, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,format=rgb24,crop=2:2', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
    return list(out[:3])
def near(a, b, by=3): return all(abs(x - y) <= by for x, y in zip(a, b))
tables = os.path.join(root, 'Tables'); os.makedirs(tables); digest = 'a' * 64
with open(os.path.join(tables, digest + '.cube'), 'w') as f:
    f.write('LUT_3D_SIZE 2\n' + ''.join(f'{(n & 1) / 2} {(n >> 1 & 1) / 2} {(n >> 2) / 2}\n' for n in range(8)))
grey, colour = patch('grey', 408, 512, 512), patch('colour', 600, 460, 570)
e = Engine(sys.argv[1], os.path.join(root, 'data'))
def seen():
    # A picture of the edit before this one may still be on its way.
    now = e.ask('run', command='sequence.inspect')['state']['revision']; _, w, h, _, made, rgba = e.frame(0.5, 1)
    while made != now: _, w, h, _, made, rgba = e.frames.get(timeout=20)
    i = (h // 2 * w + w // 2) * 4; return list(rgba[i:i + 3])
def adopt(path, profile, folder=tables):
    project = {'Id': 'p', 'Name': 'Edit', 'Width': W, 'Height': H, 'In': 0, 'Out': 0, 'Assets': [{'Id': 'a', 'Name': 'Drone', 'Duration': 2, 'Width': W, 'Height': H, 'HasAudio': False, 'Peaks': [], 'Profile': profile}],
        'Clips': [{'Id': f'c{n}', 'AssetId': 'a', 'Track': 1, 'Start': n, 'Offset': 0, 'Duration': 1, 'Volume': 1, 'FadeIn': 0, 'FadeOut': 0, 'X': .5, 'Y': .5, 'Scale': 1, 'Text': '', 'Color': '#ffffff', 'FontSize': 72} for n in (0, 1)]}
    return e.ask('adopt', project=project, paths={'a': path}, tables=folder)['result']['notes']
def export(name):
    path = os.path.join(root, name + '.mp4'); e.ask('export', path=path, format='h264')
    while (event := e.events.get(timeout=60)).get('event') != 'exported': pass
    return pixel(path)
adopt(colour, ''); plain = seen(); ok('without a profile a picture stays as it is', near(plain, pixel(colour)), (plain, pixel(colour)))
adopt(colour, 'dcinelike'); ok('D-Cinelike stays as it is', seen() == plain, seen())
adopt(grey, 'dlog'); ok('18 % grey in D-Log is 18 % grey', near(seen(), [118] * 3), seen())
adopt(colour, 'dlog'); logged = seen(); ok('D-Log looks as in the simple editor', near(logged, [241, 133, 92], 5), logged)
out = export('dlog'); ok('and the same in an export', near(out, logged, 4), out)
notes = adopt(colour, 'dlogm:' + digest); halved = seen(); ok('D-Log M goes through the chosen table, once', not notes and near(halved, [v / 2 for v in plain], 4), (halved, notes))
path = os.path.join(root, 'edit.fcproj'); e.run('file.saveAs', path=path); shutil.rmtree(tables)
out = export('dlogm'); ok('and the same in an export', near(out, halved, 4), out)
e.run('file.open', path=path); ok('and when it is opened again, even without the table file', near(seen(), halved, 1), seen())
notes = adopt(colour, 'dlogm:' + digest); ok('a missing table is told', any('Drone' in n for n in notes) and seen() == plain, notes)
# One conversion is enough, wherever it comes from.
def refused(what, words, do):
    try: do()
    except RuntimeError as why: ok(what, words in str(why), str(why))
    else: ok(what, False, 'was allowed')
def first(): return e.run('sequence.inspect')['video'][0]['items'][0]['clip']
camera = next(l['id'] for l in e.ask('library')['looks'] if l['slot'] == 'camera')
adopt(colour, 'dlog'); refused('a second conversion of D-Log', 'converted already', lambda: e.ask('library.apply', id=camera, clips=[first()])); ok('and the picture stays', near(seen(), logged, 1), seen())
os.makedirs(tables)
with open(os.path.join(tables, digest + '.cube'), 'w') as f:
    f.write('LUT_3D_SIZE 2\n' + ''.join(f'{(n & 1) / 2} {(n >> 1 & 1) / 2} {(n >> 2) / 2}\n' for n in range(8)))
# An original that is away when the edit is opened is converted once it is back.
def away(profile):
    adopt(None, profile); item = e.run('sequence.inspect')['video'][0]['items'][0]['item']
    e.run('media.relink', item=item, path=colour, force=True); return seen()
for profile, wanted in (('dlog', logged), ('dlogm:' + digest, halved)):
    ok(f'{profile[:5]}: an original that comes back is converted', near(away(profile), wanted, 4), (seen(), wanted))
# A saved grade brings its colours; the conversion of the clip it goes on stays the only one.
def grade(name): return next(l['id'] for l in e.ask('library')['looks'] if l['kind'] == 'grade' and l['name'] == name)
def darker(clip): e.run('effects.setParam', clip=clip, effect='lumetri', param='exposure', value=-1)
def table(clip): return next(x for x in e.ask('clip', clip=clip)['clip']['effects'] if x['effect'] == 'lumetri')['params']['input_lut']['value']['Text']
adopt(colour, ''); e.ask('library.apply', id=camera, clips=[first()]); darker(first()); with_camera = seen(); e.ask('grade.save', clip=first(), name='With camera', seconds=.5)
e.run('lumetri.setInputLut', clip=first(), lut=''); without = seen(); e.ask('grade.save', clip=first(), name='Without', seconds=.5)
e.run('lumetri.setSection', clip=first(), section='basic', on=False); e.ask('grade.save', clip=first(), name='Basic off', seconds=.5)
adopt(colour, ''); e.ask('library.apply', id=grade('With camera'), clips=[first()]); ok('a grade keeps its camera table on a source without a profile', near(seen(), with_camera, 1) and not near(with_camera, without), (seen(), with_camera, without))
adopt(colour, 'dlog'); e.run('effects.apply', clips=[first()], effect='lumetri'); darker(first()); wanted = seen()
for name in ('Without', 'With camera'):
    adopt(colour, 'dlog'); e.ask('library.apply', id=grade(name), clips=[first()])
    ok(f'D-Log is converted once under the grade "{name}"', near(seen(), wanted, 1) and not near(wanted, logged), (seen(), wanted))
    out = export('dlog ' + name); ok('and the same in an export', near(out, wanted, 4), (out, wanted))
adopt(colour, 'dlogm:' + digest); darker(first()); wanted = seen()
for name, wanted in (('Without', wanted), ('With camera', wanted), ('Basic off', halved)):
    adopt(colour, 'dlogm:' + digest); own = table(first()); e.ask('library.apply', id=grade(name), clips=[first()])
    ok(f'D-Log M keeps its table under the grade "{name}"', table(first()) == own and near(seen(), wanted, 1), (seen(), wanted))
    out = export('dlogm ' + name); ok('and the same in an export', near(out, wanted, 4), (out, wanted))
# A subclip is converted as the file it is a part of.
def subclip(profile):
    adopt(colour, profile); item = e.run('sequence.inspect')['video'][0]['items'][0]['item']
    for name in ('Part', 'Part of it'): item = e.run('clip.makeSubclip', item=item, name=name)['item']
    clip = first(); e.run('timeline.place', item=item, track='V1', time=0); placed = first(); assert placed != clip; return placed
part = subclip('dlog'); ok('a subclip of D-Log is converted', near(seen(), logged, 1), seen())
refused('a second conversion of a subclip', 'converted already', lambda: e.ask('library.apply', id=camera, clips=[part])); ok('and its picture stays', near(seen(), logged, 1), seen())
out = export('subclip'); ok('and the same in an export', near(out, logged, 4), out)
part = subclip('dlog'); e.run('effects.apply', clips=[part], effect='lumetri'); darker(part); wanted = seen()
part = subclip('dlog'); e.ask('library.apply', id=grade('With camera'), clips=[part]); ok('a grade on a subclip converts it once', near(seen(), wanted, 1), (seen(), wanted))
part = subclip(''); e.ask('library.apply', id=camera, clips=[part]); ok('a subclip without a profile takes a camera table', table(part) != '' and not near(seen(), plain), seen())
# Nor does a table chosen by hand convert it again. Every other source takes one, and gives it back.
manual = next(l['ref'] for l in e.run('lut.list')['builtin'] if l['input']); cube = os.path.join(tables, digest + '.cube')
for what, make in (('D-Log', lambda: (adopt(colour, 'dlog'), first())[1]), ('a subclip of D-Log', lambda: subclip('dlog'))):
    clip = make(); kept = len(e.run('lut.list')['library'])
    for how, given in (('a table', {'lut': manual}), ('a table file', {'path': cube})):
        refused(f'{how} by hand on {what}', 'converted already', lambda: e.run('lumetri.setInputLut', clip=clip, **given))
    e.run('timeline.select', clips=[clip]); refused(f'also when {what} is only selected', 'converted already', lambda: e.run('lumetri.setInputLut', lut=manual))
    refused('and in a group', 'converted already', lambda: e.ask('group', steps=[{'command': 'lumetri.setInputLut', 'input': {'clip': clip, 'lut': manual}}]))
    ok('and the picture stays', near(seen(), logged, 1) and len(e.run('lut.list')['library']) == kept, seen())
    out = export('by hand on ' + what); ok('and the same in an export', near(out, logged, 4), out)
    e.run('lumetri.setInputLut', clip=clip, lut=''); ok('taking a table away is allowed', table(clip) == '' and near(seen(), logged, 1), seen())
for profile, make in (('', lambda: (adopt(colour, ''), first())[1]), ('', lambda: subclip('')), ('dcinelike', lambda: (adopt(colour, 'dcinelike'), first())[1]), ('dlogm', lambda: (adopt(colour, 'dlogm:' + digest), first())[1])):
    clip = make(); e.run('lumetri.setInputLut', clip=clip, lut=manual); changed = seen(); e.run('lumetri.setInputLut', clip=clip, lut='')
    ok(f'a table by hand goes on and off a source with profile "{profile}"', not near(changed, plain) and not near(changed, halved) and near(seen(), plain, 1), (changed, seen()))
# The library shows a look on the picture the monitor shows.
def cell(look, clip, **more):
    sheet = e.ask('library.pictures', ids=[look], clip=clip, seconds=.5, **more); assert sheet['drawn'] == [look], sheet
    path = os.path.join(root, 'sheet.jpg'); open(path, 'wb').write(base64.b64decode(sheet['url'].split(',')[1]))
    return list(subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'format=rgb24,crop=2:2:40:24', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout[:3])
adopt(colour, ''); e.run('effects.apply', clips=[first()], effect='lumetri'); e.ask('grade.save', clip=first(), name='Neutral', seconds=.5)
style = next(l['id'] for l in e.ask('library')['looks'] if l['kind'] == 'own' and l['slot'] == 'look')
for what, make, base in (('no profile', lambda: (adopt(colour, ''), first())[1], plain), ('D-Cinelike', lambda: (adopt(colour, 'dcinelike'), first())[1], plain), ('D-Log', lambda: (adopt(colour, 'dlog'), first())[1], logged),
        ('a subclip of D-Log', lambda: subclip('dlog'), logged), ('D-Log M', lambda: (adopt(colour, 'dlogm:' + digest), first())[1], halved)):
    for name, look in (('Neutral', grade('Neutral')), ('With camera', grade('With camera')), ('a look', style)):
        if name == 'With camera' and base == plain: continue
        clip = make(); drawn = cell(look, clip); e.ask('library.apply', id=look, clips=[clip]); shown = seen()
        ok(f'the library shows "{name}" on {what} as the monitor does', near(drawn, shown, 5) and (name != 'Neutral' or near(shown, base, 1)), (drawn, shown))
        if name != 'With camera': out = export(f'library {name} {what}'); ok('and the same in an export', near(out, shown, 4), (out, shown))
adopt(colour, 'dlog'); sheet = e.ask('library.pictures', ids=[camera], clip=first(), seconds=.5); ok('and says which looks D-Log does not take', not sheet['drawn'] and 'converted already' in sheet['failed'][camera], sheet['failed'])
adopt(colour, 'dlogm:' + digest); ok('a camera look on D-Log M is shown instead of its table', near(cell(camera, first()), (e.ask('library.apply', id=camera, clips=[first()]), seen())[1], 5), seen())
# The same the other way round: a source with a table on one of its clips is not read as D-Log on top of it.
def space(item): return e.run('media.colorInfo', item=item)['override']
def held(clip): return next((x['params'] for x in e.ask('clip', clip=clip)['clip']['effects'] if x['effect'] == 'lumetri'), None)
def source(): return next(i for i in e.run('sequence.inspect')['video'][0]['items'])['item']
def whole(): adopt(colour, ''); return first(), source()
def part():
    adopt(colour, ''); item = source(); clip = e.run('clip.makeSubclip', item=item, name='Part')['item']; e.run('timeline.place', item=clip, track='V1', time=0); return first(), item
def elsewhere():
    clip, item = whole(); e.run('lumetri.setInputLut', clip=clip, lut=manual); e.run('file.newSequence', name='Other', width=W, height=H, fps=30, video=2, audio=2); return None, item
for what, make in (('a clip', whole), ('a subclip', part)):
    clip, item = make(); e.run('lumetri.setInputLut', clip=clip, lut=manual); darker(clip); before, params = seen(), held(clip)
    for how, do in (('by item', lambda: e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut')), ('by its label, with the shape', lambda: e.run('clip.interpretFootage', items=[item], colorSpace='DJI D-Log / D-Gamut', pixelAspect=[4, 3])),
            ('by selection', lambda: (e.run('project.select', items=[item]), e.run('clip.interpretFootage', colorSpace='dlog-dgamut'))),
            ('in a group', lambda: e.ask('group', steps=[{'command': 'clip.interpretFootage', 'input': {'items': [item], 'colorSpace': 'dlog-dgamut'}}]))):
        refused(f'D-Log under a table on {what}, {how}', 'Input LUT', do)
    ok('and source, grade and picture stay', space(item) is None and held(clip) == params and near(seen(), before, 1), (space(item), seen(), before))
    out = export('table first on ' + what); ok('and the same in an export', near(out, before, 4), (out, before))
    e.run('clip.interpretFootage', items=[item], colorSpace='rec709'); e.run('clip.interpretFootage', items=[item], colorSpace='auto'); ok('other readings are allowed', space(item) is None and near(seen(), before, 1), seen())
    e.run('lumetri.setInputLut', clip=clip, lut=''); e.run('effects.setParam', clip=clip, effect='lumetri', param='exposure', value=0)
    e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut'); ok('without the table it is read as D-Log', near(seen(), logged, 1), seen())
_, item = elsewhere(); refused('a table in another sequence counts too', 'Input LUT', lambda: e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut'))
clip, item = whole(); darker(clip) if held(clip) else (e.run('effects.apply', clips=[clip], effect='lumetri'), darker(clip)); e.run('clip.interpretFootage', items=[item], colorSpace='dlog-dgamut')
ok('a grade without a table does not stand in the way', space(item) == 'dlog-dgamut' and held(clip)['exposure']['value'] == {'Float': -1}, space(item))
# Nor does the command that sets any value of an effect.
def value(clip, name, to, effect='lumetri'): return e.run('effects.setParam', clip=clip, effect=effect, param=name, value=to)
for what, make in (('D-Log', lambda: (adopt(colour, 'dlog'), first())[1]), ('a subclip of D-Log', lambda: subclip('dlog'))):
    clip = make(); e.run('effects.apply', clips=[clip], effect='lumetri'); index = next(i for i, x in enumerate(e.ask('clip', clip=clip)['clip']['effects']) if x['effect'] == 'lumetri')
    for effect in ('lumetri', index): refused(f'a table as a value on {what}, effect {effect}', 'converted already', lambda: value(clip, 'input_lut', manual, effect))
    ok('and the picture stays', table(clip) == '' and near(seen(), logged, 1), seen())
    out = export('value on ' + what); ok('and the same in an export', near(out, logged, 4), out)
    value(clip, 'input_lut', ''); value(clip, 'look_lut', manual); value(clip, 'exposure', -1); ok('other values and taking a table away are allowed', held(clip)['look_lut']['value'] == {'Text': manual} and held(clip)['exposure']['value'] == {'Float': -1})
for profile in ('', 'dlogm:' + digest):
    adopt(colour, profile); clip = first()
    if not held(clip): e.run('effects.apply', clips=[clip], effect='lumetri')
    value(clip, 'input_lut', manual); changed = seen(); value(clip, 'input_lut', ''); ok(f'a table as a value goes on and off a source with profile "{profile[:5]}"', not near(changed, plain) and near(seen(), plain, 1), (changed, seen()))
e.close(); shutil.rmtree(root)
print('all profiles work' if not failed else f'{len(failed)} failed: {failed}'); sys.exit(bool(failed))
