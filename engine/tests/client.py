"""Talks to cutline-engine the way the app does. Used by the engine's own checks."""
import json, struct, subprocess, threading, queue, time

class Engine:
    def __init__(self, program, data=None):
        self.p = subprocess.Popen([program] + ([data] if data else []), stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.replies, self.events, self.frames, self.n = {}, queue.Queue(), queue.Queue(), 0
        self.wake = threading.Condition()
        threading.Thread(target=self._read, daemon=True).start()
    def _read(self):
        out = self.p.stdout
        while True:
            head = out.read(5)
            if len(head) < 5: break
            kind, size = head[0], struct.unpack('<I', head[1:])[0]
            data = out.read(size)
            if kind == 2:
                w, h, t, rev = struct.unpack('<IIdQ', data[:24])
                self.frames.put((time.time(), w, h, t, rev, data[24:]))
                continue
            v = json.loads(data)
            if 'id' in v:
                with self.wake: self.replies[v['id']] = v; self.wake.notify_all()
            else: self.events.put(v)
        with self.wake: self.replies[None] = True; self.wake.notify_all()
    def ask(self, method, timeout=120, **params):
        self.n += 1; me = self.n
        self.p.stdin.write((json.dumps({'id': me, 'method': method, 'params': params}) + '\n').encode()); self.p.stdin.flush()
        with self.wake:
            if not self.wake.wait_for(lambda: me in self.replies or None in self.replies, timeout): raise TimeoutError(method)
            if me not in self.replies: raise RuntimeError('engine stopped')
            r = self.replies.pop(me)
        if 'error' in r: raise RuntimeError(r['error'])
        return r['result']
    def run(self, command, **input):
        return self.ask('run', command=command, input=input)['result']
    def frame(self, seconds, scale=0.5, timeout=20):
        while not self.frames.empty(): self.frames.get()
        self.ask('frame', seconds=seconds, scale=scale)
        return self.frames.get(timeout=timeout)
    def close(self):
        self.p.stdin.close(); return self.p.wait(10)
