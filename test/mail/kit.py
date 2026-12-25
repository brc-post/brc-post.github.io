"""Two real mailboxes on a relay on this machine, for next_test.py. ENGINE=webkit runs it in Safari's engine."""
import os, re, subprocess, sys, tempfile
from playwright.sync_api import expect
PORT = int(os.environ.get('BRC_TEST_PORT', '8791')); URL = f'http://127.0.0.1:{PORT + 1}/mail/'; OUT = os.environ.get('SHOTS', 'build/mail-shots'); PW = 'correct horse battery 9'; ENGINE = os.environ.get('ENGINE', 'chromium')
os.makedirs(OUT, exist_ok=True); expect.set_options(timeout=20000); errs = []; count = [0]
def ok(t): count[0] += 1; print('  ✓', t, flush=True)
def start():
    subprocess.run(['node', 'build-mail.mjs'], check=True, env={**os.environ, 'BRC_RELAYS': f'http://127.0.0.1:{PORT}'}); subprocess.run(['node', 'test/mail/build.mjs'], check=True)
    s = subprocess.Popen(['node', 'test/mail/serve.mjs'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True); s.stdout.readline(); return s
PHONE = dict(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True)
class P:
    def __init__(s, b, name, **kw):
        s.phone = 'has_touch' in kw; s.c = b.new_context(accept_downloads=True, **({'permissions': ['clipboard-read', 'clipboard-write']} if ENGINE == 'chromium' else {}), **kw); s.p = s.c.new_page(); s.name = name
        s.p.on('pageerror', lambda e: errs.append(f'{name}: {e}')); s.p.on('console', lambda m: errs.append(f'{name}: {m.text}') if m.type == 'error' and not re.search('status of 4|ERR_CONN|ERR_INTER|WebSocket|interactive-widget', m.text) else None)
    def make(s):
        p = s.p; p.goto(URL); p.get_by_role('button', name='Make a mailbox').click(); p.get_by_label('Your name').fill(s.name); p.locator('#mk-pw').fill(PW); p.locator('#mk-pw2').fill(PW)
        with p.expect_download() as d: p.get_by_role('button', name='Make my mailbox').click()
        p.wait_for_selector('#mk-saved'); p.get_by_role('button', name=re.compile('saved: open my mail')).click(); s.key = os.path.join(tempfile.mkdtemp(), 'k.json'); d.value.save_as(s.key)
        p.wait_for_selector('#app:not([hidden])', timeout=90000); s.link = p.locator('.page .mono').first.inner_text(); s.addr = s.link.split('=')[1]; return s
    def home(s, t='Inbox'):
        if s.phone:
            for _ in range(3): s.p.evaluate("document.querySelector('#app').classList.contains('open')&&document.querySelector('.ph .ib').click()")
            tab = s.p.locator('#tabs button', has_text=t)
            if tab.count(): tab.click()
            else: s.p.locator('#tabs button', has_text='More').click(); s.menu(t)
        else: s.p.locator('#nav .ni', has_text=re.compile('^' + t)).first.click()
    def row(s, t): return s.p.locator('#list .it', has_text=t).first
    def type(s, t):
        """As a person does it: tap the box, press the keys, press Send."""
        f = s.p.locator('.pc textarea'); f.tap() if s.phone else f.click(); s.p.keyboard.type(t); assert t in f.input_value(), (t, f.input_value())
    def say(s, t): s.type(t); s.p.get_by_role('button', name='Send', exact=True).click()
    def paste(s, t): s.p.locator('.pc textarea').fill(t); s.p.get_by_role('button', name='Send', exact=True).click()
    def sees(s, t): expect(s.p.locator('.scroll .tx', has_text=t).last).to_be_visible()
    def add(s, t): s.p.get_by_role('button', name='Add', exact=True).click(); s.menu(t)
    def menu(s, t): s.p.locator('.menu button', has_text=re.compile('^' + t)).first.click()
    def on(s, text, act):
        m = s.p.locator('.bm', has_text=text).last
        m.locator('.bub').click(button='right') if not s.phone else m.locator('.bub').dispatch_event('contextmenu'); s.menu(act)
    def shot(s, f): s.p.screenshot(path=f'{OUT}/{f}.png')
def friends(A, B):
    A.p.goto('about:blank'); A.p.goto(URL + '#to=' + B.addr); A.p.locator('#un-pw').fill(PW); A.p.get_by_role('button', name='Open my mail').click(); A.p.get_by_role('button', name='Write', exact=True).last.click(); A.p.wait_for_selector('.pc textarea'); A.say('Hello from ' + A.name)
    B.home('Requests'); expect(B.row(A.name)).to_be_visible(timeout=60000); B.row(A.name).click(); B.p.get_by_role('button', name='Accept').click(); B.p.wait_for_selector('.pc textarea'); B.say('Hi ' + A.name); A.sees('Hi ' + A.name)
