import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../worker/service.js';
import {demoLogin} from '../worker/demo.js';
const env={ALLOWED_ORIGIN:'https://alexeiasamodurov-blip.github.io',ADDITIONAL_ORIGIN:'https://thepodarkus.pages.dev'};
const handler=createHandler({catalogue:{},verifyToken:async()=>{throw Error('No identity');}});
test('both published origins can preflight AI and demo access while other origins are rejected',async()=>{
 for(const origin of [env.ALLOWED_ORIGIN,env.ADDITIONAL_ORIGIN]) {
  for(const [path,fn] of [['/recommend',handler],['/demo-login',demoLogin]]) {
   const response=await fn(new Request('https://worker.test'+path,{method:'OPTIONS',headers:{Origin:origin}}),env);
   assert.equal(response.status,204);assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
  }
  assert.equal((await handler(new Request('https://worker.test/recommend',{method:'POST',headers:{Origin:origin}}),env)).status,401);
 }
 for(const origin of ['https://thepodarkus.pages.dev.attacker.test','https://other.pages.dev','null']) {
  for(const fn of [handler,demoLogin]) {
   const response=await fn(new Request('https://worker.test/recommend',{method:'POST',headers:{Origin:origin}}),env);
   assert.equal(response.status,403);assert.equal(response.headers.get('Access-Control-Allow-Origin'),null);
  }
 }
});
