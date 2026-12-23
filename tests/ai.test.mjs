import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { generateKeyPair, SignJWT } from 'jose';
import { createHandler } from '../worker/service.js';
import { verifyFirebaseToken } from '../worker/index.js';
import { mountAi } from '../src/ai-ui.js';

const answers = {
  recipient: 'Маме',
  occasion: 'День рождения',
  style: 'balanced',
  budget: 5000, interests: 'рисование акварелью', exclude: '', age_group: 'adult'
};
const origin = 'https://alexeiasamodurov-blip.github.io';
const token = 'test.'.repeat(20);
function setup(options = {}) {
  let calls = 0;
  const env = {
    ALLOWED_ORIGIN: origin, FIREBASE_PROJECT_ID: 'test-project',
    USER_LIMIT: { async limit() { return { success: !options.limited }; } },
    AI: { async run(model, input) {
      calls++;
      if (options.failure) throw Error('provider unavailable');
      const sent = JSON.parse(input.messages[1].content.split('\n/no_think')[0]);
      assert(!Object.hasOwn(sent.answers, 'email'));
      assert(!sent.candidates);
      return {response:{box:{title:'Бокс художника',description:'Для рисунков',reason:'Подходит для творчества',contents:[{name:'Бумага',price:400},{name:'Кисти',price:500}],packaging:{name:'Коробка',price:100},gift_kind:'item',tags:['art'],flags:['paper'],age_groups:['adult']},ideas:[],questions:[]}};
    } }
  };
  const handler = createHandler({ verifyToken: async () => { if (options.badToken) throw Error('bad token'); return { sub: 'test-user' }; } });
  const request = (changes = {}) => new Request('https://worker.example/recommend', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...changes.headers },
    body: changes.body ?? JSON.stringify({ answers: { ...answers, email: 'must-not-be-sent@example.invalid' }, clarification: '' })
  });
  return { run: (changes) => handler(request(changes), env), handler, env, calls: () => calls };
}

test('origin and authentication checks happen before AI calls', async () => {
  for (const [options, changes, status] of [[{}, { headers: { Origin: 'https://evil.invalid' } }, 403], [{}, { headers: { Authorization: '' } }, 401], [{ badToken: true }, {}, 401]]) {
    const f = setup(options); assert.equal((await f.run(changes)).status, status); assert.equal(f.calls(), 0);
  }
});
test('invalid, oversized and unsupported input never reaches AI', async () => {
  for (const body of ['{', JSON.stringify({ answers: { ...answers, budget: -1 } }), JSON.stringify({ answers, clarification: 'x'.repeat(801) }), 'x'.repeat(16001)]) {
    const f = setup(); assert.equal((await f.run({ body })).status, 400); assert.equal(f.calls(), 0);
  }
});
test('user rate limit and provider errors return clear failure codes', async () => {
  const limited = setup({ limited: true }); assert.equal((await limited.run()).status, 429); assert.equal(limited.calls(), 0);
  assert.equal((await setup({ failure: true }).run()).status, 503);
});
test('authorized recommendation returns only generated ideas', async () => {
  const f = setup(), response = await f.run(), result = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert(result.ai.used); assert.equal(result.items.length, 1); assert(result.items[0].search_url.startsWith('https://yandex.ru/search/'));
  assert.equal(f.calls(), 1);
});
test('if all ideas exceed the budget there are no substitutes',async()=>{
  const f=setup(),response=await f.run({body:JSON.stringify({answers:{...answers,budget:1}})});
  const result=await response.json();
  assert.equal(response.status,200);assert.deepEqual(result.items,[]);assert.equal(result.ai.count,0);
  assert(result.empty_message);assert.equal(f.calls(),2);
});
test('Firebase token checks signature, issuer, audience, expiry and issue time', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const now = Math.floor(Date.now() / 1000);
  const sign = (changes = {}, key = privateKey) => new SignJWT({ sub: 'test-user', iss: 'https://securetoken.google.com/project', aud: 'project', iat: now, exp: now + 3600, auth_time: now, ...changes }).setProtectedHeader({ alg: 'RS256' }).sign(key);
  assert.deepEqual(await verifyFirebaseToken(await sign(), 'project', publicKey), { sub: 'test-user' });
  for (const changes of [{ aud: 'other' }, { iss: 'https://evil.invalid' }, { exp: now - 60 }, { iat: now + 100 }, { auth_time: now + 100 }, { sub: '' }]) {
    await assert.rejects(verifyFirebaseToken(await sign(changes), 'project', publicKey));
  }
  const other = await generateKeyPair('RS256');
  await assert.rejects(verifyFirebaseToken(await sign({}, other.privateKey), 'project', publicKey));
});

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function ui(options = {}) {
  const dom = new JSDOM('<dialog id="quiz-dialog" open><div id="quiz-result"><article>Обычные подарки</article></div></dialog>');
  const doc = dom.window.document, shown = [];
  mountAi({ doc, endpoint: 'https://worker.example', getToken: async () => 'test', showResults: (...args) => shown.push(args), ...options });
  doc.dispatchEvent(new dom.window.CustomEvent('podarkus-results', { detail: { answers, result: {}, ai: options.ai } }));
  return { dom, doc, shown, button: doc.querySelector('.ai-panel .button') };
}
test('logged-out user is prompted to sign in without sending answers', async () => {
  let calls = 0; const f = ui({ getToken: async () => null, fetcher: async () => { calls++; } });
  f.button.click(); await tick(); assert.equal(calls, 0); assert.match(f.doc.body.textContent,/Войдите в аккаунт/);
  assert.equal(f.shown.length,0);
});
test('unavailable model, rate limit and validation errors offer retry without invented results', async () => {
  for(const status of [400,429,503]){
    const f=ui({fetcher:async()=>Response.json({error:'failure'},{status})});
    f.button.click(); await tick();
    assert.equal(f.shown.length,0); assert.equal(f.doc.querySelectorAll('article').length,0);
    assert(f.doc.querySelector('[data-ai-retry]'));
  }
});
test('closing dialog prevents an outstanding response replacing results', async () => {
  let resolve; const pending = new Promise(r => { resolve = r; });
  const f = ui({ fetcher: () => pending }); f.button.click(); await tick();
  f.doc.querySelector('dialog').open = false;
  f.doc.querySelector('dialog').dispatchEvent(new f.dom.window.Event('close'));
  resolve(Response.json({ items: [], ai: { used: true } })); await tick(); assert.equal(f.shown.length, 0);
});
test('editing answers prevents a stale AI response replacing the questionnaire', async () => {
  let resolve; const pending = new Promise(r => { resolve = r; });
  const f = ui({ fetcher: () => pending }); f.button.click(); await tick();
  f.doc.querySelector('#quiz-result').hidden = true;
  resolve(Response.json({ items: [], ai: { used: true } })); await tick(); assert.equal(f.shown.length, 0);
});
test('model questions are rendered as text, never executable markup', () => {
  const f = ui({ ai: { used: true, questions: ['<img src=x onerror=alert(1)>'] } });
  assert.equal(f.doc.querySelectorAll('img').length, 0); assert.match(f.doc.querySelector('.ai-questions').textContent, /<img/);
});

test('full page renders a real recorded AI response and supports another AI attempt', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const recorded = JSON.parse(await readFile(new URL('./live-ai-first-result.json', import.meta.url), 'utf8'));
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://alexeiasamodurov-blip.github.io/podarkus/' });
  const win = dom.window, doc = win.document;
  win.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  doc.querySelector('[data-quiz]').click(); await tick();
  doc.querySelector('#quiz-result').hidden = false;
  mountAi({ doc, endpoint: 'https://worker.example', getToken: async () => null,
    showResults: (...args) => win.podarkusResults.show(...args) });
  win.podarkusResults.show(recorded.result, recorded.answers, recorded.result.ai);
  assert.equal(doc.querySelector('#quiz-title').textContent, 'Подарки с помощью ИИ');
  assert.equal(doc.querySelectorAll('.result-card').length, recorded.result.items.length);
  assert(doc.querySelector('.gift-why').textContent.length > 10);
  [...doc.querySelectorAll('.ai-panel button')].find(b => b.textContent === 'Обновить идеи с ИИ').click();
  await tick();
  assert.equal(doc.querySelector('#quiz-title').textContent, 'Войдите для подбора подарков');
  assert.equal(doc.querySelectorAll('.result-card').length, 0);
  dom.window.close();
});
