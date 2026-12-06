"""Captura as 13 abas em 1440 e 390 px e conta erros de console e escritas.
Uso: python3 ui-harness/shoot.py <pasta-de-saida> [papel] [porta]"""
import asyncio, os, sys
from playwright.async_api import async_playwright

VIEWS = ['dashboard', 'products', 'movement', 'receipts', 'serials', 'laboratory', 'loans',
         'client-loans', 'inventory', 'registry', 'users', 'statement', 'epis']

async def main(out, role='admin', port='8766'):
    os.makedirs(out, exist_ok=True)
    errors, writes = set(), []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for width, height in ((1440, 900), (390, 844)):
            page = await browser.new_page(viewport={'width': width, 'height': height})
            await page.goto(f'http://127.0.0.1:{port}/?role={role}')
            await page.wait_for_timeout(1200)
            for view in VIEWS:
                await page.evaluate(
                    "v => document.querySelector(`.sidebar .nav-link[data-view=\"${v}\"]`)?.click()", view)
                await page.wait_for_timeout(800)
                await page.screenshot(path=f'{out}/{width}-{view}.png')
            errors.update(await page.evaluate('window.__consoleErrors'))
            writes += await page.evaluate('window.__writes || []')
            await page.close()
        await browser.close()
    for e in sorted(errors):
        print('  erro:', e[:160])
    print(f'ERROS: {len(errors)}')
    print(f'ESCRITAS: {len(writes)}')

if __name__ == '__main__':
    asyncio.run(main(*sys.argv[1:]))
