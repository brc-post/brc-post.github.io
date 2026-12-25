"""BRC Mail 0.4: cards for the other tools, everyday features. Two people, one on a phone."""
import json, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from playwright.sync_api import sync_playwright
PULSE = 'https://pb-hash.github.io/brc-pulse/'
srv = start(); A = B = None
try:
  with sync_playwright() as pw:
   try:
    b = getattr(pw, ENGINE).launch(); A = P(b, 'Ana', viewport={'width': 1360, 'height': 850}).make(); B = P(b, 'Ben', **PHONE).make(); friends(A, B); ok(f'two mailboxes meet ({ENGINE})')
    # paying what was asked for, with the chain left to Pulse
    A.add('Ask for BRC'); A.p.get_by_label('Amount in BRC').fill('12.5'); A.p.get_by_label('Your coin address').fill('ab' * 32); A.p.get_by_label('What it is for').fill('Seeds'); A.p.locator('.sheet .btn.main').click()
    B.p.get_by_role('button', name="I've paid").click(); B.p.get_by_label('Payment link').fill('block 77'); B.p.locator('.sheet .btn.main').click(); expect(B.p.get_by_text("isn't a payment link")).to_be_visible(); B.p.get_by_label('Payment link').fill(PULSE + '#block=123456&p=7'); B.p.locator('.sheet .btn.main').click()
    c = A.p.locator('.card2', has_text='A payment on the chain'); expect(c).to_be_visible(); assert c.locator('a').get_attribute('href') == f"{PULSE}#block=123456&p=7&to={'ab' * 32}&amt=12.5"; A.shot('pay'); B.shot('pay-phone'); c.get_by_role('button', name='It arrived').click(); expect(B.p.locator('.tag', has_text='They say it arrived')).to_be_visible(); expect(A.p.locator('.tag', has_text='You marked this as paid')).to_be_visible(); ok('ask for BRC, answer with the payment, mark it as arrived')
    # what the other tools make
    mk = json.loads(subprocess.run(['node', '--input-type=module', '-e', f"import * as L from './build/mail-links.mjs'; const w=L.newWallet(); console.log(JSON.stringify([L.sealedToLink(L.sealNote('{A.addr}','sealed hello',w).armored), L.signedToLink(L.signMessage(w,'I promise').armored)]))"], capture_output=True, text=True, check=True).stdout)
    B.paste('Look: ' + mk[0]); c = A.p.locator('.card2', has_text='A sealed letter'); c.get_by_role('button', name='Open it here').click(); expect(c).to_contain_text('sealed hello'); expect(c).to_contain_text('Signed by'); expect(B.p.locator('.card2', has_text='A sealed letter')).to_contain_text('Only this mailbox can open it'); ok('a letter sealed in BRC Post opens inside Mail, only for its owner')
    B.paste(mk[1]); expect(A.p.locator('.card2', has_text='A signed message')).to_contain_text('I promise'); B.paste(mk[1][:-60]); expect(A.p.locator('.card2', has_text='A damaged link')).to_be_visible(); ok('signed messages are checked here; damaged links say so'); A.shot('cards'); B.shot('cards-phone')
    A.p.evaluate(f"location.hash='#to={B.addr}&' + '{mk[0].split('#')[1]}'"); expect(A.p.locator('.pc textarea')).to_have_value(re.compile('#letter=')); A.p.locator('.pc textarea').fill(''); ok('BRC Post hands over a letter: it waits in the box, and nothing is sent by itself')
    # everyday things in a chat
    A.p.keyboard.press('Escape'); A.home(); A.row('Ben').click(); A.p.wait_for_selector('.pc textarea')
    A.add('Invite to something'); A.p.get_by_label('What', exact=True).fill('Dinner'); A.p.get_by_label('Where').fill('Boquete; upstairs'); A.p.locator('.sheet .btn.main').click(); c = B.p.locator('.ev'); expect(c).to_contain_text('Boquete'); c.get_by_role('button', name='Maybe').click(); expect(A.p.locator('.ev .rsvp button', has_text='Maybe')).to_contain_text('1'); A.home('Coming up'); expect(A.row('Dinner')).to_be_visible(); A.row('Dinner').click()
    with A.p.expect_download() as d: A.p.locator('.ev').get_by_role('button', name='Add to my calendar').click()
    ics = open(d.value.path(), newline='').read(); assert 'SUMMARY:Dinner' in ics and 'LOCATION:Boquete\\; upstairs' in ics and ics.count('BEGIN:VEVENT') == 1 and all(len(x.encode()) <= 75 for x in ics.split('\r\n')), ics; B.shot('event-phone'); ok('an invitation: answers, the list of what is coming up, a calendar file')
    B.add('Saved replies'); B.p.get_by_label('New saved reply').fill('On my way, ten minutes'); B.p.locator('.sheet .btn.main').click(); B.p.locator('.sheet .pick button.grow', has_text='On my way').click(); assert B.p.locator('.pc textarea').input_value() == 'On my way, ten minutes'; B.p.get_by_role('button', name='Send', exact=True).click(); A.sees('On my way'); ok('saved replies')
    A.on('On my way', 'Pin in this chat'); expect(B.p.locator('.pinned')).to_contain_text('On my way'); B.shot('pinned-phone'); B.p.get_by_role('button', name='Unpin').click(); expect(A.p.locator('.pinned')).to_have_count(0); ok('a pinned message, for both')
    A.type('for later'); A.add('Send later'); A.p.get_by_label('When').fill(time.strftime('%Y-%m-%dT%H:%M', time.localtime(time.time() + 86400))); A.p.get_by_role('button', name='Send at this time').click(); A.home('Waiting to go'); expect(A.row('for later')).to_be_visible(); A.shot('waiting'); A.p.locator('#list .wt').get_by_role('button', name='More').click(); A.menu('Send now'); B.sees('for later'); ok('messages that wait are listed, and can go now')
    # the list: choosing several, swiping, jumping
    A.home(); A.p.keyboard.press('Control+k'); A.p.get_by_label('Go to').last.fill('ben'); A.p.keyboard.press('Enter'); A.p.wait_for_selector('.pc textarea'); assert A.p.locator('.ph h2').inner_text() == 'Ben'; ok('Ctrl+K goes to a person')
    B.home(); B.p.locator('.fab').click(); B.menu('Notes to myself'); B.say('buy seeds'); B.home(); B.p.locator('.lh').get_by_role('button', name='Select', exact=True).click(); B.p.locator('.selbar').get_by_role('button', name='All').click(); expect(B.p.locator('.selbar')).to_contain_text('2 selected'); B.shot('select-phone'); assert B.p.evaluate('document.documentElement.scrollWidth') <= 390; B.p.locator('.selbar').get_by_role('button', name='Archive').click(); expect(B.p.locator('#list .it')).to_have_count(0); B.p.locator('.toast').get_by_role('button', name='Undo').click(); expect(B.p.locator('#list .it')).to_have_count(2); ok('choose several, archive them, undo; notes to myself')
    drag = """([sel, dx, dy])=>{const n=[...document.querySelectorAll('#list .it')].find(x=>x.textContent.includes(sel)),r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+20;const f=(t,x,y)=>{const e=new Event(t,{bubbles:true});e.touches=t==='touchend'?[]:[{clientX:x,clientY:y}];n.dispatchEvent(e)};f('touchstart',x,y);for(let i=1;i<=8;i++)f('touchmove',x+dx*i/8,y+dy*i/8);f('touchend')}"""
    B.p.evaluate(drag, ['Ana', 130, 0]); expect(B.p.locator('#list .it.un', has_text='Ana')).to_be_visible(); time.sleep(.8); B.p.evaluate(drag, ['Ana', 40, 90]); assert B.p.locator('#list .it').count() == 2; B.p.evaluate(drag, ['Ana', -130, 0]); expect(B.p.locator('#list .it', has_text='Ana')).to_have_count(0); B.p.locator('.toast').last.get_by_role('button', name='Undo').click(); expect(B.row('Ana')).to_be_visible(); time.sleep(.8); B.row('Ana').tap(); B.p.wait_for_selector('.pc textarea'); B.say('typed after swiping'); A.sees('typed after swiping'); ok('swipe: right for unread, left to archive; scrolling past does neither; typing still works')
    # letters: a reminder if nobody answers, paper
    A.p.locator('#nav .btn').click(); A.menu('New letter'); A.p.get_by_label('To', exact=True).fill('Ben'); A.p.get_by_label('To', exact=True).press('Enter'); A.p.get_by_label('Subject', exact=True).fill('An offer'); A.p.locator('.compose > textarea').fill('Dear Ben,\n\n**Two** pallets.'); A.p.get_by_role('button', name='Remind me if nobody answers').click(); A.p.get_by_role('button', name='After 3 days').click(); A.p.get_by_role('button', name='Send', exact=True).click(); B.home(); expect(B.row('An offer')).to_be_visible(timeout=30000); A.home('Sent letters'); A.row('An offer').click()
    A.p.evaluate("()=>{window.print=()=>{window.printed=document.querySelector('#paper').innerText}}"); A.p.locator('.let').get_by_role('button', name='More').click(); A.menu('Print this letter'); time.sleep(.5); t = A.p.evaluate('window.printed'); assert 'An offer' in t and 'Two pallets' in t and 'Ben' in t, t
    if ENGINE == 'chromium': A.p.emulate_media(media='print'); assert A.p.evaluate("getComputedStyle(document.querySelector('#app')).display") == 'none' and A.p.locator('#paper').is_visible(); A.shot('paper'); A.p.emulate_media(media='screen')
    ok('a letter with a reminder, and on paper')
    A.p.keyboard.press('Escape'); A.p.keyboard.press('Escape'); A.p.locator('#nav .btn').click(); A.menu('New group'); A.p.get_by_label('Name of the group').fill('Garden'); A.p.locator('.sheet .pick button', has_text='Ben').click(); A.p.get_by_role('button', name='Make the group').click(); A.p.wait_for_selector('.pc textarea')
    B.home('Requests'); B.row('Garden').click(); B.p.get_by_role('button', name='Join').click(); B.p.wait_for_selector('.pc textarea'); B.say('hello garden'); A.sees('hello garden'); f = A.p.locator('.pc textarea'); f.click(); A.p.keyboard.type('hi @be'); expect(A.p.locator('.sug.at button')).to_have_count(1); A.p.keyboard.press('Enter'); assert f.input_value() == 'hi @Ben '; A.p.keyboard.type('can you water?'); A.p.keyboard.press('Enter'); expect(B.p.locator('.bm .tag', has_text='Names you')).to_be_visible(); ok('@ offers names in a group, and says when it is you')
    A.p.locator('.ph .id').click(); A.p.get_by_role('button', name='Choose someone').click(); A.p.locator('.sheet .pick button', has_text='Ben').click(); A.p.locator('.sheet').get_by_role('button', name='Hand it over').click(); B.p.locator('.ph .id').click(); expect(B.p.get_by_label('Name of the group')).to_be_visible(); expect(A.p.get_by_role('button', name='Choose someone')).to_have_count(0); ok('a group handed to someone else')
    b.close()
   except Exception:
    for x in (A, B):
      try: x.shot('fail-' + x.name)
      except Exception: pass
    raise
  assert not errs, errs
  print(f'{count[0]} next page checks pass')
except Exception:
  print('ERRS', errs[:6]); raise
finally: srv.kill()
