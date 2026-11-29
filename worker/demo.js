import { SignJWT, jwtVerify } from 'jose';
import { isAllowedOrigin } from './origins.js';
const encoder = new TextEncoder();
const subject = 'demo:gift-preview';
export function demoDeadline(env) {
  const deadline = Date.parse(env.DEMO_EXPIRES_AT || '');
  return Number.isFinite(deadline) && deadline > Date.now() && env.DEMO_CODE_HASH && env.DEMO_SIGNING_KEY ? deadline : 0;
}
export async function verifyDemoToken(token, env) {
  if (!demoDeadline(env) || !token.startsWith('demo.')) throw Error('Demo expired');
  const { payload } = await jwtVerify(token.slice(5), encoder.encode(env.DEMO_SIGNING_KEY), {
    algorithms:['HS256'], issuer:'podarkus-demo', audience:'podarkus-ai', requiredClaims:['exp','sub']
  });
  if (payload.sub !== subject || payload.scope !== 'gift-recommendations') throw Error('Invalid scope');
  return {sub:subject};
}
export async function demoLogin(request, env) {
  const headers = {'Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
  const reply = (value,status=200) => Response.json(value,{status,headers});
  const origin = request.headers.get('Origin');
  if (!isAllowedOrigin(origin, env)) return reply({error:'origin_not_allowed'},403);
  headers['Access-Control-Allow-Origin']=origin;
  if(request.method==='OPTIONS') return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
  if(request.method!=='POST') return reply({error:'method_not_allowed'},405);
  const deadline=demoDeadline(env);
  if(!deadline) return reply({error:'demo_expired'},410);
  const ip=request.headers.get('CF-Connecting-IP') || 'unknown';
  if(!(await env.DEMO_LIMIT.limit({key:'demo-login:'+ip})).success) return reply({error:'rate_limited'},429);
  let code;
  try {
    if(!request.headers.get('content-type')?.startsWith('application/json')) throw Error();
    const reader=request.body?.getReader(); if(!reader) throw Error();
    let total=0,parts=[];
    try { for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>256){await reader.cancel();throw Error();}parts.push(value);} }
    finally {reader.releaseLock();}
    const bytes=new Uint8Array(total);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
    const value=JSON.parse(new TextDecoder().decode(bytes)).code;
    code=typeof value==='string'?value.trim().toUpperCase():'';
    if(!/^[A-Z2-9]{4}$/.test(code)) throw Error();
  } catch {return reply({error:'invalid_code'},401);}
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(code))),v=>v.toString(16).padStart(2,'0')).join('');
  let difference=digest.length ^ env.DEMO_CODE_HASH.length;
  for(let i=0;i<digest.length;i++)difference|=digest.charCodeAt(i)^env.DEMO_CODE_HASH.charCodeAt(i);
  if(difference) return reply({error:'invalid_code'},401);
  const expiresAt=Math.min(deadline,Date.now()+60*60*1000);
  const token=await new SignJWT({scope:'gift-recommendations'}).setProtectedHeader({alg:'HS256'}).setSubject(subject)
    .setIssuer('podarkus-demo').setAudience('podarkus-ai').setIssuedAt().setExpirationTime(Math.floor(expiresAt/1000)).sign(encoder.encode(env.DEMO_SIGNING_KEY));
  return reply({token:'demo.'+token,expiresAt,accessUntil:deadline});
}
