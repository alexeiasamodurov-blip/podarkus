import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {demoLogin,verifyDemoToken} from '../worker/demo.js';
import {mountDemo} from '../src/demo-ui.js';
const origin='https://alexeiasamodurov-blip.github.io';
function env(){return {ALLOWED_ORIGIN:origin,DEMO_EXPIRES_AT:new Date(Date.now()+86400000).toISOString(),DEMO_CODE_HASH:createHash('sha256').update('AB7K').digest('hex'),DEMO_SIGNING_KEY:'test-only-signing-key-never-for-production',DEMO_LIMIT:{limit:async()=>({success:true})}};}
function request(code='AB7K',site=origin){return new Request('https://worker.test/demo-login',{method:'POST',headers:{Origin:site,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify({code})});}
test('temporary code issues a signed gift-only token and expiry is enforced on server',async()=>{
 const e=env(),response=await demoLogin(request(),e);assert.equal(response.status,200);
 const data=await response.json();assert(data.expiresAt<=Date.now()+3600000);assert.equal((await verifyDemoToken(data.token,e)).sub,'demo:gift-preview');
 await assert.rejects(()=>verifyDemoToken(data.token,{...e,DEMO_SIGNING_KEY:'wrong-key'}));
 await assert.rejects(()=>verifyDemoToken(data.token,{...e,DEMO_EXPIRES_AT:'2000-01-01T00:00:00Z'}));
 assert.equal((await demoLogin(request(),{...e,DEMO_EXPIRES_AT:'2000-01-01T00:00:00Z'})).status,410);
});
test('incorrect code, cross-origin requests, large bodies and attempt limits cannot create a session',async()=>{
 const e=env();assert.equal((await demoLogin(request('ZZZZ'),e)).status,401);
 assert.equal((await demoLogin(request('AB7K','https://other.test'),e)).status,403);
 assert.equal((await demoLogin(request('A'.repeat(1000)),e)).status,401);
 assert.equal((await demoLogin(request(),{...e,DEMO_LIMIT:{limit:async()=>({success:false})}})).status,429);
});
test('demo form clears the code, persists only a scoped session and supports logout',async()=>{
 const markup=await readFile(new URL('../src/auth-dialog.html',import.meta.url),'utf8');
 const dom=new JSDOM('<button id="account-button"></button>'+markup,{url:'https://podarkus.test'}),doc=dom.window.document;
 let received;
 const session={token:'demo.signed-session',expiresAt:Date.now()+60000,accessUntil:Date.now()+86400000};
 const api=mountDemo({doc,endpoint:'https://worker.test',storage:dom.window.sessionStorage,fetcher:async(url,options)=>{received=JSON.parse(options.body);return Response.json(session);}});
 doc.querySelector('#demo-form [name=code]').value='ab7k';
 doc.querySelector('#demo-form').dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
 await new Promise(r=>setTimeout(r,10));
 assert.equal(received.code,'AB7K');assert.equal(api.getToken(),session.token);assert.equal(doc.querySelector('#demo-form [name=code]').value,'');
 assert(!dom.window.sessionStorage.getItem('podarkus-demo-session').includes('AB7K'));
 assert.equal(doc.querySelector('#demo-form').hidden,true);
 doc.querySelector('#demo-logout').click();assert.equal(api.getToken(),null);assert.equal(dom.window.sessionStorage.length,0);
});
