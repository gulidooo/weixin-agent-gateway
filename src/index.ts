import {handleMcp} from './mcp';
import {WeixinAccount} from './account';
import {setupPage} from './setup';
import {renderReaderHtmlPage,renderReaderNotFoundPage,type ReaderDocMeta} from './reader';
import {handleOAuth,ownerAuthenticated,oauthChallenge,oauthIssuer} from './oauth';
import {sha256,type OAuthGrant} from './oauth-crypto';
import {validateCallbackUrl} from './events';
export {OAuthState} from './oauth-state';
import QRCode from 'qrcode';
export {WeixinAccount};
export default {async fetch(request:Request,env:Env):Promise<Response>{
 const url=new URL(request.url);
 if(url.pathname==='/' && request.method==='GET')return setupPage();
 const readerMatch=/^\/r\/([A-Za-z0-9_-]{32,64})$/.exec(url.pathname);
 if(readerMatch && request.method==='GET'){
  const doc=await env.ACCOUNTS.getByName('self-hosted-owner').getReaderDoc(readerMatch[1]!);
  return doc?renderReaderHtmlPage(doc):renderReaderNotFoundPage();
 }
 const oauth=await handleOAuth(request,env);if(oauth)return oauth;
 const origin=request.headers.get('Origin');
 if(origin && origin!==env.APP_ORIGIN)return new Response('Forbidden origin',{status:403});
 const owner=await ownerAuthenticated(request,env.BRIDGE_TOKEN ?? '');
 const agent=await ownerAuthenticated(request,env.AGENT_TOKEN ?? '');
 const privileged=owner||agent;
 let grant:OAuthGrant|undefined;
 if(!privileged && url.pathname==='/mcp' && env.OAUTH && (env.BRIDGE_TOKEN?.length??0)>=32){
  const bearer=/^Bearer (wa_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization')??'')?.[1];
  if(bearer){const checked=await env.OAUTH.getByName('single-owner').validate(bearer,oauthIssuer(env)+'/mcp',await sha256(env.BRIDGE_TOKEN));if(checked.ok)grant=checked.value;}
 }
 if(!privileged&&!grant)return url.pathname==='/mcp'?oauthChallenge(env):new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
 const account=env.ACCOUNTS.getByName('self-hosted-owner');
 try {
  if(url.pathname==='/mcp')return handleMcp(request,{
   status:()=>account.status(),receive:(seconds)=>account.receive(seconds),reply:(id,text)=>account.reply(id,text),getAttachment:(id,index)=>account.getAttachment(id,index,grant?.id),replyImage:(id,base64)=>account.replyImage(id,base64,grant?.id),replyFile:(id,name,b64)=>account.replyFile(id,name,b64,grant?.id),push:(id,text)=>account.push(id,text,grant?.id),...(owner||grant?{disconnect:()=>account.disconnect()}:{}),ctxGet:(p)=>account.ctxGet(p),ctxAppend:(p)=>account.ctxAppend(p),ctxSearch:(p)=>account.ctxSearch(p),ctxCompact:(p)=>account.ctxCompact(p),ctxRename:(p)=>account.ctxRename(p),
   eventsEnabled:env.EVENTS_DISCOVERY_ENABLED==='true'||!!env.CALLBACK_HOSTS?.trim(),subscribe:async(p)=>{
    const hostname=new URL(p.delivery.url).hostname;
    // Structured, host-only onboarding signal remains available during DO rollout.
    console.info({event:'callback_candidate',hostname});
    try{await account.recordCallbackAttempt(hostname);}catch{/* Older DO revisions may not expose the diagnostic RPC yet. */}
    validateCallbackUrl(p.delivery.url,{allowedHosts:(env.CALLBACK_HOSTS??'').split(',').map(x=>x.trim()).filter(Boolean)});
    return account.subscribe(p,grant?.id);
   },unsubscribe:(p)=>account.unsubscribe(p)
  });
  if(url.pathname==='/ws/agent'){
   if(!privileged)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
   if(request.method!=='GET')return new Response('Method not allowed',{status:405,headers:{Allow:'GET','Cache-Control':'no-store'}});
   if((request.headers.get('Upgrade')??'').toLowerCase()!=='websocket')return new Response('Upgrade Required',{status:426,headers:{Upgrade:'websocket','Cache-Control':'no-store'}});
   return account.fetch(request);
  }
  if(url.pathname==='/api/render-doc' && request.method==='POST'){
   if(!privileged)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
   let payload:unknown;
   try{payload=await request.json();}catch{return Response.json({error:'Invalid JSON'},{status:400,headers:{'Cache-Control':'no-store'}});}
   if(!payload||typeof payload!=='object'||Array.isArray(payload))return Response.json({error:'Invalid payload'},{status:400,headers:{'Cache-Control':'no-store'}});
   const body=payload as {title?:string;markdown?:string;meta?:ReaderDocMeta;ttlSeconds?:number};
   if(typeof body.markdown!=='string'||!body.markdown.trim())return Response.json({error:'markdown is required'},{status:400,headers:{'Cache-Control':'no-store'}});
   const created=await account.createReaderDoc({title:body.title,markdown:body.markdown,meta:body.meta,ttlSeconds:body.ttlSeconds});
   const originBase=(env.APP_ORIGIN?.trim()||url.origin).replace(/\/+$/,'');
   return Response.json({token:created.token,url:`${originBase}/r/${created.token}`,expiresAt:created.expiresAt},{headers:{'Cache-Control':'no-store'}});
  }
  if(url.pathname==='/api/status' && request.method==='GET'){
   if(!privileged)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
   const [status,diagnostics]=await Promise.allSettled([account.status(),account.getCallbackDiagnostics()]);
   if(status.status==='rejected')throw new Error('Status unavailable');
   return Response.json({...status.value,routerCodeRevision:'callback-diagnostics-v2',diagnosticsAvailable:diagnostics.status==='fulfilled',...(diagnostics.status==='fulfilled'?diagnostics.value:{accountCodeRevision:null,lastCallbackAttempt:null})},{headers:{'Cache-Control':'no-store'}});
  }
  if(url.pathname==='/admin/attachment'){
   // Raw decrypted attachment bytes. Owner BRIDGE_TOKEN or AGENT_TOKEN; OAuth grants never reach this route.
   if(!privileged)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
   if(request.method!=='GET')return new Response('Method not allowed',{status:405,headers:{'Cache-Control':'no-store'}});
   const messageId=url.searchParams.get('messageId')??'';
   const indexRaw=url.searchParams.get('index')??'0';
   const index=Number(indexRaw);
   if(!messageId.trim()||messageId.length>256||!/^\d$/.test(indexRaw)||index>7)return new Response('Provide messageId and optional index (0-7)',{status:400,headers:{'Cache-Control':'no-store'}});
   let a;try{a=await account.getAttachment(messageId,index);}catch{return new Response('Attachment unavailable, expired, unsupported, or above the 2 MiB receive limit.',{status:404,headers:{'Cache-Control':'no-store'}});}
   const bytes=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));
   const ascii=a.name.replace(/[^\x20-\x7e]/g,'_').replace(/["\\]/g,'_')||'attachment';
   return new Response(bytes,{headers:{'Content-Type':a.mimeType||'application/octet-stream','Content-Length':String(bytes.byteLength),
    'Content-Disposition':`attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(!owner)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
  if(request.method!=='POST')return new Response('Method not allowed',{status:405});
  if(url.pathname==='/admin/test-webhook'){
   // Owner Bearer (BRIDGE_TOKEN) only; OAuth grants never reach this route.
   if(!owner)return new Response('Unauthorized',{status:401,headers:{'WWW-Authenticate':'Bearer','Cache-Control':'no-store'}});
   return Response.json(await account.testGrokWebhook(),{headers:{'Cache-Control':'no-store'}});
  }
  if(url.pathname==='/api/login/start') {
   const r=await account.startLogin();
   // qrcode's browser build uses canvas for PNG; Workers has no DOM/canvas.
   // SVG rendering is pure JavaScript and emits only generated paths, not input HTML.
   const svg=await QRCode.toString(r.qrcode_img_content,{type:'svg',errorCorrectionLevel:'M',margin:4});
   const qrDataUrl='data:image/svg+xml;base64,'+btoa(svg);
   return Response.json({qrDataUrl,qrcode_img_content:r.qrcode_img_content},{headers:{'Cache-Control':'no-store'}});
  }
  if(url.pathname==='/api/login/status')return Response.json(await account.pollLogin(),{headers:{'Cache-Control':'no-store'}});
  if(url.pathname==='/api/oauth/revoke')return Response.json(await env.OAUTH.getByName('single-owner').revokeAll(),{headers:{'Cache-Control':'no-store'}});
  if(url.pathname==='/api/disconnect')return Response.json(await account.disconnect());
  return new Response('Not found',{status:404});
 }catch{return Response.json({error:'Operation failed; inspect connection status. No automatic send retry.'},{status:502,headers:{'Cache-Control':'no-store'}});}
}} satisfies ExportedHandler<Env>;
