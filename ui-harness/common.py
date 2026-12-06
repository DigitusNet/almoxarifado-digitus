"""Utilitários comuns dos checks. Requer ui-harness/server.py rodando (porta 8766)."""
import sys
from playwright.sync_api import sync_playwright

PORT = 8766
failures = []

def ok(cond, msg):
    print(('  ok   ' if cond else '  FALHA ') + msg)
    if not cond:
        failures.append(msg)

def open_page(p, width=1440, height=900, role='admin', extra=''):
    browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': width, 'height': height})
    page.goto(f'http://127.0.0.1:{PORT}/?role={role}{extra}')
    page.wait_for_selector('.sidebar', state='attached')
    page.wait_for_timeout(1200)
    return browser, page

def finish():
    print(f'\n{len(failures)} falha(s)')
    sys.exit(1 if failures else 0)
