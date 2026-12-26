import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const HOOK='https://grok.example.test/webhooks/wechat-abc';
const SECRET='grok-secret-for-tests-0123456789';
const ACK='收到，正在处理。';
const KEY='00112233445566778899aabbccddeeff';
const bundle=build({entryPoints:['test/fixtures/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers','node:crypto','node:buffer']}).then(r=>r.outputFiles[0]!.text);
const text=(id:string,body='hello',owner='owner')=>({message_id:id,from_user_id:owner,message_type:1,context_token:'ctx-'+id,item_list:[{type:1,text_item:{text:body}}]});
const zip=(id:string,name='聊天记录.zip')=>({message_id:id,from_user_id:'owner',message_type:1,context_token:'ctx-'+id,item_list:[
 {type:4,file_item:{file_name:name,len:'363',media:{encrypt_query_param:'p-'+id,aes_key:KEY}}}]});
const photo=(id:string)=>({message_id:id,from_user_id:'owner',message_type:1,context_token:'ctx-'+id,item_list:[
 {type:2,image_item:{media:{encrypt_query_param:'img-'+id,aes_key:KEY}}}]});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
type Hook={body:any;id:string|null};

async function harness(opts:{debounce?:number;max?:number;mediaDebounce?:number}={}) {
 let pending:unknown[]=[];
 const hooks:Hook[]=[];const acks:string[]=[];const sends:string[]=[];
 const bindings:Record<string,string>={GROK_WEBHOOK_URL:HOOK,GROK_WEBHOOK_SECRET:SECRET};
 if(opts.debounce!==undefined)bindings.GROK_DEBOUNCE_MS=String(opts.debounce);
 if(opts.max!==undefined)bindings.GROK_MAX_DEBOUNCE_MS=String(opts.max);
 if(opts.mediaDebounce!==undefined)bindings.GROK_MEDIA_DEBOUNCE_MS=String(opts.mediaDebounce);
 const mf=new Miniflare(convertV4MiniflareOptions({
  modules:true,script:await bundle,compatibilityDate:'2026-10-30',compatibilityFlags:['nodejs_compat'],
  bindings,durableObjects:{ACCOUNTS:{className:'TestAccount',useSQLite:true}},
  outboundService:async request=>{
   const url=new URL(request.url);
   if(url.hostname==='grok.example.test'){hooks.push({body:JSON.parse(await request.text()),id:request.headers.get('x-webhook-id')});return new Response('ok');}
   if(url.pathname.endsWith('/getupdates')){const msgs=pending;pending=[];return Response.json({msgs,get_updates_buf:'next'});}
   if(url.pathname.endsWith('/sendmessage')){
    const {msg}=await request.json() as {msg:{item_list:Array<{text_item:{text:string}}>}};
    const body=msg.item_list[0]!.text_item.text;sends.push(body);if(body===ACK)acks.push(body);
    return Response.json({ret:0,message_id:'sent'});
   }
   throw new Error('Unexpected outbound: '+request.url);
  },
 }));
 const call=async(path:string,body?:unknown)=>{const r=await mf.dispatchFetch('https://fixture.test'+path,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json() as any};};
 /** One poll that delivers the given WeChat messages. */
 const poll=async(msgs:unknown[]=[])=>{pending=msgs;await call('/poll');};
 return {mf,call,hooks,acks,sends,poll};
}

test('debounce: a single message is held during the quiet window, then flushed with the original payload shape and one instant ack',{timeout:20000},async()=>{
 const h=await harness({debounce:300,max:2000});
 try{
  await h.call('/seed');
  await h.poll([text('s1','你好')]);
  assert.equal(h.acks.length,1,'instant ack is immediate');
  assert.equal(h.hooks.length,0,'webhook waits for the quiet window');
  assert.equal((await h.call('/status')).data.grokWebhookPending,0);
  await sleep(450);
  await h.poll();
  assert.equal(h.hooks.length,1);
  const b=h.hooks[0]!.body;
  assert.deepEqual(Object.keys(b),['event','messageId','text','hasAttachment','attachmentCount','attachments','createdAt','sessionId','sessionName']);
  assert.equal(b.sessionId,'default');assert.equal(b.sessionName,'default');
  assert.equal(b.event,'wechat.message.created');assert.equal(b.messageId,'s1');assert.equal(b.text,'你好');
  assert.equal(b.hasAttachment,false);assert.equal(b.attachmentCount,0);assert.deepEqual(b.attachments,[]);
  assert.ok(Number.isFinite(Date.parse(b.createdAt)));
  assert.equal(h.hooks[0]!.id,'s1');
  assert.equal(h.acks.length,1);
  await sleep(450);await h.poll();
  assert.equal(h.hooks.length,1,'no duplicate flush');
 }finally{await h.mf.dispose();}
});

test('debounce: rapid follow-ups merge into one webhook with combined text, mergedMessageIds, flattened attachments carrying messageId, and only one ack',{timeout:20000},async()=>{
 const h=await harness({debounce:400,max:3000});
 try{
  await h.call('/seed');
  await h.poll([zip('z1')]);
  await sleep(100);
  await h.poll([text('t2','重点看第三段')]);
  await sleep(100);
  await h.poll([text('t3','存')]);
  assert.equal(h.hooks.length,0);
  assert.equal(h.acks.length,1,'only the first message of the burst is acked');
  await sleep(550);
  await h.poll();
  assert.equal(h.hooks.length,1);
  const b=h.hooks[0]!.body;
  assert.equal(b.event,'wechat.message.created');
  assert.equal(b.messageId,'t3','latest messageId so replies use its context');
  assert.deepEqual(b.mergedMessageIds,['z1','t2','t3']);
  assert.equal(b.text,'[微信附件：文件]\n重点看第三段\n存');
  assert.equal(b.hasAttachment,true);assert.equal(b.attachmentCount,1);
  assert.deepEqual(b.attachments,[{messageId:'z1',index:0,kind:'file',mimeType:'application/zip',filename:'聊天记录.zip',size:363}]);
  assert.ok(Number.isFinite(Date.parse(b.createdAt)));
  assert.equal(h.acks.length,1);
  // Messages remain individually available.
  assert.deepEqual((await h.call('/receive')).data.messages.map((m:any)=>m.messageId),['z1','t2','t3']);
 }finally{await h.mf.dispose();}
});

test('debounce: several messages delivered in one poll are merged too',{timeout:20000},async()=>{
 const h=await harness({debounce:300,max:3000});
 try{
  await h.call('/seed');
  await h.poll([text('a1','第一句'),text('a2','第二句')]);
  assert.equal(h.acks.length,1);
  await sleep(450);await h.poll();
  assert.equal(h.hooks.length,1);
  assert.deepEqual(h.hooks[0]!.body.mergedMessageIds,['a1','a2']);
  assert.equal(h.hooks[0]!.body.text,'第一句\n第二句');
 }finally{await h.mf.dispose();}
});

test('debounce: the max burst cap flushes even while messages keep arriving inside the quiet window',{timeout:20000},async()=>{
 const h=await harness({debounce:400,max:900});
 try{
  await h.call('/seed');
  const start=Date.now();
  await h.poll([text('c1','1')]);
  for(const [i,id] of ['c2','c3','c4','c5'].entries()){
   await sleep(200);
   await h.poll([text(id,String(i+2))]);
   if(Date.now()-start<850)assert.equal(h.hooks.length,0,'not flushed before the cap');
  }
  // Around 800-1000 ms after the first message; the cap (900 ms) must have flushed although no quiet gap occurred.
  await sleep(150);await h.poll();
  assert.ok(h.hooks.length>=1,'cap flush happened');
  const ids=h.hooks.flatMap(x=>x.body.mergedMessageIds??[x.body.messageId]);
  assert.deepEqual(ids.slice(0,1),['c1']);
  assert.equal(h.acks.length,h.hooks.length,'one ack per burst');
 }finally{await h.mf.dispose();}
});

test('debounce: a message arriving after a flush starts a fresh burst with a fresh instant ack',{timeout:20000},async()=>{
 const h=await harness({debounce:300,max:2000});
 try{
  await h.call('/seed');
  await h.poll([text('f1','一'),text('f2','二')]);
  assert.equal(h.acks.length,1);
  await sleep(450);await h.poll();
  assert.equal(h.hooks.length,1);
  assert.deepEqual(h.hooks[0]!.body.mergedMessageIds,['f1','f2']);
  await h.poll([text('f3','新的一条')]);
  assert.equal(h.acks.length,2,'fresh burst gets a fresh ack');
  assert.equal(h.hooks.length,1);
  await sleep(450);await h.poll();
  assert.equal(h.hooks.length,2);
  const b=h.hooks[1]!.body;
  assert.equal(b.messageId,'f3');assert.equal(b.text,'新的一条');
  assert.equal('mergedMessageIds' in b,false,'single-message burst keeps the original shape');
 }finally{await h.mf.dispose();}
});

test('debounce: messages that arrive after the quiet window but before the next poll do not join the old burst',{timeout:20000},async()=>{
 const h=await harness({debounce:250,max:2000});
 try{
  await h.call('/seed');
  await h.poll([text('g1','旧')]);
  await sleep(400);
  await h.poll([text('g2','新')]);
  assert.equal(h.hooks.length,1);
  assert.equal(h.hooks[0]!.body.messageId,'g1');
  assert.equal(h.acks.length,2);
  await sleep(400);await h.poll();
  assert.equal(h.hooks.length,2);assert.equal(h.hooks[1]!.body.messageId,'g2');
 }finally{await h.mf.dispose();}
});

test('debounce: the webhook connectivity test stays immediate',{timeout:20000},async()=>{
 const h=await harness({debounce:5000,max:10000});
 try{
  await h.call('/seed');
  await h.poll([text('w1','等一下')]);
  assert.equal((await h.call('/test-webhook')).data.ok,true);
  assert.equal(h.hooks.length,1);
  assert.equal(h.hooks[0]!.body.event,'wechat.webhook.test');
 }finally{await h.mf.dispose();}
});

test('debounce: default configuration is a 3 s quiet window (no early flush right after the poll)',{timeout:20000},async()=>{
 const h=await harness();
 try{
  await h.call('/seed');
  await h.poll([text('d1','默认')]);
  await sleep(500);await h.poll();
  assert.equal(h.hooks.length,0);
  await sleep(2800);await h.poll();
  assert.equal(h.hooks.length,1);
 }finally{await h.mf.dispose();}
});

test('debounce: media-only burst holds for the extended media quiet window and merges follow-up text into one event',{timeout:20000},async()=>{
 const h=await harness({debounce:250,max:1500,mediaDebounce:1200});
 try{
  await h.call('/seed');
  await h.poll([photo('p1')]);
  assert.equal(h.acks.length,1);
  // After the normal 250ms text quiet window, the photo-only burst must STILL wait for follow-up instruction text.
  await sleep(500);await h.poll();
  assert.equal(h.hooks.length,0,'photo-only burst waits longer than text debounce');
  // User finishes typing instruction 500ms later; burst snaps back to 250ms text debounce and merges into ONE event.
  await h.poll([text('t-instr','帮我去出水印')]);
  await sleep(400);await h.poll();
  assert.equal(h.hooks.length,1,'photo + follow-up instruction merge into a single model invocation');
  const b=h.hooks[0]!.body;
  assert.equal(b.messageId,'t-instr');
  assert.deepEqual(b.mergedMessageIds,['p1','t-instr']);
  assert.equal(b.text,'[微信附件：图片]\n帮我去出水印');
  assert.equal(b.hasAttachment,true);
  assert.equal(b.attachmentCount,1);
  assert.equal(b.attachments[0].messageId,'p1');
  assert.equal(b.attachments[0].kind,'image');
  // Once the merged leader message is replied, the earlier photo message is also marked sent (no orphan pending row in /console).
  const rep=await h.call('/reply',{id:'t-instr',text:'已去除水印'});
  assert.equal(rep.status,200);
  const afterReceive=await h.call('/receive');
  assert.deepEqual(afterReceive.data.messages,[]);
  assert.equal((await h.call('/status')).data.pending,0);
 }finally{await h.mf.dispose();}
});

test('media staging: pure photo stages after debounce (0 webhook), sends confirmation, and merges with later instruction text; /clear empties basket',{timeout:20000},async()=>{
 const h=await harness({debounce:250,max:1500});
 try{
  await h.call('/seed');
  // 1. Send a pure photo and wait past debounce (250ms): must NOT wake LLM/webhook, must stage & notify user!
  await h.poll([photo('st1')]);
  await sleep(400);await h.poll();
  assert.equal(h.hooks.length,0,'staged photo does not trigger an empty model call');
  assert.ok(h.sends.some(s=>s.includes('已暂存 1 张图片')),'sends zero-LLM staging confirmation');

  // 2. User thinks for a while, then sends instruction text -> merges staged photo + text into ONE call!
  await h.poll([text('st2','改成漫画像素风格')]);
  await sleep(400);await h.poll();
  assert.equal(h.hooks.length,1,'staged photo + later text fire ONE merged webhook');
  const b=h.hooks[0]!.body;
  assert.equal(b.messageId,'st2');
  assert.deepEqual(b.mergedMessageIds,['st1','st2']);
  assert.equal(b.hasAttachment,true);
  assert.equal(b.attachments[0].messageId,'st1');
  assert.match(b.text,/改成漫画像素风格/);

  // Replying to st2 clears st1 too (no ghost pending row)
  await h.call('/reply',{id:'st2',text:'像素风格完成'});
  assert.equal((await h.call('/status')).data.pending,0);

  // 3. Stage another photo then /clear -> clears staged basket without waking model
  await h.poll([photo('st3')]);
  await sleep(400);await h.poll();
  assert.equal(h.hooks.length,1);
  await h.poll([text('st-clear','/clear')]);
  assert.ok(h.sends.some(s=>s.includes('已清空暂存篮')),'/clear replies with cleared count');
  assert.equal((await h.call('/status')).data.pending,0);
 }finally{await h.mf.dispose();}
});
