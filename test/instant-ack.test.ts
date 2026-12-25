import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const HOOK='https://grok.example.test/webhooks/wechat-abc';
const SECRET='grok-secret-for-tests-0123456789';
const ACK='收到，正在处理。';
const KEY='00112233445566778899aabbccddeeff';
const bundle=build({entryPoints:['test/fixtures/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',external:['cloudflare:workers','node:crypto','node:buffer']}).then(r=>r.outputFiles[0]!.text);
const text=(id:string,owner='owner',body='hello')=>({message_id:id,from_user_id:owner,message_type:1,context_token:'ctx-'+id,item_list:[{type:1,text_item:{text:body}}]});
type Sent={to:string;context:string;text:string;clientId:string};

async function harness(opts:{msgs?:unknown[];ackFails?:boolean;bindings?:Record<string,string>}={}) {
 const sent:Sent[]=[];const hooks:string[]=[];const order:string[]=[];
 let msgs=opts.msgs??[];
 const mf=new Miniflare(convertV4MiniflareOptions({
  modules:true,script:await bundle,compatibilityDate:'2026-10-30',compatibilityFlags:['nodejs_compat'],
  bindings:{GROK_DEBOUNCE_MS:'0',...(opts.bindings??{GROK_WEBHOOK_URL:HOOK,GROK_WEBHOOK_SECRET:SECRET})},
  durableObjects:{ACCOUNTS:{className:'TestAccount',useSQLite:true}},
  outboundService:async request=>{
   const url=new URL(request.url);
   if(url.hostname==='grok.example.test'){hooks.push(await request.text());order.push('webhook');return new Response('ok');}
   if(url.pathname.endsWith('/getupdates'))return Response.json({msgs,get_updates_buf:'next'});
   if(url.pathname.endsWith('/sendmessage')){
    const {msg}=await request.json() as {msg:{to_user_id:string;context_token:string;client_id:string;item_list:Array<{text_item:{text:string}}>}};
    const body=msg.item_list[0]!.text_item.text;
    sent.push({to:msg.to_user_id,context:msg.context_token,text:body,clientId:msg.client_id});
    order.push(body===ACK?'ack':'reply');
    if(body===ACK&&opts.ackFails)return new Response('boom',{status:502});
    return Response.json({ret:0,message_id:'sent'});
   }
   if(url.hostname==='novac2c.cdn.weixin.qq.com'){
    const {createCipheriv}=await import('node:crypto');
    const c=createCipheriv('aes-128-ecb',Buffer.from(KEY,'hex'),null);
    return new Response(new Uint8Array(Buffer.concat([c.update(Buffer.from('PK\u0003\u0004zip-bytes')),c.final()])));
   }
   throw new Error('Unexpected outbound: '+request.url);
  },
 }));
 const call=async(path:string,body?:unknown)=>{const r=await mf.dispatchFetch('https://fixture.test'+path,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json() as any};};
 return {mf,call,sent,hooks,order,setMsgs:(m:unknown[])=>{msgs=m;}};
}

test('instant ack: new owner message gets one ack to its own context, before the webhook; duplicates and re-polls never ack again',{timeout:15000},async()=>{
 const h=await harness({msgs:[text('m1'),text('m1'),text('x','outsider')]});
 try{
  await h.call('/seed');await h.call('/poll');
  const acks=h.sent.filter(s=>s.text===ACK);
  assert.equal(acks.length,1);
  assert.deepEqual({to:acks[0]!.to,context:acks[0]!.context},{to:'owner',context:'ctx-m1'});
  assert.match(acks[0]!.clientId,/^ack-/);
  assert.deepEqual(h.order,['ack','webhook']);
  assert.equal(h.hooks.length,1);
  await h.call('/poll');
  assert.equal(h.sent.filter(s=>s.text===ACK).length,1,'re-poll of the same message must not ack again');
  // The ack does not consume the message.
  assert.deepEqual((await h.call('/receive')).data.messages.map((m:any)=>m.messageId),['m1']);
  const rows=(await h.call('/inspect')).data.rows;
  assert.deepEqual(rows.map((r:any)=>[r.id,r.state,r.reply]),[['m1','pending',null]]);
  // Later replies still work, including several parts and even the same wording as the ack.
  assert.equal((await h.call('/reply',{id:'m1',text:'正式结果'})).data.status,'sent');
  assert.equal((await h.call('/reply',{id:'m1',text:ACK})).data.status,'sent');
  assert.equal((await h.call('/reply',{id:'m1',text:ACK})).data.duplicateSuppressed,true);
  assert.deepEqual(h.sent.map(s=>s.text),[ACK,'正式结果\n\n— grok · 云端',`${ACK}\n\n— grok · 云端`]);
 }finally{await h.mf.dispose();}
});

test('instant ack: attachment stays readable and replies work after the ack',{timeout:15000},async()=>{
 const zip={message_id:'z1',from_user_id:'owner',message_type:1,context_token:'ctx-z1',item_list:[
  {type:4,file_item:{file_name:'聊天记录.zip',media:{encrypt_query_param:'p',aes_key:KEY}}}]};
 const h=await harness({msgs:[zip]});
 try{
  await h.call('/seed');await h.call('/poll');
  assert.equal(h.sent.filter(s=>s.text===ACK).length,1);
  const a=await h.call('/attachment',{id:'z1',index:0});
  assert.equal(a.status,200);assert.equal(Buffer.from(a.data.base64,'base64').subarray(0,2).toString(),'PK');
  assert.equal((await h.call('/reply',{id:'z1',text:'聊天记录总结'})).data.status,'sent');
 }finally{await h.mf.dispose();}
});

test('instant ack: a failing ack never blocks storing the message, the webhook, or later replies, and is not retried',{timeout:15000},async()=>{
 const h=await harness({msgs:[text('f1')],ackFails:true});
 try{
  await h.call('/seed');await h.call('/poll');
  assert.equal(h.sent.filter(s=>s.text===ACK).length,1);
  assert.equal(h.hooks.length,1,'webhook still delivered');
  assert.deepEqual((await h.call('/receive')).data.messages.map((m:any)=>m.messageId),['f1']);
  assert.equal((await h.call('/inspect')).data.rows[0].state,'pending');
  assert.equal((await h.call('/reply',{id:'f1',text:'结果'})).data.status,'sent');
  await h.call('/poll');
  assert.equal(h.sent.filter(s=>s.text===ACK).length,1,'failed ack is not retried');
 }finally{await h.mf.dispose();}
});

test('instant ack: webhook test events and messages without a reply context do not ack',{timeout:15000},async()=>{
 const noCtx={...text('n1'),context_token:undefined,item_list:[{type:4,file_item:{file_name:'a.zip',media:{encrypt_query_param:'p',aes_key:KEY}}}]};
 const h=await harness({msgs:[noCtx]});
 try{
  await h.call('/seed');
  assert.equal((await h.call('/test-webhook')).status,200);
  await h.call('/poll');
  assert.equal(h.sent.length,0);
  assert.equal(h.hooks.length,2);
 }finally{await h.mf.dispose();}
});
