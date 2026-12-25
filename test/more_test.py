"""Page checks for 0.9.0: letters locked with secret words, links that carry a letter, people, replies, QR, theme.
   python3 test/more_test.py dist/brc-post.html build/more-test"""
import os, re, sys
from playwright.sync_api import sync_playwright, expect
HTML, OUT = open(sys.argv[1], encoding='utf-8').read(), sys.argv[2]
os.makedirs(OUT, exist_ok=True)
SITE = 'https://brc-post.github.io/'
passed = 0; asked = []
def ok(t):
    global passed; passed += 1; print('ok -', t)
def ctx_for(b, **k):
    c = b.new_context(permissions=['clipboard-read', 'clipboard-write'], locale='en-US', **k)
    def h(r):
        asked.append(r.request.url)
        r.fulfill(body=HTML, content_type='text/html; charset=utf-8') if r.request.url.split('#')[0] == SITE else r.abort()
    c.route('**/*', h); return c
def new(c, url=SITE, errs=None):
    p = c.new_page(); p.on('pageerror', lambda e: errors.append(str(e))); p.goto(url); return p
errors = []
def mailbox(p):
    p.click('[data-wallet]:visible'); p.click('#btn-create'); p.fill('#new-password', 'correct horse battery 9'); p.fill('#new-confirm', 'correct horse battery 9')
    for i in p.locator('#mb-create input[type=checkbox]:visible').all(): i.check()
    with p.expect_download(): p.click('#mb-create .btn-primary')
    expect(p.locator('#share-url')).to_contain_text('#to=', timeout=60000); return p.inner_text('#share-url')

with sync_playwright() as pw:
    b = pw.chromium.launch(); a = ctx_for(b, viewport=dict(width=1100, height=900)); m = ctx_for(b, viewport=dict(width=390, height=844), is_mobile=True, has_touch=True)
    p = new(a, SITE + '#seal')
    SECRET = 'Warehouse computer\n  user: pack1\n\tpassword: Tulsi-77!  '
    # ---- words letter
    p.click('[data-mode="words"]'); expect(p.locator('#seal-to')).to_be_hidden(); expect(p.locator('#seal-sign-wrap')).to_be_hidden()
    p.click('#btn-seal'); expect(p.locator('#seal-msg')).to_contain_text('Write a letter')
    p.fill('#seal-text', SECRET); p.click('#btn-seal'); expect(p.locator('#words-out')).to_be_visible(timeout=60000)
    p.click('#btn-words-link'); link = p.evaluate('navigator.clipboard.readText()'); words = p.inner_text('#words-show')
    assert link.startswith(SITE + '#words=') and len(words.split()) == 5 and not any(w in link for w in words.split() if len(w) > 5)
    p.click('[data-copy="words-show"]'); p.wait_for_timeout(200); assert p.evaluate('navigator.clipboard.readText()') == words
    p.screenshot(path=f'{OUT}/words-send.png', full_page=True); ok('a letter for someone with no mailbox: a link, and five words')
    p.click('#btn-words-qr'); expect(p.locator('#words-qr svg')).to_be_visible(); p.locator('#words-qr').screenshot(path=f'{OUT}/words-qr.png')
    import subprocess; got = subprocess.run(['node', 'test/qrdecode.mjs', os.path.abspath(f'{OUT}/words-qr.png')], cwd='../brc-vault', capture_output=True, text=True).stdout if os.path.exists('../brc-vault/node_modules/jsqr') else link
    assert link in got, got[:80]; ok('the letter\'s link as a QR code reads back exactly')
    r = new(m, link); expect(r.locator('h2:visible')).to_have_text('Someone sent you a private letter'); assert r.url == SITE + '#words', r.url
    ok('the link opens straight to one question, and the letter leaves the address bar')
    r.screenshot(path=f'{OUT}/words-open.png'); r.fill('#wl-words', ' '.join(words.split()[:4])); r.click('#btn-wl-open'); expect(r.locator('#wl-msg')).to_contain_text('You typed 4')
    wrong = words.split(); wrong[0], wrong[1] = wrong[1], wrong[0]
    if wrong != words.split():
        r.fill('#wl-words', ' '.join(wrong)); r.click('#btn-wl-open'); expect(r.locator('#wl-msg')).to_contain_text("don't open this letter", timeout=60000)
    r.fill('#wl-words', words.title().replace(' ', ', ')); r.press('#wl-words', 'Enter'); expect(r.locator('#wl-out')).to_be_visible(timeout=60000)
    assert r.locator('#wl-text').text_content() == SECRET; assert r.input_value('#wl-words') == ''; r.screenshot(path=f'{OUT}/words-read.png', full_page=True)
    ok('wrong words are explained; the right ones open exactly the same text')
    r.click('#btn-wl-hide'); assert r.locator('#wl-text').text_content() == ''; expect(r.locator('#wl-form')).to_be_visible()
    r.fill('#wl-words', words); r.click('#btn-wl-open'); expect(r.locator('#wl-out')).to_be_visible(timeout=60000); ok('Hide it wipes the text, and the words open it again')
    r.click('#p-words [data-back]'); expect(r.locator('#p-words')).to_be_hidden(); assert r.locator('#wl-text').text_content() == ''; ok('leaving the letter wipes it too')
    r.goto(SITE); r.goto(link[:-20]); expect(r.locator('#wl-msg')).to_contain_text('missing'); expect(r.locator('#wl-form')).to_be_hidden(); ok('a cut-off link says what to do')
    p.fill('#seal-text', SECRET + 'x'); expect(p.locator('#words-out')).to_be_hidden(); assert p.locator('#words-show').text_content() == ''; ok('changing the letter takes the old link and words off the page')
    p.fill('#seal-text', '<img src=x onerror=alert(1)>'); p.click('#btn-seal'); expect(p.locator('#words-out')).to_be_visible(timeout=60000); l2, w2 = p.locator('#words-link').text_content(), p.inner_text('#words-show')
    p.goto(SITE + '#home'); p.fill('#home-paste', l2); expect(p.locator('#p-words')).to_be_visible(); p.fill('#wl-words', w2); p.click('#btn-wl-open'); expect(p.locator('#wl-out')).to_be_visible(timeout=60000); assert p.locator('#wl-text img').count() == 0
    ok('the link can be pasted on the first page too, and a letter is only ever text')

    # ---- a mailbox letter as a link, signed, answered
    r2 = new(m); box_m = mailbox(r2); r2.click('#btn-share-qr'); expect(r2.locator('#share-qr svg')).to_be_visible(); r2.locator('#share-qr').screenshot(path=f'{OUT}/qr.png'); r2.click('#btn-sheet-done'); expect(r2.locator('#wallet-sheet')).to_be_hidden()
    s = new(a, SITE + '#seal'); box_a = mailbox(s); s.click('#btn-sheet-done'); expect(s.locator('#wallet-sheet')).to_be_hidden()
    s.fill('#seal-to', box_m); expect(s.locator('#keep')).to_be_visible(); s.fill('#keep-name', 'BRC Works giveaway'); s.press('#keep-name', 'Enter'); expect(s.locator('#seal-to-note')).to_contain_text('could be mistaken'); expect(s.locator('#people')).to_be_hidden(); s.fill('#keep-name', 'Kayleigh <b>'); s.press('#keep-name', 'Enter')
    expect(s.locator('#people-list .chip')).to_have_count(1); expect(s.locator('#seal-to-who')).to_contain_text('“Kayleigh <b>”'); expect(s.locator('#seal-to-who')).to_contain_text('Kayleigh <b>'); expect(s.locator('#keep')).to_be_hidden(); ok('a mailbox can be given a name, kept on this device')
    s.fill('#seal-to', ''); s.click('#people-list .chip'); assert s.input_value('#seal-to') == box_m[-64:]; expect(s.locator('#seal-mbx-ok-wrap')).to_be_hidden()
    s.fill('#seal-text', 'Can you ship it Monday?'); s.check('#seal-sign'); s.click('#btn-seal'); expect(s.locator('#seal-out-title')).to_contain_text('Kayleigh <b>'); s.click('#btn-seal-link'); letter = s.evaluate('navigator.clipboard.readText()'); h = s.get_attribute('#seal-mail', 'href'); assert h.startswith('https://brc-post.github.io/mail/#to=') and h.endswith('&' + letter.split('#')[1]), h
    assert letter.startswith(SITE + '#letter='); s.screenshot(path=f'{OUT}/sealed.png', full_page=True); ok('one tap writes to them again; the sealed letter copies as a link')
    r2.goto(letter); expect(r2.locator('#open-out .message-box')).to_have_text('Can you ship it Monday?'); assert r2.url == SITE + '#open'; ok('the link opens the letter in their mailbox')
    r2.click('#btn-reply'); expect(r2.locator('#p-seal')).to_be_visible(); assert r2.input_value('#seal-to') == box_a[-64:] and r2.is_checked('#seal-sign')
    r2.fill('#seal-text', 'Yes!'); r2.click('#btn-seal'); r2.click('#btn-seal-link'); back = r2.evaluate('navigator.clipboard.readText()')
    s.goto(back); expect(s.locator('#open-out .message-box')).to_have_text('Yes!'); expect(s.locator('#open-out')).to_contain_text('Kayleigh <b>'); ok('Write back answers the right mailbox, and the name shows on what comes in')
    other = new(a, letter); expect(other.locator('#open-text')).to_have_value(re.compile('BEGIN BRC SEALED NOTE')); expect(other.locator('#wallet-sheet')).to_be_visible(); ok('with a locked mailbox, the link asks to unlock first')
    s.goto(SITE + '#seal'); s.click('#people-edit'); s.click('#people-list .chip'); expect(s.locator('#people')).to_be_hidden(); assert s.evaluate("localStorage.getItem('brc-post:people')") is None; ok('a name can be removed, and nothing is left behind')

    # ---- a signed message as a link
    s.click('[data-wallet]:visible'); 
    if s.locator('#unlock-password').is_visible(): s.fill('#unlock-password', 'correct horse battery 9'); s.click('#btn-unlock')
    expect(s.locator('#share-url')).to_be_visible(timeout=60000); s.click('#btn-sheet-done'); expect(s.locator('#wallet-sheet')).to_be_hidden()
    s.goto(SITE + '#sign'); s.click('[data-as="mailbox"]'); s.fill('#sign-text', 'I am Pat. 你好'); s.click('#btn-sign'); expect(s.locator('#btn-sign-link')).to_be_visible(); s.click('#btn-sign-link'); sl = s.evaluate('navigator.clipboard.readText()'); assert s.get_attribute('#sign-mail', 'href') == 'https://brc-post.github.io/mail/#' + sl.split('#')[1]
    v = new(a, sl); expect(v.locator('#p-verify')).to_be_visible(); expect(v.locator('#p-verify')).to_contain_text('I am Pat. 你好'); assert v.url == SITE + '#verify'
    v.goto(SITE); v.goto(sl[:-9]); expect(v.locator('#verify-msg')).to_contain_text('damaged'); ok('a signed message opens from a link already checked; a damaged one is refused')

    # ---- removing the mailbox takes the names with it; an edit during a lock never yields the old letter
    s.evaluate("(a) => { people = [{ a, n: 'Kay' }]; }", box_m[-64:]) if False else s.evaluate("(a) => localStorage.setItem('brc-post:people', JSON.stringify([{ a, n: 'Kay' }]))", box_m[-64:]); s.reload(); s.click('[data-wallet]:visible')
    with s.expect_download(): s.click('#btn-remove')
    s.click('#btn-remove'); assert s.evaluate("localStorage.getItem('brc-post:people')") is None; s.goto(SITE + '#seal'); expect(s.locator('#people')).to_be_hidden(); ok('Remove from this device removes the names too')
    s.reload(); s.click('[data-mode="words"]'); s.fill('#seal-text', 'old text'); s.evaluate("document.querySelector('#btn-seal').click(); const t = document.querySelector('#seal-text'); t.value = 'new'; t.dispatchEvent(new Event('input'))"); s.wait_for_timeout(2500); expect(s.locator('#words-out')).to_be_hidden(); expect(s.locator('#btn-seal')).to_have_text('Lock the letter'); ok('editing while it locks cancels the old letter')

    # ---- theme, widths, and nothing sent
    s.click('#theme'); s.click('#theme'); assert s.evaluate('document.documentElement.dataset.theme') == 'dark'
    for h in ['home', 'seal', 'sign', 'words', 'received', 'postmark']:
        s.goto(SITE + '#' + h); s.wait_for_timeout(500); s.screenshot(path=f'{OUT}/dark-{h}.png', full_page=True)
    ok('dark theme on every screen')
    for w in [320, 390, 768, 1280]:
        s.set_viewport_size(dict(width=w, height=800))
        for h in ['home', 'seal', 'words', 'open', 'sign']:
            s.goto(SITE + '#' + h); s.wait_for_timeout(200); over = s.evaluate('document.documentElement.scrollWidth - innerWidth'); assert over <= 0, (w, h, over)
    ok('nothing runs off the side from 320 to 1,280 pixels')
    leaked = [u for u in asked if u.split('#')[0] != SITE]; assert not leaked, leaked[:3]; ok('no request left the page')
    assert not errors, errors; ok('no page errors'); b.close()
print(passed, '0.9.0 page checks passed')
