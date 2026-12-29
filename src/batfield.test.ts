import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index';
import { MAX_TELEGRAM_BYTES } from './batfield';
const ID='11111111-1111-4111-8111-111111111111';
const env={TELEGRAM_BOT_TOKEN:'fixture-token',TELEGRAM_WEBHOOK_SECRET:'fixture-secret',TELEGRAM_CHAT_ID:'1234',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'fixture-service',GAUGE_CONTEXT:'{}',DEPLOYED_SHA:'a'.repeat(40),GAUGE_CORPUS:{get:async()=>null,list:async()=>({objects:[],truncated:false,delimitedPrefixes:[]})} as unknown as R2Bucket};
const message=(text='/bf note West | Check dimension')=>({text,chat:{id:1234,type:'private'},from:{id:1234,is_bot:false}});
const request=(update:unknown,secret=env.TELEGRAM_WEBHOOK_SECRET)=>new Request('https://gauge.example/',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':secret,'Content-Type':'application/json'},body:JSON.stringify(update)});
const saved={ok:true,state:'saved',reply:'Saved [West] _note_ exactly as plain text.',capture_id:ID,sequence:12};
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
async function transport(run:(calls:Array<{url:string;init?:RequestInit}>)=>Promise<void>,options:{storageStatus?:number;reply?:unknown;telegramStatus?:number;telegramOk?:boolean}={}) {
  const original=globalThis.fetch,calls:Array<{url:string;init?:RequestInit}>=[];
  globalThis.fetch=async(input,init)=>{
    const url=String(input);calls.push({url,init});
    if(url.endsWith('/functions/v1/batfield-ingest'))return response(options.reply??saved,options.storageStatus??200);
    if(url.endsWith('/functions/v1/minion?bot=gauge'))return response({ok:true});
    if(url.includes('/sendMessage'))return response({ok:options.telegramOk??true},options.telegramStatus??200);
    if(url.includes('/rest/v1/rpc/gauge_reference_search'))return response([]);
    throw new Error('Unexpected fixture request');
  };
  try {await run(calls);} finally {globalThis.fetch=original;}
}

test('BatField health reports capability and exact SHA while root health remains unchanged',async()=>{
  const result=await worker.fetch(new Request('https://gauge.example/batfield-health'),env);
  assert.deepEqual(await result.json(),{capability:'batfield-capture-v1',deployed_sha:'a'.repeat(40)});
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.match(await (await worker.fetch(new Request('https://gauge.example/'),env)).text(),/GAUGE ONLINE/);
});
test('unauthorized webhook cannot forward or send Telegram receipts',async()=>{
  await transport(async calls=>{const result=await worker.fetch(request({update_id:1,message:message()},'wrong'),env);assert.equal(result.status,403);assert.equal(calls.length,0);});
});
test('capture requires private owner chat, owner sender and explicit non-bot sender',async()=>{
  for(const patch of [{chat:{id:9999,type:'private'}},{chat:{id:1234,type:'group'}},{from:{id:9999,is_bot:false}},{from:{id:1234,is_bot:true}},{from:{id:1234}}]){
    await transport(async calls=>{const result=await worker.fetch(request({update_id:1,message:{...message(),...patch}}),env);assert.equal(result.status,200);assert.equal(calls.length,0);});
  }
});
test('explicit photo caption forwards original update with service auth and sends plain text',async()=>{
  const msg={...message(),text:undefined,caption:'/bf note West | Photo',photo:[{file_id:'fixture-file'}]},update={update_id:42,message:msg};
  await transport(async calls=>{
    const result=await worker.fetch(request(update),env);assert.equal(result.status,200);assert.equal(calls.length,2);
    assert.equal(calls[0].url,'https://example.supabase.co/functions/v1/batfield-ingest');
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)),JSON.parse(JSON.stringify(update)));
    assert.equal(new Headers(calls[0].init?.headers).get('Authorization'),'Bearer fixture-service');
    assert.equal(calls[0].init?.redirect,'error');assert.ok(calls[0].init?.signal instanceof AbortSignal);
    const delivery=JSON.parse(String(calls[1].init?.body));assert.equal(delivery.parse_mode,undefined);assert.equal(delivery.text,saved.reply);
    assert.equal(calls[1].init?.redirect,'error');
  });
});
test('plain photo goes to the brain and never to capture',async()=>{
  await transport(async calls=>{const result=await worker.fetch(request({update_id:1,message:{...message(),text:undefined,photo:[{file_id:'photo'}]}}),env);assert.equal(result.status,200);assert.deepEqual(calls.map(c=>c.url),['https://example.supabase.co/functions/v1/minion?bot=gauge']);});
});
test('ordinary help, calculation and knowledge routes retain their existing behavior',async()=>{
  for(const text of ['/help','/offset 10 45','/ref pipe material']){
    await transport(async calls=>{assert.equal((await worker.fetch(request({update_id:1,message:message(text)}),env)).status,200);assert.ok(calls.length>0);assert.equal(calls.some(c=>c.url.includes('batfield-ingest')),false);});
  }
});
test('help and invalid input receipts are acknowledged only after successful Telegram reply',async()=>{
  for(const state of ['help','invalid_input'])await transport(async calls=>{
    assert.equal((await worker.fetch(request({update_id:1,message:message('/batfield')}),env)).status,200);assert.equal(calls.length,2);
  },{reply:{ok:true,state,reply:'Use /bf note Job | text'}});
});
test('temporary ingest failure returns 503 and does not claim Telegram success',async()=>{
  await transport(async calls=>{assert.equal((await worker.fetch(request({update_id:1,message:message()}),env)).status,503);assert.equal(calls.length,1);},{storageStatus:503});
});
test('Telegram HTTP or JSON receipt failure returns 503 for idempotent Telegram retry',async()=>{
  for(const options of [{telegramStatus:503},{telegramOk:false}])await transport(async calls=>{
    assert.equal((await worker.fetch(request({update_id:1,message:message()}),env)).status,503);assert.equal(calls.length,2);
  },options);
});
test('saved reply missing stable receipt identity is refused without Telegram reply',async()=>{
  await transport(async calls=>{assert.equal((await worker.fetch(request({update_id:1,message:message()}),env)).status,503);assert.equal(calls.length,1);},{reply:{ok:true,state:'saved',reply:'Saved'}});
});
test('unsafe update identity or more than 64 KiB never reaches ingest',async()=>{
  for(const update of [{update_id:-1,message:message()},{update_id:1,message:message('/bf note West | '+'x'.repeat(MAX_TELEGRAM_BYTES))}]){
    await transport(async calls=>{assert.ok((await worker.fetch(request(update),env)).status>=400);assert.equal(calls.length,0);});
  }
});
