"""BRC Mail in practice mode: language, contrast, names, sizes, the smaller features."""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright, expect
F = 'file://' + os.path.abspath('dist/brc-mail.html'); OUT = os.environ.get('SHOTS', 'build/mail-shots'); os.makedirs(OUT, exist_ok=True); expect.set_options(timeout=15000)
n = 0; bad = []
def ok(t):
    global n; n += 1; print('  ✓', t, flush=True)
CONTRAST = r"""()=>{const L=c=>{const a=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*a[0]+.7152*a[1]+.0722*a[2]},P=s=>{const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});c.fillStyle=s;c.fillRect(0,0,1,1);const d=c.getImageData(0,0,1,1).data;return[d[0],d[1],d[2],d[3]/255]},out=[];
const w=document.createTreeWalker(document.body,4);let t;while(t=w.nextNode()){if(!t.data.trim())continue;const e=t.parentElement,s=getComputedStyle(e);if(!e.offsetParent||s.visibility!='visible'||e.closest('[disabled],.toast,.emo'))continue;let b=null,x=e;while(x){const c=P(getComputedStyle(x).backgroundColor);if(c[3]>.95){b=c;break}x=x.parentElement}if(!b)continue;const f=P(s.color);const o=f[3];const m=f.map((v,i)=>i<3?v*o+b[i]*(1-o):1);const a=L(m)+.05,q=L(b)+.05,r=Math.max(a,q)/Math.min(a,q),big=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.6&&s.fontWeight>=700);if(r<(big?3:4.5))out.push(t.data.trim().slice(0,30)+' '+r.toFixed(2)+' '+e.className)}return [...new Set(out)]}"""
NAMES = "()=>[...document.querySelectorAll('button,input,textarea,select,a')].filter(e=>e.offsetParent&&!((e.getAttribute('aria-label')||e.innerText||e.placeholder||(e.labels&&e.labels.length&&e.labels[0].innerText)||'').trim())).map(e=>e.outerHTML.slice(0,90))"
def demo(b, lang='en', w=1280, h=800, **kw):
    c = b.new_context(viewport={'width': w, 'height': h}, **kw); p = c.new_page(); p.on('pageerror', lambda e: bad.append(str(e))); p.add_init_script("window.__miss=new Set();window.__brcI18nCollect=s=>window.__miss.add(s)")
    p.goto(F + ('' if lang == 'en' else '?lang=' + lang)); p.locator('#gate .btn.full').last.click(); p.wait_for_selector('#app:not([hidden])', timeout=90000); p.wait_for_function("document.querySelectorAll('#list .it').length>=5", timeout=30000); return p
def tour(p, visit):
    nav = p.locator('#nav .ni'); visit('inbox')
    for i in range(nav.count()): p.evaluate(f"document.querySelectorAll('#nav .ni')[{i}].click()"); time.sleep(.08); visit(f'nav{i}')
    p.evaluate("document.querySelectorAll('#nav .ni')[3].click()"); p.locator('#list .it').first.click(); visit('request')
    p.evaluate("document.querySelectorAll('#nav .ni')[0].click()"); 
    for i in range(p.locator('#list .it').count()): p.evaluate(f"document.querySelectorAll('#list .it')[{i}].click()"); time.sleep(.1); visit(f'conv{i}'); p.evaluate("[...document.querySelectorAll('.ph .ib')].at(-1).click()"); visit(f'menu{i}'); p.keyboard.press('Escape')
    p.evaluate("document.querySelector('.ph .id').click()"); visit('about'); p.evaluate("document.querySelector('.who').click()"); visit('settings'); p.evaluate("document.querySelector('.page .it').click()"); visit('you')
    p.evaluate("document.activeElement.blur()"); p.keyboard.press('?'); visit('keys'); p.keyboard.press('Escape'); p.keyboard.press('Escape'); p.keyboard.press('n'); visit('newchat'); p.keyboard.press('Escape'); p.keyboard.press('Escape'); p.keyboard.press('c'); visit('compose'); p.keyboard.press('Escape')
with sync_playwright() as pw:
    b = pw.chromium.launch()
    z = demo(b, 'zh'); miss = set(); eng = []
    def vz(_): time.sleep(.06); eng.extend(z.evaluate(r"()=>{const o=[],w=document.createTreeWalker(document.body,4);let t;while(t=w.nextNode()){const e=t.parentElement;if(e.offsetParent&&!e.closest('[translate=no],.mono,.wordmark,script,style,time,[data-lang-set]')&&/[A-Za-z]{3}/.test(t.data)&&!/[\u4e00-\u9fff]/.test(t.data))o.push(t.data.trim())}return o}"))
    tour(z, vz); eng = sorted(set(x for x in eng if x not in ('BRC Mail', 'Esc', 'Ctrl + Enter') and not re.match(r'BRC Mail \d', x))); assert not eng, eng; z.keyboard.press('Escape'); z.locator('#list .it').first.click(); z.screenshot(path=OUT + '/zh.png'); ok('every screen is in Chinese when Chinese is on')
    z.locator('.who').click(); z.locator('[data-lang-set=es]').last.click(); expect(z.locator('#nav .ni').first).to_contain_text('Recibidos'); assert not re.search(r'[\u4e00-\u9fff]', z.evaluate("[...document.querySelectorAll('#app :not([translate=no])')].flatMap(e=>[...e.childNodes]).filter(n=>n.nodeType===3&&!n.parentElement.closest('[translate=no]')).map(n=>n.data).join(' ')")); z.locator('[data-lang-set=en]').last.click(); expect(z.locator('#nav .ni').first).to_contain_text('Inbox'); ok('Chinese to Spanish and back to English')
    D = json.load(open('src/mail/es.json')); ZH = json.load(open('src/mail/zh.json')); assert list(D['t']) == list(ZH['t']) and [x[0] for x in D['p']] == [x[0] for x in ZH['p']], 'Spanish and Chinese hold the same phrases'
    e = demo(b, 'es'); left = []; keys = [k for k, v in D['t'].items() if k != v]
    def ve(_): time.sleep(.06); left.extend(e.evaluate("(ks)=>{const K=new Set(ks),o=[],w=document.createTreeWalker(document.body,4);let t;while(t=w.nextNode()){const e=t.parentElement;if(e.offsetParent&&!e.closest('[translate=no],.mono,.wordmark,script,style')&&K.has(t.data.trim()))o.push(t.data.trim())}return o}", keys))
    tour(e, ve); assert not left, sorted(set(left)); e.keyboard.press('Escape'); e.locator('#list .it').first.click(); e.screenshot(path=OUT + '/es.png'); e.context.close(); ok('every screen is in Spanish when Spanish is on')
    p = demo(b); low = []; un = []
    def v(name): low.extend(f'{name}: {x}' for x in p.evaluate(CONTRAST)); un.extend(f'{name}: {x}' for x in p.evaluate(NAMES))
    tour(p, v); assert not low, sorted(set(low))[:15]; assert not un, un[:8]; ok('light: every text is readable, every control has a name')
    # the cards: an invitation, a list, a payment, a voice bar, a pin, the choosing bar, the search chips
    def cards(p):
        p.evaluate("document.querySelectorAll('#nav .ni')[1].click()"); p.locator('#list .it', has_text='Leo').first.click(); p.wait_for_selector('.pc textarea')
        def add(t): p.get_by_role('button', name='Add', exact=True).click(); p.locator('.menu button', has_text=t).click()
        if not p.locator('.li').count():
            add('Share a list'); p.get_by_label('What it is for').fill('Farm'); p.get_by_label('What is on it').fill('Seeds\nPots'); p.locator('.sheet .btn.main').click(); p.get_by_role('checkbox', name='Seeds').click(); add('Invite to something'); p.get_by_label('What', exact=True).fill('Dinner'); p.locator('.sheet .btn.main').click()
            add('Ask for BRC'); p.get_by_label('Amount in BRC').fill('2'); p.get_by_label('Your coin address').fill('ab' * 32); p.locator('.sheet .btn.main').click()
            for t in ('https://pb-hash.github.io/brc-pulse/#block=5&p=2', 'https://pb-hash.github.io/brc-pulse/#my=' + 'cd' * 32, 'see https://brc-post.github.io/#to=' + 'ef' * 32): p.locator('.pc textarea').fill(t); p.keyboard.press('Enter')
            p.locator('.bm.me .bub').first.click(button='right'); p.locator('.menu button', has_text='Pin in this chat').click()
        expect(p.locator('.card2')).to_have_count(6); v('cards'); p.locator('.lh').get_by_role('button', name='Select', exact=True).click(); p.locator('#list .it').first.click(); v('choosing'); p.keyboard.press('Escape'); p.locator('#list input[type=search]').click(); p.locator('.chipbar button', has_text='Lists').click(); expect(p.locator('#list .it')).to_have_count(1); v('search'); p.keyboard.press('Escape')
    cards(p); assert not low, sorted(set(low))[:15]; assert not un, un[:8]; ok('light: the cards, the choosing bar and the search chips too')
    p.evaluate("document.querySelector('.who').click()"); p.get_by_label('Light or dark').select_option('dark'); p.evaluate("document.activeElement.blur()"); time.sleep(.6); tour(p, v); cards(p); assert not low, sorted(set(low))[:15]; ok('dark too')
    p.evaluate("document.querySelectorAll('#nav .ni')[0].click()"); p.locator('#list .it', has_text='Maya').first.click(); p.locator('.ph').get_by_role('button', name='More').click(); p.locator('.menu button', has_text='Remind me later').click(); p.get_by_label('When').fill(time.strftime('%Y-%m-%dT%H:%M', time.localtime(time.time() + 86400))); p.get_by_role('button', name='Remind me then').click(); expect(p.locator('#list .it', has_text='Maya')).to_have_count(0); p.locator('#nav .ni', has_text='Reminders').click(); expect(p.locator('#list .it', has_text='Maya')).to_be_visible(); ok('remind me later')
    p.evaluate("document.querySelectorAll('#nav .ni')[0].click()"); p.locator('#list .it', has_text='Rosa').last.click(); p.get_by_role('button', name='Add', exact=True).click(); p.locator('.menu button', has_text='Introduce someone').click(); p.locator('.sheet .pick button', has_text='Leo').click(); expect(p.locator('.card2', has_text='Leo')).to_be_visible(); ok('introduce someone')
    p.locator('.pc textarea').fill('<img src=x onerror=alert(1)> **b** `c` https://a.example/x). javascript:alert(1)'); p.keyboard.press('Enter'); t = p.locator('.bm.me .tx').last; assert t.locator('img').count() == 0 and t.locator('a').count() == 1 and t.locator('a').get_attribute('href') == 'https://a.example/x' and t.locator('strong').count() == 1; ok('formatting is safe')
    p.keyboard.press('Escape'); p.keyboard.press('n'); p.get_by_label('Who').fill('@sam'); p.get_by_role('button', name='Start').click(); p.locator('.pc textarea').fill('Hello Sam'); p.keyboard.press('Enter'); expect(p.locator('.meta', has_text='Making a stamp')).to_be_visible(); expect(p.locator('.tx', has_text='Your stamp got you through')).to_be_visible(timeout=60000); ok('writing to a stranger in practice mode shows a real stamp')
    # with other windows' sizes nothing sticks out
    for w, h in ((320, 600), (390, 800), (768, 1000), (1024, 700), (1920, 1000)):
        p.set_viewport_size({'width': w, 'height': h}); tour(p, lambda name: bad.append(f'{w} {name} too wide') if p.evaluate("document.documentElement.scrollWidth>innerWidth+1||[...document.querySelectorAll('.pane .scroll,.rows')].some(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1)") else None)
    assert not bad, bad[:8]; ok('fits from 320 to 1920 wide')
    b.close()
print(f'{n} more page checks pass')
