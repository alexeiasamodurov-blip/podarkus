import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {parseGenerated,promptFor} from '../worker/generation.js';
import {createHandler} from '../worker/service.js';
import photos from '../worker/wrapping.json' with {type:'json'};

const answers={recipient:'Подруге',occasion:'День рождения',age_group:'teen',budget:900,style:'balanced',interests:'Фотография',exclude:'',gift_kind:'any',exclude_codes:[]};
const item={title:'Картридж для принтера',description:'Для печати снимков',reason:'Удобно в поездке',tags:['photo'],flags:['paper'],price_min:500,price_max:800,gift_kind:'item',age_groups:['teen'],wrap:'kraft',decor:'Привязать снимок к ленте'};
const box={...item,title:'Архив воспоминаний',contents:[{name:'Альбом',price:500},{name:'Наклейки',price:300}],packaging:{name:'Коробка с лентой',price:100}};
const raw=(b,ideas=[])=>({response:{box:b,ideas}});
const parse=(b,a={})=>parseGenerated(raw(b),{...answers,...a}).items;
test('box price is recalculated from unique contents plus packaging, including zero-cost DIY',()=>{
  const [gift]=parse(box);
  assert.equal(gift.price_max,900);assert.equal(gift.price_min,900);assert.equal(gift.box.total,900);
  assert.match(gift.box.contents[0].search_url,/^https:\/\/yandex\.ru\/search/);
  const free=parse({...box,contents:[{name:'Своё письмо',price:0},{name:'Рисунок',price:0}],packaging:{name:'Своя коробка',price:0}},{budget:1});
  assert.equal(free[0].box.total,0);assert(!free[0].box.packaging.search_url);
  for(const change of [{packaging:null},{packaging:{name:'Коробка',price:101}},{contents:[box.contents[0]]},{contents:[box.contents[0],box.contents[0]]},...[-1,'20',3.3].map(price=>({packaging:{name:'Коробка',price}}))])assert.deepEqual(parse({...box,...change}),[]);
});
test('box applies age and restriction checks to the entire bill and wrapping',()=>{
 for (const [name,code] of [['Шоколадные конфеты','food'],['Кружка','mugs'],['Часы','superstition'],['Браслет','jewelry'],['Острый нож','knives']]){
   const row={name,price:30};
   assert.equal(parse({...box,contents:[row,box.contents[1]]},{exclude_codes:[code]}).length,0);
   assert.equal(parse({...box,packaging:row},{exclude_codes:[code]}).length,0);
 }
 assert.equal(parse(box,{exclude:'не дарить наклейки'}).length,0);
 assert.equal(parse({...box,decor:'Положить в коробку ароматную свечу'},{exclude_codes:['candles']}).length,0);
 assert.equal(parse(box,{gift_kind:'experience'}).length,0);
 assert.equal(parse({...box,gift_kind:'experience'},{gift_kind:'experience'}).length,1);
});
test('only one box, at most three individual gifts, known photo sources and no model URLs',async()=>{
 const {items}=parseGenerated(raw({...box,wrap:'https://example.invalid/x'},[box,item,{...item,title:'Второй бокс'},{...item,title:'Альбом для фотографий'},{...item,title:'Чехол'},{...item,title:'Рамка'}]),answers);
 assert.equal(items.length,4);assert.equal(items.filter(x=>x.box).length,1);assert(items[0].box);
 for (const photo of Object.values(photos)){
   assert.equal(new URL(photo.url).hostname,'www.pexels.com');
   assert.equal((await readFile('assets/wrap-'+photo.id+'.jpg')).readUInt16BE(0),0xffd8);
 }
 assert(Object.values(photos).some(photo=>photo.id===items[0].wrap.id));
 assert.match(promptFor(answers),/TikTok и Pinterest/);
});
test('a missing or over-budget box triggers a single repair, no partial list on repeated failure',async()=>{
 for(const success of [true,false]){
   let calls=0;
   const handler=createHandler({verifyToken:async()=>({sub:'test'})});
   const req=new Request('https://worker.test/recommend',{method:'POST',headers:{Origin:'https://site.test',Authorization:'Bearer '+'a'.repeat(60),'Content-Type':'application/json'},body:JSON.stringify({answers,mode:'ai-only'})});
   const response=await handler(req,{ALLOWED_ORIGIN:'https://site.test',USER_LIMIT:{limit:async()=>({success:true})},AI:{run:async()=>raw(++calls===1?null:success?box:{...box,packaging:{name:'Лента',price:101}},[item])}});
   const data=await response.json();assert.equal(calls,2);assert.equal(data.items.length,success?2:0);assert.equal(data.ai.count,data.items.length);
 }
});
test('site shows the bill and photo, registration, revised express price, no old hero label',async()=>{
 const html=await readFile('index.html','utf8');
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://site.test/'}),d=dom.window.document;
 const data=parseGenerated(raw(box),answers);
 dom.window.podarkusResults.show(data,answers,data.ai);
 assert.equal(d.querySelectorAll('.box-list li').length,3);assert.match(d.querySelector('.box-total').textContent,/900/);
 assert.equal(d.querySelector('.wrap-example img').getAttribute('src'),'./assets/wrap-'+photos.kraft.id+'.jpg');
 assert.equal(d.querySelector('.wrap-example a').href,photos.kraft.url);
 assert.equal(d.querySelector('#register-button').textContent,'Регистрация');
 assert(!d.querySelector('.photo-label'));assert(d.querySelector('.round-stamp'));
 assert.match(d.querySelector('.plan.fast').textContent,/от 300 ₽ за услугу/);
 assert.match(d.querySelector('.plan.fast').textContent,/бронирования или срочной доставки/);
 dom.window.close();
});
