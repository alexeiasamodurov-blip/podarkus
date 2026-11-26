import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {parseGenerated,withSupplements} from '../worker/generation.js';
import {createHandler} from '../worker/service.js';
import {createPodarkusLocal} from '../worker/catalog-engine.js';
import {mountAi} from '../src/ai-ui.js';
import source from '../worker/catalog.json' with {type:'json'};
const answers={recipient:'Подруге',occasion:'День рождения',age_group:'adult',budget:5000,style:'balanced',interests:'Рисует акварелью',exclude:'',gift_kind:'item',exclude_codes:[]};
const idea={title:'Папка для акварельных этюдов в поездке',description:'Защитит готовые рисунки при перевозке.',reason:'Для акварели на прогулках.',price_min:500,price_max:1800,gift_kind:'item',tags:['art'],flags:['paper'],age_groups:['teen','adult','senior']};
const output=(ideas=[idea])=>({response:{ideas,summary:'Идеи для творчества',questions:[]}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('AI generates independent ideas with server-built search links and estimated prices',()=>{
  const result=parseGenerated(output([{...idea,search_url:'javascript:alert(1)'},idea]),answers);
  assert.equal(result.items.length,1);assert.equal(result.items[0].title,idea.title);
  assert(!source.gifts.some(g=>g.title===idea.title));
  assert.equal(result.items[0].source,'ai');assert.equal(result.items[0].estimated,true);
  assert(result.items[0].search_url.startsWith('https://yandex.ru/search/?text='));
});
test('invalid model data, over-budget prices, incompatible age, and forbidden kinds are rejected',()=>{
  for(const invalid of [{price_max:99999},{price_min:-1},{price_max:'1800'},{age_groups:['child']},{gift_kind:'certificate'},{title:'https://evil.test'},{flags:['invented']},{tags:['invented']}]) {
    assert.throws(()=>parseGenerated(output([{...idea,...invalid}]),answers),JSON.stringify(invalid));
  }
});
test('known exclusions are enforced even if model omits obvious product flags',()=>{
  for(const [title,exclude_codes] of [['Шоколадный набор',['allergy']],['Ароматная свеча',['fragrance']],['Букет цветов',['flowers']],['Часы для рисования',['superstition']],['Кружка художника',['mugs']],['Книга о живописи',['books']]]){
    assert.throws(()=>parseGenerated(output([{...idea,title,flags:[]}]),{...answers,exclude_codes}));
  }
  assert.throws(()=>parseGenerated(output([{...idea,title:'Нож для бумаги',age_groups:['child'],flags:[]}]),{...answers,age_group:'child'}));
});
test('database supplements follow all AI items and exact duplicates are omitted',()=>{
  const local=createPodarkusLocal(source).recommend(answers);
  const generated={items:[{...local.items[0],source:'ai',estimated:true}],summary:'Тест',questions:[]};
  const result=withSupplements(generated,answers);
  assert.equal(result.items[0].source,'ai');assert.equal(result.ai.count,1);
  assert(result.items.slice(1).every(g=>g.source==='catalog'));
  assert.equal(result.items.length,new Set(result.items.map(g=>g.title)).size);
  assert(result.items.length<=4);assert.equal(result.catalog_count,1537);
});
test('AI-first request sends answers, never catalogue candidates, and still runs without database matches',async()=>{
  const catalogue=createPodarkusLocal(source,true);
  const handler=createHandler({catalogue,verifyToken:async()=>({sub:'test-user'})});
  let calls=0;
  const env={ALLOWED_ORIGIN:'https://site.test',FIREBASE_PROJECT_ID:'project',USER_LIMIT:{limit:async()=>({success:true})},AI:{run:async(model,input)=>{
    calls++;const payload=JSON.parse(input.messages[1].content);
    assert.deepEqual(Object.keys(payload).sort(),['answers','clarification']);assert(!('candidates' in payload));
    return output([{...idea,price_min:0,price_max:1,title:'Самодельный конверт для рисунка'}]);
  }}};
  const request=new Request('https://worker.test/recommend',{method:'POST',headers:{Origin:env.ALLOWED_ORIGIN,Authorization:'Bearer '+'a'.repeat(60),'Content-Type':'application/json'},body:JSON.stringify({mode:'ai-first',answers:{...answers,budget:1}})});
  const response=await handler(request,env), data=await response.json();
  assert.equal(response.status,200);assert.equal(calls,1);assert(data.ai.generated);assert.equal(data.items[0].source,'ai');
});
function ui(options={}){
  const dom=new JSDOM('<dialog id="quiz-dialog" open><div id="quiz-result"></div></dialog>'),doc=dom.window.document,shown=[];
  const controller=mountAi({doc,endpoint:'https://worker.test',getToken:async()=>'token',showResults:(...args)=>shown.push(args),localResults:a=>createPodarkusLocal(source).recommend(a),...options});
  return {dom,doc,shown,controller};
}
test('default search waits for AI and never shows catalogue cards ahead of its answer',async()=>{
  let resolve,request;
  const f=ui({fetcher:(url,options)=>{request=JSON.parse(options.body);return new Promise(r=>resolve=r);}});
  const task=f.controller.search(answers);await tick();
  assert.equal(request.mode,'ai-first');assert.equal(f.shown.length,0);assert.equal(f.doc.querySelectorAll('article').length,0);
  const result=withSupplements(parseGenerated(output(),answers),answers);resolve(Response.json(result));await task;
  assert.equal(f.shown.length,1);assert.equal(f.shown[0][0].items[0].source,'ai');
});
test('timeout while connecting identity returns database fallback, not a stuck loader',async()=>{
  const f=ui({getToken:()=>new Promise(()=>{}),timeoutMs:10});void f.controller.search(answers);
  await new Promise(r=>setTimeout(r,30));assert.equal(f.shown.length,1);assert.match(f.shown[0][2].notice,/не успел/);
});
test('a late old response cannot overwrite a newer search',async()=>{
  const pending=[];const f=ui({fetcher:()=>new Promise(resolve=>pending.push(resolve))});
  const first=f.controller.search(answers);await tick();const second=f.controller.search({...answers,budget:4000});await tick();
  const data=withSupplements(parseGenerated(output(),answers),answers);
  pending[1](Response.json(data));await second;pending[0](Response.json(data));await first;
  assert.equal(f.shown.length,1);assert.equal(f.shown[0][1].budget,4000);
});
test('actual page labels AI and catalogue separately, and questionnaire chooses AI by default',async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://site.test'}),win=dom.window,doc=win.document;
  win.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  doc.querySelector('[data-quiz]').click();await tick();
  const result=withSupplements(parseGenerated(output(),answers),answers);
  win.podarkusResults.show(result,answers,result.ai);
  const cards=[...doc.querySelectorAll('.result-card')];
  assert.equal(cards[0].dataset.source,'ai');assert(cards.slice(1).every(c=>c.dataset.source==='catalog'));
  assert.deepEqual([...doc.querySelectorAll('.result-group-title')].map(e=>e.textContent),['Персональные идеи ИИ','Дополнительно из базы']);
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
