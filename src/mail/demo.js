// Practice mode: real encryption and a real relay, all inside this page, with pretend people.
import { Mail, MemStore } from './engine.js';
import { memNet } from './net.js';
import { mineStamp, PRICE } from './wire.js';
import { newWallet } from '../vault-core.js';

export const DEMO_RELAY = 'https://practice.invalid';
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const PEOPLE = {
  Maya: ['That works for me 👍', 'Ha, love it.', 'Can you send me the address?', 'On my way!', 'I\'ll bring the coffee ☕', 'Let me check and get back to you.'],
  Leo: ['Got it, thanks.', 'Two pallets came in this morning.', 'Will do before noon.', 'Yes, all counted.'],
  Rosa: ['¡Perfecto!', 'See you there.', 'Sounds lovely 🌿'],
};
export async function startDemo({ onStep, mine, hooks }) {
  const net = memNet({ delay: 25 }), relays = [DEMO_RELAY], quick = async (to, root, price, now) => mineStamp(to, root, Math.min(price, 4000), now);
  const cheap = async (...a) => quick(...a);
  const bots = {};
  const make = async (name, m = cheap, h = {}) => { const e = new Mail({ wallet: newWallet(), store: new MemStore(), relays, net, mine: m, ...h }); await e.open(); await e.join({ name, onStep: name === 'You' ? onStep : undefined }); e.self.settings.undo = 0; await e.start(); return e; };
  const me = await make('You', mine, hooks);
  me.self.settings.undo = 5; me.self.name = 'You'; me.self.first = false; await me.saveSelf();
  const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) await later(15); };
  for (const n of Object.keys(PEOPLE)) {
    const b = bots[n] = await make(n); await me.setPrice(4); await b.setPrice(4);
    b.dm(me.me); b.sendChat('d:' + me.me, { text: { Maya: 'Hi! It\'s Maya. This is so much nicer than email.', Leo: 'Morning. Leo from the warehouse here.', Rosa: 'Hello, it\'s Rosa 🌿' }[n] });
    await until(() => me.contact(b.me)); me.accept(b.me); await until(() => b.contact(me.me)?.pass && b.contact(me.me).state === 'friend');
    let i = 0;
    b.onNew = async (m, v) => {
      if (m.kind === 'invite') { await later(900); b.joinGroup(v.id); return; }
      if (v.kind === 'group' && Math.random() < 0.55) return;
      await later(700); b.read(v.id); await later(500);
      if (m.li) { await later(1400); b.listDo(m.id, { k: m.li.i[0].k, d: 1 }); return; }
      if (m.ev) { await later(1200); b.vote(m.id, 0); }
      if (m.kind === 'msg') { b.isTyping(v.id); await later(1600); if (!b.convs.has(v.id)) return; if (/\?$/.test(m.x) || i % 3 !== 2) b.sendChat(v.id, { text: PEOPLE[n][i++ % PEOPLE[n].length] }); else { i++; b.react(m.id, ['👍', '❤️', '😂'][i % 3]); } }
      else { await later(1600); b.sendLetter({ to: [m.from], cc: [...m.tos, ...m.cc].filter((a) => a !== b.me && b.contact(a)?.pass), su: /^re:/i.test(m.su) ? m.su : `Re: ${m.su}`, text: `Hi,\n\nThanks for your letter. ${PEOPLE[n][i++ % PEOPLE[n].length]}\n\n${n}`, th: v.id.slice(2, 34), re: m.id }); }
    };
  }
  const { Maya, Leo, Rosa } = bots, d = 'd:' + me.me;
  Maya.sendChat(d, { text: 'Are we still on for **Saturday**?' });
  Leo.sendLetter({ to: [me.me], su: 'Saturday\'s delivery', text: 'Hi,\n\nThe truck comes at *9:30* on Saturday, not 11. Three things to know:\n\n- Dock 2 is closed, use dock 4\n- 14 boxes, two of them heavy\n- The driver needs a signature\n\nThe list is attached.\n\nLeo', files: [await Leo.attach({ name: 'delivery-list.txt', type: 'text/plain', bytes: new TextEncoder().encode('Dock 4, Saturday 9:30\n14 boxes\nSignature needed\n') })] });
  await until(() => [...me.msgs.values()].some((m) => m.su));
  Rosa.sendLetter({ to: [me.me], su: 'Garden notes from last week', text: 'Dear friend,\n\nThe calendula is up and the first **chamomile** flowers opened on Tuesday. Come and see them before the rain does.\n\nWarmly,\nRosa' });
  await until(() => [...me.msgs.values()].filter((m) => m.su).length > 1);
  const nova = bots.Nova = await make('Nova'); nova.dm(me.me); nova.sendChat(d, { text: 'Hi, we haven\'t met. I found your address on the BrowserCoin Discord and wanted to ask about your garden project.' });
  await until(() => me.contact(nova.me));
  nova.onNew = async (m, v) => { await later(2000); nova.read(v.id); nova.sendChat(v.id, { text: 'Thank you for answering!' }); };
  // A mailbox you can write to as a stranger, to see a real stamp being made.
  const sam = bots.Sam = await make('Sam'); await sam.claimName('sam'); await sam.setPrice(PRICE.light);
  sam.onNew = async (m, v) => { await later(1500); sam.accept(m.from); await later(1200); if (v.kind === 'dm') sam.sendChat(v.id, { text: 'Hello! Your stamp got you through. From now on we can write for free.' }); };
  await me.setPrice(PRICE.light);
  me.demo = { net, bots };
  return me;
}
