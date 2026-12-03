"""Локальный сервер для разработки: параллельные запросы, без кэша (изменения в src/ видны сразу).
Запуск: python tools/serve.py [порт]  (по умолчанию 8081)."""
import http.server
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8081
http.server.ThreadingHTTPServer(('', port), NoCache).serve_forever()
