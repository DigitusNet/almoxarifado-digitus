"""Servidor local de verificação: roda o app de verdade com um Supabase FALSO.
Nada aqui se conecta ao banco real. Uso: python3 ui-harness/server.py [porta]"""
import http.server, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
PUBLIC = os.path.join(ROOT, 'public')
ENV = "({VITE_SUPABASE_URL:'http://stub.invalid',VITE_SUPABASE_PUBLISHABLE_KEY:'stub'})"
IMPORTMAP = ('<script type="importmap">{"imports":{'
             '"@supabase/supabase-js":"/ui-harness/stub-supabase.js",'
             '"read-excel-file/browser":"/ui-harness/stub-empty.js"}}</script>')
COLLECTOR = ('<script>window.__consoleErrors=[];'
             'const __ce=console.error;console.error=(...a)=>{window.__consoleErrors.push(a.map(String).join(" "));__ce.apply(console,a)};'
             'addEventListener("error",e=>window.__consoleErrors.push("erro: "+e.message));'
             'addEventListener("unhandledrejection",e=>window.__consoleErrors.push("promessa: "+(e.reason&&e.reason.message||e.reason)));</script>')

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def log_message(self, *a):
        pass

    def translate_path(self, path):
        p = super().translate_path(path)
        if not os.path.exists(p):
            alt = os.path.join(PUBLIC, os.path.relpath(p, ROOT))
            if os.path.exists(alt):
                return alt
        return p

    def do_GET(self):
        path = self.translate_path(self.path.split('?')[0])
        if self.path.split('?')[0] in ('/', '/index.html'):
            html = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
            html = html.replace('<head>', '<head>' + COLLECTOR + IMPORTMAP, 1)
            return self._send(html.encode('utf-8'), 'text/html; charset=utf-8')
        if path.endswith('.js') and os.path.isfile(path):
            js = open(path, encoding='utf-8').read().replace('import.meta.env', ENV)
            return self._send(js.encode('utf-8'), 'text/javascript; charset=utf-8')
        return super().do_GET()

    def _send(self, body, ctype):
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
