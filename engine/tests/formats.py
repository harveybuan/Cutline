"""Every format the engine offers: python3 engine/tests/formats.py <engine>
Exports a short edit in each and reads the file with FFmpeg, then sends an edit out and in again
through each interchange and caption format. Needs ffmpeg and ffprobe."""
import glob, json, os, shutil, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from client import Engine

T = 254016000000
root = tempfile.mkdtemp(prefix='cutline-formats-'); failed = []
def ok(what, good, detail=''):
    print('ok  ' if good else 'FAIL', what, '' if good else str(detail)[:300], flush=True)
    if not good: failed.append(what)
def probe(path):
    done = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', path], capture_output=True, text=True)
    try: return json.loads(done.stdout)
    except ValueError: return {}
clip = os.path.join(root, 'clip.mp4')
subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip], check=True)
e = Engine(sys.argv[1], os.path.join(root, 'data')); e.run('file.newProject', force=True)
item = e.run('file.import', paths=[clip])['items'][0]
e.run('file.newSequence', name='Formats', width=640, height=360, fps=30, video=2, audio=2)
e.run('timeline.place', item=item, track='V1', time=0, sourceIn=0, duration=T); e.run('timeline.place', item=item, track='V1', time=T, sourceIn=2 * T, duration=T)

# What each file has to hold. The extension is the one the engine gives it.
VIDEO = {'h264': ('mp4', 'h264'), 'hevc': ('mp4', 'hevc'), 'prores': ('mov', 'prores'), 'dnxhr': ('mov', 'dnxhd'), 'apv': ('mov', 'apv'), 'mjpeg': ('mov', 'mjpeg'), 'uncompressed': ('mov', None), 'gif': ('gif', 'gif'), 'mxf-op1a': ('mxf', None)}
STILLS = {'png': 'png', 'tiff': 'tif', 'bmp': 'bmp', 'jpg': 'jpg', 'tga': 'tga', 'dpx': 'dpx', 'exr': 'exr'}
SOUND = {'wav': ('wav', 'pcm'), 'aiff': ('aif', 'pcm'), 'aac': ('m4a', 'aac'), 'mp3': ('mp3', 'mp3'), 'flac': ('flac', 'flac')}
def export(format, extension):
    folder = os.path.join(root, 'out-' + format); os.makedirs(folder); path = os.path.join(folder, 'edit.' + extension)
    try: id = e.ask('export', path=path, format=format)['id']
    except RuntimeError as error: return folder, str(error)
    until = time.time() + 90
    while time.time() < until:
        event = e.events.get(timeout=90)
        if event.get('event') == 'exported' and event.get('export') == id: return folder, event.get('error')
    return folder, 'no answer'
def opens(path, sound=False):
    """Cutline reads what it wrote: its length, and a picture or a sound graph."""
    try:
        made = e.run('file.import', paths=[path])['items'][0]
        if sound:
            try: e.ask('picture', item=made, seconds=0.5, width=64)
            except RuntimeError: pass  # It has none, and asking must not harm it.
            e.ask('graph', item=made)
        else: e.ask('picture', item=made, seconds=0.5, width=64)
        return next(i['duration'] / T for i in walk(e.run('project.inspect')['root']['children']) if i['item'] == made)
    except Exception as error: return repr(error)
def walk(list): return [x for i in list for x in ([i] if 'item' in i else []) + walk(i.get('children') or [])]
def files(folder): return sorted(f for f in glob.glob(folder + '/**', recursive=True) if os.path.isfile(f))
for format, (extension, codec) in {**VIDEO, **SOUND}.items():
    folder, error = export(format, extension); made = files(folder); seen = probe(made[0]) if made else {}
    kind = 'audio' if format in SOUND else 'video'; streams = [s for s in seen.get('streams', []) if s['codec_type'] == kind]
    # FFmpeg before 7.1 cannot name APV, so the length has to do.
    good = bool(streams) and abs(float(seen['format'].get('duration', 0)) - 2) < .2 and (codec is None or codec in streams[0].get('codec_name', 'unknown') or codec == 'apv' and 'codec_name' not in streams[0])
    ok(f'{format} exports', not error and good, (error, made, seen))
    length = opens(made[0], format in SOUND) if made else 'nothing'; ok(f'{format} opens in Cutline again', isinstance(length, float) and abs(length - 2) < .2, length)
for format, extension in STILLS.items():
    folder, error = export(format, extension); made = files(folder); seen = probe(made[-1]) if made else {}
    ok(f'{format} exports as pictures', not error and len(made) == 60 and seen.get('streams', [{}])[0].get('width') == 640, (error, len(made), seen))
    length = opens(made[0]) if made else 'nothing'; ok(f'{format} opens in Cutline again', isinstance(length, float), length)
folder, error = export('mxf-opatom', 'mxf'); made = files(folder)
ok('mxf-opatom exports a file for each stream', not error and len(made) >= 2 and all(probe(f).get('streams') for f in made), (error, made))
seen = {f: probe(f)['streams'][0]['codec_type'] == 'audio' for f in made}; lengths = [opens(f, sound) for f, sound in seen.items()]
ok('mxf-opatom opens in Cutline again', all(isinstance(n, float) for n in lengths), lengths)
if 'AV1' not in [f['format'] for f in e.ask('system')['exportFormats'] if f['available']]:
    _, error = export('av1', 'mp4'); ok('AV1, which cannot be written on a Mac, says so', bool(error), error)

def cuts(sequence): return [[(round(c['start'] / T, 2), round(c['duration'] / T, 2), round(c['sourceIn'] / T, 2)) for c in t['items']] for t in sequence['video'] if t['items']]
def items(): return {i['item']: i['type'] for i in walk(e.run('project.inspect')['root']['children'])}
home = e.run('project.inspect')['activeSequence']; wanted = cuts(e.run('sequence.inspect'))
for format, extension in {'xml': 'xml', 'fcpxml': 'fcpxml', 'otio': 'otio', 'edl': 'edl', 'aaf': 'aaf'}.items():
    e.run('sequence.open', item=home); path = os.path.join(root, 'cut.' + extension); before = items()
    try:
        e.run('file.exportInterchange', format=format, path=path); e.run('file.import', paths=[path])
        new = [i for i, kind in items().items() if i not in before and kind == 'Sequence']
        e.run('sequence.open', item=new[-1]); ok(f'{format} goes out and comes back with the same cuts', cuts(e.run('sequence.inspect')) == wanted, (cuts(e.run('sequence.inspect')), wanted))
    except Exception as error: ok(f'{format} goes out and comes back with the same cuts', False, repr(error))
e.run('sequence.open', item=home)
for format, command, extension in (('omf', 'file.exportOmf', 'omf'), ('ale', 'file.exportAle', 'ale')):
    path = os.path.join(root, 'cut.' + extension)
    try: e.run(command, path=path); ok(f'{format} is written', os.path.getsize(path) > 200, os.path.getsize(path))
    except Exception as error: ok(f'{format} is written', False, repr(error))
e.run('captions.newTrack', format='Subtitle')
for n, text in enumerate(('First line', 'Second line')): e.run('captions.add', text=text, seconds=n * .9 + .1, durationSeconds=.8)
def texts(): return [[c['text'] for c in t.get('captions', t.get('items', []))] for t in e.run('captions.list')['tracks']]
for format in ('srt', 'vtt', 'scc', 'mcc', 'stl', 'ttml', 'dfxp'):
    path = os.path.join(root, 'words.' + format)
    try:
        e.run('captions.export', path=path, format=format, track='C1'); before = len(texts()); e.run('captions.import', path=path); now = texts()
        ok(f'{format} captions go out and come back', len(now) == before + 1 and [t.strip().lower() for t in now[-1]] == ['first line', 'second line'], now[-1:]); e.run('edit.undo')
    except Exception as error: ok(f'{format} captions go out and come back', False, repr(error))
e.close(); shutil.rmtree(root)
print('all formats work' if not failed else f'{len(failed)} failed: {failed}'); sys.exit(bool(failed))
