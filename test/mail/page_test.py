"""BRC Mail in two real browsers, through a real relay on this machine, with real stamps."""
import json, os, re, subprocess, sys, time, tempfile
from playwright.sync_api import sync_playwright, expect
PORT = int(os.environ.get('BRC_TEST_PORT', '8791')); os.environ['BRC_RELAYS'] = f'http://127.0.0.1:{PORT}'
subprocess.run(['node', 'build-mail.mjs'], check=True); subprocess.run(['node', 'test/mail/build.mjs'], check=True)
srv = subprocess.Popen(['node', 'test/mail/serve.mjs'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True); srv.stdout.readline()
URL = f'http://127.0.0.1:{PORT + 1}/mail/'; OUT = os.environ.get('SHOTS', 'build/mail-shots'); os.makedirs(OUT, exist_ok=True)
expect.set_options(timeout=20000); n = 0; errs = []; PW = 'correct horse battery 9'
def ok(t):
    global n; n += 1; print('  ✓', t, flush=True)
class P:
    def __init__(s, b, name, **kw):
        s.c = b.new_context(accept_downloads=True, permissions=['clipboard-read', 'clipboard-write'], **kw); s.p = s.c.new_page(); s.name = name; s.watch(s.p)
    def watch(s, p):
        p.on('pageerror', lambda e: errs.append(f'{s.name}: {e}')); p.on('console', lambda m: errs.append(f'{s.name}: {m.text}') if m.type == 'error' and 'status of 4' not in m.text and 'ERR_CONNECTION' not in m.text and 'ERR_INTERNET' not in m.text else None)
    def make(s):
        p = s.p; p.goto(URL); p.get_by_role('button', name='Make a mailbox').click(); p.get_by_label('Your name').fill(s.name); p.locator('#mk-pw').fill(PW); p.locator('#mk-pw2').fill(PW)
        with p.expect_download() as d: p.get_by_role('button', name='Make my mailbox').click()
        p.wait_for_selector('#mk-saved'); assert p.locator('#mk-saved').input_value() == PW; p.get_by_role('button', name=re.compile('saved: open my mail')).click()
        s.key = os.path.join(tempfile.mkdtemp(), 'k.json'); d.value.save_as(s.key); p.wait_for_selector('#app:not([hidden])', timeout=90000); s.link = p.locator('.page .mono').first.inner_text(); s.addr = s.link.split('=')[1]; return s
    def nav(s, t): s.p.locator('#nav .ni', has_text=re.compile('^' + t)).first.click()
    def row(s, t): return s.p.locator('#list .it', has_text=t).first
    def say(s, t): f = s.p.locator('.pc textarea'); f.fill(t); f.press('Enter')
    def sees(s, t): expect(s.p.locator('.scroll .tx', has_text=t).last).to_be_visible()
    def menu(s, t): s.p.locator('.menu button', has_text=re.compile('^' + t)).first.click()
    def shot(s, f): s.p.screenshot(path=f'{OUT}/{f}.png')
try:
  with sync_playwright() as pw:
   try:
    b = pw.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
    A = P(b, 'Ana', viewport={'width': 1360, 'height': 850}).make(); ok('Ana makes a mailbox: password, backup file, stamp, link')
    k = json.load(open(A.key)); assert k['type'] == 'brc-vault-mailbox-key' and k['address'] == A.addr; ok('the backup file is the same kind BRC Post and BRC Vault open')
    B = P(b, 'Ben', viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True).make(); B.shot('ben-you'); ok('Ben makes one on a phone')
    assert len(A.p.locator('.sixw span').all()) == 6
    B.p.locator('.page input[placeholder=maya]').fill('ben_o'); B.p.get_by_role('button', name='Take it').click(); expect(B.p.locator('.page', has_text='@ben_o')).to_be_visible(); ok('Ben takes the name @ben_o')
    words = [x.inner_text() for x in B.p.locator('.sixw span').all()]; B.p.locator('.ph .ib').first.click()
    # first contact
    A.p.keyboard.press('n'); A.p.get_by_label('Who').fill('@nobody_x'); A.p.get_by_role('button', name='Start').click(); expect(A.p.get_by_text('Nobody has that @name.')).to_be_visible()
    A.p.get_by_label('Who').fill('@ben_o'); A.p.get_by_role('button', name='Start').click(); A.p.wait_for_selector('.pc textarea'); A.say('Hello Ben, it is Ana <b>x</b>'); A.shot('stamp')
    expect(B.p.locator('#tabs .badge').last).to_be_visible(timeout=60000); B.p.locator('#tabs button', has_text='Requests').click(); B.row('Ana').click(); B.sees('Hello Ben'); assert B.p.locator('.scroll .tx b').count() == 0; expect(B.p.locator('.strip', has_text='They paid a stamp')).to_be_visible(); assert B.p.locator('.pc textarea').count() == 0; B.shot('request'); ok('a stranger\'s first message: stamp, requests, no HTML, nothing to answer with until accepted')
    B.p.get_by_role('button', name='Accept').click(); B.p.wait_for_selector('.pc textarea'); B.p.locator('.pc textarea').fill('Hi Ana!'); B.p.get_by_role('button', name='Send', exact=True).click(); A.sees('Hi Ana!'); ok('accept and answer from the phone')
    t0 = time.time(); A.say('quick one'); B.sees('quick one'); print(f'      message arrives in {time.time() - t0:.2f} s'); expect(A.p.locator('.bm.me svg[aria-label=Read]').last).to_be_visible(); ok('contacts need no stamp; read marks')
    # chat features
    B.p.locator('.pc textarea').press_sequentially('typing here', delay=40); expect(A.p.locator('.ph small', has_text='typing')).to_be_visible(); B.p.locator('.pc textarea').fill(''); ok('typing shows')
    m = A.p.locator('.bm', has_text='Hi Ana!').last; m.hover(); m.get_by_role('button', name='React').click(); A.p.locator('.menu .emo button').first.click(); expect(B.p.locator('.rx button')).to_be_visible()
    m.hover(); m.get_by_role('button', name='Reply').click(); A.say('a reply'); expect(B.p.locator('.bm', has_text='a reply').locator('.q')).to_contain_text('Hi Ana!'); ok('reactions and replies')
    A.say('😘'); e = B.p.locator('.bub', has_text='😘').last; e.wait_for(); time.sleep(.4)
    for q in (A.p, B.p):
        x = q.locator('.bub.emo1').last; expect(x).to_be_visible(); r = x.evaluate('n=>[n.getBoundingClientRect().width,getComputedStyle(n).position]'); assert r[0] < 120 and r[1] != 'fixed', r; q.locator('.pc textarea').click(timeout=3000); q.keyboard.type('after the emoji'); assert 'after the emoji' in q.locator('.pc textarea').input_value(); q.locator('.pc textarea').fill('')
    ys = lambda q: [round(x.bounding_box()['y']) for x in (q.locator('.pc textarea'), q.locator('.bub', has_text='😘').last, q.locator('.bub', has_text='a better reply').last)]
    for i in range(14): A.say(f'line {i}')
    B.sees('line 13')
    for q in (A.p, B.p):
        t = q.locator('.pc textarea').bounding_box()['y']; seen = [q.locator('.bub', has_text=f'line {i}').last.bounding_box()['y'] for i in (13, 12, 11)]; assert t < seen[0] < seen[1] < seen[2], (t, seen); assert q.locator('.scroll').evaluate('n=>n.scrollTop') < 5
    B.p.locator('.scroll').evaluate('n=>{n.scrollTop=n.scrollHeight}'); time.sleep(.3); y0 = B.p.locator('.bub', has_text='line 0').last.bounding_box()['y']; A.say('while reading'); time.sleep(1); assert abs(B.p.locator('.bub', has_text='line 0').last.bounding_box()['y'] - y0) < 3; expect(B.p.locator('.jump')).to_be_visible(); B.p.locator('.jump').click(); time.sleep(.9); B.sees('while reading'); A.shot('up'); B.shot('up-phone'); ok('chats go up: newest on top, and reading further down isn\'t disturbed')
    ok('a message that is only an emoji stays in its place, and nothing covers the page')
    A.p.keyboard.press('ArrowUp'); expect(A.p.locator('.ctx')).to_contain_text('Editing'); A.say('a better reply'); expect(B.p.locator('.bm', has_text='a better reply')).to_contain_text('edited'); ok('edit with the up arrow')
    A.say('oops'); B.sees('oops'); m = A.p.locator('.bm', has_text='oops').last; m.hover(); m.get_by_role('button', name='More').click(); A.menu('Take back'); A.p.get_by_role('button', name='Take it back').click(); expect(B.p.locator('.bub.gone')).to_be_visible(); ok('take back for everyone')
    png = f'{OUT}/_pic.png'; A.p.screenshot(path=png, clip={'x': 0, 'y': 0, 'width': 400, 'height': 300})
    A.p.get_by_role('button', name='Add', exact=True).click()
    with A.p.expect_file_chooser() as fc: A.menu('Photos')
    fc.value.set_files(png); A.p.wait_for_selector('.att'); A.p.locator('.pc textarea').fill('a photo'); A.p.locator('.pc textarea').press('Enter'); expect(B.p.locator('.bub img')).to_be_visible(); assert B.p.evaluate("document.querySelector('.bub img').naturalWidth") == 400; B.p.locator('.bub img').click(); expect(B.p.locator('.viewer img')).to_be_visible(); B.p.get_by_role('button', name='Close').click(); ok('a photo, opened full size')
    A.p.get_by_role('button', name='Record a voice message').click(); time.sleep(1.5); A.p.get_by_role('button', name='Send', exact=True).last.click(); v = B.p.locator('.vo').last; expect(v).to_be_visible(); expect(v).to_contain_text('0:0'); v.get_by_role('button', name='Play').click(); expect(v.get_by_role('button', name='Pause')).to_be_visible(); v.get_by_role('button', name='Speed').click(); expect(v).to_contain_text('1.5×'); ok('a voice message, played, and faster')
    A.p.get_by_role('button', name='Add', exact=True).click(); A.menu('Ask a question'); A.p.get_by_label('Question', exact=True).fill('Tea or coffee?'); A.p.get_by_label('Answer 1').fill('Tea'); A.p.get_by_label('Answer 2').fill('Coffee'); A.p.locator('.sheet .btn.main').click(); B.p.locator('.opt', has_text='Tea').click(); expect(A.p.locator('.opt', has_text='Tea')).to_contain_text('1'); ok('a question with answers')
    A.p.get_by_role('button', name='Add', exact=True).click(); A.menu('Ask for BRC'); A.p.get_by_label('Amount in BRC').fill('12.5'); A.p.get_by_label('Your coin address').fill(A.addr); A.p.locator('.sheet .btn.main').click(); expect(A.p.locator('.toast', has_text='isn\'t for coins')).to_be_visible(); A.p.get_by_label('Your coin address').fill('ab' * 32); A.p.locator('.sheet .btn.main').click(); expect(B.p.locator('.card2', has_text='12.5 BRC')).to_be_visible(); ok('ask for BRC, with the wrong address refused')
    A.p.locator('.pc textarea').fill('abandon ability able about above absent absorb abstract absurd abuse access accident'); A.p.locator('.pc textarea').press('Enter'); expect(A.p.get_by_text('This looks like a secret key')).to_be_visible(); A.p.locator('.sheet').get_by_role('button', name='OK').click(); A.p.locator('.pc textarea').fill(''); ok('recovery words are never sent')
    A.shot('chat'); B.shot('chat-phone')
    # letters
    A.p.locator('.pane').click(position={'x': 5, 'y': 200}); A.p.keyboard.press('Escape'); A.p.keyboard.press('Escape'); A.p.keyboard.press('c'); A.p.wait_for_selector('.compose'); A.p.get_by_label('To', exact=True).fill('be'); A.p.get_by_label('To', exact=True).press('Enter'); expect(A.p.locator('.pchip', has_text='Ben')).to_be_visible(); A.p.get_by_label('Subject', exact=True).fill('Plans for spring'); A.p.locator('.compose > textarea').fill('Dear Ben,\n\nSee the attached plan.\n\n- one\n- two'); time.sleep(1); A.shot('compose')
    A.p.keyboard.press('Control+Enter'); expect(A.p.get_by_text('Send without a file?')).to_be_visible(); A.p.get_by_role('button', name='Cancel').last.click()
    A.p.locator('.compose .ph .back').evaluate('x=>x.click()'); A.nav('Drafts'); A.row('Plans for spring').click(); expect(A.p.locator('.compose > textarea')).to_have_value(re.compile('Dear Ben')); ok('drafts are kept, and a missing attachment is noticed')
    A.p.locator('.compose > textarea').fill('Dear Ben,\n\nHere is the plan.\n\n- one\n- two'); A.p.get_by_role('button', name='Send', exact=True).click(); A.p.locator('.toast').get_by_role('button', name='Undo').click(); A.p.wait_for_selector('.compose'); time.sleep(6); assert B.p.locator('.it', has_text='Plans for spring').count() == 0; ok('undo a sent letter')
    A.p.get_by_role('button', name='Send', exact=True).click(); B.p.locator('.ph .back').click(); B.p.locator('#tabs button', has_text='Inbox').click(); expect(B.row('Plans for spring')).to_be_visible(); B.row('Plans for spring').click(); expect(B.p.locator('.let li').first).to_have_text('one'); B.shot('letter-phone'); B.p.get_by_role('button', name='Reply', exact=True).click(); B.p.locator('.compose > textarea').evaluate("t=>{t.setRangeText('Looks good',0,0);t.dispatchEvent(new Event('input'))}"); B.p.get_by_role('button', name='Send', exact=True).click()
    A.nav('Inbox'); expect(A.row('Plans for spring')).to_contain_text('Looks good', timeout=30000); A.row('Plans for spring').click(); assert A.p.locator('.let').count() == 2; A.shot('letter'); ok('a letter and its answer, in one thread')
    # a third person, a group
    C = P(b, 'Cy', viewport={'width': 1100, 'height': 760}).make(); C.p.goto('about:blank'); C.p.goto(URL + '#to=' + A.addr); C.p.locator('#un-pw').fill(PW); C.p.get_by_role('button', name='Open my mail').click(); C.p.get_by_role('button', name='Write', exact=True).last.click(); C.p.wait_for_selector('.pc textarea'); C.say('Hi from a link'); ok('locked after a reload; a mailbox link starts a chat')
    A.nav('Requests'); expect(A.row('Cy')).to_be_visible(timeout=60000); A.row('Cy').click(); A.p.get_by_role('button', name='Accept').click(); A.p.wait_for_selector('.pc textarea')
    A.p.locator('#nav .btn').click(); A.menu('New group'); A.p.get_by_label('Name of the group').fill('Spring'); 
    for x in ('Ben', 'Cy'): A.p.locator('.sheet .pick button', has_text=x).click()
    A.p.get_by_role('button', name='Make the group').click(); A.p.wait_for_selector('.pc textarea')
    B.p.locator('.toast').first.wait_for(state='detached'); B.p.evaluate("document.querySelector('#app').classList.contains('open')&&document.querySelector('.ph .ib').click()"); B.p.locator('#tabs button', has_text='Requests').click(); B.row('Spring').click(); B.p.get_by_role('button', name='Join').click(); C.nav('Requests'); C.row('Spring').click(); C.p.get_by_role('button', name='Join').click(); C.p.wait_for_selector('.pc textarea'); expect(C.p.locator('.note', has_text='Ben')).to_be_visible(timeout=30000); C.say('hello group'); B.sees('hello group'); A.sees('hello group'); A.shot('group'); ok('a group of three; two of them had never met')
    # finding, folders, people
    s = A.p.locator('#list input[type=search]'); s.fill('plan from:ben'); expect(A.p.locator('#list .it').first).to_contain_text('Plans for spring'); s.fill('has:file'); expect(A.p.locator('#list .it', has_text='a photo')).to_be_visible(); s.press('Escape'); ok('search by words, person and files')
    A.nav('Inbox'); A.row('Plans for spring').click(); A.p.locator('.pane').click(position={'x': 5, 'y': 400}); A.p.keyboard.press('e'); A.nav('Archive'); expect(A.row('Plans for spring')).to_be_visible(); ok('archive by keyboard')
    A.nav('People'); A.row('Ben').click(); assert [x.inner_text() for x in A.p.locator('.sixw span').all()] == words; A.p.get_by_role('button', name='They match').click(); expect(A.p.locator('.page .tag.g')).to_be_visible(); A.p.get_by_label('What you call them', exact=True).fill('Benjamin'); A.p.get_by_label('What you call them', exact=True).press('Tab'); expect(A.row('Benjamin')).to_be_visible(); A.shot('person'); ok('six words match on both sides; a name only Ana sees')
    # second device
    D = P(b, 'Ana2', viewport={'width': 1000, 'height': 760}); D.p.goto(URL); D.p.get_by_role('button', name='I already have one').click()
    with D.p.expect_file_chooser() as fc: D.p.get_by_role('button', name='Choose the backup file').click()
    fc.value.set_files(A.key); D.p.locator('#un-pw').fill('wrong password 123'); D.p.get_by_role('button', name='Open my mail').click(); expect(D.p.get_by_text('Wrong password')).to_be_visible(); D.p.locator('#un-pw').fill(PW); D.p.get_by_role('button', name='Open my mail').click(); D.p.wait_for_selector('#app:not([hidden])', timeout=60000)
    expect(A.p.locator('.strip', has_text='new device')).to_be_visible(); A.shot('new-device'); A.p.get_by_role('button', name='send it my mail').click(); expect(D.row('Spring')).to_be_visible(); expect(D.row('Benjamin')).to_be_visible(); ok('a second device gets the mail once the first says yes')
    # close and reopen, one tab at a time, signed in
    p2 = A.c.new_page(); A.watch(p2); p2.goto(URL); p2.locator('#un-pw').fill(PW); p2.get_by_role('button', name='Open my mail').click(); expect(p2.get_by_text('Already open in another tab')).to_be_visible(); p2.get_by_role('button', name='Use it here').click(); expect(A.p.get_by_text('moved to another tab')).to_be_visible(); A.p.close(); A.p = p2; p2.wait_for_selector('#un-pw'); p2.locator('label.sw').click(); p2.locator('#un-pw').fill(PW); p2.get_by_role('button', name='Open my mail').click(); p2.wait_for_selector('#app:not([hidden])'); expect(A.row('Spring')).to_be_visible(); ok('one tab at a time, and it can move')
    p2.reload(); p2.wait_for_selector('#app:not([hidden])'); expect(A.row('Benjamin')).to_be_visible(); ok('stay signed in')
    raw = p2.evaluate("""async()=>{const out=[];for(const d of await indexedDB.databases()){if(d.name.endsWith(':keep'))continue;const db=await new Promise(r=>{const q=indexedDB.open(d.name);q.onsuccess=()=>r(q.result)});for(const s of db.objectStoreNames){const st=db.transaction(s).objectStore(s);for(const m of ['getAll','getAllKeys'])out.push(...(await new Promise(r=>{const q=st[m]();q.onsuccess=()=>r(q.result)})).map(x=>typeof x==='string'?x:new TextDecoder().decode(x)))}db.close()}return out.join('\\n')}"""); assert len(raw) > 5000 and not any(x in raw for x in ('Benjamin', 'Hello Ben', 'Spring', B.addr)); ok('nothing readable is stored on the device')
    # offline
    A.nav('Inbox'); A.row('Benjamin').click(); A.c.set_offline(True); A.say('written on the train'); expect(A.p.locator('.bm.me svg[aria-label="Waiting to go"]').last).to_be_visible(); time.sleep(1); A.c.set_offline(False); B.p.evaluate("document.querySelector('.ph .ib').click()"); B.p.locator('#tabs button', has_text='Inbox').click(); expect(B.p.locator('.it', has_text='written on the train')).to_be_visible(timeout=60000); ok('written offline, sent when back')
    # settings
    A.p.get_by_role('button', name='Settings').click(); A.p.get_by_role('radio', name='Nobody new').click(); expect(A.p.get_by_role('radio', name='Nobody new')).to_have_attribute('aria-checked', 'true'); A.shot('settings')
    with A.p.expect_download() as d: A.p.get_by_role('button', name='Save my mail').click()
    f = f'{OUT}/_mail.json'; d.value.save_as(f); assert 'Hello' not in open(f).read()
    A.p.get_by_label('Light or dark').select_option('dark'); A.p.evaluate("document.activeElement.blur()"); A.nav('Inbox'); A.row('Spring').click(); time.sleep(.4); A.shot('dark'); ok('settings, backup, dark')
    # the code for a phone: as a link from the camera, and as a photo inside the page
    A.p.get_by_role('button', name='Settings').click(); A.p.get_by_role('button', name='Show the code').click(); A.p.wait_for_selector('.qr.wide svg'); time.sleep(.6); A.shot('phone-code'); A.p.screenshot(path=f'{OUT}/_code.png')
    F = P(b, 'Phone', viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True); F.p.goto(URL); F.p.get_by_role('button', name='I already have one').click(); F.shot('open-phone')
    with F.p.expect_file_chooser() as fc: F.p.get_by_role('button', name='Take a photo').click()
    fc.value.set_files(png); expect(F.p.get_by_text('There is no square code in that photo')).to_be_visible()
    from PIL import Image
    im = Image.open(f'{OUT}/_code.png').convert('RGB'); im = im.resize((im.width * 3, im.height * 3)).rotate(6, expand=True, fillcolor='#777'); im.save(f'{OUT}/_photo.jpg', quality=70)
    with F.p.expect_file_chooser() as fc: F.p.get_by_role('button', name='Take a photo').click()
    fc.value.set_files(f'{OUT}/_photo.jpg'); F.p.locator('#un-pw').wait_for(); expect(F.p.get_by_text(A.addr[:8])).to_be_visible(); ok('a phone reads the code from a photo of the screen')
    F.p.evaluate("()=>{Object.defineProperty(visualViewport,'height',{get:()=>360,configurable:true});document.querySelector('#un-pw').focus();visualViewport.dispatchEvent(new Event('resize'))}"); time.sleep(.6); r = F.p.locator('#un-pw').bounding_box(); assert 0 < r['y'] and r['y'] + r['height'] < 360, r; ok('the phone keyboard never covers the field being typed in')
    G = P(b, 'Phone2', viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True); code = open(A.key).read(); link = F.p.evaluate("localStorage.getItem('brc-post:mailbox')"); assert link is None
    k = json.loads(code); G.p.goto(URL + '#open=' + ':'.join(str(x) for x in ['BRCMBOX1', k['address'], k['kdf']['logN'], k['kdf']['r'], k['kdf']['p'], k['kdf']['salt'], k['cipher']['iv'], k['ciphertext']]).upper().replace(':', '%3A')); G.p.locator('#un-pw').fill(PW); assert '#' not in G.p.url
    G.p.get_by_role('button', name='Open my mail').click(); G.p.wait_for_selector('#app:not([hidden])', timeout=60000); assert G.p.evaluate("!!localStorage.getItem('brc-post:mailbox')"); ok('the camera link opens the mailbox on a phone, and leaves the address bar')
    A.p.keyboard.press('Escape'); A.nav('Inbox'); B.p.evaluate("document.querySelector('#app').classList.contains('open')&&document.querySelector('.ph .ib').click()"); B.p.locator('#tabs button', has_text='Inbox').click(); B.row('Ana').click(); f = B.p.locator('.pc textarea'); f.wait_for(); f.click(); B.p.evaluate("()=>{Object.defineProperty(visualViewport,'height',{get:()=>340,configurable:true});visualViewport.dispatchEvent(new Event('resize'))}"); time.sleep(.6); r = f.bounding_box(); assert r['y'] + r['height'] <= 340, r; f.fill('typed over the keyboard'); B.p.get_by_role('button', name='Send', exact=True).click(); expect(B.p.locator('.scroll .tx', has_text='typed over').last).to_be_visible(); B.p.evaluate("()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'))}"); time.sleep(.3); assert B.p.locator('.pane').bounding_box()['height'] > 700; ok('the box to type in stays above the phone keyboard')
    A.p.keyboard.press('Escape')
    A.p.get_by_role('button', name='Settings').click(); A.p.get_by_role('button', name='Delete this mailbox').click(); A.p.get_by_label('Type DELETE').fill('DELETE'); A.p.locator('.sheet').get_by_role('button', name='Delete', exact=True).click(); expect(A.p.get_by_text('Your mailbox was deleted')).to_be_visible(); expect(A.p.get_by_role('button', name='Make a mailbox')).to_be_visible(); ok('delete the mailbox')
    # practice mode, small and large, and layout
    E = P(b, 'demo', viewport={'width': 360, 'height': 700}, has_touch=True, is_mobile=True); E.p.goto('file://' + os.path.abspath('dist/brc-mail.html')); E.p.get_by_role('button', name='Try it with pretend people').click(); E.p.wait_for_selector('#app:not([hidden])', timeout=90000); expect(E.row('Rosa')).to_be_visible(); E.shot('demo-phone'); E.row('Maya').click(); E.p.wait_for_selector('.pc textarea'); w = E.p.evaluate('document.documentElement.scrollWidth'); assert w <= 360, w; E.shot('demo-phone-chat'); ok('practice mode on a small phone')
    b.close()
   except Exception:
    for x in ('A', 'B', 'C', 'D', 'E'):
      if x in globals():
        try: globals()[x].shot('fail-' + x)
        except Exception: pass
    raise
  assert not errs, errs
  print(f'{n} page checks pass')
except Exception:
  print('ERRS', errs[:6]); raise
finally: srv.kill()
