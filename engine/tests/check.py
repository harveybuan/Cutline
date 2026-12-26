"""Checks the built engine from the outside, the way Cutline uses it.
python3 engine/tests/check.py <cutline-engine>   (needs ffmpeg to make and read test files)"""
import base64, json, os, re, shutil, signal, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

T = 254_016_000_000
program = sys.argv[1]
root = tempfile.mkdtemp(prefix='cutline-check-')
def sh(*a): return subprocess.run(a, check=True, capture_output=True)
clip = os.path.join(root, 'clip.mp4')
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=20', '-f', 'lavfi', '-i', 'sine=440:d=20',
   '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip)
passed = 0
def ok(what, good, detail=''):
    global passed
    print(('ok   ' if good else 'FAIL ') + what, '' if good else detail, flush=True)
    if not good: sys.exit(1)
    passed += 1
def refused(what, call, words):
    try: call()
    except RuntimeError as e: ok(what, words in str(e), str(e))
    else: ok(what, False, 'was allowed')
def fresh(name):
    e = Engine(program, os.path.join(root, name))
    e.run('file.newProject', name='Check', force=True)
    item = e.run('file.import', paths=[clip])['items'][0]
    e.run('file.newSequence', name='Edit', width=640, height=360, fps=30, video=3, audio=3)
    return e, item
def exported(e, path, timeout=90, **settings):
    id = e.ask('export', path=path, **settings)['id']
    end = time.time() + timeout
    while time.time() < end:
        v = e.events.get(timeout=timeout)
        if v.get('event') == 'exported' and v['export'] == id: return v
def probe(path):
    out = sh('ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,width,height,duration', '-of', 'json', path).stdout
    return json.loads(out)['streams']
def picture(path, seconds):
    return sh('ffmpeg', '-v', 'error', '-ss', str(seconds), '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-').stdout
def difference(a, b):
    pairs = [(a[i], b[i]) for i in range(0, min(len(a), len(b)), 401) if i % 4 != 3]
    return sum(abs(x - y) for x, y in pairs) / len(pairs)

e, item = fresh('one')
placed = e.run('timeline.place', item=item, track='V1', time=0, sourceIn=2 * T, duration=6 * T)['clips']
ok('picture and sound are placed together', len(placed) == 2)
e.run('effects.apply', clips=[placed[0]], effect='gaussian_blur')
e.run('effects.setParam', clip=placed[0], effect='gaussian_blur', param='blurriness', value=12)
e.run('effects.setParam', clip=placed[0], effect='motion', param='scale', value=100, time=0, keyframe=True)
e.run('effects.setParam', clip=placed[0], effect='motion', param='scale', value=160, time=5 * T, keyframe=True)
e.run('graphics.newText', text='Title', position=[320, 200], size=60, time=1 * T)
e.run('captions.newTrack', format='Subtitle'); e.run('captions.add', text='A caption', seconds=1, durationSeconds=3)
_, w, h, at, _, shown = e.frame(2.5, 1.0)
out = os.path.join(root, 'a.mp4')
done = exported(e, out, format='h264', burnCaptions=True)
ok('an export arrives under its name', done.get('path') == out and os.path.isfile(out), done)
video, sound = probe(out)[:2]
ok('it has the right size, length and codecs', (video['codec_name'], video['width'], video['height'], sound['codec_name']) == ('h264', 640, 360, 'aac') and abs(float(video['duration']) - 6) < 0.05, [video, sound])
gap = difference(shown, picture(out, 2.5))
ok('the preview and the export show the same picture', gap < 6, 'mean difference %.1f of 255' % gap)
ok('nothing is left beside it', not [f for f in os.listdir(root) if f.startswith('.cutline-export')])
look = e.ask('still', seconds=2.5)
ok('an agent can look at a frame', look['url'].startswith('data:image/jpeg;base64,') and len(base64.b64decode(look['url'].split(',')[1])) > 2000)
refused('an original is never overwritten', lambda: e.ask('export', path=clip, format='h264'), 'originals')
ok('undo names the last edit', bool(e.ask('state')['undo']))

e.ask('youtube.add', video='abcdefghij1', title='A talk', duration=100, **{'from': 30, 'to': 34})
refused('a YouTube video without a file is not exported', lambda: e.ask('export', path=os.path.join(root, 'b.mp4'), format='h264'), 'A talk')
for way in ('file.exportMedia', 'export.quick', 'export.queue.add'):
    refused('no command goes around the export window: ' + way, lambda: e.run(way, path=os.path.join(root, 'b.mp4'), format='h264'), 'export window')
refused('nor does a picture of a frame', lambda: e.run('file.exportFrame', path=os.path.join(root, 'b.png')), 'A talk')
refused('nor a group of commands', lambda: e.ask('group', steps=[{'command': 'export.quick', 'input': {}}]), 'export window')
refused('only the record button starts the microphone', lambda: e.run('audio.voiceover.start'), 'record button')
video = e.ask('youtube')[0]
refused('where a clip is from cannot be forgotten', lambda: e.run('metadata.set', item=video['item'], fields={'YouTube Video': ''}), 'keeps this detail')
part = e.run('clip.makeSubclip', item=video['item'], name='Part of it')
e.run('file.newSequence', name='Second', width=640, height=360, fps=30, video=1, audio=1)
found = [i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Part of it']
e.run('timeline.place', item=found[0]['item'], track='V1', time=0)
refused('nor does a subclip', lambda: e.ask('export', path=os.path.join(root, 'b.mp4'), format='h264'), 'A talk')
for _ in range(20):
    if len(e.ask('youtube')) and e.run('sequence.inspect')['name'] == 'Edit': break
    e.run('edit.undo')
e.run('sequence.open', item=[i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Edit'][0]['item'])
first = [i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Edit'][0]['item']
e.run('file.newSequence', name='Clean', width=640, height=360, fps=30, video=1, audio=1)
clean = [i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Clean'][0]['item']
for name, what in (('sequence', first), ('item', video['item']), ('item', found[0]['item'])):
    refused('nor does naming it from a clean sequence (%s)' % name, lambda: e.run('file.exportFrame', path=os.path.join(root, 'b.png'), **{name: what}), 'A talk')
refused('nor does exporting another sequence', lambda: e.ask('export', path=os.path.join(root, 'b.mp4'), format='h264', sequences=[first]), 'A talk')
refused('nor does a name the command does not read', lambda: (e.run('sequence.open', item=first), e.run('file.exportFrame', path=os.path.join(root, 'b.png'), target='program', item=clean)), 'A talk')
refused('nor does the wrong name for a sequence', lambda: e.run('file.exportFrame', path=os.path.join(root, 'b.png'), sequences=[clean]), 'A talk')
ok('nothing was written', not [f for f in os.listdir(root) if f.startswith('b.')], os.listdir(root))
e.run('sequence.open', item=first)
photo = os.path.join(root, 'photo.png'); sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x64', '-frames:v', '1', photo)
kept_photo = open(photo, 'rb').read(); e.run('file.import', paths=[photo])
refused('a frame is never written over an original', lambda: e.run('file.exportFrame', path=photo), 'still need' if e.ask('youtube')[0]['linked'] is False else 'originals')
ok('the original is untouched', open(photo, 'rb').read() == kept_photo)
talk = e.ask('youtube')[0]
before = e.run('sequence.inspect')
e.ask('youtube.original', item=talk['item'], path=clip, shift=-25)
after = e.run('sequence.inspect')
ins = [[i['sourceIn'] / T for t in s[k] for i in t['items'] if i['item'] == talk['item']] for s in (before, after) for k in ('video', 'audio')]
ok('its own file keeps every clip on its moment', ins == [[30], [30], [5], [5]] and e.ask('youtube')[0]['linked'], ins)
e.run('edit.undo')
ok('linking is one undo step', not e.ask('youtube')[0]['linked'])
shots = os.path.join(root, 'shots'); os.makedirs(shots)
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=30:d=0.2', os.path.join(shots, 'shot%03d.png'))
e.run('file.import', paths=[os.path.join(shots, 'shot001.png')], imageSequence=False)
e.run('file.importImageSequence', path=os.path.join(shots, 'shot001.png'))
refused('no picture of a sequence is overwritten', lambda: e.ask('export', path=os.path.join(shots, 'shot003.png'), format='png'), 'originals' if e.ask('youtube')[0]['linked'] else 'A talk')
for way in (os.path.join(root, 'shots', '..', 'shots', 'shot003.png'), os.path.join(root, 'link', 'shot003.png')):
    if 'link' in way: os.symlink(shots, os.path.join(root, 'link'))
    refused('also when it is written as another path', lambda: (e.run('sequence.open', item=clean), e.run('file.exportFrame', path=way)), 'originals')
e.run('sequence.open', item=clean); home = os.path.expanduser('~'); up = '~/' + os.path.relpath(os.path.join(shots, 'shot003.png'), home)
refused('nor when it begins at the home folder', lambda: e.run('file.exportFrame', path=up), 'originals')
refused('nor in a group', lambda: e.ask('group', steps=[{'command': 'lut.export', 'input': {'path': up}}]), 'originals')
first_shot = os.path.join(shots, 'shot001.png'); os.rename(first_shot, first_shot + '.away')
refused('nor when the first picture is gone', lambda: e.run('file.exportFrame', path=up), 'originals')
os.rename(first_shot + '.away', first_shot)
refused('nor from where the program runs', lambda: e.run('file.exportFrame', path=os.path.relpath(os.path.join(shots, 'shot003.png'))), 'originals')
e.run('sequence.open', item=first)
folder = os.path.join(root, 'pack', 'Edit'); os.makedirs(os.path.dirname(folder))
packed = e.ask('pack', folder=folder)
ok('a project file holds each file once', packed == {'missing': [], 'files': 4} and sorted(os.listdir(folder)) == ['Edit.fcproj', 'clip.mp4', 'copies.json', 'photo.png', 'shot001', 'shot001.png'], [packed, os.listdir(folder)])
ok('with every picture of a sequence', sorted(os.listdir(os.path.join(folder, 'shot001'))) == sorted(os.listdir(shots)))
os.rename(os.path.join(root, 'pack'), os.path.join(root, 'moved'))
state = e.ask('state'); ok('packing does not touch the open edit', state['path'] is None and e.run('media.status')[0]['path'] == clip, state)
e.run('file.open', path=os.path.join(root, 'moved', 'Edit', 'Edit.fcproj'), force=True)
found = [m for m in e.run('media.status') if m['status'] == 'online']
ok('it opens with its files after it was moved', len(found) == 4 and all('/moved/Edit/' in m['path'] for m in found), found)
twin = os.path.join(root, 'other', 'clip.mp4'); os.makedirs(os.path.dirname(twin))
sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', twin)
e.run('file.import', paths=[twin]); again = os.path.join(root, 'moved', '.new'); e.ask('pack', folder=again)
same = open(os.path.join(again, 'clip.mp4'), 'rb').read() == open(clip, 'rb').read()
ok('saving again keeps the names the open edit uses', same and sorted(os.listdir(again)) == ['Edit.fcproj', 'clip 2.mp4', 'clip.mp4', 'copies.json', 'photo.png', 'shot001', 'shot001.png'], os.listdir(again))
# What the app does with a finished save: the new folder takes the place of the old one.
def put(new):
    place = os.path.join(root, 'moved', 'Edit'); old = place + '.old'; os.rename(place, old)
    for n in os.listdir(old):
        if not os.path.exists(os.path.join(new, n)): os.rename(os.path.join(old, n), os.path.join(new, n))
    os.rename(new, place); shutil.rmtree(old)
os.chmod(twin, 0o444); more = os.path.join(root, 'other', 'shots'); os.makedirs(more)
for n in os.listdir(shots): shutil.copy(os.path.join(shots, n), os.path.join(more, n))
e.run('file.importImageSequence', path=os.path.join(more, 'shot001.png')); shutil.rmtree(again); sizes = []
for _ in range(3): e.ask('pack', folder=again); put(again); sizes.append(sorted(os.listdir(os.path.join(root, 'moved', 'Edit'))))
ok('saving again and again adds no copies', sizes[0] == sizes[2] and 'clip 2.mp4' in sizes[2] and 'shot001 2' in sizes[2], sizes)
sh('ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=green:s=64x64:d=2', os.path.join(root, 'other', 'new.mp4')); os.replace(os.path.join(root, 'other', 'new.mp4'), twin)
e.ask('pack', folder=again); put(again)
ok('a file that changed gets a copy of its own', 'clip 3.mp4' in os.listdir(os.path.join(root, 'moved', 'Edit')), os.listdir(os.path.join(root, 'moved', 'Edit')))
tone = os.path.join(root, 'tone.wav'); sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=10', tone); before = open(tone, 'rb').read()
e.run('file.import', paths=[tone]); e.ask('pack', folder=again); put(again)
e.run('project.delete', items=[m['item'] for m in e.run('media.status') if m['path'] == tone])
spoken = os.path.join(root, 'other', 'tone.wav'); data = bytearray(before); data[200000:240000] = bytes(40000); open(spoken, 'wb').write(data); shutil.copystat(tone, spoken)
e.run('file.import', paths=[spoken]); e.ask('pack', folder=again); put(again); inside = os.path.join(root, 'moved', 'Edit')
ok('a recording that differs in the middle never takes the place of another', open(os.path.join(inside, 'tone.wav'), 'rb').read() == before and open(os.path.join(inside, 'tone 2.wav'), 'rb').read() == bytes(data))
one, two = os.path.join(root, 'Caf\u00e9.wav'), os.path.join(root, 'other', 'Cafe\u0301.wav'); open(one, 'wb').write(before)
e.run('file.import', paths=[one]); e.ask('pack', folder=again); put(again)
e.run('project.delete', items=[m['item'] for m in e.run('media.status') if m['path'] == one])
open(two, 'wb').write(data); e.run('file.import', paths=[two]); e.ask('pack', folder=again); put(again)
ok('nor one whose accent is written in another way', open(os.path.join(inside, 'Caf\u00e9.wav'), 'rb').read() == before and open(os.path.join(inside, 'Cafe\u0301 2.wav'), 'rb').read() == bytes(data), os.listdir(inside))
ok('nor does the project file tell where files came from', root not in open(os.path.join(inside, 'copies.json')).read())
gone = [m['item'] for m in e.run('media.status') if m['path'].endswith('/Edit/photo.png')]
e.run('project.delete', items=gone); other = os.path.join(root, 'other', 'photo.png'); data = bytearray(open(photo, 'rb').read()); data[-1] ^= 1; open(other, 'wb').write(data); shutil.copystat(photo, other); e.run('file.import', paths=[other])
third = os.path.join(root, 'moved', '.third'); e.ask('pack', folder=third)
ok('a file that undo still needs keeps its name', 'photo 2.png' in os.listdir(third) and 'photo.png' not in os.listdir(third), os.listdir(third))
now = e.ask('state'); here = os.path.join(root, 'here.fcproj')
e.ask('unpack', inside=os.path.join(root, 'moved', 'Edit', 'Edit.fcproj'), path=here)
ok('unpacking leaves the edit on screen alone', e.ask('state')['path'] == now['path'] and e.ask('state')['undo'] == now['undo'] and os.path.isfile(here))
refused('a broken file is refused', lambda: e.ask('unpack', inside=photo, path=here + '2'), '')
last = e.ask('state')['undo']
refused('undo is not part of a group', lambda: e.ask('group', steps=[{'command': 'edit.undo'}, {'command': 'timeline.place', 'input': {'item': 99999}}]), 'by itself')
ok('and a refused group leaves the history alone', e.ask('state')['undo'] == last)
ok('and still knows its YouTube videos', [v['video'] for v in e.ask('youtube')] == ['abcdefghij1'])
e.close()

e, item = fresh('extras')
ok('a file outside the project shows its picture', e.ask('picture', path=clip, seconds=3, width=160)['url'].startswith('data:image/jpeg'))
refused('and one that is not there does not', lambda: e.ask('picture', path=clip + 'x', seconds=0), '')
looks = e.ask('looks', width=96, columns=3)
ok('every look is on one picture', len(looks['presets']) > 10 and looks['width'] == 3 * 100 + 4 and looks['url'].startswith('data:image/png'), looks)
e.run('colors.addCustom', color='#ff8800', name='Brand')
ok('the colours of the project are listed', e.ask('palette') == [{'color': '#FF8800', 'name': 'Brand'}], e.ask('palette'))
ok('a voice is heard without adding anything', base64.b64decode(e.ask('hear', sample=True)['wav'])[:4] == b'RIFF' and len(e.run('project.inspect')['root']['children']) == 2, e.run('project.inspect')['root'])
e.run('transcript.set', item=item, transcript={'language': 'en', 'speakers': [{'name': 'Me'}], 'words': [{'text': 'won', 'start': T, 'end': 2 * T, 'speaker': 0}]})
ok('the transcript of a file is given whole', e.ask('transcript', item=item)['words'][0]['text'] == 'won')
refused('and not where there is none', lambda: e.ask('transcript', item=99999), 'no transcript')
kept = os.path.join(root, 'versions', 'a.fcproj'); os.makedirs(os.path.dirname(kept)); e.run('file.saveAs', path=kept)
ok('nothing unsaved makes no version', e.run('file.autoSaveNow')['path'] is None)
e.run('timeline.place', item=item, track='V1', time=0, duration=T); e.run('markers.add', time=T); made = e.run('file.autoSaveNow')['path']; e.run('file.save'); listed = e.run('file.listAutoSaves', name='a')
ok('unsaved work makes a version, named as the app reads it', re.search(r'/a-[-_0-9]+-\d{10}\.fcproj$', made or '') and listed['files'] == [made], (made, listed))
e.run('markers.add', time=2 * T); older = listed['files'][0]; name = 'a-2030-01-01_00-00-00-1893456000.fcproj'
open(os.path.join(root, 'versions', 'restoring.fcproj'), 'w').write('mine')
e.ask('restore', version=older, name=name)
ok('going back takes no name that is in use', open(os.path.join(root, 'versions', 'restoring.fcproj')).read() == 'mine')
def marks(): return len(e.run('sequence.inspect')['markers'])
ok('going back to a version brings its edit and keeps the name', marks() == 1 and e.ask('state')['path'] == kept and not e.ask('state')['dirty'], e.ask('state'))
ok('its files are still found', [m['status'] for m in e.run('media.status')] == ['online'], e.run('media.status'))
e.ask('restore', version=os.path.join(listed['dir'], name), name=name)
ok('what was there before can be brought back, and no version is written over', marks() == 2 and len(e.run('file.listAutoSaves', name='a')['files']) == 3, e.run('file.listAutoSaves', name='a'))
os.chmod(os.path.dirname(kept), 0o500); os.chmod(listed['dir'], 0o700)
refused('a version that cannot be put back changes nothing', lambda: e.ask('restore', version=older, name=name), '')
os.chmod(os.path.dirname(kept), 0o700)
ok('and the edit is still open under its own name', marks() == 2 and e.ask('state')['path'] == kept, e.ask('state'))
e.run('markers.add', time=3 * T); e.run('file.save'); ok('so work goes on in its own file', marks() == 3)
refused('a broken version changes nothing either', lambda: e.ask('restore', version=photo, name=name), '')
ok('nor does it close the edit', marks() == 3 and e.ask('state')['path'] == kept)
e.close()

e, item = fresh('rules')
e.run('timeline.place', item=item, track='V1', time=0, duration=2 * T); e.run('file.saveAs', path=os.path.join(root, 'rules.fcproj'))
first = e.run('sequence.inspect')['id']
e.run('file.newSequence', name='With YouTube', width=640, height=360, fps=30, video=2, audio=2)
e.ask('youtube.add', **{'video': 'abcdefghij1', 'title': 'Talk', 'duration': 60, 'from': 0, 'to': 5}); second = e.run('sequence.inspect')['id']
for command in ('sequence.renderInToOut', 'sequence.renderAudio', 'sequence.renderSelection', 'sequence.renderEffectsInToOut'):
    refused(command + ' waits for the original', lambda: e.run(command), 'your own file')
part = e.run('clip.makeSubclip', item=e.ask('youtube')[0]['item'], name='Part'); part = part.get('item') or [i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Part'][0]['item']
refused('a part of a video does not become a file of its own', lambda: e.run('clip.editSubclip', item=part, convertToMaster=True), 'your own file')
local = e.run('clip.makeSubclip', item=item, name='Local part'); local = local.get('item') or [i for i in e.run('project.inspect')['root']['children'] if i['name'] == 'Local part'][0]['item']
e.run('project.select', items=[part])
refused('also when it is only selected', lambda: e.run('clip.editSubclip', convertToMaster=True), 'your own file')
e.run('project.select', items=[local]); e.run('clip.editSubclip', convertToMaster=True); e.run('edit.undo'); ok('a part of a file of the user does', True)
refused('nor is a video found by half a number', lambda: e.ask('run', command='clip.editSubclip', input={'item': part + 0.5, 'convertToMaster': True}), 'your own file')
e.run('project.select', items=[part]); e.ask('group', steps=[{'command': 'project.select', 'input': {'items': [local]}}, {'command': 'clip.editSubclip', 'input': {'convertToMaster': True}}]); e.run('edit.undo'); ok('and a group is judged step by step', True)
e.run('file.newOfflineFile', name='x', fileName='a/YouTube abcdefghij1.mov', seconds=60, fps=30, width=1920, height=1080)
refused('a video is never merged with another file', lambda: e.run('edit.consolidateDuplicates'), 'shares its file'); e.run('edit.undo')
e.ask('youtube.add', **{'video': 'abcdefghij2', 'title': 'Other talk', 'duration': 60, 'from': 0, 'to': 5}); e.run('edit.consolidateDuplicates')
ok('two videos of the same length stay two', sorted(v['video'] for v in e.ask('youtube')) == ['abcdefghij1', 'abcdefghij2'], e.ask('youtube')); e.run('edit.undo')
clips = [i['clip'] for t in e.run('sequence.inspect')['video'] + e.run('sequence.inspect')['audio'] for i in t['items']]
e.run('timeline.select', clips=clips); e.run('clip.enable'); assert not [i for t in e.run('sequence.inspect')['video'] for i in t['items'] if i['enabled']]
talk = [v['item'] for v in e.ask('youtube')][0]
for command, input in (('metadata.set', {'item': talk, 'field': ' youtube video', 'value': ''}), ('metadata.set', {'item': talk, 'fields': {'YouTube Video': ''}}), ('metadata.set', {'item': talk, 'field': 'metadata:YouTube Video', 'value': 'aaaaaaaaaaa'}), ('clip.editMetadata', {'items': [talk], 'fields': {'Metadata: youtube shift': '5'}})):
    refused('nobody takes the mark of the video off with ' + command, lambda: e.ask('group', steps=[{'command': command, 'input': input}]), 'keeps this detail')
refused('switching the clip off changes nothing about that', lambda: e.ask('export', path=os.path.join(root, 'off.mp4'), format='h264'), 'your own file'); e.run('clip.enable')
e.run('sequence.open', item=first)
refused('nor does another name or an earlier step get round that', lambda: e.ask('group', steps=[{'command': 'sequence.open', 'input': {'item': second}}, {'command': 'sequence.renderInToOut'}]), 'your own file')
e.run('sequence.open', item=second)
refused('a preview is of the open sequence', lambda: e.run('sequence.renderInToOut', sequence=first), 'your own file')
refused('nor of the source monitor', lambda: e.run('sequence.renderInToOut', target='source'), 'your own file')
e.run('sequence.open', item=first)
refused('an import never puts the open edit away', lambda: e.ask('group', steps=[{'command': 'file.import', 'input': {'paths': [clip], 'replace': True, 'force': True}}]), 'own list')
ok('so it is still there', e.ask('state')['path'] == os.path.join(root, 'rules.fcproj'))
out = os.path.join(root, 'collected'); os.makedirs(out)
refused('collecting looks at every sequence, not only the open one', lambda: e.run('file.projectManager', destination=out, mode='collect'), 'your own file')
job = e.run('file.projectManager', destination=out, mode='collect', sequences=[first])['job']
while not (found := [j for j in e.run('jobs.list') if j['id'] == job])[0]['finished']: time.sleep(.1)
ok('one without is collected', sorted(os.listdir(out)) == ['clip.mp4', 'rules.fcproj'], os.listdir(out))
os.makedirs(os.path.join(root, 'Cut Media')); open(os.path.join(root, 'Cut Media', 'clip.wav'), 'w').write('mine')
refused('an AAF does not write into a folder with files', lambda: e.run('file.exportAaf', path=os.path.join(root, 'Cut.aaf'), audio='separate'), 'another name')
ok('so they are still there', open(os.path.join(root, 'Cut Media', 'clip.wav')).read() == 'mine')
os.makedirs(os.path.join(root, 'Cut Audio Files')); open(os.path.join(root, 'Cut Audio Files', 'clip.wav'), 'w').write('mine')
shutil.rmtree(os.path.join(root, 'Cut Media'))
refused('nor does an OMF, whose folder has another name', lambda: e.run('file.exportOmf', path=os.path.join(root, 'Cut.omf'), audio='separate'), 'another name')
again = os.path.join(root, 'again.mp4'); ok('nothing is there yet', e.ask('mark', path=again) is None)
open(again, 'w').write('another export')
done = exported(e, again, format='h264', agreed=None)
ok('an export spares a file nobody agreed to replace', done['path'] != again and open(again).read() == 'another export', done)
seen = e.ask('mark', path=again); os.rename(again, again + '.old'); open(again, 'w').write('a third one')
done = exported(e, again, format='h264', agreed=seen)
ok('also when it is not the one the user saw', done['path'] != again and open(again).read() == 'a third one', done)
done = exported(e, again, format='h264', agreed=e.ask('mark', path=again))
ok('the one the user saw is replaced', done['path'] == again and os.path.getsize(again) > 1000, done)
e.run('sequence.open', item=second)
given = os.path.join(root, 'given.mp4'); sh('ffmpeg', '-v', 'error', '-stream_loop', '3', '-i', clip, '-c', 'copy', given); e.ask('youtube.original', item=talk, path=given, shift=0)
clips = [i['clip'] for t in e.run('sequence.inspect')['video'] + e.run('sequence.inspect')['audio'] for i in t['items']]
e.run('timeline.select', clips=clips); e.run('clip.enable') if [i for t in e.run('sequence.inspect')['video'] for i in t['items'] if i['enabled']] else None
os.rename(given, given + '.away')
refused('a video whose file went away stops an export, switched off or not', lambda: e.ask('export', path=os.path.join(root, 'off.mp4'), format='h264'), 'your own file')
e.run('sequence.open', item=first)
moved = os.path.join(root, 'moved-away.mp4'); own = os.path.join(root, 'own.mp4'); shutil.copy(clip, own); e.run('timeline.place', item=e.run('file.import', paths=[own])['items'][0], track='V1', time=3 * T, duration=T); os.rename(own, moved)
refused('a file that went away after opening stops an export', lambda: e.ask('export', path=os.path.join(root, 'gap.mp4'), format='h264'), 'own.mp4')
os.mkdir(own)
refused('and so does a folder in its place', lambda: e.run('file.exportFrame', path=os.path.join(root, 'gap.png'), time=int(3.5 * T)), 'own.mp4')
pictures = os.path.join(root, 'pictures'); os.makedirs(pictures); sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=64x64:r=5:d=1', os.path.join(pictures, 'p_%04d.png'))
e.run('file.newSequence', name='Pictures', width=64, height=64, fps=5, video=1, audio=1); third = e.run('sequence.inspect')['id']
many = e.run('file.importImageSequence', path=os.path.join(pictures, 'p_0001.png')); many = many.get('item') or many['items'][0]
e.run('timeline.place', item=many, track='V1', time=0)
script = e.run('script.create', name='Script')['item']; e.run('script.insertLine', item=script, text='Line'); lines = e.run('script.inspect', item=script)['document']['lines']
e.run('script.addTake', item=script, source=many, startLine=lines[0]['id'], endLine=lines[0]['id']); e.run('sequence.open', item=first)
other = os.path.join(root, 'elsewhere'); os.makedirs(other)
refused('nor when only a script uses it', lambda: e.run('file.projectManager', destination=other, mode='collect', sequences=[first]), 'many pictures')
refused('collecting never writes over files', lambda: e.run('file.projectManager', destination=out, mode='collect', sequences=[first], overwrite=True), 'Choose a folder')
for mode in ('collect', 'consolidate'):
    refused('a sequence of pictures is not cut down to its first by ' + mode, lambda: e.run('file.projectManager', destination=out, mode=mode, sequences=[third]), 'many pictures')
e.run('script.deleteTake', item=script, take=e.run('script.inspect', item=script)['document']['slates'][0]['takes'][0]['id'])
refused('unused files are looked at when they are taken along', lambda: e.run('file.projectManager', destination=other, mode='collect', sequences=[first], excludeUnused=False), '')
e.run('sequence.open', item=first); e.run('file.save'); e.run('markers.add', time=T, name='Lost'); time.sleep(6.5); e.p.send_signal(signal.SIGKILL); e.p.wait()
e = Engine(program, os.path.join(root, 'rules')); mine = os.path.join(root, 'rules.fcproj')
e.run('file.open', path=mine, force=True); lost = [l for l in e.run('file.recoveryList') if l['projectPath'] == mine]
ok('work from before a crash is offered with its project', len(lost) == 1, lost)
shutil.rmtree(os.path.join(root, 'Auto-Save'), ignore_errors=True)
kept = e.ask('recover', id=lost[0]['id'], name='rules-2030-01-01_00-00-00-1893456000.fcproj')['result']['kept']
e.run('sequence.open', item=first)
ok('it comes back and is saved under its own name', [m['name'] for m in e.run('sequence.inspect')['markers']] == ['Lost'] and e.ask('state')['path'] == mine and not e.ask('state')['dirty'], e.ask('state'))
e.ask('restore', version=kept, name='rules-2030-01-01_00-00-00-1893456000.fcproj'); e.run('sequence.open', item=first)
ok('the saved edit from before it was kept, with its files', e.run('sequence.inspect')['markers'] == [] and 'online' in [m['status'] for m in e.run('media.status')], e.run('media.status'))
e.close()

e, item = fresh('kept')
two = os.path.join(root, 'two.mp4'); sh('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=3', '-f', 'lavfi', '-i', 'color=blue:s=64x64:d=3', '-filter_complex', '[0][1]concat', '-pix_fmt', 'yuv420p', two)
whole = e.run('file.import', paths=[two])['items'][0]; part = e.run('clip.makeSubclip', item=whole, name='Blue', start=4 * T, end=5 * T)['item']
def look(item, **more): return e.ask('picture', item=item, seconds=0.5, width=64, **more)['url']
ok('a subclip shows its own part', look(part, within=True) == e.ask('picture', item=whole, seconds=4.5, width=64)['url'] != look(whole, within=True), look(part) == look(whole))
e.run('timeline.place', item=item, track='V1', time=0)
def kept(): return e.ask('system')['pictures']['count']
def shown(at):
    picture = e.frame(at); time.sleep(0.1); return picture[5]
first = shown(1); count = kept(); shown(2)
ok('pictures that were drawn are kept', count >= 1 and kept() == count + 1, (count, kept()))
ok('and are the same when they come back', shown(1) == first and kept() == count + 1, kept())
time.sleep(6)  # The graphics chip takes a few seconds to wake up, and it must do this as well.
empty = e.frame(500)[5]
ok('where nothing is, the picture is see-through', empty[3] == 0 and shown(1)[3] == 255, (empty[:4], [c for c in e.ask('system')['checks'] if c['name'] == 'Graphics chip']))
e.run('markers.add', time=T); ok('a change of the edit forgets them', kept() == 0, kept())
ok('the report says what can be read and written', all(e.ask('system')[k] for k in ('checks', 'decoders', 'containers', 'exportFormats')))
e.close()

e, item = fresh('many')
steps = [{'command': 'timeline.place', 'input': {'item': item, 'track': 'V1', 'time': n * T // 10, 'sourceIn': (n * 37 % 190) * T // 10, 'duration': T // 10}} for n in range(300)]
began = time.time(); e.ask('group', label='Many cuts', steps=steps)
ok('300 cuts are one undo step', e.ask('state')['undo'] == 'Many cuts', e.ask('state')); print('     made in %.1f s' % (time.time() - began))
began = time.time(); done = exported(e, os.path.join(root, 'many.mp4'), format='h264')
ok('an edit with 300 cuts exports', 'path' in done and abs(float(probe(done['path'])[0]['duration']) - 30) < 0.05, done); print('     30 s in %.1f s' % (time.time() - began))
id = e.ask('export', path=os.path.join(root, 'stop.mp4'), format='h264')['id']
time.sleep(0.4); e.run('export.queue.cancel', id=id)
while True:
    v = e.events.get(timeout=30)
    if v.get('event') == 'exported' and v['export'] == id: break
ok('a cancelled export leaves no file', 'path' not in v and not os.path.exists(os.path.join(root, 'stop.mp4')) and not [f for f in os.listdir(root) if f.startswith('.cutline-export')], v)

saved = os.path.join(root, 'kept.fcproj')
e.run('file.saveAs', path=saved); e.run('markers.add', time=T, name='After saving'); time.sleep(1.8)
e.p.send_signal(signal.SIGKILL); e.p.wait()
e = Engine(program, os.path.join(root, 'many')); found = e.run('file.recoveryList')
ok('unsaved work is found again after a crash', bool(found if isinstance(found, list) else found.get('sessions') or found.get('candidates')), found)
e.run('file.open', path=saved, force=True)
ok('the saved edit is whole', len(e.run('sequence.inspect')['video'][0]['items']) == 300)
ok('the engine ends when Cutline does', e.close() == 0)
shutil.rmtree(root)
print(passed, 'checks passed')
