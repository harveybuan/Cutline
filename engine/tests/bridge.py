"""Serves the built page to an ordinary browser and stands in for the desktop host, with the real
engine behind it. For checking the full editor only: python3 engine/tests/bridge.py <engine> <data
folder> [port]. It listens on this Mac alone."""
import json, mimetypes, os, struct, sys, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, os.path.dirname(__file__))
from client import Engine

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'frontend', 'out')
DATA = sys.argv[2]
PORT = int(sys.argv[3]) if len(sys.argv) > 3 else 8093
os.makedirs(DATA, exist_ok=True)
engine = Engine(sys.argv[1], os.path.join(DATA, 'Engine'))
lock, wake = threading.Lock(), threading.Condition()
state = {'frame': (0, b''), 'events': [], 'picked': [], 'saved': None, 'projects': {}}

def pump_frames():
    while True:
        _, w, h, t, rev, rgba = engine.frames.get()
        with wake:
            n = state['frame'][0] + 1
            state['frame'] = (n, struct.pack('<QIIdQ', n, w, h, t, rev) + rgba)
            wake.notify_all()
def pump_events():
    while True:
        event = engine.events.get()
        with wake:
            state['events'].append(event)
            wake.notify_all()
for f in (pump_frames, pump_events): threading.Thread(target=f, daemon=True).start()

SHIM = """<script>(()=>{let n=0;const cb={},on={};
globalThis.isTauri=true;
const post=(c,a)=>fetch('/ipc',{method:'POST',body:JSON.stringify({cmd:c,args:a})});
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(e,i){delete on[i]}};
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
transformCallback(f){const i=++n;cb[i]=f;return i},unregisterCallback(i){delete cb[i]},
convertFileSrc(p){return '/file?path='+encodeURIComponent(p)},
async invoke(c,a){if(c==='plugin:event|listen'){const i=++n;on[i]=[a.event,a.handler];return i}
if(c.startsWith('plugin:'))return null;const r=await post(c,a);if(!r.ok)throw await r.text();
return r.headers.get('content-type')==='application/octet-stream'?r.arrayBuffer():r.json()}};
(async()=>{let after=0;for(;;){try{const r=await(await fetch('/events?after='+after)).json();
for(const e of r){after++;for(const i in on)if(on[i][0]==='engine')cb[on[i][1]]?.({event:'engine',id:+i,payload:e})}}catch{await new Promise(r=>setTimeout(r,500))}}})()})()</script>"""

def host(cmd, a):
    if cmd == 'engine': return engine.ask(a['method'], **(a.get('params') or {}))
    if cmd == 'engine_edit':
        path = os.path.join(DATA, 'Engine', 'Edits', a['id'] + '.fcproj'); os.makedirs(os.path.dirname(path), exist_ok=True)
        return {'Path': path, 'Exists': os.path.isfile(path)}
    if cmd == 'engine_pick': return state['picked']
    if cmd == 'engine_save_as': return state['saved']
    if cmd == 'engine_folder': return state.get('folder')
    if cmd == 'engine_reveal': return None
    if cmd == 'engine_media': return '/file?path=' + urllib.parse.quote(a['path'], safe='')
    if cmd == 'engine_exported': return {'Id': '1', 'Path': a['path']}
    if cmd == 'pick_media': return state['picked']
    if cmd == 'projects':
        act = a['action']
        if act == 'list': return [{'Id': k, 'Name': v['Name'], 'Updated': 0} for k, v in state['projects'].items()]
        if act == 'save': state['projects'][a['id']] = a['doc']; return None
        if act == 'open': return state['projects'][a['id']]
        return []
    if cmd == 'check_originals': return {'Paths': state.get('paths', {}), 'Previews': {}}
    # What the check wants the file windows to answer, and which project is there at the start.
    if cmd == 'test_setup': state.update(a); return None
    return None

class Page(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *_): pass
    def answer(self, body, kind='application/json', code=200):
        self.send_response(code); self.send_header('content-type', kind); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def part(self, path):
        # Browsers ask for media in parts.
        size = os.path.getsize(path); want = self.headers.get('range', 'bytes=0-').split('=')[1].split('-')
        first = int(want[0] or 0); last = min(int(want[1]) if want[1] else size - 1, size - 1, first + 4_000_000)
        with open(path, 'rb') as f: f.seek(first); body = f.read(last - first + 1)
        self.send_response(206); self.send_header('content-type', mimetypes.guess_type(path)[0] or 'video/mp4'); self.send_header('accept-ranges', 'bytes')
        self.send_header('content-range', 'bytes %d-%d/%d' % (first, last, size)); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        q = json.loads(self.rfile.read(int(self.headers['content-length'])))
        if q['cmd'] == 'engine_frame':
            after = q['args']['after']
            with wake: wake.wait_for(lambda: state['frame'][0] not in (0, after), 0.9)
            n, data = state['frame']
            return self.answer(b'' if n in (0, after) else data, 'application/octet-stream')
        try: self.answer(json.dumps(host(q['cmd'], q.get('args') or {})).encode())
        except Exception as e: self.answer(str(e).encode(), 'text/plain', 400)
    def do_GET(self):
        url = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(url.query)
        if url.path == '/events':
            after = int(q['after'][0])
            with wake: wake.wait_for(lambda: len(state['events']) > after, 20)
            return self.answer(json.dumps(state['events'][after:]).encode())
        if url.path == '/file':
            # Only what the open edit uses, as in the app.
            wanted = q['path'][0]
            if wanted not in [m['path'] for m in engine.run('media.status')]: return self.answer(b'', code=404)
            return self.part(wanted)
        path = os.path.normpath(os.path.join(ROOT, url.path.lstrip('/') or 'index.html'))
        if not path.startswith(os.path.normpath(ROOT)) or not os.path.isfile(path): return self.answer(b'', code=404)
        body = open(path, 'rb').read()
        if path.endswith('index.html'): body = body.replace(b'<head>', b'<head>' + SHIM.encode(), 1)
        self.answer(body, mimetypes.guess_type(path)[0] or 'application/octet-stream')

print('http://127.0.0.1:%d' % PORT, flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), Page).serve_forever()
