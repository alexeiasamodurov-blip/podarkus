import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {parseGenerated} from '../worker/generation.js';
import {createHandler} from '../worker/service.js';
import {mountAi} from '../src/ai-ui.js';
const answers={recipient:'Подруге',occasion:'День рождения',age_group:'adult',budget:5000,style:'balanced',interests:'Рисует акварелью',exclude:'',gift_kind:'item',exclude_codes:[]};
const idea={title:'Папка для акварельных этюдов в поездке',description:'Защитит готовые рисунки при перевозке.',reason:'Для акварели на прогулках.',price_min:500,price_max:1800,gift_kind:'item',tags:['art'],flags:['paper'],age_groups:['teen','adult','senior']};
const output=(ideas=[idea])=>({response:{ideas,summary:'Идеи для творчества',questions:[]}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('AI generates independent ideas with server-built search links and estimated prices',()=>{
  const result=parseGenerated(output([{...idea,search_url:'javascript:alert(1)'},idea]),answers);
  assert.equal(result.items.length,1);assert.equal(result.items[0].title,idea.title);
  assert.equal(result.items[0].source,'ai');assert.equal(result.items[0].estimated,true);
  assert(result.items[0].search_url.startsWith('https://yandex.ru/search/?text='));
});
test('invalid model data, over-budget prices, incompatible age, and forbidden kinds are rejected',()=>{
  for(const invalid of [{price_max:99999},{price_min:-1},{price_max:'1800'},{age_groups:['child']},{gift_kind:'certificate'},{title:'https://evil.test'},{flags:['invented']},{tags:['invented']}]) {
    assert.equal(parseGenerated(output([{...idea,...invalid}]),answers).items.length,0,JSON.stringify(invalid));
  }
});
test('known exclusions are enforced even if model omits obvious product flags',()=>{
  for(const [title,exclude_codes] of [['Шоколадный набор',['allergy']],['Ароматная свеча',['fragrance']],['Букет цветов',['flowers']],['Часы для рисования',['superstition']],['Кружка художника',['mugs']],['Книга о живописи',['books']]]){
    assert.equal(parseGenerated(output([{...idea,title,flags:[]}]),{...answers,exclude_codes}).items.length,0);
  }
  assert.equal(parseGenerated(output([{...idea,title:'Нож для бумаги',age_groups:['child'],flags:[]}]),{...answers,age_group:'child'}).items.length,0);
});
test('only ideas from the current AI answer appear, without extra products or reordering',()=>{
  const result=parseGenerated(output([idea,{...idea,title:'Чехол для кистей',price_max:700},idea]),answers);
  assert.deepEqual(result.items.map(i=>i.title),[idea.title,'Чехол для кистей']);
  assert.equal(result.ai.count,2);
  assert(!('catalog_count' in result));
  assert.throws(()=>parseGenerated({response:'broken'},answers));
  assert.throws(()=>parseGenerated(output([]),answers));
  const empty=parseGenerated({response:{ideas:[],questions:['Где обычно рисует?']}},answers);
  assert.deepEqual(empty.items,[]); assert.equal(empty.ai.questions.length,1);
});
test('negative interests, free text and chosen format filter the model output',()=>{
  for (const change of [{exclude:'не дарить папки'},{interests:'не любит рисование'},{gift_kind:'experience'}]) {
    assert.equal(parseGenerated(output(),{...answers,...change}).items.length,0);
  }
});
test('legacy mode still generates ideas without giving the model any candidates',async()=>{
  const handler=createHandler({verifyToken:async()=>({sub:'test-user'})});
  let calls=0;
  const env={ALLOWED_ORIGIN:'https://site.test',FIREBASE_PROJECT_ID:'project',USER_LIMIT:{limit:async()=>({success:true})},AI:{run:async(model,input)=>{
    calls++;const payload=JSON.parse(input.messages[1].content);
    assert.deepEqual(Object.keys(payload).sort(),['answers','clarification']);assert(!('candidates' in payload));
    return {response:{box:{...idea,title:'Бокс из своих рисунков',contents:[{name:'Эскиз',price:0},{name:'Письмо',price:0}],packaging:{name:'Своя коробка',price:0}},ideas:[],questions:[]}};
  }}};
  const request=new Request('https://worker.test/recommend',{method:'POST',headers:{Origin:env.ALLOWED_ORIGIN,Authorization:'Bearer '+'a'.repeat(60),'Content-Type':'application/json'},body:JSON.stringify({mode:'ai-first',answers:{...answers,budget:1}})});
  const response=await handler(request,env), data=await response.json();
  assert.equal(response.status,200);assert.equal(calls,1);assert(data.ai.generated);assert.equal(data.items[0].source,'ai');
});
function ui(options={}){
  const dom=new JSDOM('<dialog id="quiz-dialog" open><div id="quiz-result"></div></dialog>'),doc=dom.window.document,shown=[];
  const controller=mountAi({doc,endpoint:'https://worker.test',getToken:async()=>'token',showResults:(...args)=>shown.push(args),...options});
  return {dom,doc,shown,controller};
}
test('default search waits for AI and never shows catalogue cards ahead of its answer',async()=>{
  let resolve,request;
  const f=ui({fetcher:(url,options)=>{request=JSON.parse(options.body);return new Promise(r=>resolve=r);}});
  const task=f.controller.search(answers);await tick();
  assert.equal(request.mode,'ai-only');assert.equal(f.shown.length,0);assert.equal(f.doc.querySelectorAll('article').length,0);
  const result=parseGenerated(output(),answers);resolve(Response.json(result));await task;
  assert.equal(f.shown.length,1);assert.equal(f.shown[0][0].items[0].source,'ai');
});
test('identity timeout shows retry and no gifts',async()=>{
  const f=ui({getToken:()=>new Promise(()=>{}),timeoutMs:10});void f.controller.search(answers);
  await new Promise(r=>setTimeout(r,30));assert.equal(f.shown.length,0);assert.match(f.doc.body.textContent,/не успел/);assert(f.doc.querySelector('[data-ai-retry]'));
});
test('a late old response cannot overwrite a newer search',async()=>{
  const pending=[];const f=ui({fetcher:()=>new Promise(resolve=>pending.push(resolve))});
  const first=f.controller.search(answers);await tick();const second=f.controller.search({...answers,budget:4000});await tick();
  const data=parseGenerated(output(),answers);
  pending[1](Response.json(data));await second;pending[0](Response.json(data));await first;
  assert.equal(f.shown.length,1);assert.equal(f.shown[0][1].budget,4000);
});
test('real questionnaire has no local gift data and submits exclusively to AI',async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://site.test'}),win=dom.window,doc=win.document;
  win.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  doc.querySelector('[data-quiz]').click();await tick();
  const result=parseGenerated(output(),answers);
  win.podarkusResults.show(result,answers,result.ai);
  const cards=[...doc.querySelectorAll('.result-card')];
  assert.equal(cards[0].dataset.source,'ai');assert.equal(cards.length,1);
  assert(!win.podarkusResults.local);
  doc.querySelector('#seller-info').click();
  assert(doc.querySelector('#seller-links').open);
  const faq=doc.querySelector('#seller-links').textContent;
  assert.match(faq,/Продавцы смогут оплатить размещение объявления/);
  assert.match(faq,/реферальные ссылки/i);
  assert.match(faq,/комиссию за покупку/);
  assert.match(faq,/За сам переход комиссии не будет/);
  assert.match(doc.querySelector('#plans').textContent,/реферальными ссылками/);
  assert.match(doc.querySelector('#quiz-result').textContent,/реферальные ссылки продавцов/);
  const target=new URL(cards[0].querySelector('a').href);
  assert.equal(target.origin,'https://yandex.ru');
  assert.deepEqual([...target.searchParams.keys()],['text']);
  assert.doesNotMatch(html,/createPodarkusLocal|gift_count|из базы|базой|1 537|без входа/i);
  assert.deepEqual(Object.keys(JSON.parse(doc.querySelector('#quiz-options').textContent)),['questions','exclusions']);
  let called=0;win.podarkusAi={search:async()=>{called++;}};
  // Exercise the real questionnaire rather than merely inspect source text.
  doc.querySelectorAll('#quiz-result > .button')[0].click();
  for(let i=0;i<6;i++){
    for(const el of doc.querySelectorAll('#quiz-content [name]')){
      if(el.type==='checkbox')continue;
      if(el.name==='recipient')el.value=answers.recipient;
      if(el.name==='occasion')el.value=answers.occasion;
      if(el.name==='budget')el.value='5000';
      if(el.name==='style')el.value='balanced';
      if(el.name==='interests')el.value=answers.interests;
    }
    if(i===5){assert.equal(doc.querySelector('#next').textContent,'Подобрать с ИИ');assert.match(doc.querySelector('#quiz-content').textContent,/Cloudflare/);}
    doc.querySelector('#quiz-form').dispatchEvent(new win.Event('submit',{cancelable:true}));await tick();
  }
  assert.equal(called,1);dom.window.close();
});

test('mixed legacy responses cannot inject ready-made ideas into the new site',async()=>{
  const data=parseGenerated(output(),answers);
  data.items.push({...data.items[0],source:'catalog'});data.ai.count++;
  const f=ui({fetcher:async()=>Response.json(data)});
  await f.controller.search(answers);
  assert.equal(f.shown.length,0);assert(f.doc.querySelector('[data-ai-retry]'));
});
test('retry after sign-in preserves answers and clarification',async()=>{
  let signed=false;
  const f=ui({getToken:async()=>signed?'token':null,fetcher:async(url,opts)=>{
    const body=JSON.parse(opts.body);
    assert.deepEqual(body.answers,answers);
    assert.equal(body.clarification,'Рисует на улице');
    return Response.json(parseGenerated(output(),answers));
  }});
  await f.controller.search(answers,'Рисует на улице');
  assert.equal(f.shown.length,0);signed=true;f.doc.querySelector('[data-ai-retry]').click();
  await tick();assert.equal(f.shown.length,1);
});
