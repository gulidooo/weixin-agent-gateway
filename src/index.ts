import {handleMcp} from './mcp';
import {WeixinAccount} from './account';
import {setupPage} from './setup';
import {renderReaderHtmlPage,renderReaderNotFoundPage,type ReaderDocMeta} from './reader';
import {renderApprovalHtmlPage,renderApprovalNotFoundPage} from './approval';
import {CONSOLE_COOKIE_NAME,CONSOLE_KEY_TTL_MS,buildConsoleCookie,parseCookie,renderConsolePage} from './console';
import {renderConsoleAppIconSvg,renderPwaManifest} from './console-features';
import {handleOAuth,ownerAuthenticated,oauthChallenge,oauthIssuer} from './oauth';
import {equalSecret,sha256,type OAuthGrant} from './oauth-crypto';
import {validateCallbackUrl} from './events';
export {OAuthState} from './oauth-state';
import QRCode from 'qrcode';
export {WeixinAccount};
function forbiddenForeignOrigin(request:Request,env:Env,url:URL):Response|null {
 const reqOrigin=request.headers.get('Origin');
 if(!reqOrigin)return null;
 const expected=(env.APP_ORIGIN?.trim()||url.origin).replace(/\/+$/,'');
 return reqOrigin===expected?null:new Response('Forbidden origin',{status:403});
}
export default {async fetch(request:Request,env:Env):Promise<Response>{
 const url=new URL(request.url);
 if(url.pathname==='/' && request.method==='GET')return setupPage();
 const readerMatch=/^\/r\/([A-Za-z0-9_-]{32,64})$/.exec(url.pathname);
 if(readerMatch && request.method==='GET'){
  const doc=await env.ACCOUNTS.getByName('self-hosted-owner').getReaderDoc(readerMatch[1]!);
  return doc?renderReaderHtmlPage(doc):renderReaderNotFoundPage();
 }
 const readerActionMatch=/^\/api\/r\/([A-Za-z0-9_-]{32,64})\/action$/.exec(url.pathname);
 if(readerActionMatch && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  try{
   const body=await request.json() as {action?:string;prompt?:string};
   const res=await env.ACCOUNTS.getByName('self-hosted-owner').triggerReaderAction(readerActionMatch[1]!,body.action??'',body.prompt);
   return Response.json(res,{headers:{'Cache-Control':'no-store'}});
  }catch(err){
   const msg=err instanceof Error?err.message:'派发失败';
   const status=msg.startsWith('FORBIDDEN:')?403:400;
   return Response.json({error:msg.replace(/^FORBIDDEN:\s*/,'')},{status,headers:{'Cache-Control':'no-store'}});
  }
 }
 const approvalMatch=/^\/a\/([A-Za-z0-9_-]{32,64})$/.exec(url.pathname);
 if(approvalMatch && request.method==='GET'){
  const rec=await env.ACCOUNTS.getByName('self-hosted-owner').getApproval(approvalMatch[1]!);
  return rec?renderApprovalHtmlPage(rec):renderApprovalNotFoundPage();
 }
 const approvalDecideMatch=/^\/api\/a\/([A-Za-z0-9_-]{32,64})\/decide$/.exec(url.pathname);
 if(approvalDecideMatch && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  try{
   const body=await request.json() as {decision?:string;note?:string};
   if(body.decision!=='approve'&&body.decision!=='reject')return Response.json({error:'Invalid decision'},{status:400,headers:{'Cache-Control':'no-store'}});
   const res=await env.ACCOUNTS.getByName('self-hosted-owner').decideApproval(approvalDecideMatch[1]!,body.decision,body.note);
   return Response.json(res,{headers:{'Cache-Control':'no-store'}});
  }catch(err){
   return Response.json({error:err instanceof Error?err.message:'审批操作失败'},{status:400,headers:{'Cache-Control':'no-store'}});
  }
 }
 // PWA manifest & vector icon for iOS/Android "Add to Home Screen" standalone app (always clean bare /console, zero secrets)
 if(url.pathname==='/manifest.webmanifest' && request.method==='GET'){
  return renderPwaManifest();
 }
 if(url.pathname==='/console-icon.svg' && request.method==='GET'){
  return renderConsoleAppIconSvg();
 }
 // Mobile Web Console routes (/console + /api/console/*)
 if(url.pathname==='/console' && request.method==='GET'){
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  const queryKey=url.searchParams.get('k')?.trim()||'';
  if(queryKey){
   const meta=await account.getConsoleKeyMeta(queryKey);
   if(meta.valid && meta.kind==='session'){
    return renderConsolePage({
     authenticated:true,
     setCookieHeader:buildConsoleCookie(queryKey,meta.ttlSeconds),
     stripKeyQuery:true,
    });
   }
  }
  const cookieKey=parseCookie(request.headers.get('Cookie'),CONSOLE_COOKIE_NAME);
  const authCtx=cookieKey?await account.resolveConsoleAuth(cookieKey):null;
  return renderConsolePage({
   authenticated:Boolean(authCtx?.authenticated),
   ...(authCtx?.authenticated&&cookieKey
    ?{setCookieHeader:buildConsoleCookie(cookieKey,authCtx.ttlSeconds)}
    :cookieKey
      ?{setCookieHeader:buildConsoleCookie('',0)}
      :{}),
  });
 }
 if(url.pathname==='/api/console/pair/start' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  try{
   const body=await request.json().catch(()=>({})) as {deviceLabel?:string};
   const clientKey=request.headers.get('CF-Connecting-IP')||request.headers.get('X-Forwarded-For')||'anon';
   const res=await account.startConsolePairing({
    deviceLabel:body.deviceLabel,
    userAgent:request.headers.get('User-Agent')||'',
    clientKey,
   });
   return Response.json(res,{headers:{'Cache-Control':'no-store'}});
  }catch(err){
   const msg=err instanceof Error?err.message:'发起配对失败';
   if(msg.startsWith('RATE_LIMIT:')){
    const parts=msg.split(':');
    return Response.json({error:parts.slice(2).join(':')||'请求过于频繁'},{status:429,headers:{'Cache-Control':'no-store','Retry-After':parts[1]||'60'}});
   }
   return Response.json({error:msg},{status:400,headers:{'Cache-Control':'no-store'}});
  }
 }
 if(url.pathname==='/api/console/pair/poll' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  try{
   const body=await request.json() as {code?:string;pollSecret?:string};
   const res=await account.pollConsolePairing(body);
   if(res.status==='claimed'){
    return Response.json(
     {ok:true,status:'claimed',role:res.role,label:res.label},
     {headers:{'Cache-Control':'no-store','Set-Cookie':buildConsoleCookie(res.sessionToken,res.ttlSeconds)}},
    );
   }
   return Response.json(res,{headers:{'Cache-Control':'no-store'}});
  }catch(err){
   return Response.json({error:err instanceof Error?err.message:'轮询配对失败'},{status:400,headers:{'Cache-Control':'no-store'}});
  }
 }
 if(url.pathname==='/api/console/passkey/auth-options' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  return Response.json(await account.passkeyAuthOptions(url.origin),{headers:{'Cache-Control':'no-store'}});
 }
 if(url.pathname==='/api/console/passkey/auth-verify' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  try{
   const body=await request.json() as Record<string,string>;
   const res=await account.passkeyAuthVerify(body,url.origin);
   return Response.json({ok:true,role:res.role,label:res.label},{headers:{'Cache-Control':'no-store','Set-Cookie':buildConsoleCookie(res.sessionToken,res.ttlSeconds)}});
  }catch(err){
   return Response.json({error:err instanceof Error?err.message:'Passkey 登录失败'},{status:401,headers:{'Cache-Control':'no-store'}});
  }
 }
 if(url.pathname==='/api/console/unlock' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  const clientKey=request.headers.get('CF-Connecting-IP')||request.headers.get('X-Forwarded-For')||'anon';
  const rl=await account.checkUnlockRateLimit(clientKey);
  if(!rl.allowed){
   return Response.json({error:`错误次数过多，请 ${rl.retryAfterSec} 秒后再试`},{status:429,headers:{'Cache-Control':'no-store','Retry-After':String(rl.retryAfterSec)}});
  }
  let key='';
  try{const b=await request.json() as {key?:string};key=(b.key??'').trim();}catch{return Response.json({error:'Invalid JSON'},{status:400});}
  const passcode=(env as Env & {CONSOLE_PASSCODE?:string}).CONSOLE_PASSCODE?.trim()||'';
  const resolved=await account.resolveConsoleAuth(key);
  if(resolved?.authenticated){
   await account.resetUnlockRateLimit(clientKey);
   return Response.json({ok:true,role:resolved.role},{headers:{'Cache-Control':'no-store','Set-Cookie':buildConsoleCookie(key,resolved.ttlSeconds)}});
  }
  const matchedPass=passcode.length>=6 && await equalSecret(key,passcode);
  const matchedAgent=(env.AGENT_TOKEN?.length??0)>=32 && await equalSecret(key,env.AGENT_TOKEN!);
  const matchedOwner=(env.BRIDGE_TOKEN?.length??0)>=32 && await equalSecret(key,env.BRIDGE_TOKEN!);
  if(matchedPass || matchedAgent || matchedOwner){
   await account.resetUnlockRateLimit(clientKey);
   const minted=await account.mintConsoleKey();
   return Response.json({ok:true,role:'owner_master'},{headers:{'Cache-Control':'no-store','Set-Cookie':buildConsoleCookie(minted.key,CONSOLE_KEY_TTL_MS/1000)}});
  }
  return Response.json({error:'Unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
 }
 if(url.pathname==='/api/console/logout' && request.method==='POST'){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const cookieKey=parseCookie(request.headers.get('Cookie'),CONSOLE_COOKIE_NAME);
  if(cookieKey){
   try{await env.ACCOUNTS.getByName('self-hosted-owner').revokeSingleConsoleToken(cookieKey);}catch{/* best-effort */}
  }
  return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':buildConsoleCookie('',0)}});
 }
 if(
  url.pathname==='/api/console/state' ||
  url.pathname==='/api/console/action' ||
  url.pathname==='/api/console/rpc' ||
  url.pathname==='/api/console/job' ||
  url.pathname==='/api/console/session' ||
  url.pathname==='/api/console/search' ||
  url.pathname==='/api/console/passkey/register-options' ||
  url.pathname==='/api/console/passkey/register-verify'
 ){
  const originErr=forbiddenForeignOrigin(request,env,url);if(originErr)return originErr;
  const account=env.ACCOUNTS.getByName('self-hosted-owner');
  const cookieKey=parseCookie(request.headers.get('Cookie'),CONSOLE_COOKIE_NAME);
  const cookieAuth=cookieKey?await account.resolveConsoleAuth(cookieKey):null;
  const bearerOwner=await ownerAuthenticated(request,env.BRIDGE_TOKEN ?? '');
  const bearerAgent=await ownerAuthenticated(request,env.AGENT_TOKEN ?? '');
  const authCtx=cookieAuth ?? (bearerOwner || bearerAgent ? {
   authenticated:true,visaId:'owner-bearer',label:'Bearer 主人令牌',role:'owner_master' as const,tenantId:'owner',
   guardrails:{allowedEngines:[],blockedPaths:[],allowPromptEnhance:true,allowMediaUpload:true,allowMacros:true,restrictSensitiveTools:false},
   isMaster:true,isFamily:false,ttlSeconds:3600,
  } : null);
  if(!authCtx){
   return Response.json({error:'Unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
  }
  try{
   if(url.pathname==='/api/console/state' && request.method==='GET'){
    return Response.json(await account.getConsoleState(Date.now(),authCtx),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/session' && request.method==='GET'){
    const sessionId=url.searchParams.get('sessionId')??undefined;
    const limitRaw=url.searchParams.get('limit');
    const beforeRaw=url.searchParams.get('beforeId');
    const aroundRaw=url.searchParams.get('aroundId');
    const parsePos=(raw:string|null)=>raw&&/^[1-9]\d*$/.test(raw)?Number(raw):undefined;
    return Response.json(await account.getConsoleSessionTranscript({
     sessionId:sessionId||undefined,
     limit:parsePos(limitRaw),
     beforeId:parsePos(beforeRaw),
     aroundId:parsePos(aroundRaw),
     auth:authCtx,
    }),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/search' && request.method==='GET'){
    const q=(url.searchParams.get('q')??'').trim();
    const sessionId=url.searchParams.get('sessionId')??undefined;
    const role=url.searchParams.get('role')??undefined;
    const limitRaw=url.searchParams.get('limit');
    const limit=limitRaw&&/^[1-9]\d*$/.test(limitRaw)?Number(limitRaw):30;
    return Response.json(await account.searchConsoleConversations({query:q,sessionId:sessionId||undefined,role:role||undefined,limit,auth:authCtx}),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/action' && request.method==='POST'){
    const body=await request.json() as Record<string,unknown>;
    return Response.json(await account.executeConsoleAction(body,authCtx),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/rpc' && request.method==='POST'){
    const body=await request.json() as Record<string,unknown>;
    return Response.json(await account.executeConsoleRpc(body,authCtx),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/job' && request.method==='POST'){
    const body=await request.json() as Record<string,unknown>;
    return Response.json(await account.startAsyncConsoleJob(body,authCtx),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/job' && request.method==='GET'){
    const id=url.searchParams.get('id')??'';
    return Response.json(await account.pollAsyncConsoleJob(id,authCtx),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/passkey/register-options' && request.method==='POST'){
    const body=await request.json().catch(()=>({})) as {label?:string};
    return Response.json(await account.passkeyRegisterOptions(authCtx,body.label,url.origin),{headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname==='/api/console/passkey/register-verify' && request.method==='POST'){
    const body=await request.json() as Record<string,string>;
    return Response.json(await account.passkeyRegisterVerify(authCtx,body,url.origin),{headers:{'Cache-Control':'no-store'}});
   }
   return new Response('Method not allowed',{status:405});
  }catch(err){
   const msg=err instanceof Error?err.message:'操作失败';
   const status=msg.startsWith('FORBIDDEN:')?403:400;
   return Response.json({error:msg.replace(/^FORBIDDEN:\s*/,'')},{status,headers:{'Cache-Control':'no-store'}});
  }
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
   status:()=>account.status(),receive:(seconds)=>account.receive(seconds),reply:(id,text)=>account.reply(id,text),getAttachment:(id,index)=>account.getAttachment(id,index,grant?.id),replyImage:(id,base64)=>account.replyImage(id,base64,grant?.id),replyFile:(id,name,b64)=>account.replyFile(id,name,b64,grant?.id),push:(id,text)=>account.push(id,text,grant?.id),...(owner||grant?{disconnect:()=>account.disconnect()}:{}),ctxGet:(p)=>account.ctxGet(p),ctxAppend:(p)=>account.ctxAppend(p),ctxSearch:(p)=>account.ctxSearch(p),ctxCompact:(p)=>account.ctxCompact(p),ctxRename:(p)=>account.ctxRename(p),requestApproval:(p)=>account.createApproval(p),checkApproval:(p)=>account.checkApproval(p),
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
