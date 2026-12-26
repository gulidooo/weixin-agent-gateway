import {ATTACHMENT_TTL_MS,MAX_INBOUND_ATTACHMENTS,downloadAttachment,type MediaReference} from './image-inbound';
import {decodeOutboundImage,MAX_IMAGE_BYTES} from './image-outbound';
import {decodeOutboundFile,MAX_FILE_BYTES} from './file-outbound';
import { EventStore } from './event-store';
import {sha256,type OAuthGrant} from './oauth-crypto';
import type { EventSubscribeParams, EventUnsubscribeParams } from './events';
import { DurableObject } from 'cloudflare:workers';
import { WeixinClient, WeixinError, validateWeixinBaseUrl } from './weixin';
import {CREATE_GROK_OUTBOX,GROK_MAX_ATTEMPTS,GROK_RETENTION_MS,backoffMs} from './grok-webhook';
import {buildNormalizedBurstEvent,buildNormalizedTestEvent,getWebhookStrategy,postWebhook,resolveWebhookTargets,type NormalizedWeixinEvent} from './webhook-adapter';
import {SessionStore} from './session-store';
import {ContextStore,type ContextRole} from './context-store';
import {buildOrderedModels,executeGatewayCommand,parseGatewayCommand,resolveEffectiveModelAndWorkspace,resolveHarnessProfile} from './command-router';
import {DEFAULT_WORKER_STALE_MS,DEFAULT_WS_ACK_TIMEOUT_MS,WsWorkerPool,resolveWsOfflineFallback} from './ws-pool';
import {CREATE_READER_DOCS,DEFAULT_READER_TTL_MS,MAX_READER_DOCS,MAX_READER_MARKDOWN_BYTES,generateReaderToken,type ReaderDocMeta,type ReaderDocRecord} from './reader';
import {CREATE_APPROVALS,DEFAULT_APPROVAL_TTL_MS,MAX_APPROVALS_STORED,MAX_APPROVAL_DIFF_BYTES,type ApprovalRecord,type ApprovalStatus} from './approval';
import {CONSOLE_KEY_TTL_MS,CREATE_CONSOLE_KEYS} from './console';
import {
 BOOKMARK_KEY_TTL_MS,
 CREATE_CONSOLE_MACROS,
 CREATE_CONSOLE_UPLOADS,
 CREATE_PK_RUNS,
 FAMILY_SAFE_MACROS,
 buildOfflinePromptEnhancement,
 buildPromptEnhanceMetaPrompt,
 bumpMacroUseCount,
 deleteMacro,
 getConsoleUpload,
 listMacros,
 parsePromptEnhanceResponse,
 saveMacro,
 storeConsoleUploads,
 type PkRunRecord,
 type PromptEnhanceCategory,
 type PromptEnhanceTurn,
} from './console-features';
import {
 CREATE_SCHEDULED_JOBS,
 CREATE_SCHEDULED_JOB_RUNS,
 claimDueScheduledJobs,
 deleteScheduledJob,
 earliestScheduledJobAt,
 listScheduledJobRuns,
 listScheduledJobs,
 recordScheduledJobRun,
 toggleScheduledJob,
 upsertScheduledJob,
 type ScheduleKind,
} from './scheduler';
import {CREATE_ROUTE_TELEMETRY,queryTelemetrySummary,recordRouteTelemetry} from './telemetry';
import {
 CREATE_CONSOLE_VISAS,
 CREATE_VISA_TOKENS,
 OWNER_DEFAULT_GUARDRAILS,
 buildFamilyGuardrailPrompt,
 createVisaRecord,
 findActiveVisaByIdOrLabel,
 isPathBlockedByGuardrails,
 listVisas,
 mintCookieTokenForVisa,
 revokeAllVisas,
 revokeFamilyVisas,
 revokeVisa,
 revokeVisaCookieToken,
 updateVisaGuardrails,
 validateVisaCookieToken,
 type AuthContext,
 type VisaGuardrails,
 type VisaRole,
} from './visa';
import {
 CREATE_PASSKEYS,
 CREATE_PASSKEY_CHALLENGES,
 consumePasskeyChallenge,
 createPasskeyChallenge,
 deletePasskey,
 extractPasskeyFromAttestation,
 isValidSignCountIncrement,
 listPasskeys,
 verifyPasskeyAssertion,
 type PasskeyRow,
} from './passkey';
import {
 CREATE_CONSOLE_PAIRINGS,
 CREATE_CONSOLE_RATE_LIMITS,
 approveDevicePairing,
 checkAndConsumeRateLimit,
 clearAllPendingPairings,
 formatPairingCode,
 getPendingPairing,
 listPendingPairings,
 pollDevicePairing,
 rejectDevicePairing,
 resetRateLimit,
 startDevicePairing,
} from './pairing';
import {
 CREATE_CONSOLE_JOBS,
 CREATE_CONSOLE_JOB_RPC_MAP,
 completeJobSlot,
 createAsyncJob,
 getAsyncJob,
 registerJobRpcSlot,
 updateAsyncJob,
} from './console-jobs';
import {
 CREATE_TENANT_MESSAGES,
 CREATE_TENANT_SESSIONS,
 appendTenantMessage,
 createTenantSession,
 ensureTenantActiveSession,
 getTenantTranscript,
 listTenantSessions,
 renameTenantSession,
 searchTenantMessages,
 setTenantSessionTarget,
 switchTenantSession,
} from './tenant-store';

type Binding = { token:string; baseUrl:string; owner:string; generation:string; cursor:string };
type TypingTicketCache = { owner:string; contextToken?:string; ticket:string; expiresAt:number };
type Login = { id:string; qrcode?:string; expires:number };
type Row = { id:string; sender:string; text:string; context:string; state:string; reply:string|null; client_id:string|null; created:number };
const CREATE_MESSAGES = 'CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY,sender TEXT,text TEXT,context TEXT,state TEXT,reply TEXT,client_id TEXT,created INTEGER)';
const CREATE_ATTACHMENTS = 'CREATE TABLE IF NOT EXISTS attachments (message_id TEXT PRIMARY KEY, entries TEXT NOT NULL, expires INTEGER NOT NULL)';
const CREATE_REPLY_DIGESTS = 'CREATE TABLE IF NOT EXISTS reply_digests (message_id TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(message_id,digest))';
const PUSH_CONTEXT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PUSH_RECORD_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
// Burst debounce: owner messages are held briefly so rapid follow-ups ("存", "重点看第三段") wake the agent once.
// Pure media-only bursts (e.g. photo sent before the user types an instruction or picks more photos)
// hold longer (10s quiet window / 25s max) and snap back to 3s as soon as instruction text arrives.
export const DEBOUNCE_MS = 3000;
export const MAX_DEBOUNCE_MS = 10000;
export const MEDIA_DEBOUNCE_MS = 10000;
export const MAX_MEDIA_DEBOUNCE_MS = 25000;
export const DEFAULT_MEDIA_STAGE_TTL_MS = 5 * 60 * 1000;
export type MediaStagingMode = 'all' | 'images' | 'off';
const CREATE_GROK_BURST = 'CREATE TABLE IF NOT EXISTS grok_burst (seq INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL UNIQUE, text TEXT NOT NULL, attachments TEXT NOT NULL, created INTEGER NOT NULL)';
const CREATE_STAGED_MEDIA = 'CREATE TABLE IF NOT EXISTS staged_media (seq INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL UNIQUE, text TEXT NOT NULL, attachments TEXT NOT NULL, created INTEGER NOT NULL, expires_at INTEGER NOT NULL)';
const CREATE_GATEWAY_SETTINGS = 'CREATE TABLE IF NOT EXISTS gateway_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)';
const CREATE_MERGED_MESSAGES = 'CREATE TABLE IF NOT EXISTS merged_messages (message_id TEXT PRIMARY KEY, leader_id TEXT NOT NULL, created_at INTEGER NOT NULL)';
const CREATE_INSTANT_ACKS = 'CREATE TABLE IF NOT EXISTS instant_acks (message_id TEXT PRIMARY KEY, created INTEGER NOT NULL)';
const CREATE_OFFLINE_NOTICES = 'CREATE TABLE IF NOT EXISTS offline_notices (message_id TEXT PRIMARY KEY, created INTEGER NOT NULL)';
const CREATE_MESSAGE_ROUTES = "CREATE TABLE IF NOT EXISTS message_routes (message_id TEXT PRIMARY KEY, source TEXT NOT NULL, fallback_from TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL)";
const CREATE_IN_FLIGHT = 'CREATE TABLE IF NOT EXISTS in_flight_dispatches (message_id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, target TEXT NOT NULL, normalized TEXT NOT NULL, dispatched_at INTEGER NOT NULL)';
const CREATE_GATEWAY_EVENTS = "CREATE TABLE IF NOT EXISTS gateway_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, message_id TEXT NOT NULL DEFAULT '', target TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL)";
export const INSTANT_ACK_TEXT = '收到，正在处理。';
const INSTANT_ACK_TIMEOUT_MS = 8000;
const TYPING_TICKET_TTL_MS = 10 * 60 * 1000;
const TYPING_REFRESH_MIN_GAP_MS = 2500;
const CREATE_PUSHES = 'CREATE TABLE IF NOT EXISTS pushes (id TEXT PRIMARY KEY, digest TEXT NOT NULL, state TEXT NOT NULL, client_id TEXT NOT NULL, created INTEGER NOT NULL)';
export class WeixinAccount extends DurableObject<Env> {
 constructor(ctx:DurableObjectState, env:Env) {
  super(ctx,env);
  ctx.storage.sql.exec(CREATE_MESSAGES);
  ctx.storage.sql.exec(CREATE_PUSHES);
  ctx.storage.sql.exec(CREATE_REPLY_DIGESTS);
  ctx.storage.sql.exec(CREATE_ATTACHMENTS);
  ctx.storage.sql.exec(CREATE_GROK_OUTBOX);
  ctx.storage.sql.exec(CREATE_INSTANT_ACKS);
  ctx.storage.sql.exec(CREATE_OFFLINE_NOTICES);
  ctx.storage.sql.exec(CREATE_MESSAGE_ROUTES);
  ctx.storage.sql.exec(CREATE_IN_FLIGHT);
  ctx.storage.sql.exec(CREATE_GATEWAY_EVENTS);
  ctx.storage.sql.exec(CREATE_GROK_BURST);
  ctx.storage.sql.exec(CREATE_STAGED_MEDIA);
  ctx.storage.sql.exec(CREATE_GATEWAY_SETTINGS);
  ctx.storage.sql.exec(CREATE_MERGED_MESSAGES);
  ctx.storage.sql.exec(CREATE_READER_DOCS);
  ctx.storage.sql.exec(CREATE_APPROVALS);
  ctx.storage.sql.exec(CREATE_CONSOLE_KEYS);
  ctx.storage.sql.exec(CREATE_CONSOLE_MACROS);
  ctx.storage.sql.exec(CREATE_CONSOLE_UPLOADS);
  ctx.storage.sql.exec(CREATE_PK_RUNS);
  ctx.storage.sql.exec(CREATE_SCHEDULED_JOBS);
  ctx.storage.sql.exec(CREATE_SCHEDULED_JOB_RUNS);
  ctx.storage.sql.exec(CREATE_ROUTE_TELEMETRY);
  ctx.storage.sql.exec(CREATE_CONSOLE_VISAS);
  ctx.storage.sql.exec(CREATE_VISA_TOKENS);
  ctx.storage.sql.exec(CREATE_PASSKEYS);
  ctx.storage.sql.exec(CREATE_PASSKEY_CHALLENGES);
  ctx.storage.sql.exec(CREATE_CONSOLE_PAIRINGS);
  ctx.storage.sql.exec(CREATE_CONSOLE_RATE_LIMITS);
  ctx.storage.sql.exec(CREATE_CONSOLE_JOBS);
  ctx.storage.sql.exec(CREATE_CONSOLE_JOB_RPC_MAP);
  ctx.storage.sql.exec(CREATE_TENANT_SESSIONS);
  ctx.storage.sql.exec(CREATE_TENANT_MESSAGES);
  this.ensureOutboxColumns();
  this.sessions().init();
  this.context().init();
 }
 private _context?: ContextStore;
 private _wsPool?: WsWorkerPool;
 private lastTypingSentAt = 0;
 private sessions() { return new SessionStore(this.ctx.storage.sql); }
 private context() { return (this._context ??= new ContextStore(this.ctx.storage.sql)); }
 private wsPool() {
  if(!this._wsPool){
   const readMs=(raw:string|undefined,fallback:number,min:number,max:number)=>{const n=raw===undefined||raw.trim()===''?NaN:Number(raw);return Number.isFinite(n)&&n>=min&&n<=max?n:fallback;};
   this._wsPool=new WsWorkerPool(this.ctx,{
    staleTimeoutMs:readMs(this.env.WS_WORKER_STALE_MS,DEFAULT_WORKER_STALE_MS,1000,600_000),
    ackTimeoutMs:readMs(this.env.WS_ACK_TIMEOUT_MS,DEFAULT_WS_ACK_TIMEOUT_MS,100,30_000),
   });
  }
  return this._wsPool;
 }
 private ensureOutboxColumns() {
  try{this.ctx.storage.sql.exec("ALTER TABLE grok_outbox ADD COLUMN target TEXT NOT NULL DEFAULT ''");}catch{/* Column already exists. */}
  try{this.ctx.storage.sql.exec('ALTER TABLE grok_outbox ADD COLUMN normalized TEXT');}catch{/* Column already exists. */}
  try{this.ctx.storage.sql.exec("ALTER TABLE reader_docs ADD COLUMN message_id TEXT NOT NULL DEFAULT ''");}catch{/* Column already exists. */}
  try{this.ctx.storage.sql.exec("ALTER TABLE console_keys ADD COLUMN label TEXT NOT NULL DEFAULT ''");}catch{/* Column already exists. */}
  try{this.ctx.storage.sql.exec("ALTER TABLE console_keys ADD COLUMN kind TEXT NOT NULL DEFAULT 'session'");}catch{/* Column already exists. */}
  // Hard-purge legacy 365-day plaintext bookmarks & half-restricted owner_standard sessions immediately.
  try{this.ctx.storage.sql.exec("DELETE FROM console_keys WHERE kind='bookmark'");}catch{/* ignore */}
  try{
   this.ctx.storage.sql.exec("DELETE FROM visa_tokens WHERE visa_id IN (SELECT id FROM console_visas WHERE role='owner_standard')");
   this.ctx.storage.sql.exec("UPDATE console_visas SET status='revoked' WHERE role='owner_standard'");
  }catch{/* ignore */}
 }
 async fetch(request:Request):Promise<Response> {
  const url=new URL(request.url);
  if(url.pathname==='/ws/agent' && (request.headers.get('Upgrade')??'').toLowerCase()==='websocket'){
   const {response,meta}=this.wsPool().accept(request);
   this.recordGatewayEvent('ok','ws_connect',`节点上线：${meta.label}（${meta.runtime} · 优先级 ${meta.priority}）`,{target:meta.workerId});
   this.ctx.waitUntil(this.flushOnWorkerConnect(meta.workerId,meta.runtime));
   return response;
  }
  return new Response('Not found',{status:404});
 }
 webSocketMessage(ws:WebSocket,message:string|ArrayBuffer) {
  const res=this.wsPool().handleMessage(ws,message);
  if(res.kind==='result'){
   if(res.sessionId&&res.workerId&&res.conversationId){
    try{this.sessions().setWorkerConversation(res.sessionId,`${res.workerId}::${res.workspace||'workspace'}`,res.conversationId);}catch{/* Best-effort conversation ID sync. */}
   }
   this.recordGatewayEvent(
    res.ok?'ok':res.error==='cancelled'?'warn':'error',
    'worker_result',
    `节点 ${res.workerId||'local'} 返回：${res.ok?'执行完成':(res.error||'执行失败')}`,
    {messageId:res.messageId,target:res.workerId},
   );
   if(res.messageId){
    const infRow=this.ctx.storage.sql.exec<{dispatched_at:number;target:string}>('SELECT dispatched_at,target FROM in_flight_dispatches WHERE message_id=?',res.messageId).toArray()[0];
    const latencyMs=infRow?Math.max(0,Date.now()-infRow.dispatched_at):0;
    const wMeta=this.wsPool().listWorkers().find(w=>w.workerId===res.workerId);
    recordRouteTelemetry(this.ctx.storage.sql,{
     messageId:res.messageId,
     target:infRow?.target||res.workerId||'local',
     workerId:res.workerId||'',
     runtime:wMeta?.runtime||'local',
     status:res.ok?'ok':res.error==='cancelled'?'cancelled':'error',
     latencyMs,
     error:res.error||'',
    });
    if(res.ok||res.repliedViaMcp||res.error==='cancelled'){
     try{this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',res.messageId);}catch{/* ignore */}
    }else if(res.workerId){
     this.ctx.waitUntil(this.failoverInFlightDispatches(res.workerId,res.messageId));
    }
   }
   this.ctx.waitUntil(Promise.allSettled([
    this.ctx.storage.put('lastWsResult',{at:new Date().toISOString(),workerId:res.workerId??null,messageId:res.messageId??null,ok:res.ok??false,repliedViaMcp:res.repliedViaMcp??false,error:res.error??null}),
    this.stopTypingIndicator(),
   ]));
  }else if(res.kind==='status'&&res.typing){
   this.ctx.waitUntil(this.refreshTypingIndicator(res.messageId));
  }else if(res.kind==='progress'&&res.messageId&&res.progressText){
   this.ctx.waitUntil(this.sendProgressNotice(res.messageId,res.progressText));
  }else if(res.kind==='rpc_result'&&res.rpcId){
   this.ctx.waitUntil(this.handleAsyncJobRpcResult(res.rpcId,{ok:res.ok===true,data:res.rpcData,error:res.error,workerLabel:res.workerLabel,workerId:res.workerId}));
  }
 }
 /** Completes hibernation-safe async Console jobs (prompt_enhance, multi_compare, family_chat) when WS rpc_result arrives. */
 private async handleAsyncJobRpcResult(rpcId:string,outcome:{ok:boolean;data?:unknown;error?:string;workerLabel?:string;workerId?:string}) {
  const now=Date.now();
  const completed=completeJobSlot(this.ctx.storage.sql,rpcId,outcome,now);
  if(!completed)return;
  const {job,allDone,slots}=completed;
  let meta:Record<string,unknown>={};
  try{meta=JSON.parse(job.meta_json||'{}') as Record<string,unknown>;}catch{/* ignore */}

  if(job.kind==='prompt_enhance'){
   if(outcome.ok&&outcome.data&&typeof outcome.data==='object'){
    const d=outcome.data as {rawText?:string;workerLabel?:string};
    if(typeof d.rawText==='string'&&d.rawText.trim()){
     const parsed=parsePromptEnhanceResponse(d.rawText,d.workerLabel||outcome.workerLabel||outcome.workerId||'AI');
     updateAsyncJob(this.ctx.storage.sql,job.id,{status:'done',result:{...parsed},now});
     return;
    }
   }
   const fb=buildOfflinePromptEnhancement({
    draft:String(meta.draft||''),
    category:(String(meta.category||'auto') as PromptEnhanceCategory),
    currentPrompt:meta.currentPrompt?String(meta.currentPrompt):undefined,
    refinement:meta.refinement?String(meta.refinement):undefined,
   });
   updateAsyncJob(this.ctx.storage.sql,job.id,{
    status:'done',
    result:{...fb,notes:`节点执行异常（${outcome.error||'未返回有效内容'}），已自动切至专业模板补全。`},
    now,
   });
   return;
  }

  if(job.kind==='multi_compare'){
   const pkId=String(meta.pkId||'');
   const slotA=slots.find(s=>s.slot==='a');
   const slotB=slots.find(s=>s.slot==='b');
   const parseSlot=(s?:typeof slotA)=>{
    if(!s||s.status==='running')return {status:'running',text:'',meta:{}};
    if(s.status==='error')return {status:'error',text:s.error||'该节点执行失败',meta:{workerLabel:s.target}};
    try{
     const d=JSON.parse(s.result_json||'{}') as {text?:string;model?:string;effort?:string;workspace?:string;workerLabel?:string;latencyMs?:number};
     return {status:'done',text:String(d.text||'').slice(0,24000),meta:{model:d.model||'',effort:d.effort||'',workspace:d.workspace||'',workerLabel:d.workerLabel||s.target,latencyMs:d.latencyMs??0}};
    }catch{return {status:'error',text:'结果解析失败',meta:{workerLabel:s.target}};}
   };
   const a=parseSlot(slotA);
   const b=parseSlot(slotB);
   if(pkId){
    this.ctx.storage.sql.exec(
     'UPDATE pk_runs SET status_a=?,status_b=?,result_a=?,result_b=?,meta_a=?,meta_b=?,updated_at=? WHERE id=?',
     a.status,b.status,a.text,b.text,JSON.stringify(a.meta),JSON.stringify(b.meta),now,pkId,
    );
   }
   if(allDone){
    const pk=pkId?this.ctx.storage.sql.exec<PkRunRecord>('SELECT * FROM pk_runs WHERE id=?',pkId).toArray()[0]:null;
    updateAsyncJob(this.ctx.storage.sql,job.id,{status:'done',result:pk?{pk}:{a,b},now});
    this.recordGatewayEvent('ok','multi_compare',`多模型对照完成：${String(meta.targetA||'A')} vs ${String(meta.targetB||'B')}`);
   }
   return;
  }

  if(job.kind==='family_chat'){
   const sessionId=String(meta.sessionId||'');
   const engineLabel=String(meta.engineLabel||outcome.workerLabel||outcome.workerId||'AI');
   if(outcome.ok&&outcome.data&&typeof outcome.data==='object'){
    const d=outcome.data as {text?:string;workerLabel?:string;model?:string;latencyMs?:number};
    const replyText=String(d.text||'').trim();
    if(replyText){
     let readerToken='';
     if(replyText.length>=260){
      try{
       const created=await this.createReaderDoc({
        title:String(meta.sessionName||'AI 回复详情'),
        markdown:replyText,
        meta:{sessionId,sessionName:String(meta.sessionName||'家人对话'),workerLabel:d.workerLabel||engineLabel,model:d.model||'',readOnly:true,tenantId:job.tenant_id},
       });
       readerToken=created.token;
      }catch{/* best-effort reader */}
     }
     const msg=appendTenantMessage(this.ctx.storage.sql,{
      tenantId:job.tenant_id,
      sessionId,
      role:'assistant',
      content:replyText,
      engine:d.workerLabel||engineLabel,
      readerToken,
      now,
     });
     updateAsyncJob(this.ctx.storage.sql,job.id,{status:'done',result:{message:msg,readerToken,engine:d.workerLabel||engineLabel,latencyMs:d.latencyMs??0},now});
     return;
    }
   }
   const errText=outcome.error||'节点未返回有效回答，请切换其他可用引擎重试';
   appendTenantMessage(this.ctx.storage.sql,{tenantId:job.tenant_id,sessionId,role:'assistant',content:`⚠️ 执行失败：${errText}`,engine:engineLabel,now});
   updateAsyncJob(this.ctx.storage.sql,job.id,{status:'error',error:errText,now});
  }
 }
 webSocketClose(ws:WebSocket) {
  const workerId=this.wsPool().handleClose(ws);
  if(workerId){
   this.recordGatewayEvent('warn','ws_disconnect',`节点断开：${workerId}`,{target:workerId});
   this.ctx.waitUntil(this.failoverInFlightDispatches(workerId));
  }
 }
 webSocketError(ws:WebSocket) {
  const workerId=this.wsPool().handleError(ws);
  if(workerId){
   this.recordGatewayEvent('error','ws_disconnect',`节点连接异常断开：${workerId}`,{target:workerId});
   this.ctx.waitUntil(this.failoverInFlightDispatches(workerId));
  }
 }
 private recordGatewayEvent(
  level:'info'|'ok'|'warn'|'error',
  kind:string,
  summary:string,
  meta?:{messageId?:string;target?:string;now?:number},
 ) {
  try{
   const ts=meta?.now??Date.now();
   const cleanSummary=summary.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,220);
   const msgId=(meta?.messageId??'').trim().slice(0,128);
   const target=(meta?.target??'').trim().slice(0,80);
   this.ctx.storage.sql.exec(
    'INSERT INTO gateway_events (ts,level,kind,message_id,target,summary) VALUES(?,?,?,?,?,?)',
    ts,level,kind,msgId,target,cleanSummary,
   );
   this.ctx.storage.sql.exec(
    'DELETE FROM gateway_events WHERE id NOT IN (SELECT id FROM gateway_events ORDER BY id DESC LIMIT 60)',
   );
  }catch{/* Best-effort observability log must never disrupt gateway flow. */}
 }
 private recordMessageRoute(messageId:string,source:string,fallbackFrom='',now=Date.now()) {
  try{
   this.ctx.storage.sql.exec('DELETE FROM message_routes WHERE created_at<?',now-7*24*60*60*1000);
   this.ctx.storage.sql.exec(
    'INSERT INTO message_routes (message_id,source,fallback_from,created_at) VALUES(?,?,?,?) ON CONFLICT(message_id) DO UPDATE SET source=excluded.source,fallback_from=excluded.fallback_from,created_at=excluded.created_at',
    messageId,source,fallbackFrom,now,
   );
  }catch{/* Best-effort route attribution. */}
 }
 /** Immediately fails over any pending in-flight tasks when a Mac disconnects or aborts mid-turn (e.g. lid closed). */
 private async failoverInFlightDispatches(failedWorkerId:string,onlyMessageId?:string) {
  try{
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return;
   const now=Date.now();
   const rows=onlyMessageId
    ?this.ctx.storage.sql.exec<{message_id:string;worker_id:string;target:string;normalized:string;dispatched_at:number}>(
      'SELECT message_id,worker_id,target,normalized,dispatched_at FROM in_flight_dispatches WHERE worker_id=? AND message_id=?',
      failedWorkerId,onlyMessageId,
     ).toArray()
    :this.ctx.storage.sql.exec<{message_id:string;worker_id:string;target:string;normalized:string;dispatched_at:number}>(
      'SELECT message_id,worker_id,target,normalized,dispatched_at FROM in_flight_dispatches WHERE worker_id=? AND dispatched_at>=?',
      failedWorkerId,now-30*60*1000,
     ).toArray();
   if(!rows.length)return;
   const {targets,defaultTarget}=resolveWebhookTargets(this.env);
   const excluded=new Set([failedWorkerId]);
   for(const row of rows){
    this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',row.message_id);
    recordRouteTelemetry(this.ctx.storage.sql,{messageId:row.message_id,target:row.target,workerId:failedWorkerId,runtime:'local',status:'failover',fallback:true,error:'worker_disconnected'});
    const msgRow=this.ctx.storage.sql.exec<{state:string;context:string}>('SELECT state,context FROM messages WHERE id=?',row.message_id).toArray()[0];
    if(!msgRow||msgRow.state!=='pending')continue;
    let event:NormalizedWeixinEvent|null=null;
    try{event=JSON.parse(row.normalized) as NormalizedWeixinEvent;}catch{event=null;}
    if(!event)continue;

    // 1. Try another online ready local Mac matching this target (or runtime pool) first.
    const runtimeTarget=this.inferRuntimeName(row.target,this.wsPool().listWorkers(Date.now()));
    const wsRes=await this.wsPool().dispatch(runtimeTarget,event,Date.now(),excluded);
    if((await this.ctx.storage.get<Binding>('binding'))?.generation!==b.generation)return;
    if(wsRes.ok&&wsRes.workerId){
     this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO in_flight_dispatches (message_id,worker_id,target,normalized,dispatched_at) VALUES(?,?,?,?,?)',
      row.message_id,wsRes.workerId,row.target,row.normalized,Date.now(),
     );
     this.recordMessageRoute(row.message_id,'local','',Date.now());
     this.recordGatewayEvent('warn','failover',`节点 ${failedWorkerId} 中断，已自动改派至备用节点 ${wsRes.label||wsRes.workerId}`,{messageId:row.message_id,target:wsRes.workerId});
     await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:row.message_id,target:row.target,workerId:wsRes.workerId,label:wsRes.label??null,runtime:wsRes.runtime??null,tried:[failedWorkerId,...wsRes.tried],fallback:false});
     continue;
    }

    // 2. Otherwise immediately fall back to cloud Grok so the user never waits for a sleeping Mac.
    const fallback=resolveWsOfflineFallback(this.env.WS_OFFLINE_FALLBACK,targets,defaultTarget,row.target);
    if(fallback){
     const fallbackBody=fallback.strategy.formatBody(event);
     const result=await postWebhook(fallback,row.message_id,fallbackBody);
     if((await this.ctx.storage.get<Binding>('binding'))?.generation!==b.generation)return;
     if(result.ok){
      this.recordMessageRoute(row.message_id,fallback.name,row.target,Date.now());
      this.recordGatewayEvent('warn','failover',`节点 ${failedWorkerId} 中断且无备用 Mac，已自动转交 ${fallback.name}`,{messageId:row.message_id,target:fallback.name});
      await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:row.message_id,target:row.target,workerId:null,label:null,runtime:fallback.name,tried:[failedWorkerId],fallback:true});
      await this.sendOfflineNotice(b,row.message_id,`本地 ${row.target} 节点已断开/休眠，已自动转由 ${fallback.name} 处理。`);
     }else{
      this.recordGatewayEvent('error','failover',`自动转交 ${fallback.name} 失败（HTTP ${result.status??0}）`,{messageId:row.message_id,target:fallback.name});
     }
    }
   }
  }catch{/* Best-effort failover must never crash WebSocket handlers. */}
 }
 private async flushOnWorkerConnect(workerId:string,runtime:string) {
  try{
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return;
   const now=Date.now();
   this.ctx.storage.sql.exec(
    'UPDATE grok_outbox SET next=?,attempts=0 WHERE (lower(target)=? OR lower(target)=?) AND attempts<=?',
    now,runtime.toLowerCase(),workerId.toLowerCase(),GROK_MAX_ATTEMPTS,
   );
   await this.flushGrok(b.generation);
  }catch{/* Never break WebSocket connect on background flush failure. */}
 }
 private inferRuntimeName(target:string,workers:readonly {workerId:string;runtime:string}[]):string {
  const lower=(target||'').trim().toLowerCase();
  if(!lower)return 'agy';
  const hit=workers.find(w=>w.workerId.toLowerCase()===lower||w.runtime.toLowerCase()===lower);
  if(hit)return hit.runtime.toLowerCase();
  if(lower==='codex'||lower.endsWith('-codex'))return 'codex';
  if(lower==='pi'||lower.endsWith('-pi'))return 'pi';
  if(lower==='orca'||lower.endsWith('-orca'))return 'orca';
  return 'agy';
 }
 private availableRouteTargets(now=Date.now()) {
  const {targets,defaultTarget}=resolveWebhookTargets(this.env);
  const workers=this.wsPool().listWorkers(now);
  // WYSIWYG: expose configured HTTP targets, online runtime pools (for multi-Mac failover), and individual online Mac nodes.
  const names=new Set<string>(targets.keys());
  for(const w of workers){names.add(w.runtime);}
  for(const w of workers){names.add(w.workerId);}
  const readyAgy=workers.find(w=>w.ready&&w.runtime.toLowerCase()==='agy')?.runtime??null;
  const readyAny=workers.find(w=>w.ready)?.runtime??null;
  const effectiveDefaultTarget=readyAgy??readyAny??defaultTarget?.name??workers[0]?.runtime??null;
  const fallback=resolveWsOfflineFallback(this.env.WS_OFFLINE_FALLBACK,targets,defaultTarget,'agy');
  return {targets,defaultTarget,effectiveDefaultTarget,workers,availableTargets:Array.from(names),offlineFallbackTarget:fallback?.name??null};
 }
 private events() { return new EventStore(this.ctx,(this.env.CALLBACK_HOSTS ?? '').split(',').map(x=>x.trim()).filter(Boolean)); }
 async subscribe(params:EventSubscribeParams,oauthGrant?:string) { return this.events().subscribe(params,oauthGrant); }
 async setOAuthGrant(grant:OAuthGrant|null) {
  return this.ctx.blockConcurrencyWhile(async()=>{
   const old=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');
   if(grant && old?.id===grant.id)return;
   this.events();
   this.ctx.storage.transactionSync(()=>{
    this.ctx.storage.sql.exec('DELETE FROM subscriptions');
    this.ctx.storage.sql.exec('DELETE FROM outbox');
    this.ctx.storage.sql.exec('DELETE FROM event_revisions');
   });
   await this.ctx.storage.put('oauthGrant',grant);
   const binding=await this.ctx.storage.get<Binding>('binding');
   if(binding){
    await this.ctx.storage.put('binding',{...binding,generation:crypto.randomUUID()});
    await this.ctx.storage.setAlarm(Date.now()+1000);
   }
  });
 }
 async unsubscribe(params:EventUnsubscribeParams) { return this.events().unsubscribe(params); }
 async startLogin() {
  // Reserve before network I/O. A second request must not replace an in-flight QR.
  const id=crypto.randomUUID();
  const reservationError=await this.ctx.blockConcurrencyWhile(async()=>{
   if(await this.ctx.storage.get('binding'))return 'Disconnect before rebinding';
   const existing=await this.ctx.storage.get<Login>('login');
   if(existing && existing.expires>Date.now())return 'Login already pending; check its status or disconnect first';
   await this.ctx.storage.put('login',{id,expires:Date.now()+300000} satisfies Login);
   return null;
  });
  if(reservationError)throw new Error(reservationError);
  try {
   const result=await new WeixinClient().createLogin();
   const committed=await this.ctx.blockConcurrencyWhile(async()=>{
    const current=await this.ctx.storage.get<Login>('login');
    if(current?.id!==id || current.expires<Date.now())return null;
    await this.ctx.storage.put('login',{...current,qrcode:result.qrcode});
    return {qrcode_img_content:result.qrcode_img_content};
   });
   if(!committed)throw new Error('Login cancelled or expired');
   return committed;
  }catch(error){
   await this.ctx.blockConcurrencyWhile(async()=>{
    if((await this.ctx.storage.get<Login>('login'))?.id===id)await this.ctx.storage.delete('login');
   });
   throw error;
  }
 }
 async pollLogin() {
  const login=await this.ctx.storage.get<Login>('login');
  if(!login || login.expires<Date.now())return {status:'expired'};
  if(!login.qrcode)return {status:'preparing'};
  const result=await new WeixinClient().pollLogin(login.qrcode);
  if(result.status==='confirmed' && (!result.bot_token || !result.ilink_user_id))throw new Error('Incomplete login response');
  const baseUrl=result.status==='confirmed'?validateWeixinBaseUrl(result.baseurl ?? 'https://ilinkai.weixin.qq.com'):undefined;
  return this.ctx.blockConcurrencyWhile(async()=>{
   const current=await this.ctx.storage.get<Login>('login');
   if(current?.id!==login.id || current.expires<Date.now())return {status:'cancelled'};
   if(result.status==='confirmed'){
    if(await this.ctx.storage.get('binding'))return {status:'cancelled'};
    const binding:Binding={token:result.bot_token!,owner:result.ilink_user_id!,baseUrl:baseUrl!,generation:crypto.randomUUID(),cursor:''};
    await this.ctx.storage.put('binding',binding);
    await this.ctx.storage.delete('login');
    await this.ctx.storage.setAlarm(Date.now()+1000);
   }
   return {status:result.status};
  });
 }
 async recordCallbackAttempt(hostname:string) {
  // Never accept a URL, path, query, port, or signing material into diagnostics.
  const safe=hostname.length<=253 && hostname.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  await this.ctx.storage.put('lastCallbackAttempt',{hostname:safe?hostname:null,at:new Date().toISOString()});
 }
 async getCallbackDiagnostics() {
  const messageCounts={pending:0,sending:0,sent:0,uncertain:0};
  for(const row of this.ctx.storage.sql.exec<{state:string;n:number}>('SELECT state,COUNT(*) AS n FROM messages GROUP BY state').toArray()){
   if(Object.hasOwn(messageCounts,row.state))messageCounts[row.state as keyof typeof messageCounts]=row.n;
  }
  return {accountCodeRevision:'message-diagnostics-v3',lastCallbackAttempt:await this.ctx.storage.get('lastCallbackAttempt')??null,messageCounts,lastNonEmptyBatch:await this.ctx.storage.get('lastNonEmptyBatch')??null};
 }
 async status(includeDiagnostics=false) {
  const b=await this.ctx.storage.get<Binding>('binding');
  const active=this.sessions().getActiveSession();
  const {targets,workers,offlineFallbackTarget}=this.availableRouteTargets();
  return {...(includeDiagnostics?{lastCallbackAttempt:await this.ctx.storage.get('lastCallbackAttempt')??null}:{}),...await this.events().summary(),connected:!!b,multiReply:true,...this.grokSummary(),activeSession:{id:active.id,name:active.name,target:active.target||null,model:active.model||null,workspace:active.workspace||null,viewMode:active.viewMode||'auto',workerSessions:active.workerSessions},webhookTargets:Array.from(targets.keys()),wsWorkers:workers,wsOfflineFallback:offlineFallbackTarget,lastWsDispatch:await this.ctx.storage.get('lastWsDispatch')??null,lastWsResult:await this.ctx.storage.get('lastWsResult')??null,imageReply:true,fileReply:true,fileMaxBytes:MAX_FILE_BYTES,mediaInbox:true,imageMaxBytes:MAX_IMAGE_BYTES,pending:this.ctx.storage.sql.exec<{n:number}>("SELECT COUNT(*) AS n FROM messages WHERE state='pending'").one().n,lastPoll:await this.ctx.storage.get('lastPoll') ?? null,lastError:await this.ctx.storage.get('lastError') ?? null};
 }
 /** Reads persistent gateway behavior settings (editable live in /console, with safe env fallbacks). */
 private getGatewaySettings():{mediaStaging:MediaStagingMode;debounceMs:number;mediaStageTtlMs:number} {
  const env=this.env as Env & {GROK_DEBOUNCE_MS?:string;GROK_MEDIA_DEBOUNCE_MS?:string;GROK_MEDIA_STAGING?:string};
  const map=new Map<string,string>();
  for(const r of this.ctx.storage.sql.exec<{key:string;value:string}>('SELECT key,value FROM gateway_settings').toArray()){
   map.set(r.key,r.value);
  }
  const hasExplicitDebounce=env.GROK_DEBOUNCE_MS!==undefined&&env.GROK_DEBOUNCE_MS.trim()!=='';
  const hasExplicitMediaDebounce=env.GROK_MEDIA_DEBOUNCE_MS!==undefined&&env.GROK_MEDIA_DEBOUNCE_MS.trim()!=='';
  const readMs=(raw:string|undefined,fallback:number,min:number,max:number)=>{const n=raw===undefined||raw.trim()===''?NaN:Number(raw);return Number.isFinite(n)&&n>=min&&n<=max?Math.round(n):fallback;};
  const parseMode=(raw:string|undefined):MediaStagingMode|null=>{
   const v=(raw??'').trim().toLowerCase();
   return v==='all'||v==='images'||v==='off'?v:null;
  };
  const envDebounce=readMs(env.GROK_DEBOUNCE_MS,DEBOUNCE_MS,0,60000);
  const defaultStaging:MediaStagingMode=(hasExplicitDebounce&&envDebounce===0)||hasExplicitMediaDebounce?'off':'all';
  const mediaStaging=parseMode(map.get('media_staging'))??parseMode(env.GROK_MEDIA_STAGING)??defaultStaging;
  const debounceMs=readMs(map.get('debounce_ms'),envDebounce,0,30000);
  const mediaStageTtlMs=readMs(map.get('media_stage_ttl_ms'),DEFAULT_MEDIA_STAGE_TTL_MS,60000,1800000);
  return {mediaStaging,debounceMs,mediaStageTtlMs};
 }
 private setGatewaySetting(key:string,value:string,now=Date.now()) {
  this.ctx.storage.sql.exec('INSERT OR REPLACE INTO gateway_settings (key,value,updated_at) VALUES(?,?,?)',key,value,now);
 }
 /** Quiet window and burst cap; persisted gateway_settings and env overrides apply cleanly. */
 private debounceConfig() {
  const env=this.env as Env & {GROK_DEBOUNCE_MS?:string;GROK_MAX_DEBOUNCE_MS?:string;GROK_MEDIA_DEBOUNCE_MS?:string};
  const settings=this.getGatewaySettings();
  const read=(raw:string|undefined,fallback:number)=>{const n=raw===undefined||raw.trim()===''?NaN:Number(raw);return Number.isFinite(n)&&n>=0&&n<=60000?n:fallback;};
  const hasExplicitDebounce=env.GROK_DEBOUNCE_MS!==undefined&&env.GROK_DEBOUNCE_MS.trim()!=='';
  const debounce=settings.debounceMs;
  const max=Math.max(debounce,read(env.GROK_MAX_DEBOUNCE_MS,Math.max(MAX_DEBOUNCE_MS,debounce*3)));
  const defaultMediaDebounce=hasExplicitDebounce?debounce:MEDIA_DEBOUNCE_MS;
  const mediaDebounce=read(env.GROK_MEDIA_DEBOUNCE_MS,defaultMediaDebounce);
  const mediaMax=Math.max(mediaDebounce,hasExplicitDebounce?Math.max(max,mediaDebounce*2):MAX_MEDIA_DEBOUNCE_MS);
  return {debounce,max,mediaDebounce,mediaMax,mediaStaging:settings.mediaStaging,mediaStageTtlMs:settings.mediaStageTtlMs};
 }
 private burstRows() {
  return this.ctx.storage.sql.exec<{message_id:string;text:string;attachments:string;created:number}>('SELECT message_id,text,attachments,created FROM grok_burst ORDER BY seq').toArray();
 }
 private pruneExpiredStagedMedia(now=Date.now()) {
  const expired=this.ctx.storage.sql.exec<{message_id:string}>('SELECT message_id FROM staged_media WHERE expires_at<=?',now).toArray();
  if(!expired.length)return 0;
  for(const e of expired){
   this.ctx.storage.sql.exec("UPDATE messages SET state='expired',reply='[暂存附件已过期]' WHERE id=? AND state='pending'",e.message_id);
  }
  this.ctx.storage.sql.exec('DELETE FROM staged_media WHERE expires_at<=?',now);
  return expired.length;
 }
 private getStagedMedia(now=Date.now()) {
  this.pruneExpiredStagedMedia(now);
  return this.ctx.storage.sql.exec<{message_id:string;text:string;attachments:string;created:number;expires_at:number}>(
   'SELECT message_id,text,attachments,created,expires_at FROM staged_media ORDER BY seq',
  ).toArray();
 }
 private clearStagedMedia(now=Date.now()):number {
  const rows=this.ctx.storage.sql.exec<{message_id:string}>('SELECT message_id FROM staged_media').toArray();
  if(!rows.length)return 0;
  for(const r of rows){
   this.ctx.storage.sql.exec("UPDATE messages SET state='cleared',reply='[已清空暂存附件]' WHERE id=? AND state='pending'",r.message_id);
  }
  this.ctx.storage.sql.exec('DELETE FROM staged_media');
  this.recordGatewayEvent('info','staged_clear',`已清空暂存篮中的 ${rows.length} 条附件消息`,{});
  void now;
  return rows.length;
 }
 private isMediaOnlyBurst(rows:readonly {text:string;attachments:string}[]):boolean {
  if(!rows.length)return false;
  let hasMedia=false;
  for(const r of rows){
   const strippedText=r.text.replace(/\[微信附件：[^\]]+\]/g,'').trim();
   if(strippedText.length>0)return false;
   if(r.attachments&&r.attachments!=='[]')hasMedia=true;
  }
  return hasMedia;
 }
 private shouldStageBurst(rows:readonly {text:string;attachments:string}[],mode:MediaStagingMode):boolean {
  if(mode==='off'||!this.isMediaOnlyBurst(rows))return false;
  if(mode==='all')return true;
  // mode === 'images': stage only when every attachment in the burst is an image
  let hasImage=false;
  for(const r of rows){
   try{
    const list=JSON.parse(r.attachments) as MediaReference[];
    for(const a of list){
     if(a.kind==='image')hasImage=true;
     else return false;
    }
   }catch{return false;}
  }
  return hasImage;
 }
 /** Time at which the pending burst must flush, or null when no burst is pending. */
 private burstDueAt():number|null {
  const rows=this.burstRows();
  if(!rows.length)return null;
  const cfg=this.debounceConfig();
  const hasMedia=rows.some(r=>Boolean(r.attachments&&r.attachments!=='[]'));
  const mediaOnly=this.isMediaOnlyBurst(rows);
  const willStage=this.shouldStageBurst(rows,cfg.mediaStaging);
  // When staging is active, wait only the normal snappy debounce (3s) before staging & notifying the user.
  const quiet=mediaOnly&&!willStage?cfg.mediaDebounce:cfg.debounce;
  const cap=hasMedia&&!willStage?cfg.mediaMax:cfg.max;
  return Math.min(rows[rows.length-1]!.created+quiet,rows[0]!.created+cap);
 }
 /** Moves a due pending burst into staged_media (if pure-media & staging enabled) OR merges staged_media + burst into grok_outbox. */
 private flushBurst(force=false):{flushed:boolean;stagedNotice?:{messageId:string;text:string}} {
  const due=this.burstDueAt();
  if(due===null||(!force&&Date.now()<due))return {flushed:false};
  const rows=this.burstRows();
  const now=Date.now();
  const cfg=this.debounceConfig();
  this.pruneExpiredStagedMedia(now);

  // Zero-LLM Media Staging: hold pure-media bursts until the user sends an instruction (or triggers from /console).
  if(!force&&this.shouldStageBurst(rows,cfg.mediaStaging)){
   const existingCount=this.ctx.storage.sql.exec<{n:number}>('SELECT COUNT(*) AS n FROM staged_media').one().n;
   const expiresAt=now+cfg.mediaStageTtlMs;
   for(const r of rows){
    this.ctx.storage.sql.exec(
     'INSERT OR REPLACE INTO staged_media (message_id,text,attachments,created,expires_at) VALUES(?,?,?,?,?)',
     r.message_id,r.text,r.attachments,r.created,expiresAt,
    );
   }
   if(existingCount>0){
    this.ctx.storage.sql.exec('UPDATE staged_media SET expires_at=?',expiresAt);
   }
   this.ctx.storage.sql.exec('DELETE FROM grok_burst');
   const allStaged=this.getStagedMedia(now);
   let imgCnt=0;let fileCnt=0;
   for(const s of allStaged){
    try{
     for(const a of JSON.parse(s.attachments) as MediaReference[]){
      if(a.kind==='image')imgCnt++;else fileCnt++;
     }
    }catch{/* ignore */}
   }
   const summaryParts:string[]=[];
   if(imgCnt>0)summaryParts.push(`${imgCnt} 张图片`);
   if(fileCnt>0)summaryParts.push(`${fileCnt} 个文件`);
   const mediaDesc=summaryParts.join('、')||`${allStaged.length} 个附件`;
   const ttlMin=Math.max(1,Math.round(cfg.mediaStageTtlMs/60000));
   const latest=rows[rows.length-1]!;
   this.recordGatewayEvent('info','media_staged',`已暂存 ${mediaDesc}（等待文字指令，${ttlMin} 分钟有效）`,{messageId:latest.message_id});
   const noticeText=existingCount>0
    ?`📎 已追加至暂存篮（共 ${mediaDesc}，${ttlMin} 分钟内有效）。直接发文字指令即合并处理，清空发 /clear。`
    :`📎 已暂存 ${mediaDesc}（${ttlMin} 分钟内有效）。可继续发图，或直接发送文字指令一起处理；直接分析发「看图」，清空发 /clear。`;
   return {flushed:false,stagedNotice:{messageId:latest.message_id,text:noticeText}};
  }

  const stagedRows=this.getStagedMedia(now);
  const combined=[...stagedRows,...rows];
  if(stagedRows.length>0){
   this.ctx.storage.sql.exec('DELETE FROM staged_media');
  }
  const session=this.sessions().getActiveSession(now);
  // message_count is synced from context_entries by ContextStore (append/init reconciliation);
  // incrementing here as well would double-count inbound messages.
  const {targets,defaultTarget}=resolveWebhookTargets(this.env);
  const onlineWorkers=this.wsPool().listWorkers(now);
  const readyRuntime=onlineWorkers.find(w=>w.ready&&w.runtime.toLowerCase()==='agy')?.runtime||onlineWorkers.find(w=>w.ready)?.runtime||'';
  const requestedTarget=session.target||readyRuntime||defaultTarget?.name||onlineWorkers[0]?.runtime||'';
  if(requestedTarget){
   const normalized=buildNormalizedBurstEvent(
    combined.map(r=>({messageId:r.message_id,text:r.text,attachments:JSON.parse(r.attachments) as MediaReference[],createdAt:r.created})),
    {id:session.id,name:session.name,model:session.model||undefined,effort:session.effort||undefined,workspace:session.workspace||undefined,viewMode:session.viewMode||undefined,messageCount:session.messageCount,workerSessions:session.workerSessions},
   );
   const httpTarget=targets.get(requestedTarget);
   const strategy=httpTarget?.strategy??getWebhookStrategy(requestedTarget)??getWebhookStrategy('generic')!;
   const body=strategy.formatBody(normalized);
   const latest=combined[combined.length-1]!;
   if(combined.length>1){
    for(let i=0;i<combined.length-1;i++){
     this.ctx.storage.sql.exec('INSERT OR REPLACE INTO merged_messages (message_id,leader_id,created_at) VALUES(?,?,?)',combined[i]!.message_id,latest.message_id,now);
    }
    this.ctx.storage.sql.exec('DELETE FROM merged_messages WHERE created_at < ?',now-7*24*60*60*1000);
   }
   this.ctx.storage.sql.exec('INSERT OR IGNORE INTO grok_outbox (id,body,attempts,next,created,target,normalized) VALUES(?,?,0,?,?,?,?)',latest.message_id,body,now,now,requestedTarget,JSON.stringify(normalized));
  }
  this.ctx.storage.sql.exec('DELETE FROM grok_burst');
  return {flushed:true};
 }
 private async sendStageNotice(b:Binding,notice:{messageId:string;text:string}) {
  try{
   const row=this.ctx.storage.sql.exec<{sender:string;context:string}>('SELECT sender,context FROM messages WHERE id=?',notice.messageId).toArray()[0];
   if(!row||row.sender!==b.owner||!row.context)return;
   await this.stopTypingIndicator();
   await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS})
    .sendText({toUserId:row.sender,text:notice.text,contextToken:row.context,clientId:'stage-'+crypto.randomUUID()});
  }catch{/* Best-effort staging confirmation must never block polling. */}
 }
 async alarm() {
  // A pending burst may have been persisted across hibernation; never drop it.
  try{
   const res=await this.ctx.blockConcurrencyWhile(async()=>{
    const binding=await this.ctx.storage.get<Binding>('binding');
    return binding?{binding,...this.flushBurst()}:{binding:null,flushed:false};
   });
   // Deliver before long-polling, so a debounce alarm does not wait for the next poll to return.
   if(res.binding&&res.stagedNotice)await this.sendStageNotice(res.binding,res.stagedNotice);
   if(res.binding&&res.flushed)await this.flushGrok(res.binding.generation);
   if(res.binding)await this.runDueScheduledJobs();
  }catch{/* Webhook trouble must never affect polling. */}
  const grant=await this.ctx.storage.get<OAuthGrant>('oauthGrant');
  if(grant && (grant.expires<=Date.now() || grant.ownerHash!==await sha256(this.env.BRIDGE_TOKEN ?? '')))await this.setOAuthGrant(null);
  const b=await this.ctx.blockConcurrencyWhile(async()=>{
   const binding=await this.ctx.storage.get<Binding>('binding');
   if(binding)await this.ctx.storage.setAlarm(Date.now()+45000);
   return binding;
  });
  if(!b)return;
  let delay=1000;
  try {
   // Never long-poll past a pending burst's flush time, otherwise the merged webhook would wait for the poll.
   const due=this.burstDueAt();
   const pollTimeout=due===null?25000:Math.max(1000,Math.min(25000,due-Date.now()));
   const updates=await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:pollTimeout}).getUpdates(b.cursor);
   await this.ctx.blockConcurrencyWhile(async()=>{
    const active=await this.ctx.storage.get<Binding>('binding');
    if(active?.generation!==b.generation)return;
    // Storage writes and validation are gated together; disconnect cannot interleave
    // between validating this binding and committing a cursor from its network call.
    const events=this.events();
    const batch={at:new Date().toISOString(),total:updates.msgs.length,accepted:0,inserted:0,duplicates:0,skipped:{type:0,owner:0,id:0,context:0,no_text:0}};
    const ackTargets:{id:string;sender:string;context:string}[]=[];
    const commandReplies:{id:string;sender:string;context:string;text:string}[]=[];
    const pendingConsoleCmds:{id:string;sender:string;context:string;revoke:boolean}[]=[];
    // A burst that is already due is flushed before new messages join it, so they start a fresh burst.
    const preFlush=this.flushBurst();
    let burstAcked=this.burstRows().length>0;
    this.ctx.storage.transactionSync(()=>{
     for(const msg of updates.msgs){
      if(msg.message_type!==1){batch.skipped.type++;continue;}
      if(msg.from_user_id!==b.owner){batch.skipped.owner++;continue;}
      if(!msg.message_id){batch.skipped.id++;continue;}
      const items=msg.item_list??[];
      const attachments=items.flatMap(i=>i.attachment?[i.attachment]:[]).slice(0,MAX_INBOUND_ATTACHMENTS);
      const text=items.filter(i=>i.type===1).map(i=>i.text_item?.text??'').join('\n');
      if(!msg.context_token&&!attachments.length){batch.skipped.context++;continue;}
      if(!text.trim()&&!attachments.length){batch.skipped.no_text++;continue;}
      const label=attachments.length?'[微信附件：'+attachments.map(i=>i.kind==='image'?'图片':'文件').join('、')+']':'';
      const visible=(attachments.length?(text.trim()?text.slice(0,15900)+'\n'+label:label):text.slice(0,16000));
      batch.accepted++;
      const now=Date.now();
      // Zero-LLM command router: intercept pure text gateway commands before instant-ack or webhook enqueue.
      const cmd=parseGatewayCommand(text,attachments.length>0);
      if(cmd){
       const insertedCmd=this.ctx.storage.sql.exec("INSERT OR IGNORE INTO messages VALUES(?,?,?,?,'sent',NULL,NULL,?) RETURNING id",msg.message_id,msg.from_user_id,visible,msg.context_token??'',now).toArray();
       if(insertedCmd.length){
        batch.inserted++;
        if(cmd.type==='console'){
         if(msg.context_token)pendingConsoleCmds.push({id:msg.message_id,sender:msg.from_user_id,context:msg.context_token,revoke:Boolean(cmd.revoke)});
        }else{
         const {availableTargets,effectiveDefaultTarget,workers,offlineFallbackTarget}=this.availableRouteTargets(now);
         const activeSession=this.sessions().getActiveSession(now);
         const harnessProfile=resolveHarnessProfile(activeSession.target,effectiveDefaultTarget,workers);
         const availableModels=this.wsPool().getAvailableModels(harnessProfile.runtime,now);
         const availableEfforts=this.wsPool().getAvailableEfforts(harnessProfile.runtime,now);
         const availableWorkspaces=this.wsPool().getAvailableWorkspaces(activeSession.target,now);
         const activeTask=this.wsPool().getActiveTask(activeSession.id,now);
         const replyText=executeGatewayCommand(cmd,{
          store:this.sessions(),
          availableTargets,
          defaultTargetName:effectiveDefaultTarget,
          onlineWorkers:workers,
          offlineFallbackTarget,
          availableModels,
          availableEfforts,
          availableWorkspaces,
          activeTask,
          onCancel:(sid)=>{this.ctx.waitUntil(this.stopTypingIndicator());return this.wsPool().cancelSession(sid,now);},
          onApprovePairing:({code,family,label})=>this.approvePairingFromWechat({code,family,label,now}),
          onRejectPairing:(code)=>this.rejectPairingFromWechat(code,now),
          onClearStaged:()=>this.clearStagedMedia(now),
          now,
         });
         if(cmd.type==='new')this.clearStagedMedia(now);
         this.ctx.storage.sql.exec('UPDATE messages SET reply=? WHERE id=?',replyText,msg.message_id);
         if(msg.context_token)commandReplies.push({id:msg.message_id,sender:msg.from_user_id,context:msg.context_token,text:replyText});
        }
       }else batch.duplicates++;
       continue;
      }
      const inserted=this.ctx.storage.sql.exec("INSERT OR IGNORE INTO messages VALUES(?,?,?,?,'pending',NULL,NULL,?) RETURNING id",msg.message_id,msg.from_user_id,visible,msg.context_token??'',now).toArray();
      if(inserted.length){
       batch.inserted++;
       if(attachments.length)this.ctx.storage.sql.exec('INSERT INTO attachments VALUES (?,?,?)',msg.message_id,JSON.stringify(attachments),now+ATTACHMENT_TTL_MS);
       try{const activeSession=this.sessions().getActiveSession(now);this.context().append({sessionId:activeSession.id,role:'user',content:visible,messageId:msg.message_id,now});}catch{/* Context capture must never block ingestion. */}
       events.enqueue({messageId:msg.message_id,senderId:msg.from_user_id,text:visible},now);
       // Only bound-owner messages reach this point. The webhook is queued durably here and
       // delivered after the poll commits, so a failing endpoint can never block ingestion.
       // Held in the durable burst table; flushed as one webhook after the quiet window (or the burst cap).
       this.ctx.storage.sql.exec('INSERT OR IGNORE INTO grok_burst (message_id,text,attachments,created) VALUES(?,?,?,?)',msg.message_id,visible,JSON.stringify(attachments),now);
       // Brand-new owner messages only (duplicates take the else branch). An instant ack needs a reply context.
       // Only the first message of a burst is acked; follow-ups that join the same pending burst are not.
       if(msg.context_token&&!burstAcked){ackTargets.push({id:msg.message_id,sender:msg.from_user_id,context:msg.context_token});burstAcked=true;}
      }else batch.duplicates++;
     }
     // Never delete an uncertain/sending outcome automatically: doing so would
     // remove the only durable evidence preventing a duplicate reply after replay.
     this.ctx.storage.sql.exec("DELETE FROM messages WHERE created < ? AND state='pending'",Date.now()-86400000);
     this.ctx.storage.sql.exec('DELETE FROM attachments WHERE expires <= ?',Date.now());
     this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE created < ?',Date.now()-GROK_RETENTION_MS);
     this.ctx.storage.sql.exec('DELETE FROM instant_acks WHERE created < ?',Date.now()-GROK_RETENTION_MS);
     this.ctx.storage.sql.exec('DELETE FROM offline_notices WHERE created < ?',Date.now()-GROK_RETENTION_MS);
     this.ctx.storage.sql.exec('DELETE FROM reader_docs WHERE expires_at <= ?',Date.now());
     this.ctx.storage.sql.exec("UPDATE approvals SET status='expired' WHERE status='pending' AND expires_at <= ?",Date.now());
     this.ctx.storage.sql.exec('DELETE FROM approvals WHERE created_at < ?',Date.now()-7*86400_000);
     this.ctx.storage.sql.exec('DELETE FROM console_keys WHERE expires_at <= ?',Date.now());
     this.ctx.storage.sql.exec('DELETE FROM console_uploads WHERE expires_at <= ?',Date.now());
     this.ctx.storage.sql.exec('DELETE FROM console_pairings WHERE expires_at <= ?',Date.now());
     this.ctx.storage.sql.exec('DELETE FROM visa_tokens WHERE expires_at <= ?',Date.now());
    });
    if(batch.total>0)await this.ctx.storage.put('lastNonEmptyBatch',batch);
    for(const cCmd of pendingConsoleCmds){
     try{
      let text:string;
      if(cCmd.revoke){
       await this.revokeConsoleKeys();
       text='已作废全部旧控制台登录链接。如需重新打开，请再次发送 /console。';
      }else{
       const minted=await this.mintConsoleKey();
       const origin=(this.env.APP_ORIGIN?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,'');
       text=`🎛️ 个人移动控制台（30 天有效，点开可收藏/浮窗）：\n${origin}/console?k=${minted.key}\n支持一键切会话、选节点/模型/工作区、看实时进度与审批 Diff。\n如需作废旧链接，发送 /console revoke。`;
      }
      this.ctx.storage.sql.exec('UPDATE messages SET reply=? WHERE id=?',text,cCmd.id);
      commandReplies.push({id:cCmd.id,sender:cCmd.sender,context:cCmd.context,text});
     }catch{/* Best-effort console link minting. */}
    }
    // Instant ack goes out right after the message is durably stored and before the Grok webhook is
    // delivered, so the owner sees it without waiting for the webhook routine to start.
    for(const cmdReply of commandReplies){
     try{await this.sendCommandReply(active,cmdReply);}catch{/* Command reply is best effort and must never block polling. */}
    }
    if(preFlush.stagedNotice){
     try{await this.sendStageNotice(active,preFlush.stagedNotice);}catch{/* ignore */}
    }
    for(const target of ackTargets){
     try{await this.sendInstantAck(active,target);}catch{/* The ack is best effort and must never block ingestion or the webhook. */}
    }
    await this.ctx.storage.put('binding',{...active,cursor:updates.get_updates_buf});
    await this.ctx.storage.put('lastPoll',Date.now());await this.ctx.storage.delete('lastError');
   });
  }catch(error){
   if(!(error instanceof WeixinError && error.code==='timeout')){
    delay=30000;
    await this.ctx.blockConcurrencyWhile(async()=>{
     if((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation)
      await this.ctx.storage.put('lastError',error instanceof WeixinError ? error.code : 'poll_failed');
    });
   }
  }finally{
   if((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation)await this.events().flush();
   try{
    const binding=await this.ctx.storage.get<Binding>('binding');
    if(binding?.generation===b.generation){
     const postFlush=await this.ctx.blockConcurrencyWhile(async()=>this.flushBurst());
     if(postFlush.stagedNotice)await this.sendStageNotice(binding,postFlush.stagedNotice);
     await this.flushGrok(b.generation);
    }
   }catch{/* Webhook trouble must never affect polling. */}
   await this.ctx.blockConcurrencyWhile(async()=>{
    if((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation){
     const due=this.burstDueAt();
     const jobDue=earliestScheduledJobAt(this.ctx.storage.sql);
     // One alarm multiplexes polling, debounce flush, and scheduled jobs: wake at whichever comes first.
     let wakeAt=Date.now()+delay;
     if(due!==null)wakeAt=Math.min(wakeAt,Math.max(due,Date.now()+50));
     if(jobDue!==null)wakeAt=Math.min(wakeAt,Math.max(jobDue,Date.now()+50));
     await this.ctx.storage.setAlarm(wakeAt);
    }
   });
  }
 }
 /** Triggers (1) or cancels (2) the native WeChat "typing..." header indicator via iLink getconfig/sendtyping.
  * Keys typing_ticket by contextToken (10 min TTL) so fresh WeChat turns never reuse a stale ticket. */
 private async setTypingIndicator(b:Binding,status:1|2,contextToken?:string,force=false):Promise<boolean> {
  try{
   const now=Date.now();
   if(status===1&&!force&&now-this.lastTypingSentAt<TYPING_REFRESH_MIN_GAP_MS)return true;
   const client=new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS});
   let effectiveCtx=contextToken||'';
   if(!effectiveCtx&&status===1){
    effectiveCtx=this.ctx.storage.sql.exec<{context:string}>(
     "SELECT context FROM messages WHERE sender=? AND context<>'' ORDER BY created DESC,rowid DESC LIMIT 1",
     b.owner,
    ).toArray()[0]?.context||'';
   }
   const cached=await this.ctx.storage.get<TypingTicketCache>('typingTicket');
   const cacheMatches=Boolean(
    cached&&
    cached.owner===b.owner&&
    cached.expiresAt>now&&
    (!effectiveCtx||!cached.contextToken||cached.contextToken===effectiveCtx),
   );
   let usedCached=false;
   let ticket=cacheMatches?cached!.ticket:'';
   if(ticket){usedCached=true;}
   else{
    if(status===2)return false;
    const cfg=await client.getConfig({ilinkUserId:b.owner,contextToken:effectiveCtx||undefined});
    if(!cfg.typingTicket)return false;
    ticket=cfg.typingTicket;
    await this.ctx.storage.put('typingTicket',{owner:b.owner,contextToken:effectiveCtx||undefined,ticket,expiresAt:now+TYPING_TICKET_TTL_MS} satisfies TypingTicketCache);
   }
   try{
    await client.sendTyping({ilinkUserId:b.owner,typingTicket:ticket,status});
   }catch(err){
    if(status===1&&usedCached&&err instanceof WeixinError&&err.code.startsWith('api_')){
     await this.ctx.storage.delete('typingTicket');
     const cfg=await client.getConfig({ilinkUserId:b.owner,contextToken:effectiveCtx||undefined});
     if(!cfg.typingTicket)return false;
     await this.ctx.storage.put('typingTicket',{owner:b.owner,contextToken:effectiveCtx||undefined,ticket:cfg.typingTicket,expiresAt:Date.now()+TYPING_TICKET_TTL_MS} satisfies TypingTicketCache);
     await client.sendTyping({ilinkUserId:b.owner,typingTicket:cfg.typingTicket,status:1});
    }else return false;
   }
   this.lastTypingSentAt=status===1?Date.now():0;
   return true;
  }catch{return false;}
 }
 private async refreshTypingIndicator(messageId?:string) {
  try{
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return;
   let contextToken:string|undefined;
   if(messageId){
    const row=this.ctx.storage.sql.exec<{sender:string;context:string;state:string}>('SELECT sender,context,state FROM messages WHERE id=?',messageId).toArray()[0];
    if(row&&(row.sender!==b.owner||row.state!=='pending'))return;
    contextToken=row?.context||undefined;
   }
   await this.setTypingIndicator(b,1,contextToken,false);
  }catch{/* Best-effort typing keep-alive. */}
 }
 private async stopTypingIndicator() {
  try{
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return;
   await this.setTypingIndicator(b,2,undefined,true);
  }catch{/* Best-effort typing cancel. */}
 }
 /** Prefers native WeChat "typing..." indicator (zero chat bubble / push-notification noise);
  * falls back to "收到，正在处理。" when INSTANT_ACK_MODE=text or when iLink typing API is unavailable. */
 private async sendInstantAck(b:Binding,target:{id:string;sender:string;context:string}) {
  if(target.sender!==b.owner)return;
  const claimed=this.ctx.storage.sql.exec('INSERT OR IGNORE INTO instant_acks VALUES(?,?) RETURNING message_id',target.id,Date.now()).toArray();
  if(!claimed.length)return; // at most once per messageId
  const mode=((this.env as Env & {INSTANT_ACK_MODE?:string}).INSTANT_ACK_MODE??'typing').trim().toLowerCase();
  if(mode!=='text'){
   const typingOk=await this.setTypingIndicator(b,1,target.context,true);
   if(typingOk||mode==='off'||mode==='typing_only')return;
  }
  await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS})
   .sendText({toUserId:target.sender,text:INSTANT_ACK_TEXT,contextToken:target.context,clientId:'ack-'+crypto.randomUUID()});
 }
 private async sendCommandReply(b:Binding,target:{id:string;sender:string;context:string;text:string}) {
  if(target.sender!==b.owner)return;
  await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS})
   .sendText({toUserId:target.sender,text:target.text,contextToken:target.context,clientId:'cmd-'+crypto.randomUUID()});
 }
 private async sendProgressNotice(messageId:string,text:string) {
  try{
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return;
   const row=this.ctx.storage.sql.exec<{sender:string;context:string;state:string}>('SELECT sender,context,state FROM messages WHERE id=?',messageId).toArray()[0];
   if(!row||row.sender!==b.owner||!row.context||row.state!=='pending')return;
   await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS})
    .sendText({toUserId:row.sender,text,contextToken:row.context,clientId:'prog-'+crypto.randomUUID()});
  }catch{/* Best-effort progress notice must never disrupt message state or context. */}
 }
 private async sendOfflineNotice(b:Binding,messageId:string,text:string) {
  try{
   const claimed=this.ctx.storage.sql.exec('INSERT OR IGNORE INTO offline_notices VALUES(?,?) RETURNING message_id',messageId,Date.now()).toArray();
   if(!claimed.length)return;
   const row=this.ctx.storage.sql.exec<{sender:string;context:string}>('SELECT sender,context FROM messages WHERE id=?',messageId).toArray()[0];
   if(!row||row.sender!==b.owner||!row.context)return;
   await new WeixinClient({token:b.token,baseUrl:b.baseUrl,timeoutMs:INSTANT_ACK_TIMEOUT_MS})
    .sendText({toUserId:row.sender,text,contextToken:row.context,clientId:'off-'+crypto.randomUUID()});
  }catch{/* Best-effort notice must never block failover or polling. */}
 }
 private grokSummary() {
  const sql=this.ctx.storage.sql;
  const n=(where:string)=>sql.exec<{n:number}>('SELECT COUNT(*) AS n FROM grok_outbox WHERE '+where,GROK_MAX_ATTEMPTS).one().n;
  const {defaultTarget}=resolveWebhookTargets(this.env);
  return {grokWebhookConfigured:defaultTarget!==null||this.wsPool().listWorkers().length>0,grokWebhookPending:n('attempts<?'),grokWebhookFailed:n('attempts>=?')};
 }
 /** At-least-once delivery across reverse WS workers and HTTP webhooks, with multi-Mac failover & cloud fallback. */
 private async flushGrok(generation:string) {
  const {targets,defaultTarget}=resolveWebhookTargets(this.env);
  for(let count=0;count<3;count++){
   const row=this.ctx.storage.sql.exec<{id:string;body:string;attempts:number;target:string;normalized:string|null}>(
    'SELECT id,body,attempts,target,normalized FROM grok_outbox WHERE next<=? AND attempts<? ORDER BY created LIMIT 1',Date.now(),GROK_MAX_ATTEMPTS).toArray()[0];
   if(!row)return;
   const targetName=row.target||defaultTarget?.name||'';
   let normalizedEvent:NormalizedWeixinEvent|null=null;
   if(row.normalized){try{normalizedEvent=JSON.parse(row.normalized) as NormalizedWeixinEvent;}catch{normalizedEvent=null;}}
   let attemptRecorded=false;
   const recordAttempt=()=>{
    if(attemptRecorded)return;
    // Count the attempt before any I/O so a crash cannot create an unbounded retry loop.
    this.ctx.storage.sql.exec('UPDATE grok_outbox SET attempts=attempts+1,next=? WHERE id=?',Date.now()+60_000,row.id);
    attemptRecorded=true;
   };

   // 1. Prefer online reverse-WS worker matching targetName (workerId or runtime, e.g. 'agy' / 'orca').
   if(targetName && normalizedEvent && this.wsPool().hasHealthyWorkers(targetName)){
    recordAttempt();
    const wsRes=await this.wsPool().dispatch(targetName,normalizedEvent);
    if((await this.ctx.storage.get<Binding>('binding'))?.generation!==generation)return;
    if(wsRes.ok){
     this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',row.id);
     if(wsRes.workerId&&row.normalized){
      try{
       this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE dispatched_at<?',Date.now()-2*60*60*1000);
       this.ctx.storage.sql.exec('INSERT OR REPLACE INTO in_flight_dispatches (message_id,worker_id,target,normalized,dispatched_at) VALUES(?,?,?,?,?)',row.id,wsRes.workerId,targetName,row.normalized,Date.now());
      }catch{/* ignore */}
     }
     this.recordMessageRoute(row.id,'local','');
     this.recordGatewayEvent('info','dispatch_ws',`已派发至本地节点 ${wsRes.label||wsRes.workerId}（路由 ${targetName}）`,{messageId:row.id,target:wsRes.workerId});
     await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:row.id,target:targetName,workerId:wsRes.workerId??null,label:wsRes.label??null,runtime:wsRes.runtime??null,tried:wsRes.tried,fallback:false});
     continue;
    }
   }

   // 2. Explicit HTTP webhook target (e.g. 'grok' or HTTP-configured 'agy'/'orca').
   const httpTarget=(targetName?targets.get(targetName):null)??(!targetName?defaultTarget:null);
   if(httpTarget){
    recordAttempt();
    const result=await postWebhook(httpTarget,row.id,row.body);
    if((await this.ctx.storage.get<Binding>('binding'))?.generation!==generation)return;
    if(result.ok){
     this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',row.id);
     this.recordMessageRoute(row.id,httpTarget.name,'');
     this.recordGatewayEvent('info','dispatch_grok',`已投递至 ${httpTarget.name} 云端 Webhook`,{messageId:row.id,target:httpTarget.name});
    }else{
     this.recordGatewayEvent('error','outbox_retry',`投递 ${httpTarget.name} 失败（HTTP ${result.status??0}，第 ${row.attempts+1} 次）`,{messageId:row.id,target:httpTarget.name});
     await this.ctx.storage.put('lastGrokWebhookError',{at:new Date().toISOString(),status:result.status,error:result.error??null});
     this.ctx.storage.sql.exec('UPDATE grok_outbox SET next=? WHERE id=?',Date.now()+backoffMs(row.attempts+1),row.id);
    }
    continue;
   }

   // 3. Local WS target with 0 online/responding workers: fall back to cloud HTTP target or queue until reconnect.
   const fallback=targetName?resolveWsOfflineFallback(this.env.WS_OFFLINE_FALLBACK,targets,defaultTarget,targetName):null;
   if(fallback && normalizedEvent){
    recordAttempt();
    const fallbackBody=fallback.strategy.formatBody(normalizedEvent);
    const result=await postWebhook(fallback,row.id,fallbackBody);
    const active=await this.ctx.storage.get<Binding>('binding');
    if(active?.generation!==generation)return;
    if(result.ok){
     this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',row.id);
     this.recordMessageRoute(row.id,fallback.name,targetName);
     this.recordGatewayEvent('warn','failover',`本地 ${targetName} 无在线节点，自动降级至 ${fallback.name}`,{messageId:row.id,target:fallback.name});
     await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:row.id,target:targetName,workerId:null,label:null,runtime:fallback.name,tried:[],fallback:true});
     await this.sendOfflineNotice(active,row.id,`本地 ${targetName} 节点当前均离线，已自动转由 ${fallback.name} 处理。`);
    }else{
     this.recordGatewayEvent('error','outbox_retry',`降级投递 ${fallback.name} 失败（HTTP ${result.status??0}）`,{messageId:row.id,target:fallback.name});
     await this.ctx.storage.put('lastGrokWebhookError',{at:new Date().toISOString(),status:result.status,error:result.error??null});
     this.ctx.storage.sql.exec('UPDATE grok_outbox SET next=? WHERE id=?',Date.now()+backoffMs(row.attempts+1),row.id);
    }
    continue;
   }

   // No online WS worker and no fallback target (or WS_OFFLINE_FALLBACK=queue): hold with backoff until a node connects.
   recordAttempt();
   this.ctx.storage.sql.exec('UPDATE grok_outbox SET next=? WHERE id=?',Date.now()+backoffMs(row.attempts+1),row.id);
   if(row.attempts===0 && targetName){
    const active=await this.ctx.storage.get<Binding>('binding');
    if(active?.generation===generation){
     await this.sendOfflineNotice(active,row.id,`当前没有在线的 ${targetName} 本地节点，消息已暂存，节点上线后将自动处理（或发 /route grok 切云端）。`);
    }
   }
  }
 }
 /** Owner-only connectivity test. Sends one clearly labelled test event and re-arms failed deliveries on success. */
 async testGrokWebhook() {
  const {defaultTarget}=resolveWebhookTargets(this.env);
  if(!defaultTarget)return {configured:false,ok:false};
  const event=buildNormalizedTestEvent(Date.now());
  const result=await postWebhook(defaultTarget,'test-webhook',event);
  if(result.ok)this.ctx.storage.sql.exec('UPDATE grok_outbox SET attempts=0,next=? WHERE attempts>=?',Date.now(),GROK_MAX_ATTEMPTS);
  return {configured:true,ok:result.ok,status:result.status,...(result.error?{error:result.error}:{}),
   lastError:await this.ctx.storage.get('lastGrokWebhookError')??null,...this.grokSummary()};
 }
 async receive(waitSeconds:number) {
  const deadline=Date.now()+Math.max(0,Math.min(20,waitSeconds))*1000;
  do {
   const rows=this.ctx.storage.sql.exec<Row>("SELECT * FROM messages WHERE state='pending' ORDER BY created LIMIT 20").toArray();
   if(rows.length || Date.now()>=deadline)return {messages:rows.map(r=>({messageId:r.id,senderId:r.sender,text:r.text})),delivery:'at-least-once-until-replied'};
   await new Promise(resolve=>setTimeout(resolve,Math.min(500,deadline-Date.now())));
  }while(true);
 }
 async getAttachment(messageId:string,index:number,oauthGrant?:string) {
  const active=async()=>{
   if(oauthGrant){
    const g=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');
    if(g?.id!==oauthGrant||g.expires<=Date.now())return null;
   }
   return await this.ctx.storage.get<Binding>('binding')??null;
  };
  const b=await active();
  if(!b||!Number.isInteger(index)||index<0||index>=MAX_INBOUND_ATTACHMENTS)throw new Error('Attachment not available');
  // Support direct Console-uploaded attachments transparently for all local harnesses.
  if(messageId.startsWith('up-')){
   const up=getConsoleUpload(this.ctx.storage.sql,messageId,Date.now());
   if(!up)throw new Error('Attachment not available');
   return {kind:up.kind,name:up.name,mimeType:up.mime_type,size:up.size,base64:up.data_base64};
  }
  const row=this.ctx.storage.sql.exec<{entries:string}>(
   'SELECT a.entries FROM attachments a JOIN messages m ON m.id=a.message_id WHERE a.message_id=? AND m.sender=? AND a.expires>?',
   messageId,b.owner,Date.now()).toArray()[0];
  const entry=row?(JSON.parse(row.entries) as MediaReference[])[index]:undefined;
  if(!entry)throw new Error('Attachment not available');
  const attachment=await downloadAttachment(entry);
  if((await active())?.generation!==b.generation)throw new Error('Attachment not available');
  return attachment;
 }
 private isOrphanHeadingLine(line:string):boolean {
  const t=line.trim();
  if(!t)return true;
  if(/^【[^】]{1,48}】$/.test(t))return true;
  if(/^#{1,6}\s+/.test(t))return true;
  if(/^(?:[一二三四五六七八九十百]+|\d+)[、.．)）]\s*\S{1,36}$/.test(t)&&!/[。！？!?；;，,：:]/.test(t.slice(0,-1)))return true;
  return false;
 }
 private buildGatewaySummary(markdown:string,maxChars=260,maxLines=5):string {
  const clean=markdown
   .replace(/\r\n/g,'\n')
   .replace(/```[a-zA-Z0-9_+#.-]*\n([\s\S]*?)```/g,(_m,code)=>`\n${String(code).trim()}\n`)
   .replace(/^#{1,6}\s+(.+?)\s*$/gm,'【$1】')
   .replace(/^>\s?(.*)$/gm,'▎$1')
   .replace(/^\s*[-*+]\s+/gm,'• ')
   .replace(/\*\*([^*\n]+)\*\*/g,'$1')
   .replace(/__([^_\n]+)__/g,'$1')
   .replace(/`([^`\n]+)`/g,'$1')
   .replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm,'')
   .replace(/\n{3,}/g,'\n\n')
   .trim();
  const lines=clean.split('\n').map(l=>l.trim()).filter(Boolean);
  const picked:string[]=[];
  let total=0;
  for(const line of lines){
   if(picked.length>=maxLines)break;
   const remaining=maxChars-total;
   if(remaining<=12)break;
   const clipped=line.length>remaining?line.slice(0,remaining-1)+'…':line;
   picked.push(clipped);
   total+=clipped.length+1;
  }
  while(picked.length>1&&this.isOrphanHeadingLine(picked[picked.length-1]!))picked.pop();
  return picked.join('\n')||clean.slice(0,maxChars);
 }
 private resolveReplyFooter(messageId:string):string {
  const route=this.ctx.storage.sql.exec<{source:string;fallback_from:string}>(
   'SELECT source,fallback_from FROM message_routes WHERE message_id=?',messageId,
  ).toArray()[0];
  if(!route||route.source==='local')return '';
  const src=route.source.toLowerCase();
  if(route.fallback_from==='operator'){
   return `— ${src} · 云端（控制台人工接管）`;
  }
  if(route.fallback_from){
   return `— ${src} · 云端（本地 ${route.fallback_from} 离线自动接管）`;
  }
  return src==='grok'?'— grok · 云端':`— ${route.source}`;
 }
 private deriveFallbackSessionTitle(rawText:string):string {
  const cleaned=rawText
   .replace(/\[微信附件：[^\]]+\]/g,' ')
   .replace(/[\u0000-\u001f\u007f]/g,' ')
   .replace(/\s+/g,' ')
   .trim();
  if(!cleaned||cleaned.length<3)return '';
  const lower=cleaned.toLowerCase();
  if(/^(?:你好|您好|在吗|在么|哈喽|嗨|测试|谢谢|好的|收到|明白|嗯+|哦+|ok|hi|hello|hey|ping|test|\d+)$/i.test(lower))return '';
  const stripped=cleaned
   .replace(/^(?:请|麻烦|帮我|帮忙|能否|能不能|可以|可不可以|我想|我要|给我|看下|看看|查一下|查下|分析一下|分析下|总结一下|总结下|解释一下|介绍一下|聊聊|说说|问一下|请问)+/,'')
   .replace(/^[\s,，。！？?!:：、-]+/,'')
   .trim();
  const base=stripped.length>=3?stripped:cleaned;
  const firstClause=base.split(/[。！？?!；;\n]/)[0]?.trim()||base;
  const subParts=firstClause.split(/[，,]/).map(s=>s.replace(/[吧呀呢啊嘛哦哈]+$/,'').trim()).filter(Boolean);
  let candidate=subParts[0]||'';
  if(candidate.length<4&&subParts.length>1){
   candidate=(candidate+(subParts[1]!.replace(/^(?:从|用|按|把|对|针对)/,''))).trim();
  }
  candidate=candidate.replace(/^[\s"'`「」『』《》【】\[\]()（）<>:：-]+|[\s"'`「」『』《》【】\[\]()（）<>。，、；！？,.!?-]+$/g,'').trim();
  if(candidate.length<2||/^session-\d{8}-\d{4}$/i.test(candidate))return '';
  return candidate.slice(0,16);
 }
 private maybeAutoRenameSession(sessionId:string,currentName:string,messageId:string,now=Date.now()) {
  if(!/^session-\d{8}-\d{4}$/i.test(currentName))return;
  try{
   const msgRow=this.ctx.storage.sql.exec<{text:string}>('SELECT text FROM messages WHERE id=?',messageId).toArray()[0];
   const derived=this.deriveFallbackSessionTitle(msgRow?.text||'');
   if(!derived)return;
   const updated=this.sessions().renameSession(sessionId,derived,now);
   if(updated){
    this.recordGatewayEvent('info','auto_rename',`会话已自动命名：${updated.name}`,{messageId});
   }
  }catch{/* Best-effort auto-rename must never block reply. */}
 }
 async reply(messageId:string,text:string) {
  if(!text.trim() || text.length>4000 || text.includes('\u0000'))throw new Error('Invalid reply');
  try{this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',messageId);}catch{/* ignore */}
  let deliveredText=text;
  let originalDigest:string|null=null;
  const originBase=(this.env.APP_ORIGIN?.trim()||'').replace(/\/+$/,'');
  const active=this.sessions().getActiveSession();
  const footer=this.resolveReplyFooter(messageId);
  const appendFooter=(body:string)=>footer&&!body.includes('\n— ')?`${body}\n\n${footer}`:body;
  const hasTable=/(?:^|\n)\s*\|.+\|\s*\n\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*(?:\n|$)/.test(text);
  const hasCode=/```[\s\S]*?```/.test(text);
  const now=Date.now();
  const existingDoc=originBase&&!text.includes('/r/')&&active.viewMode!=='text'
   ?this.ctx.storage.sql.exec<{token:string;markdown:string}>(
     'SELECT token,markdown FROM reader_docs WHERE message_id=? AND created_at>=? ORDER BY created_at DESC LIMIT 1',
     messageId,now-5*60*1000,
    ).toArray()[0]
   :undefined;
  const shouldWrapReader=Boolean(originBase)&&!text.includes('/r/')&&active.viewMode!=='text'&&(Boolean(existingDoc)||active.viewMode==='reader'||text.trim().length>200||hasTable||hasCode);
  if(shouldWrapReader){
   originalDigest=await sha256(text);
   const dup=this.ctx.storage.sql.exec('SELECT 1 FROM reply_digests WHERE message_id=? AND digest=?',messageId,originalDigest).toArray().length>0;
   if(dup)return {status:'sent',duplicateSuppressed:true};
   try{
    // If the same messageId already produced a reader doc within 5 min (e.g. Grok split reply into 1/2 + 2/2),
    // merge this continuation into the SAME reader doc so one link holds the complete unbroken article.
    if(existingDoc){
     const merged=`${existingDoc.markdown}\n\n${text.trim()}`;
     if(new TextEncoder().encode(merged).byteLength<=MAX_READER_MARKDOWN_BYTES){
      this.ctx.storage.sql.exec('UPDATE reader_docs SET markdown=? WHERE token=?',merged,existingDoc.token);
      deliveredText=appendFooter(`📌 后续内容已合并至同一完整排版页（无需重复切换）：\n${originBase}/r/${existingDoc.token}`);
     }else{
      const created=await this.createReaderDoc({
       title:active.name==='default'?'AI 回复详情':active.name,
       markdown:text,
       meta:{sessionId:active.id,sessionName:active.name,workerLabel:footer?footer.replace(/^—\s*/,''):(active.target||'grok')},
       messageId,
      });
      const summary=this.buildGatewaySummary(text,260,5);
      deliveredText=appendFooter(`${summary}\n\n📖 完整排版（表格排序/导出CSV/复制代码）：${originBase}/r/${created.token}`);
     }
    }else{
     const created=await this.createReaderDoc({
      title:active.name==='default'?'AI 回复详情':active.name,
      markdown:text,
      meta:{sessionId:active.id,sessionName:active.name,workerLabel:footer?footer.replace(/^—\s*/,''):(active.target||'grok')},
      messageId,
     });
     const summary=this.buildGatewaySummary(text,260,5);
     deliveredText=appendFooter(`${summary}\n\n📖 完整排版（表格排序/导出CSV/复制代码）：${originBase}/r/${created.token}`);
    }
   }catch{/* Fall back to original text if reader doc creation fails. */}
  }else{
   deliveredText=appendFooter(text);
  }
  const res=await this.sendReply(messageId,deliveredText,(client,b,row,clientId)=>client.sendText({toUserId:row.sender,text:deliveredText,contextToken:row.context,clientId}));
  if(res.status==='sent'&&!('duplicateSuppressed' in res&&res.duplicateSuppressed)){
   if(originalDigest){try{this.ctx.storage.sql.exec('INSERT OR IGNORE INTO reply_digests VALUES (?,?)',messageId,originalDigest);}catch{/* ignore */}}
   this.recordGatewayEvent('ok',existingDoc?'reader_merge':'reply',existingDoc?'回复续篇已合并到同一阅览页并送达微信':`回复已送达微信（${text.length}字${footer?' · '+footer.replace(/^—\s*/,''):''}）`,{messageId});
   try{
    const routeRow=this.ctx.storage.sql.exec<{source:string;fallback_from:string;created_at:number}>('SELECT source,fallback_from,created_at FROM message_routes WHERE message_id=?',messageId).toArray()[0];
    if(routeRow&&routeRow.source&&routeRow.source!=='local'){
     recordRouteTelemetry(this.ctx.storage.sql,{messageId,target:routeRow.source,runtime:routeRow.source,status:'ok',latencyMs:Math.max(0,Date.now()-routeRow.created_at),fallback:Boolean(routeRow.fallback_from)});
    }
   }catch{/* best-effort telemetry */}
   this.maybeAutoRenameSession(active.id,active.name,messageId,Date.now());
   try{this.context().append({role:'assistant',content:text,now:Date.now()});}catch{/* Best-effort context capture. */}
  }
  return res;
 }
 async replyImage(messageId:string,imageBase64:string,oauthGrant?:string) {
  const image=decodeOutboundImage(imageBase64);
  const fingerprint=await crypto.subtle.digest('SHA-256',image.bytes);
  const marker='\u0000image:'+Array.from(new Uint8Array(fingerprint),n=>n.toString(16).padStart(2,'0')).join('');
  return this.sendReply(messageId,marker,(client,b,row,clientId)=>client.sendImage({
   toUserId:row.sender,image,contextToken:row.context,clientId,
  },async()=>((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation)),oauthGrant);
 }
 async replyFile(messageId:string,fileName:string,fileBase64:string,oauthGrant?:string) {
  const file=decodeOutboundFile(fileName,fileBase64);
  const fingerprint=await crypto.subtle.digest('SHA-256',file.bytes);
  const marker='\u0000file:'+JSON.stringify([file.name,Array.from(new Uint8Array(fingerprint),n=>n.toString(16).padStart(2,'0')).join('')]);
  return this.sendReply(messageId,marker,(client,b,row,clientId)=>client.sendFile({
   toUserId:row.sender,file,contextToken:row.context,clientId,
  },async()=>{
   if(oauthGrant){const grant=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');if(grant?.id!==oauthGrant||grant.expires<=Date.now())return false;}
   return (await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation;
  }),oauthGrant);
 }
 private async sendReply(messageId:string,text:string,send:(client:WeixinClient,b:Binding,row:Row,clientId:string)=>Promise<unknown>,oauthGrant?:string) {
  const digest=await sha256(text);
  const reservation=await this.ctx.blockConcurrencyWhile(async()=>{
   if(oauthGrant){
    const grant=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');
    if(grant?.id!==oauthGrant||grant.expires<=Date.now())return {kind:'error' as const,error:'Authorization revoked'};
   }
   const b=await this.ctx.storage.get<Binding>('binding');if(!b)return {kind:'error' as const,error:'Not connected'};
   const sql=this.ctx.storage.sql;
   const row=sql.exec<Row>('SELECT * FROM messages WHERE id=?',messageId).toArray()[0];
   if(!row || row.sender!==b.owner || !row.context)return {kind:'error' as const,error:'Message or reply context not found'};
   // The row also covers older deployments, where each message had one reply.
   if((row.state==='sent' && row.reply===text) ||
      sql.exec('SELECT 1 FROM reply_digests WHERE message_id=? AND digest=?',messageId,digest).toArray().length)
    return {kind:'sent' as const};
   // Send in order: an in-flight or uncertain reply blocks follow-up parts.
   if(row.state!=='pending' && row.state!=='sent')return {kind:'unknown' as const};
   const clientId=crypto.randomUUID();
   const previousDigest=row.state==='sent' && row.reply!==null?await sha256(row.reply):null;
   this.ctx.storage.transactionSync(()=>{
    if(previousDigest!==null)
     sql.exec('INSERT OR IGNORE INTO reply_digests VALUES (?,?)',messageId,previousDigest);
    sql.exec("UPDATE messages SET state='sending',reply=?,client_id=? WHERE id=?",text,clientId,messageId);
   });
   // Persist the non-retryable reservation before any external send. Restarting
   // while sending is treated as unknown, never as permission to resend.
   await this.ctx.storage.sync();
   return {kind:'send' as const,b,row,clientId};
  });
  if(reservation.kind==='error')throw new Error(reservation.error);
  if(reservation.kind==='sent')return {status:'sent',duplicateSuppressed:true};
  if(reservation.kind==='unknown')return {status:'outcome_unknown',retryAllowed:false};
  const {b,row,clientId}=reservation;
  let sent=false;
  try {
   await send(new WeixinClient({token:b.token,baseUrl:b.baseUrl}),b,row,clientId);
   sent=true;
  }catch{ /* A failed transport does not establish that upstream failed to send. */ }
  return this.ctx.blockConcurrencyWhile(async()=>{
   if((await this.ctx.storage.get<Binding>('binding'))?.generation!==b.generation)
    return {status:'outcome_unknown',retryAllowed:false,disconnected:true};
   this.ctx.storage.transactionSync(()=>{
    this.ctx.storage.sql.exec("UPDATE messages SET state=? WHERE id=? AND client_id=? AND state='sending'",sent?'sent':'uncertain',messageId,clientId);
    if(sent){
     this.ctx.storage.sql.exec('INSERT INTO reply_digests VALUES (?,?)',messageId,digest);
     this.ctx.storage.sql.exec("UPDATE messages SET state='sent',reply='[已随合并消息回复]' WHERE state='pending' AND id IN (SELECT message_id FROM merged_messages WHERE leader_id=?)",messageId);
    }
   });
   await this.ctx.storage.sync();
   if(sent){
    const stillInFlight=this.ctx.storage.sql.exec<{n:number}>('SELECT COUNT(*) AS n FROM in_flight_dispatches WHERE message_id=?',messageId).one().n>0;
    if(!stillInFlight)this.ctx.waitUntil(this.stopTypingIndicator());
   }
   return sent?{status:'sent'}:{status:'outcome_unknown',retryAllowed:false};
  });
 }
 /** Push to the bound owner only; no user ID or inbound message ID is accepted. */
 async push(id:string,text:string,oauthGrant?:string) {
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(id)||!text.trim()||text.length>4000)throw new Error('Invalid push');
  const digest=await sha256(text);
  const reservation=await this.ctx.blockConcurrencyWhile(async()=>{
   if(oauthGrant){
    const grant=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');
    if(grant?.id!==oauthGrant||grant.expires<=Date.now())return {kind:'grant_revoked' as const};
   }
   const b=await this.ctx.storage.get<Binding>('binding');
   if(!b)return {kind:'not_connected' as const};
   const sql=this.ctx.storage.sql;
   const now=Date.now();
   sql.exec("DELETE FROM pushes WHERE created < ? AND state != 'sending'",now-PUSH_RECORD_MAX_AGE_MS);
   const prior=sql.exec<{digest:string;state:string}>('SELECT digest,state FROM pushes WHERE id=?',id).toArray()[0];
   if(prior){
    if(prior.digest!==digest)return {kind:'idempotency_conflict' as const};
    return {kind:prior.state==='sent'?'duplicate' as const:'outcome_unknown' as const};
   }
   const row=sql.exec<{context:string;created:number}>(
    "SELECT context,created FROM messages WHERE sender=? AND context<>'' AND created>=? ORDER BY created DESC,rowid DESC LIMIT 1",b.owner,now-PUSH_CONTEXT_MAX_AGE_MS
   ).toArray()[0];
   if(!row?.context)return {kind:'needs_owner_message' as const};
   const clientId=crypto.randomUUID();
   sql.exec("INSERT INTO pushes (id,digest,state,client_id,created) VALUES (?,?,'sending',?,?)",id,digest,clientId,now);
   await this.ctx.storage.sync();
   return {kind:'send' as const,b,context:row.context,contextAgeMs:now-row.created,clientId};
  });
  if(reservation.kind==='duplicate')return {status:'sent',duplicateSuppressed:true};
  if(reservation.kind==='outcome_unknown')return {status:'outcome_unknown',retryAllowed:false};
  if(reservation.kind!=='send')return {status:reservation.kind};
  const {b,context,contextAgeMs,clientId}=reservation;
  let sent=false,code:string|undefined;
  try{
   await new WeixinClient({token:b.token,baseUrl:b.baseUrl}).sendText({toUserId:b.owner,text,contextToken:context,clientId});
   sent=true;
  }catch(error){/* A transport error is not reliable evidence that WeChat did not receive it. */
   if(error instanceof WeixinError)code=error.code;
  }
  return this.ctx.blockConcurrencyWhile(async()=>{
   if((await this.ctx.storage.get<Binding>('binding'))?.generation!==b.generation)
    return {status:'outcome_unknown',retryAllowed:false};
   // An explicit iLink business rejection (ret/errcode in a normal response) is proof the
   // message was not accepted, so the idempotency record is released for a later retry.
   if(!sent&&(code==='api_-2'||code==='api_-14')){
    this.ctx.storage.sql.exec("DELETE FROM pushes WHERE id=? AND client_id=? AND state='sending'",id,clientId);
    await this.ctx.storage.sync();
    if(code==='api_-14')return {status:'rejected',reason:'session_expired',code:'errcode_-14',retryAllowed:false,
     advice:'The WeChat bot session expired. Scan the QR code on the bridge setup page again.'};
    const ageMinutes=Math.round(contextAgeMs/60000);
    return {status:'rejected',reason:contextAgeMs>=18*3600_000?'window_closed':'rate_limited',code:'ret_-2',contextAgeMinutes:ageMinutes,retryAllowed:true,retryAfterSeconds:600,
     advice:contextAgeMs>=18*3600_000
      ?'The push window (about 24 h after the owner last wrote) is probably closing. Ask the owner to send any WeChat message, then retry.'
      :'WeChat rejected the send (ret=-2), usually a burst or per-window message quota (about 10 pushes per owner message). Do not retry immediately; wait, or ask the owner to send a message first.'};
   }
   this.ctx.storage.sql.exec("UPDATE pushes SET state=? WHERE id=? AND client_id=? AND state='sending'",sent?'sent':'uncertain',id,clientId);
   if(sent){try{this.context().append({role:'assistant',content:text,messageId:'push:'+id,now:Date.now()});}catch{/* Best-effort context capture. */}}
   await this.ctx.storage.sync();
   if(sent)this.ctx.waitUntil(this.stopTypingIndicator());
   return sent?{status:'sent'}:{status:'outcome_unknown',retryAllowed:false};
  });
 }
 async ctxGet(params?:{session_id?:string;limit?:number}) {
  return this.context().get({sessionId:params?.session_id,limit:params?.limit});
 }
 async ctxAppend(params:{role:ContextRole;content:string;session_id?:string;message_id?:string}) {
  return this.context().append({role:params.role,content:params.content,sessionId:params.session_id,messageId:params.message_id});
 }
 async ctxSearch(params:{query:string;session_id?:string;limit?:number}) {
  return this.context().search({query:params.query,sessionId:params.session_id,limit:params.limit});
 }
 async ctxCompact(params:{summary:string;title?:string;session_id?:string;keep_recent?:number}) {
  return this.context().compact({summary:params.summary,title:params.title,sessionId:params.session_id,keepRecent:params.keep_recent});
 }
 async ctxRename(params:{name:string;session_id?:string}) {
  const now=Date.now();
  const targetId=params.session_id?.trim()||this.sessions().getActiveSession(now).id;
  const updated=this.sessions().renameSession(targetId,params.name,now);
  if(!updated)throw new Error('Session not found or invalid name');
  return {session_id:updated.id,name:updated.name,status:updated.status};
 }
 async createReaderDoc(params:{title?:string;markdown:string;meta?:ReaderDocMeta;ttlSeconds?:number;messageId?:string}):Promise<{token:string;expiresAt:number}> {
  const markdown=typeof params.markdown==='string'?params.markdown.trim():'';
  if(!markdown||new TextEncoder().encode(markdown).byteLength>MAX_READER_MARKDOWN_BYTES){
   throw new Error('Invalid markdown content');
  }
  const now=Date.now();
  const ttlMs=typeof params.ttlSeconds==='number'&&Number.isFinite(params.ttlSeconds)
   ?Math.max(300,Math.min(30*86400,Math.floor(params.ttlSeconds)))*1000
   :DEFAULT_READER_TTL_MS;
  const expiresAt=now+ttlMs;
  const title=(params.title??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,120)||'阅读视图';
  const cleanMeta:ReaderDocMeta={};
  if(params.meta&&typeof params.meta==='object'){
   for(const key of ['sessionId','sessionName','workerLabel','model','workspace','tenantId'] as const){
    const val=params.meta[key];
    if(typeof val==='string'&&val.trim())cleanMeta[key]=val.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,80);
   }
   if(params.meta.readOnly===true)cleanMeta.readOnly=true;
  }
  const msgId=typeof params.messageId==='string'?params.messageId.trim().slice(0,256):'';
  const token=generateReaderToken();
  this.ctx.storage.sql.exec('DELETE FROM reader_docs WHERE expires_at <= ?',now);
  this.ctx.storage.sql.exec('INSERT INTO reader_docs (token,title,markdown,meta,created_at,expires_at,message_id) VALUES(?,?,?,?,?,?,?)',token,title,markdown,JSON.stringify(cleanMeta),now,expiresAt,msgId);
  this.ctx.storage.sql.exec('DELETE FROM reader_docs WHERE token NOT IN (SELECT token FROM reader_docs ORDER BY created_at DESC LIMIT ?)',MAX_READER_DOCS);
  return {token,expiresAt};
 }
 async getReaderDoc(token:string):Promise<ReaderDocRecord|null> {
  if(!/^[A-Za-z0-9_-]{32,64}$/.test(token))return null;
  const now=Date.now();
  const row=this.ctx.storage.sql.exec<{token:string;title:string;markdown:string;meta:string;created_at:number;expires_at:number}>(
   'SELECT token,title,markdown,meta,created_at,expires_at FROM reader_docs WHERE token=? AND expires_at>?',token,now,
  ).toArray()[0];
  if(!row)return null;
  let meta:ReaderDocMeta={};
  try{const parsed=JSON.parse(row.meta);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))meta=parsed as ReaderDocMeta;}catch{/* ignore */}
  let timeline:ReaderDocRecord['timeline'];
  if(meta.sessionId){
   try{
    if(meta.tenantId&&meta.tenantId!=='owner'){
     const tData=getTenantTranscript(this.ctx.storage.sql,meta.tenantId,meta.sessionId,12,now);
     timeline=tData.entries.map(e=>({role:e.role==='user'?'user':'assistant',content:e.content,createdAt:e.created_at}));
    }else if(!meta.readOnly){
     const ctx=this.context().get({sessionId:meta.sessionId,limit:12});
     timeline=ctx.entries.map(e=>({role:e.role,content:e.content,createdAt:e.created_at}));
    }
   }catch{/* Best-effort timeline hydration. */}
  }
  return {token:row.token,title:row.title,markdown:row.markdown,meta,createdAt:row.created_at,expiresAt:row.expires_at,...(timeline?{timeline}:{})};
 }
 /** Dispatches a synthetic owner prompt (from HTML reader quick actions, approval resume, /console, or scheduled jobs) to local Mac or cloud Grok. */
 async dispatchSyntheticPrompt(params:{text:string;sessionId?:string;preferredTarget?:string;includeStaged?:boolean;overrideModel?:string;overrideEffort?:string;overrideWorkspace?:string;consoleAttachments?:Array<{id:string;name:string;mimeType:string;kind:'image'|'file';size:number}>}) {
  const prompt=params.text.trim().slice(0,12000);
  if(!prompt&&!(params.consoleAttachments&&params.consoleAttachments.length))throw new Error('Prompt must not be empty');
  const effectivePrompt=prompt||'请分析并处理这些附件内容';
  const b=await this.ctx.storage.get<Binding>('binding');
  if(!b)throw new Error('WeChat account is not connected');
  const now=Date.now();
  const latestCtx=this.ctx.storage.sql.exec<{context:string}>(
   "SELECT context FROM messages WHERE sender=? AND context<>'' AND created>=? ORDER BY created DESC,rowid DESC LIMIT 1",
   b.owner,now-PUSH_CONTEXT_MAX_AGE_MS,
  ).toArray()[0];
  if(!latestCtx?.context)throw new Error('缺少有效的微信会话上下文（请先在微信发一条消息）');

  if(params.sessionId&&params.sessionId.trim()){
   const cur=this.sessions().getActiveSession(now);
   if(cur.id!==params.sessionId.trim())this.sessions().switchSession(params.sessionId.trim(),now);
  }
  const session=this.sessions().getActiveSession(now);
  const {targets,defaultTarget}=resolveWebhookTargets(this.env);
  const onlineWorkers=this.wsPool().listWorkers(now);
  const readyRuntime=onlineWorkers.find(w=>w.ready&&w.runtime.toLowerCase()==='agy')?.runtime||onlineWorkers.find(w=>w.ready)?.runtime||'';
  const requestedTarget=params.preferredTarget?.trim().toLowerCase()||session.target||readyRuntime||defaultTarget?.name||onlineWorkers[0]?.runtime||'';
  if(!requestedTarget)throw new Error('没有可用的 Agent 路由目标');

  const stagedRows=params.includeStaged?this.getStagedMedia(now):[];
  if(stagedRows.length>0){
   this.ctx.storage.sql.exec('DELETE FROM staged_media');
  }

  const uploadedList=params.consoleAttachments??[];
  const messageId='act-'+crypto.randomUUID();
  const visiblePrompt=uploadedList.length>0
   ?`${effectivePrompt}\n[控制台附件：${uploadedList.map(u=>u.name).join('、')}]`
   :effectivePrompt;
  this.ctx.storage.sql.exec("INSERT INTO messages VALUES(?,?,?,?,'pending',NULL,NULL,?)",messageId,b.owner,visiblePrompt,latestCtx.context,now);
  for(const sr of stagedRows){
   this.ctx.storage.sql.exec('INSERT OR REPLACE INTO merged_messages (message_id,leader_id,created_at) VALUES(?,?,?)',sr.message_id,messageId,now);
  }
  try{this.context().append({sessionId:session.id,role:'user',content:visiblePrompt,messageId,now});}catch{/* ignore */}
  const burstInput=[
   ...stagedRows.map(r=>({messageId:r.message_id,text:r.text,attachments:JSON.parse(r.attachments) as MediaReference[],createdAt:r.created})),
   ...uploadedList.map(u=>({
    messageId:u.id,
    text:'',
    attachments:[{kind:u.kind,name:u.name,url:'console-upload://'+u.id,size:u.size} satisfies MediaReference],
    createdAt:now,
   })),
   {messageId,text:effectivePrompt,attachments:[] as MediaReference[],createdAt:now},
  ];
  const normalized=buildNormalizedBurstEvent(
   burstInput,
   {
    id:session.id,
    name:session.name,
    model:(params.overrideModel?.trim()||session.model)||undefined,
    effort:(params.overrideEffort?.trim()||session.effort)||undefined,
    workspace:(params.overrideWorkspace?.trim()||session.workspace)||undefined,
    viewMode:session.viewMode||undefined,
    messageCount:session.messageCount+1,
    workerSessions:session.workerSessions,
   },
  );
  const httpTarget=targets.get(requestedTarget);
  const strategy=httpTarget?.strategy??getWebhookStrategy(requestedTarget)??getWebhookStrategy('generic')!;
  const body=strategy.formatBody(normalized);
  this.ctx.storage.sql.exec('INSERT OR IGNORE INTO grok_outbox (id,body,attempts,next,created,target,normalized) VALUES(?,?,0,?,?,?,?)',messageId,body,now,now,requestedTarget,JSON.stringify(normalized));
  await this.setTypingIndicator(b,1,latestCtx.context,true);
  await this.flushGrok(b.generation);
  return {ok:true,messageId,target:requestedTarget,sessionId:session.id,sessionName:session.name,stagedCount:stagedRows.length,uploadedCount:uploadedList.length};
 }
 /** Executes any due Scheduled Agent Jobs inside the DO Alarm loop (exactly-once via pre-advancing next_run_at). */
 private async runDueScheduledJobs() {
  const now=Date.now();
  const due=claimDueScheduledJobs(this.ctx.storage.sql,now);
  for(const job of due){
   try{
    const res=await this.dispatchSyntheticPrompt({
     text:`【定时任务：${job.name}】\n${job.prompt}`,
     preferredTarget:job.target||undefined,
     overrideModel:job.model||undefined,
     overrideWorkspace:job.workspace||undefined,
     includeStaged:false,
    });
    recordScheduledJobRun(this.ctx.storage.sql,{jobId:job.id,jobName:job.name,status:'ok',target:res.target,messageId:res.messageId,now});
    this.recordGatewayEvent('ok','scheduled_job',`定时任务「${job.name}」已触发 -> ${res.target}`,{messageId:res.messageId,target:res.target});
   }catch(err){
    const msg=err instanceof Error?err.message:'触发失败';
    recordScheduledJobRun(this.ctx.storage.sql,{jobId:job.id,jobName:job.name,status:'error',target:job.target||'',error:msg,now});
    this.recordGatewayEvent('error','scheduled_job',`定时任务「${job.name}」触发失败：${msg}`,{target:job.target||''});
   }
  }
 }
 /** Triggers a quick follow-up action directly from a /r/<token> interactive reader page. */
 async triggerReaderAction(token:string,action:string,userPrompt?:string) {
  const doc=await this.getReaderDoc(token);
  if(!doc)throw new Error('文档不存在或已过期');
  if(doc.meta.readOnly||(doc.meta.tenantId&&doc.meta.tenantId!=='owner')){
   throw new Error('FORBIDDEN: 该阅览页为隔离只读模式，不支持触发主机操作');
  }
  const excerpt=doc.markdown.slice(0,5000);
  const workers=this.wsPool().listWorkers();
  const hasReadyLocal=workers.some(w=>w.ready);
  let prompt='';
  let preferredTarget:string|undefined;
  if(action==='save_inote'){
   prompt=`请将下面这篇报告按 iNote（Obsidian）笔记规范整理并归档沉淀到我的 iNote 笔记库中，完成后在微信告诉我保存的文件路径和要点：\n\n标题：${doc.title}\n\n${excerpt}`;
   if(hasReadyLocal)preferredTarget='agy';
  }else if(action==='export_excel'){
   prompt=`请将下面这篇报告中的数据与表格整理生成一份排版美观、列宽自适应的 .xlsx Excel 文件，并通过 wechat_reply_file 原生发回微信给我：\n\n标题：${doc.title}\n\n${excerpt}`;
   if(hasReadyLocal)preferredTarget='agy';
  }else if(action==='followup'){
   const q=(userPrompt??'').trim().slice(0,1000);
   if(!q)throw new Error('请输入要追问的内容');
   prompt=`针对刚才的报告《${doc.title}》，继续追问：${q}`;
  }else{
   throw new Error('不支持的操作类型');
  }
  const res=await this.dispatchSyntheticPrompt({text:prompt,sessionId:doc.meta.sessionId,preferredTarget});
  return {ok:true,target:res.target,message:`已派发至 ${res.target} 处理，结果将自动发回微信！`};
 }
 /** Creates a one-time colored git diff / command approval card and notifies the owner in WeChat. */
 async createApproval(params:{title:string;summary:string;diff?:string;command?:string;timeout_seconds?:number;auto_resume?:boolean;session_id?:string}) {
  const title=params.title.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,120);
  const summary=params.summary.trim().slice(0,2000);
  if(!title||!summary)throw new Error('title and summary are required');
  const diff=(params.diff??'').slice(0,MAX_APPROVAL_DIFF_BYTES);
  const command=(params.command??'').trim().slice(0,2000);
  const now=Date.now();
  const ttlMs=typeof params.timeout_seconds==='number'&&Number.isFinite(params.timeout_seconds)
   ?Math.max(60,Math.min(3600,Math.floor(params.timeout_seconds)))*1000
   :DEFAULT_APPROVAL_TTL_MS;
  const expiresAt=now+ttlMs;
  const sessionId=params.session_id?.trim()||this.sessions().getActiveSession(now).id;
  const autoResume=params.auto_resume!==false;
  const token=generateReaderToken();
  const workerId=this.wsPool().listWorkers(now)[0]?.workerId||'';
  this.ctx.storage.sql.exec(
   "INSERT INTO approvals (token,title,summary,diff,command,session_id,worker_id,auto_resume,status,decision_note,created_at,expires_at,decided_at) VALUES(?,?,?,?,?,?,?,?,'pending','',?,?,NULL)",
   token,title,summary,diff,command,sessionId,workerId,autoResume?1:0,now,expiresAt,
  );
  this.ctx.storage.sql.exec('DELETE FROM approvals WHERE token NOT IN (SELECT token FROM approvals ORDER BY created_at DESC LIMIT ?)',MAX_APPROVALS_STORED);
  const origin=(this.env.APP_ORIGIN?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,'');
  const url=`${origin}/a/${token}`;
  const notifyText=`⚠️ 待确认操作：${title}\n${summary.slice(0,220)}\n👉 查看彩色 Diff 并审批：${url}`;
  try{await this.push('appr:'+token.slice(0,24),notifyText);}catch{/* Best-effort notification. */}
  return {token,url,status:'pending' as ApprovalStatus,expiresAt};
 }
 async getApproval(token:string):Promise<ApprovalRecord|null> {
  if(!/^[A-Za-z0-9_-]{32,64}$/.test(token))return null;
  const row=this.ctx.storage.sql.exec<{token:string;title:string;summary:string;diff:string;command:string;session_id:string;worker_id:string;auto_resume:number;status:string;decision_note:string;created_at:number;expires_at:number;decided_at:number|null}>(
   'SELECT * FROM approvals WHERE token=?',token,
  ).toArray()[0];
  if(!row)return null;
  const status=(row.status==='pending'&&row.expires_at<=Date.now()?'expired':row.status) as ApprovalStatus;
  return {token:row.token,title:row.title,summary:row.summary,diff:row.diff,command:row.command,sessionId:row.session_id,workerId:row.worker_id,autoResume:row.auto_resume!==0,status,decisionNote:row.decision_note,createdAt:row.created_at,expiresAt:row.expires_at,decidedAt:row.decided_at};
 }
 async listPendingApprovals(now=Date.now()) {
  const rows=this.ctx.storage.sql.exec<{token:string;title:string;summary:string;created_at:number;expires_at:number}>(
   "SELECT token,title,summary,created_at,expires_at FROM approvals WHERE status='pending' AND expires_at>? ORDER BY created_at DESC LIMIT 10",now,
  ).toArray();
  return rows.map(r=>({token:r.token,title:r.title,summary:r.summary,createdAt:r.created_at,expiresAt:r.expires_at}));
 }
 async checkApproval(params:{token:string;wait_seconds?:number}) {
  const deadline=Date.now()+Math.max(0,Math.min(20,params.wait_seconds??0))*1000;
  do{
   const rec=await this.getApproval(params.token);
   if(!rec)throw new Error('Approval not found');
   if(rec.status!=='pending'||Date.now()>=deadline){
    return {token:rec.token,status:rec.status,decisionNote:rec.decisionNote,decidedAt:rec.decidedAt};
   }
   await new Promise(r=>setTimeout(r,Math.min(500,deadline-Date.now())));
  }while(true);
 }
 async decideApproval(token:string,decision:'approve'|'reject',note?:string) {
  const now=Date.now();
  const cleanNote=(note??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,200);
  const nextStatus:ApprovalStatus=decision==='approve'?'approved':'rejected';
  const rec=await this.getApproval(token);
  if(!rec)throw new Error('审批单不存在');
  if(rec.status==='expired')throw new Error('审批单已过期');
  if(rec.status!=='pending')throw new Error(rec.status==='approved'?'该审批单已批准':'该审批单已拒绝');
  const updated=this.ctx.storage.sql.exec(
   "UPDATE approvals SET status=?,decision_note=?,decided_at=? WHERE token=? AND status='pending' RETURNING token",
   nextStatus,cleanNote,now,token,
  ).toArray();
  if(!updated.length)throw new Error('审批单状态已变更');
  this.wsPool().broadcastApprovalDecision(token,nextStatus,cleanNote,now);
  if(nextStatus==='approved'){
   if(rec.autoResume){
    const resumePrompt=`[审批已通过：${rec.title}]${cleanNote?`（用户备注：${cleanNote}）`:''}\n请继续执行上述已批准的操作${rec.command?`（命令：${rec.command}）`:''}，完成后在微信汇报结果。`;
    try{
     await this.dispatchSyntheticPrompt({text:resumePrompt,sessionId:rec.sessionId});
    }catch{/* Best-effort resume; WS broadcast already sent. */}
   }
   return {ok:true,status:'approved',message:'已批准！已通知节点继续执行，完成后将回传微信。'};
  }
  try{await this.push('appr-rej:'+token.slice(0,20),`❌ 已拒绝操作：${rec.title}${cleanNote?`（备注：${cleanNote}）`:''}`);}catch{/* ignore */}
  return {ok:true,status:'rejected',message:'已拒绝该操作，不会执行。'};
 }
 /** Console session & long-lived device bookmark key management (stores only SHA-256 hash in DO SQLite). */
 async mintConsoleKey(opts?:{kind?:'session'|'bookmark';label?:string}) {
  const now=Date.now();
  const kind=opts?.kind==='bookmark'?'bookmark':'session';
  const label=(opts?.label??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,48)||(kind==='bookmark'?'浏览器书签':'微信会话登录');
  const ttlMs=kind==='bookmark'?BOOKMARK_KEY_TTL_MS:CONSOLE_KEY_TTL_MS;
  const key=generateReaderToken();
  const hash=await sha256(key);
  const expiresAt=now+ttlMs;
  this.ctx.storage.sql.exec('DELETE FROM console_keys WHERE expires_at <= ?',now);
  this.ctx.storage.sql.exec('INSERT INTO console_keys (key_hash,created_at,expires_at,label,kind) VALUES(?,?,?,?,?)',hash,now,expiresAt,label,kind);
  this.ctx.storage.sql.exec("DELETE FROM console_keys WHERE kind='session' AND key_hash NOT IN (SELECT key_hash FROM console_keys WHERE kind='session' ORDER BY created_at DESC LIMIT 20)");
  return {key,expiresAt,kind,label,id:hash.slice(0,12)};
 }
 async revokeConsoleKeys() {
  this.ctx.storage.sql.exec('DELETE FROM console_keys');
  return {revoked:true};
 }
 async validateConsoleKey(rawKey:string):Promise<boolean> {
  if(!rawKey||rawKey.length<16||rawKey.length>128)return false;
  const hash=await sha256(rawKey);
  const now=Date.now();
  const rows=this.ctx.storage.sql.exec<{key_hash:string}>('SELECT key_hash FROM console_keys WHERE key_hash=? AND expires_at>?',hash,now).toArray();
  return rows.length>0;
 }
 async getConsoleKeyMeta(rawKey:string):Promise<{valid:boolean;kind:'session'|'bookmark';ttlSeconds:number}> {
  if(!rawKey||rawKey.length<16||rawKey.length>128)return {valid:false,kind:'session',ttlSeconds:0};
  const hash=await sha256(rawKey);
  const now=Date.now();
  const row=this.ctx.storage.sql.exec<{kind:string;expires_at:number}>('SELECT kind,expires_at FROM console_keys WHERE key_hash=? AND expires_at>?',hash,now).toArray()[0];
  if(!row)return {valid:false,kind:'session',ttlSeconds:0};
  const kind=row.kind==='bookmark'?'bookmark':'session';
  const remaining=Math.max(60,Math.floor((row.expires_at-now)/1000));
  return {valid:true,kind,ttlSeconds:remaining};
 }
 /** Resolves any Console cookie/key into a role-scoped AuthContext (strictly owner_master OR isolated family; legacy bookmarks rejected). */
 async resolveConsoleAuth(rawKey:string):Promise<AuthContext|null> {
  if(!rawKey)return null;
  const now=Date.now();
  const visaAuth=await validateVisaCookieToken(this.ctx.storage.sql,rawKey,now);
  if(visaAuth){
   if(visaAuth.role==='owner_standard')return null;
   return visaAuth;
  }
  const legacy=await this.getConsoleKeyMeta(rawKey);
  if(!legacy.valid||legacy.kind!=='session')return null;
  return {
   authenticated:true,
   visaId:'owner-wechat',
   label:'微信高权限会话',
   role:'owner_master',
   tenantId:'owner',
   guardrails:OWNER_DEFAULT_GUARDRAILS,
   isMaster:true,
   isFamily:false,
   ttlSeconds:legacy.ttlSeconds,
  };
 }
 /** Server-side token revocation on POST /api/console/logout (deletes matching Visa cookie or legacy key). */
 async revokeSingleConsoleToken(rawToken:string):Promise<boolean> {
  if(!rawToken||rawToken.length<16||rawToken.length>128)return false;
  if(rawToken.startsWith('vs_')){
   return revokeVisaCookieToken(this.ctx.storage.sql,rawToken);
  }
  const hash=await sha256(rawToken);
  const rows=this.ctx.storage.sql.exec<{key_hash:string}>('DELETE FROM console_keys WHERE key_hash=? RETURNING key_hash',hash).toArray();
  return rows.length>0;
 }
 /** Sliding-window rate limiter for POST /api/console/unlock (prevents brute-force on short passcodes). */
 async checkUnlockRateLimit(clientKey:string) {
  return checkAndConsumeRateLimit(this.ctx.storage.sql,`unlock:${clientKey.slice(0,64)}`,{
   maxAttempts:5,
   windowMs:5*60_000,
   lockMs:5*60_000,
  });
 }
 async resetUnlockRateLimit(clientKey:string) {
  resetRateLimit(this.ctx.storage.sql,`unlock:${clientKey.slice(0,64)}`);
 }
 /** Pattern A Device Pairing: step 1 (public Safari requests a 6-digit display code bound to hidden pollSecret). */
 async startConsolePairing(params:{deviceLabel?:string;userAgent?:string;clientKey?:string}) {
  const now=Date.now();
  const rl=checkAndConsumeRateLimit(this.ctx.storage.sql,`pair:${(params.clientKey||'anon').slice(0,64)}`,{
   maxAttempts:10,
   windowMs:5*60_000,
   lockMs:2*60_000,
   now,
  });
  if(!rl.allowed)throw new Error(`RATE_LIMIT:${rl.retryAfterSec}:请求过于频繁，请 ${rl.retryAfterSec} 秒后再试`);
  const created=await startDevicePairing(this.ctx.storage.sql,{
   deviceLabel:params.deviceLabel,
   userAgent:params.userAgent,
   now,
  });
  return {ok:true,...created};
 }
 /** Pattern A Device Pairing: step 3 (requesting browser polls with {code, pollSecret} and atomically claims HttpOnly cookie). */
 async pollConsolePairing(params:{code?:string;pollSecret?:string}) {
  const now=Date.now();
  const res=await pollDevicePairing(this.ctx.storage.sql,String(params.code||''),String(params.pollSecret||''),now);
  if(res.status!=='approved')return {ok:true,...res};
  const minted=await mintCookieTokenForVisa(this.ctx.storage.sql,res.visaId,now);
  this.recordGatewayEvent('ok','security',`设备配对完成并签发安全会话：${minted.visa.label}（${minted.visa.role}）`);
  return {
   ok:true,
   status:'claimed' as const,
   sessionToken:minted.sessionToken,
   ttlSeconds:minted.ttlSeconds,
   role:minted.visa.role,
   label:minted.visa.label,
  };
 }
 private approvePairingFromWechat(params:{code:string;family:boolean;label?:string;now:number}):string {
  const {code,family,label,now}=params;
  const pending=getPendingPairing(this.ctx.storage.sql,code,now);
  const disp=formatPairingCode(code);
  if(!pending){
   return `⚠️ 配对码 ${disp} 不存在或已过期（2 分钟有效）。请在浏览器点击「重新生成配对码」后重试。`;
  }
  if(family){
   const existing=label?findActiveVisaByIdOrLabel(this.ctx.storage.sql,label,'family',now):null;
   const visa=existing??createVisaRecord(this.ctx.storage.sql,{
    role:'family',
    label:label||pending.device_label||'家人设备',
    now,
   });
   approveDevicePairing(this.ctx.storage.sql,{code:pending.code,role:'family',visaId:visa.id,label:visa.label,now});
   this.recordGatewayEvent('ok','security',`微信已批准家人设备「${pending.device_label}」绑定签证「${visa.label}」`);
   return `✅ 已批准「${pending.device_label}」（${disp}）接入家人隔离签证「${visa.label}」。\n已启用 Mac 独立沙箱与目录围栏（禁止 ${visa.guardrails.blockedPaths.slice(0,4).join('、')}），可在控制台「🛂 签证」随时微调或吊销。`;
  }
  const visa=createVisaRecord(this.ctx.storage.sql,{
   role:'owner_master',
   label:pending.device_label||'主人 Safari 设备',
   now,
  });
  approveDevicePairing(this.ctx.storage.sql,{code:pending.code,role:'owner_master',visaId:visa.id,label:visa.label,now});
  this.recordGatewayEvent('ok','security',`微信已批准主人设备「${visa.label}」高权限登录（${disp}）`);
  return `✅ 已批准「${visa.label}」（${disp}）登录主人控制台（高权限）。\n请切回 Safari，页面将在 2 秒内自动登录，随后点击「绑定刷脸」即可永久 Face ID 免密直进！`;
 }
 private rejectPairingFromWechat(code:string,now:number):string {
  const ok=rejectDevicePairing(this.ctx.storage.sql,code,now);
  const disp=formatPairingCode(code);
  if(!ok)return `⚠️ 配对码 ${disp} 不存在或已过期。`;
  this.recordGatewayEvent('warn','security',`微信已拒绝设备配对请求 ${disp}`);
  return `🛑 已拒绝设备配对请求 ${disp}。`;
 }
 private resolvePasskeyOrigin(requestOrigin?:string):{origin:string;rpId:string} {
  const origin=(this.env.APP_ORIGIN?.trim()||requestOrigin?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,'');
  return {origin,rpId:new URL(origin).hostname};
 }
 /** WebAuthn Passkey: generate registration options (Master for Owner, or Family for their own visa). */
 async passkeyRegisterOptions(auth:AuthContext,label?:string,requestOrigin?:string) {
  const now=Date.now();
  const {rpId}=this.resolvePasskeyOrigin(requestOrigin);
  if(!auth.isMaster&&!auth.isFamily){
   throw new Error('FORBIDDEN: 当前受限会话无权绑定 Face ID，请用微信批准登录或主管理员会话绑定');
  }
  const cleanLabel=(label||'').trim().slice(0,48)||(auth.isFamily?`${auth.label} 的 Face ID`:'主人 Face ID / Touch ID');
  const challenge=createPasskeyChallenge(this.ctx.storage.sql,{
   kind:'register',
   visaId:auth.visaId,
   role:auth.role,
   tenantId:auth.tenantId,
   label:cleanLabel,
   now,
  });
  const existing=listPasskeys(this.ctx.storage.sql,auth.tenantId);
  return {
   challenge,
   rp:{name:'Weixin Agent Gateway',id:rpId},
   user:{id:auth.tenantId==='owner'?'owner-master':auth.visaId,name:cleanLabel,displayName:cleanLabel},
   pubKeyCredParams:[{type:'public-key',alg:-7}],
   timeout:60000,
   attestation:'none',
   authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'preferred',userVerification:'preferred'},
   excludeCredentials:existing.map(p=>({type:'public-key',id:p.credentialId})),
  };
 }
 async passkeyRegisterVerify(auth:AuthContext,body:{challenge?:string;attestationObject?:string;clientDataJSON?:string;publicKeySpki?:string;label?:string},requestOrigin?:string) {
  const now=Date.now();
  if(!auth.isMaster&&!auth.isFamily)throw new Error('FORBIDDEN: 无权绑定 Passkey');
  const challenge=String(body.challenge||'').trim();
  const pending=consumePasskeyChallenge(this.ctx.storage.sql,challenge,'register',now);
  if(!pending||pending.tenantId!==auth.tenantId)throw new Error('绑定会话已过期，请重试');
  const {origin,rpId}=this.resolvePasskeyOrigin(requestOrigin);
  const extracted=await extractPasskeyFromAttestation({
   attestationObjectB64:String(body.attestationObject||''),
   clientDataJSONB64:String(body.clientDataJSON||''),
   publicKeySpkiB64:body.publicKeySpki?String(body.publicKeySpki):undefined,
   expectedChallenge:challenge,
   expectedOrigin:origin,
   expectedRpId:rpId,
  });
  const lbl=(body.label||pending.label||'本机 Passkey').trim().slice(0,48);
  this.ctx.storage.sql.exec(
   'INSERT OR REPLACE INTO console_passkeys (credential_id,visa_id,role,tenant_id,label,public_key_jwk,sign_count,created_at,last_used_at) VALUES(?,?,?,?,?,?,?,?,NULL)',
   extracted.credentialId,
   pending.visaId,
   pending.role,
   pending.tenantId,
   lbl,
   JSON.stringify(extracted.publicKeyJwk),
   extracted.signCount,
   now,
  );
  this.recordGatewayEvent('ok','security',`已绑定 Passkey（Face ID / Touch ID）：${lbl}（${pending.role}）`);
  return {ok:true,credentialId:extracted.credentialId,label:lbl};
 }
 async passkeyAuthOptions(requestOrigin?:string) {
  const now=Date.now();
  const {rpId}=this.resolvePasskeyOrigin(requestOrigin);
  const all=listPasskeys(this.ctx.storage.sql);
  if(!all.length)return {available:false,rpId,challenge:'',allowCredentials:[]};
  const challenge=createPasskeyChallenge(this.ctx.storage.sql,{kind:'auth',now});
  return {
   available:true,
   rpId,
   challenge,
   timeout:60000,
   userVerification:'preferred',
   allowCredentials:all.map(p=>({type:'public-key',id:p.credentialId})),
  };
 }
 async passkeyAuthVerify(body:{challenge?:string;credentialId?:string;authenticatorData?:string;clientDataJSON?:string;signature?:string},requestOrigin?:string) {
  const now=Date.now();
  const challenge=String(body.challenge||'').trim();
  const pending=consumePasskeyChallenge(this.ctx.storage.sql,challenge,'auth',now);
  if(!pending)throw new Error('认证挑战已过期，请重新点击刷脸登录');
  const credId=String(body.credentialId||'').trim();
  const pkRow=this.ctx.storage.sql.exec<PasskeyRow>('SELECT * FROM console_passkeys WHERE credential_id=?',credId).toArray()[0];
  if(!pkRow)throw new Error('该设备的 Face ID 未绑定或已被作废');
  const {origin,rpId}=this.resolvePasskeyOrigin(requestOrigin);
  const verified=await verifyPasskeyAssertion({
   publicKeyJwk:JSON.parse(pkRow.public_key_jwk) as JsonWebKey,
   authenticatorDataB64:String(body.authenticatorData||''),
   clientDataJSONB64:String(body.clientDataJSON||''),
   signatureB64:String(body.signature||''),
   expectedChallenge:challenge,
   expectedOrigin:origin,
   expectedRpId:rpId,
  });
  if(!verified.ok)throw new Error(verified.error);
  if(!isValidSignCountIncrement(pkRow.sign_count,verified.signCount)){
   this.recordGatewayEvent('error','security',`检测到异常 Passkey signCount（疑似凭据克隆）：${pkRow.label}`);
   throw new Error('检测到设备凭据计数异常，已拒绝登录，请重新绑定 Face ID');
  }
  this.ctx.storage.sql.exec('UPDATE console_passkeys SET sign_count=?,last_used_at=? WHERE credential_id=?',verified.signCount,now,pkRow.credential_id);

  if(pkRow.role==='family'||pkRow.visa_id.startsWith('visa-')){
   const minted=await mintCookieTokenForVisa(this.ctx.storage.sql,pkRow.visa_id,now);
   return {ok:true,sessionToken:minted.sessionToken,ttlSeconds:minted.ttlSeconds,role:minted.visa.role,label:minted.visa.label};
  }
  const minted=await this.mintConsoleKey({kind:'session',label:`Face ID · ${pkRow.label}`});
  return {ok:true,sessionToken:minted.key,ttlSeconds:Math.floor(CONSOLE_KEY_TTL_MS/1000),role:'owner_master' as VisaRole,label:pkRow.label};
 }
 listConsoleKeys(now=Date.now()) {
  this.ctx.storage.sql.exec('DELETE FROM console_keys WHERE expires_at <= ?',now);
  return this.ctx.storage.sql.exec<{key_hash:string;created_at:number;expires_at:number;label:string;kind:string}>(
   'SELECT key_hash,created_at,expires_at,label,kind FROM console_keys ORDER BY created_at DESC LIMIT 30',
  ).toArray().map(r=>({
   id:r.key_hash.slice(0,12),
   label:r.label||(r.kind==='bookmark'?'浏览器书签':'微信临时登录'),
   kind:r.kind==='bookmark'?'bookmark':'session',
   createdAt:r.created_at,
   expiresAt:r.expires_at,
  }));
 }
 private buildNormalizedForMessage(messageId:string,now=Date.now()):NormalizedWeixinEvent {
  const inFlight=this.ctx.storage.sql.exec<{normalized:string}>('SELECT normalized FROM in_flight_dispatches WHERE message_id=?',messageId).toArray()[0];
  if(inFlight?.normalized){try{return JSON.parse(inFlight.normalized) as NormalizedWeixinEvent;}catch{/* fall through */}}
  const outbox=this.ctx.storage.sql.exec<{normalized:string|null}>('SELECT normalized FROM grok_outbox WHERE id=?',messageId).toArray()[0];
  if(outbox?.normalized){try{return JSON.parse(outbox.normalized) as NormalizedWeixinEvent;}catch{/* fall through */}}
  const msg=this.ctx.storage.sql.exec<{id:string;text:string;created:number}>('SELECT id,text,created FROM messages WHERE id=?',messageId).toArray()[0];
  if(!msg)throw new Error('消息不存在');
  const session=this.sessions().getActiveSession(now);
  return buildNormalizedBurstEvent(
   [{messageId:msg.id,text:msg.text,attachments:[],createdAt:msg.created||now}],
   {id:session.id,name:session.name,model:session.model||undefined,effort:session.effort||undefined,workspace:session.workspace||undefined,viewMode:session.viewMode||undefined,messageCount:session.messageCount,workerSessions:session.workerSessions},
  );
 }
 async getConsoleSessionTranscript(params:{sessionId?:string;limit?:number;beforeId?:number;aroundId?:number;auth?:AuthContext}) {
  const now=Date.now();
  if(params.auth?.isFamily){
   return getTenantTranscript(this.ctx.storage.sql,params.auth.tenantId,params.sessionId,params.limit??60,now);
  }
  const data=this.context().getTranscript({...params,now});
  // Attach any non-expired interactive HTML reader token matched by message_id so long replies link directly to /r/<token>
  const msgIds=Array.from(new Set(data.entries.map(e=>e.message_id).filter((id):id is string=>Boolean(id))));
  const readerByMsg=new Map<string,string>();
  for(const mid of msgIds){
   const doc=this.ctx.storage.sql.exec<{token:string}>(
    'SELECT token FROM reader_docs WHERE message_id=? AND expires_at>? ORDER BY created_at DESC LIMIT 1',
    mid,now,
   ).toArray()[0];
   if(doc?.token)readerByMsg.set(mid,doc.token);
  }
  return {
   ...data,
   entries:data.entries.map(e=>({
    ...e,
    readerToken:e.role==='assistant'&&e.message_id?readerByMsg.get(e.message_id)??null:null,
   })),
  };
 }
 async searchConsoleConversations(params:{query:string;sessionId?:string;role?:string;limit?:number;auth?:AuthContext}) {
  if(params.auth?.isFamily){
   return searchTenantMessages(this.ctx.storage.sql,params.auth.tenantId,params.query,params.role,params.sessionId,params.limit??30);
  }
  const role=params.role==='user'||params.role==='assistant'?params.role:undefined;
  return this.context().searchDetailed({
   query:params.query,
   sessionId:params.sessionId||undefined,
   role,
   limit:params.limit??30,
  });
 }
 async getConsoleState(now=Date.now(),auth?:AuthContext) {
  const effectiveAuth:AuthContext=auth??{
   authenticated:true,
   visaId:'owner-master',
   label:'主人高权限会话',
   role:'owner_master',
   tenantId:'owner',
   guardrails:OWNER_DEFAULT_GUARDRAILS,
   isMaster:true,
   isFamily:false,
   ttlSeconds:Math.floor(CONSOLE_KEY_TTL_MS/1000),
  };
  if(effectiveAuth.isFamily){
   const workers=this.wsPool().listWorkers(now).filter(w=>w.ready);
   const allow=effectiveAuth.guardrails.allowedEngines;
   const allowedWorkers=allow.length>0
    ?workers.filter(w=>allow.some(a=>a.toLowerCase()===w.workerId.toLowerCase()||a.toLowerCase()===w.runtime.toLowerCase()))
    :workers;
   const tSessions=listTenantSessions(this.ctx.storage.sql,effectiveAuth.tenantId,now);
   const tActive=ensureTenantActiveSession(this.ctx.storage.sql,effectiveAuth.tenantId,now);
   const tTranscript=getTenantTranscript(this.ctx.storage.sql,effectiveAuth.tenantId,tActive.id,60,now);
   return {
    connected:true,
    auth:{
     visaId:effectiveAuth.visaId,
     label:effectiveAuth.label,
     role:effectiveAuth.role,
     tenantId:effectiveAuth.tenantId,
     isMaster:false,
     isFamily:true,
     guardrails:effectiveAuth.guardrails,
    },
    activeSession:{id:tActive.id,name:tActive.name,status:'active',target:tActive.target,messageCount:tActive.message_count,updatedAt:tActive.updated_at},
    activeTranscript:tTranscript,
    sessions:tSessions.map(ts=>({id:ts.id,name:ts.name,status:ts.active?'active':'paused',target:ts.target,messageCount:ts.message_count,updatedAt:ts.updated_at})),
    routes:allowedWorkers.map(w=>({
     id:w.workerId,
     label:w.label||w.workerId,
     sub:`${w.runtime} · 在线就绪`,
     active:tActive.target?tActive.target.toLowerCase()===w.workerId.toLowerCase():allowedWorkers[0]?.workerId===w.workerId,
     ready:true,
    })),
    macros:effectiveAuth.guardrails.allowMacros?[...FAMILY_SAFE_MACROS]:[],
    passkeys:listPasskeys(this.ctx.storage.sql,effectiveAuth.tenantId),
   };
  }
  const b=await this.ctx.storage.get<Binding>('binding');
  const active=this.sessions().getActiveSession(now);
  const {availableTargets,effectiveDefaultTarget,workers}=this.availableRouteTargets(now);
  const capabilities=resolveHarnessProfile(active.target,effectiveDefaultTarget,workers);
  const activeRuntime=capabilities.runtime;
  const reportedModels=capabilities.supportsModel?this.wsPool().getAvailableModels(activeRuntime,now):[];
  const {topModels,allModels}=capabilities.supportsModel?buildOrderedModels(reportedModels,activeRuntime):{topModels:[],allModels:[]};
  const efforts=capabilities.supportsEffort?this.wsPool().getAvailableEfforts(activeRuntime,now):[];
  const workspaces=capabilities.supportsWorkspace?this.wsPool().getAvailableWorkspaces(active.target,now):[];
  const eff=resolveEffectiveModelAndWorkspace(active,workers,allModels,workspaces);
  const effectiveEffort=active.effort||capabilities.defaultEffort||efforts[0]?.id||'';
  const activeRoute=(active.target||effectiveDefaultTarget||'grok').toLowerCase();
  const workerById=new Map(workers.map(w=>[w.workerId.toLowerCase(),w]));
  const routes=availableTargets.map(t=>{
   const lower=t.toLowerCase();
   const w=workerById.get(lower);
   if(w)return {id:t,label:w.label||w.workerId,sub:`${w.runtime} · 优先级 ${w.priority}${w.ready===false?' · 未就绪':''}`,active:activeRoute===lower,ready:w.ready!==false};
   const pool=workers.filter(x=>x.runtime.toLowerCase()===lower);
   if(pool.length>0){
    const readyCnt=pool.filter(x=>x.ready!==false).length;
    return {id:t,label:`${t}（自动热备）`,sub:`${readyCnt}/${pool.length} 台就绪`,active:activeRoute===lower,ready:readyCnt>0};
   }
   return {id:t,label:lower==='grok'?'grok（云端）':t,sub:lower==='grok'?'云端兜底':'HTTP 目标',active:activeRoute===lower,ready:true};
  });

  // Live observability pipeline snapshot (eliminates all gateway black boxes)
  const allActiveTasks=this.wsPool().listAllActiveTasks(now);
  const taskByMsgId=new Map(allActiveTasks.map(t=>[t.messageId,t]));
  const inFlightRows=this.ctx.storage.sql.exec<{message_id:string;worker_id:string;target:string;dispatched_at:number;text:string|null;state:string|null}>(
   'SELECT d.message_id,d.worker_id,d.target,d.dispatched_at,m.text,m.state FROM in_flight_dispatches d LEFT JOIN messages m ON m.id=d.message_id ORDER BY d.dispatched_at DESC LIMIT 10',
  ).toArray();
  const inFlightByMsg=new Map(inFlightRows.map(r=>[r.message_id,r]));
  const outboxRows=this.ctx.storage.sql.exec<{id:string;target:string;attempts:number;next:number;created:number;text:string|null}>(
   'SELECT o.id,o.target,o.attempts,o.next,o.created,m.text FROM grok_outbox o LEFT JOIN messages m ON m.id=o.id ORDER BY o.created DESC LIMIT 10',
  ).toArray();
  const outboxByMsg=new Map(outboxRows.map(r=>[r.id,r]));
  const stagedRows=this.getStagedMedia(now);
  const pendingRows=this.ctx.storage.sql.exec<{id:string;text:string;created:number;source:string|null;fallback_from:string|null}>(
   "SELECT m.id,m.text,m.created,r.source,r.fallback_from FROM messages m LEFT JOIN message_routes r ON r.message_id=m.id LEFT JOIN merged_messages mm ON mm.message_id=m.id LEFT JOIN grok_burst gb ON gb.message_id=m.id LEFT JOIN staged_media sm ON sm.message_id=m.id WHERE m.state='pending' AND m.created>=? AND mm.message_id IS NULL AND gb.message_id IS NULL AND sm.message_id IS NULL ORDER BY m.created DESC LIMIT 10",
   now-24*60*60*1000,
  ).toArray();
  const burstRows=this.burstRows();
  const burstCount=burstRows.length;
  const burstMediaOnly=this.isMediaOnlyBurst(burstRows);
  const gatewaySettings=this.getGatewaySettings();
  const eventRows=this.ctx.storage.sql.exec<{id:number;ts:number;level:string;kind:string;message_id:string;target:string;summary:string}>(
   'SELECT id,ts,level,kind,message_id,target,summary FROM gateway_events ORDER BY id DESC LIMIT 30',
  ).toArray();
  const [lastPoll,lastError,lastGrokWebhookError,lastWsDispatch,lastWsResult]=await Promise.all([
   this.ctx.storage.get('lastPoll'),
   this.ctx.storage.get('lastError'),
   this.ctx.storage.get('lastGrokWebhookError'),
   this.ctx.storage.get('lastWsDispatch'),
   this.ctx.storage.get('lastWsResult'),
  ]);

  const pipeline={
   now,
   burstCount,
   burstMediaOnly,
   inFlight:inFlightRows.map(r=>{
    const task=taskByMsgId.get(r.message_id);
    return {
     messageId:r.message_id,
     workerId:r.worker_id,
     target:r.target,
     dispatchedAt:r.dispatched_at,
     ageMs:Math.max(0,now-r.dispatched_at),
     preview:(r.text??'').replace(/\s+/g,' ').trim().slice(0,56),
     state:r.state??'pending',
     currentStep:task?.currentStep??null,
     stepCount:task?.stepCount??0,
     completedSteps:task?.completedSteps??[],
     liveLogs:task?.liveLogs??[],
    };
   }),
   outbox:outboxRows.map(r=>({
    messageId:r.id,
    target:r.target||'grok',
    attempts:r.attempts,
    maxAttempts:GROK_MAX_ATTEMPTS,
    failed:r.attempts>=GROK_MAX_ATTEMPTS,
    nextAt:r.next,
    createdAt:r.created,
    ageMs:Math.max(0,now-r.created),
    preview:(r.text??'').replace(/\s+/g,' ').trim().slice(0,56),
   })),
   pendingMessages:pendingRows.map(r=>{
    const inf=inFlightByMsg.get(r.id);
    const ob=outboxByMsg.get(r.id);
    const task=taskByMsgId.get(r.id);
    return {
     messageId:r.id,
     createdAt:r.created,
     ageMs:Math.max(0,now-r.created),
     preview:(r.text??'').replace(/\s+/g,' ').trim().slice(0,56),
     routeSource:r.source??(inf?'local':ob?ob.target:'unrouted'),
     fallbackFrom:r.fallback_from??'',
     workerId:inf?.worker_id??null,
     inOutbox:!!ob,
     outboxAttempts:ob?.attempts??0,
     currentStep:task?.currentStep??null,
     stepCount:task?.stepCount??0,
    };
   }),
   stagedMedia:stagedRows.map(s=>{
    let list:MediaReference[]=[];
    try{list=JSON.parse(s.attachments) as MediaReference[];}catch{/* ignore */}
    return {
     messageId:s.message_id,
     createdAt:s.created,
     expiresAt:s.expires_at,
     remainingMs:Math.max(0,s.expires_at-now),
     preview:(s.text??'').replace(/\s+/g,' ').trim().slice(0,56),
     attachments:list.map(a=>({kind:a.kind,filename:a.name||'',size:a.size??0})),
    };
   }),
   events:eventRows.map(e=>({id:e.id,ts:e.ts,level:e.level,kind:e.kind,messageId:e.message_id,target:e.target,summary:e.summary})),
   lastPoll:lastPoll??null,
   lastError:lastError??null,
   lastGrokWebhookError:lastGrokWebhookError??null,
   lastWsDispatch:lastWsDispatch??null,
   lastWsResult:lastWsResult??null,
  };

  return {
   connected:!!b,
   defaultTargetName:effectiveDefaultTarget,
   activeRuntime,
   capabilities,
   activeSession:active,
   activeTask:this.wsPool().getActiveTask(active.id,now),
   allActiveTasks,
   workers,
   routes,
   topModels,
   allModels,
   effectiveModel:eff.modelLabel,
   efforts,
   effectiveEffort,
   workspaces,
   effectiveWorkspace:eff.workspaceLabel,
   sessions:this.sessions().listSessions(20),
   pendingApprovals:await this.listPendingApprovals(now),
   gatewaySettings,
   pipeline,
   auth:{
    visaId:effectiveAuth.visaId,
    label:effectiveAuth.label,
    role:effectiveAuth.role,
    tenantId:effectiveAuth.tenantId,
    isMaster:effectiveAuth.isMaster,
    isFamily:false,
    guardrails:effectiveAuth.guardrails,
   },
   macros:listMacros(this.ctx.storage.sql),
   scheduledJobs:listScheduledJobs(this.ctx.storage.sql),
   scheduledJobRuns:listScheduledJobRuns(this.ctx.storage.sql,15),
   bookmarks:this.listConsoleKeys(now),
   visas:effectiveAuth.isMaster?listVisas(this.ctx.storage.sql,now):[],
   passkeys:effectiveAuth.isMaster?listPasskeys(this.ctx.storage.sql):[],
   pendingPairings:effectiveAuth.isMaster?listPendingPairings(this.ctx.storage.sql,now):[],
   pkRuns:this.ctx.storage.sql.exec<PkRunRecord>('SELECT * FROM pk_runs ORDER BY created_at DESC LIMIT 10').toArray(),
   telemetry:queryTelemetrySummary(this.ctx.storage.sql,now,7),
   appOrigin:(this.env.APP_ORIGIN?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,''),
  };
 }
 /** Starts hibernation-safe async Console jobs (prompt_enhance, multi_compare, family_chat) and returns jobId immediately. */
 async startAsyncConsoleJob(body:Record<string,unknown>,auth?:AuthContext) {
  const now=Date.now();
  const effectiveAuth:AuthContext=auth??{authenticated:true,visaId:'owner-master',label:'主人',role:'owner_master',tenantId:'owner',guardrails:OWNER_DEFAULT_GUARDRAILS,isMaster:true,isFamily:false,ttlSeconds:3600};
  const op=typeof body.op==='string'?body.op.trim():'';
  if(op==='prompt_enhance'){
   if(effectiveAuth.isFamily&&!effectiveAuth.guardrails.allowPromptEnhance){
    throw new Error('FORBIDDEN: 当前签证未开放提示词增强功能');
   }
   const draft=typeof body.draft==='string'?body.draft.trim():'';
   const currentPrompt=typeof body.currentPrompt==='string'?body.currentPrompt.trim():'';
   const refinement=typeof body.refinement==='string'?body.refinement.trim():'';
   const catRaw=typeof body.category==='string'?body.category.trim().toLowerCase():'auto';
   const category:PromptEnhanceCategory=catRaw==='video'||catRaw==='code'||catRaw==='finance'||catRaw==='writing'?catRaw:'auto';
   const history=Array.isArray(body.history)
    ?(body.history as Array<{role?:string;content?:string}>)
      .filter(h=>h&&(h.role==='user'||h.role==='assistant')&&typeof h.content==='string')
      .map(h=>({role:h.role as 'user'|'assistant',content:String(h.content)}))
    :[] as PromptEnhanceTurn[];
   if(!draft&&!(currentPrompt&&refinement))throw new Error('请先输入你的想法或修改意见');
   if(effectiveAuth.isFamily){
    const combinedProbe=`${draft}\n${currentPrompt}\n${refinement}`;
    for(const rule of effectiveAuth.guardrails.blockedPaths){
     if(isPathBlockedByGuardrails(combinedProbe,[rule])){
      throw new Error(`FORBIDDEN: 安全围栏已拦截对受保护目录「${rule}」的访问请求`);
     }
    }
   }
   const metaPrompt=buildPromptEnhanceMetaPrompt({draft,category,currentPrompt:currentPrompt||undefined,refinement:refinement||undefined,history});
   const allReadyWorkers=this.wsPool().listWorkers(now).filter(w=>w.ready);
   const allowedPool=effectiveAuth.isFamily&&effectiveAuth.guardrails.allowedEngines.length>0
    ?allReadyWorkers.filter(w=>effectiveAuth.guardrails.allowedEngines.some(a=>a.toLowerCase()===w.workerId.toLowerCase()||a.toLowerCase()===w.runtime.toLowerCase()))
    :allReadyWorkers;
   const preferredTarget=typeof body.preferredTarget==='string'?body.preferredTarget.trim():'';
   const validPreferred=preferredTarget&&allowedPool.some(w=>w.workerId.toLowerCase()===preferredTarget.toLowerCase()||w.runtime.toLowerCase()===preferredTarget.toLowerCase())
    ?preferredTarget
    :'';
   if(effectiveAuth.isFamily&&preferredTarget&&!validPreferred){
    throw new Error('FORBIDDEN: 所选引擎不在您的签证允许范围内');
   }
   const picked=validPreferred||allowedPool.find(w=>w.runtime==='codex')?.workerId||allowedPool.find(w=>w.runtime==='agy')?.workerId||allowedPool[0]?.workerId||'';
   if(picked){
    const sent=this.wsPool().sendRpcAsync(picked,'prompt_enhance',{
     metaPrompt,
     ...(effectiveAuth.isFamily?{sandboxedTenant:true,blockedPaths:effectiveAuth.guardrails.blockedPaths}:{}),
    },now);
    if(sent.ok){
     const job=createAsyncJob(this.ctx.storage.sql,{
      tenantId:effectiveAuth.tenantId,
      kind:'prompt_enhance',
      status:'running',
      meta:{draft,category,currentPrompt,refinement,workerId:sent.workerId,workerLabel:sent.workerLabel},
      now,
     });
     registerJobRpcSlot(this.ctx.storage.sql,{rpcId:sent.rpcId,jobId:job.id,slot:'a',target:sent.workerLabel,now});
     return {ok:true,jobId:job.id,status:'running',engine:sent.workerLabel};
    }
   }
   const fb=buildOfflinePromptEnhancement({draft,category,currentPrompt:currentPrompt||undefined,refinement:refinement||undefined});
   return {ok:true,status:'done',result:fb};
  }

  if(op==='multi_compare'){
   if(effectiveAuth.isFamily)throw new Error('FORBIDDEN: 家人签证暂不支持多模型并行对照');
   const prompt=typeof body.prompt==='string'?body.prompt.trim().slice(0,8000):'';
   const targetA=typeof body.targetA==='string'?body.targetA.trim():'';
   const targetB=typeof body.targetB==='string'?body.targetB.trim():'';
   if(!prompt)throw new Error('请输入要对照的问题');
   if(!targetA||!targetB||targetA===targetB)throw new Error('请选择两个不同的在线节点');
   const active=this.sessions().getActiveSession(now);
   const pkId='pk-'+crypto.randomUUID().slice(0,12);
   this.ctx.storage.sql.exec(
    "INSERT INTO pk_runs (id,prompt,session_id,target_a,target_b,status_a,status_b,result_a,result_b,meta_a,meta_b,created_at,updated_at) VALUES(?,?,?,?,?,'running','running','','','{}','{}',?,?)",
    pkId,prompt,active.id,targetA,targetB,now,now,
   );
   this.ctx.storage.sql.exec('DELETE FROM pk_runs WHERE id NOT IN (SELECT id FROM pk_runs ORDER BY created_at DESC LIMIT 20)');
   const sentA=this.wsPool().sendRpcAsync(targetA,'ephemeral_run',{prompt,workspace:active.workspace||''},now);
   const sentB=this.wsPool().sendRpcAsync(targetB,'ephemeral_run',{prompt,workspace:active.workspace||''},now);
   if(!sentA.ok&&!sentB.ok)throw new Error('所选的两个节点均不在线，无法启动对照');
   const job=createAsyncJob(this.ctx.storage.sql,{
    tenantId:effectiveAuth.tenantId,
    kind:'multi_compare',
    status:'running',
    meta:{pkId,targetA,targetB,prompt},
    now,
   });
   if(sentA.ok)registerJobRpcSlot(this.ctx.storage.sql,{rpcId:sentA.rpcId,jobId:job.id,slot:'a',target:sentA.workerLabel,now});
   else this.ctx.storage.sql.exec("UPDATE pk_runs SET status_a='error',result_a=? WHERE id=?",sentA.error,pkId);
   if(sentB.ok)registerJobRpcSlot(this.ctx.storage.sql,{rpcId:sentB.rpcId,jobId:job.id,slot:'b',target:sentB.workerLabel,now});
   else this.ctx.storage.sql.exec("UPDATE pk_runs SET status_b='error',result_b=? WHERE id=?",sentB.error,pkId);
   return {ok:true,jobId:job.id,pkId,status:'running'};
  }

  if(op==='family_chat'){
   if(!effectiveAuth.isFamily)throw new Error('仅家人签证使用此隔离通道');
   const rawText=typeof body.text==='string'?body.text.trim().slice(0,8000):'';
   const rawFiles=Array.isArray(body.files)?body.files as Array<{name:string;mimeType:string;base64:string}>:[];
   if(!rawText&&rawFiles.length===0)throw new Error('请输入问题或先选图片');
   if(rawFiles.length>0&&!effectiveAuth.guardrails.allowMediaUpload)throw new Error('FORBIDDEN: 当前签证未开放上传图片/文件');
   for(const rule of effectiveAuth.guardrails.blockedPaths){
    if(isPathBlockedByGuardrails(rawText,[rule])){
     throw new Error(`FORBIDDEN: 安全围栏已拦截对受保护目录「${rule}」的访问请求`);
    }
   }
   const tSess=ensureTenantActiveSession(this.ctx.storage.sql,effectiveAuth.tenantId,now);
   const readyWorkers=this.wsPool().listWorkers(now).filter(w=>w.ready);
   const allow=effectiveAuth.guardrails.allowedEngines;
   const allowedWorkers=allow.length>0
    ?readyWorkers.filter(w=>allow.some(a=>a.toLowerCase()===w.workerId.toLowerCase()||a.toLowerCase()===w.runtime.toLowerCase()))
    :readyWorkers;
   const requestedEngine=typeof body.target==='string'&&body.target.trim()?body.target.trim():tSess.target;
   const chosen=allowedWorkers.find(w=>w.workerId.toLowerCase()===requestedEngine.toLowerCase()||w.runtime.toLowerCase()===requestedEngine.toLowerCase())||allowedWorkers[0];
   if(!chosen)throw new Error('当前没有在线且在签证允许范围内的 AI 节点，请稍后再试');

   const storedUploads=rawFiles.length>0?storeConsoleUploads(this.ctx.storage.sql,rawFiles,now):[];
   const visibleUser=storedUploads.length>0?`${rawText||'请分析这些图片/文件'}\n[附件：${storedUploads.map(u=>u.name).join('、')}]`:rawText;
   appendTenantMessage(this.ctx.storage.sql,{tenantId:effectiveAuth.tenantId,sessionId:tSess.id,role:'user',content:visibleUser,engine:chosen.label||chosen.workerId,now});
   let effectiveSessionName=tSess.name;
   if(rawText&&(tSess.name==='默认对话'||tSess.name.startsWith('新对话 '))){
    const autoTitle=rawText.replace(/\s+/g,' ').trim().slice(0,18);
    if(autoTitle.length>=2){
     try{
      renameTenantSession(this.ctx.storage.sql,effectiveAuth.tenantId,tSess.id,autoTitle,now);
      effectiveSessionName=autoTitle;
     }catch{/* best-effort auto title */}
    }
   }

   const recentHist=getTenantTranscript(this.ctx.storage.sql,effectiveAuth.tenantId,tSess.id,10,now).entries.slice(-7,-1);
   const histBlock=recentHist.length>0
    ?`【本会话近期对话记录】\n${recentHist.map(e=>`${e.role==='user'?'用户':'助手'}：${e.content.slice(0,400)}`).join('\n')}\n\n`
    :'';
   const guardedPrompt=buildFamilyGuardrailPrompt(`${histBlock}${rawText||'请分析并回答附件中的内容'}`,effectiveAuth.label,effectiveAuth.guardrails);
   const sent=this.wsPool().sendRpcAsync(chosen.workerId,'tenant_turn',{
    prompt:guardedPrompt,
    sessionId:tSess.id,
    sessionName:effectiveSessionName,
    blockedPaths:effectiveAuth.guardrails.blockedPaths,
    attachments:storedUploads.map(u=>({messageId:u.id,index:0,kind:u.kind,name:u.name,mimeType:u.mimeType,size:u.size})),
   },now);
   if(!sent.ok)throw new Error(sent.error);
   const job=createAsyncJob(this.ctx.storage.sql,{
    tenantId:effectiveAuth.tenantId,
    kind:'family_chat',
    status:'running',
    meta:{sessionId:tSess.id,sessionName:effectiveSessionName,engineLabel:sent.workerLabel},
    now,
   });
   registerJobRpcSlot(this.ctx.storage.sql,{rpcId:sent.rpcId,jobId:job.id,slot:'a',target:sent.workerLabel,now});
   return {ok:true,jobId:job.id,status:'running',engine:sent.workerLabel,sessionId:tSess.id};
  }
  throw new Error('未知异步任务类型');
 }
 async pollAsyncConsoleJob(jobId:string,auth?:AuthContext) {
  const effectiveAuth:AuthContext=auth??{authenticated:true,visaId:'owner-master',label:'主人',role:'owner_master',tenantId:'owner',guardrails:OWNER_DEFAULT_GUARDRAILS,isMaster:true,isFamily:false,ttlSeconds:3600};
  const row=getAsyncJob(this.ctx.storage.sql,jobId,effectiveAuth.tenantId,effectiveAuth.isMaster);
  if(!row)throw new Error('任务不存在或无权查看');
  if(row.status==='running'&&Date.now()-row.updated_at>160_000){
   updateAsyncJob(this.ctx.storage.sql,row.id,{status:'error',error:'节点响应超时（160s），请重试或切换其他引擎'});
   return {ok:true,jobId:row.id,kind:row.kind,status:'error',error:'节点响应超时（160s），请重试或切换其他引擎'};
  }
  let result:Record<string,unknown>={};
  try{result=JSON.parse(row.result_json||'{}') as Record<string,unknown>;}catch{/* ignore */}
  return {ok:true,jobId:row.id,kind:row.kind,status:row.status,result,error:row.error||undefined};
 }
 /** Direct RPC operations for /console (fast workspace browsing & session reader export; LLM ops exclusively use startAsyncConsoleJob). */
 async executeConsoleRpc(body:Record<string,unknown>,auth?:AuthContext) {
  const now=Date.now();
  const effectiveAuth:AuthContext=auth??{authenticated:true,visaId:'owner-master',label:'主人',role:'owner_master',tenantId:'owner',guardrails:OWNER_DEFAULT_GUARDRAILS,isMaster:true,isFamily:false,ttlSeconds:3600};
  const op=typeof body.op==='string'?body.op.trim():'';
  if(effectiveAuth.isFamily&&op!=='export_session_reader'){
   throw new Error('FORBIDDEN: 家人签证无权访问主人工作区或高级节点接口');
  }
  switch(op){
   case 'export_session_reader':{
    if(effectiveAuth.isFamily){
     const sid=typeof body.sessionId==='string'&&body.sessionId.trim()?body.sessionId.trim():undefined;
     const data=getTenantTranscript(this.ctx.storage.sql,effectiveAuth.tenantId,sid,200,now);
     const parts:string[]=[`# ${data.session.name}`,''];
     for(const e of data.entries){
      const bj=new Date(e.created_at+8*3600*1000).toISOString().slice(0,16).replace('T',' ');
      parts.push(`## 第 ${e.turnNumber} 轮 · ${e.role==='user'?'我':'AI 回复'}（${bj}）`,'',e.content||'','');
     }
     const created=await this.createReaderDoc({
      title:`对话归档 · ${data.session.name}`,
      markdown:parts.join('\n'),
      meta:{sessionId:data.session.id,sessionName:data.session.name,workerLabel:'家人对话导出',readOnly:true,tenantId:effectiveAuth.tenantId},
     });
     const origin=(this.env.APP_ORIGIN?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,'');
     return {ok:true,token:created.token,path:`/r/${created.token}`,url:`${origin}/r/${created.token}`};
    }
    const sid=typeof body.sessionId==='string'&&body.sessionId.trim()?body.sessionId.trim():this.sessions().getActiveSession(now).id;
    const data=this.context().getTranscript({sessionId:sid,limit:200,now});
    const parts:string[]=[`# ${data.session.name}`,''];
    if(data.session.summary&&data.session.summary.trim()){
     parts.push(`> **跨端滚动记忆摘要**：${data.session.summary.trim()}`,'');
    }
    for(const e of data.entries){
     const bj=new Date(e.created_at+8*3600*1000).toISOString().slice(0,16).replace('T',' ');
     parts.push(`## 第 ${e.turnNumber} 轮 · ${e.role==='user'?'我':'AI 回复'}（${bj}）`,'',e.content||'','');
    }
    const created=await this.createReaderDoc({
     title:`会话归档 · ${data.session.name}`,
     markdown:parts.join('\n'),
     meta:{sessionId:data.session.id,sessionName:data.session.name,workerLabel:'控制台导出',tenantId:'owner'},
    });
    const origin=(this.env.APP_ORIGIN?.trim()||'https://weixin-agent-gateway.yyx3254.workers.dev').replace(/\/+$/,'');
    return {ok:true,token:created.token,path:`/r/${created.token}`,url:`${origin}/r/${created.token}`};
   }
   case 'ws_browse':
   case 'ws_git':
   case 'ws_read':{
    const workerId=typeof body.workerId==='string'?body.workerId.trim():'';
    const workspace=typeof body.workspace==='string'?body.workspace.trim():'';
    const subpath=typeof body.subpath==='string'?body.subpath.trim():'';
    const res=await this.wsPool().rpc(workerId,op,{workspace,subpath},15_000,now);
    if(!res.ok)throw new Error(res.error||'远程工作区读取失败');
    return {ok:true,workerId:res.workerId,workerLabel:res.workerLabel,data:res.data};
   }
   case 'ws_send_wechat':{
    const workerId=typeof body.workerId==='string'?body.workerId.trim():'';
    const workspace=typeof body.workspace==='string'?body.workspace.trim():'';
    const subpath=typeof body.subpath==='string'?body.subpath.trim():'';
    if(!subpath)throw new Error('请选择要发送的文件');
    const b=await this.ctx.storage.get<Binding>('binding');
    if(!b)throw new Error('微信未连接');
    const latestCtx=this.ctx.storage.sql.exec<{context:string}>(
     "SELECT context FROM messages WHERE sender=? AND context<>'' AND created>=? ORDER BY created DESC,rowid DESC LIMIT 1",
     b.owner,now-PUSH_CONTEXT_MAX_AGE_MS,
    ).toArray()[0];
    if(!latestCtx?.context)throw new Error('缺少有效的微信会话上下文（请先在微信发一条消息）');
    const rpcRes=await this.wsPool().rpc(workerId,'ws_send_wechat',{workspace,subpath},25_000,now);
    if(!rpcRes.ok||!rpcRes.data||typeof rpcRes.data!=='object')throw new Error(rpcRes.error||'读取 Mac 文件失败');
    const fileData=rpcRes.data as {name:string;kind:'image'|'file';base64:string;size:number};
    const client=new WeixinClient({token:b.token,baseUrl:b.baseUrl});
    const clientId='wsfile-'+crypto.randomUUID();
    if(fileData.kind==='image'){
     const img=decodeOutboundImage(fileData.base64);
     await client.sendImage({toUserId:b.owner,image:img,contextToken:latestCtx.context,clientId},async()=>((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation));
    }else{
     const file=decodeOutboundFile(fileData.name,fileData.base64);
     await client.sendFile({toUserId:b.owner,file,contextToken:latestCtx.context,clientId},async()=>((await this.ctx.storage.get<Binding>('binding'))?.generation===b.generation));
    }
    this.recordGatewayEvent('ok','ws_file_push',`0 Token 直传微信：${fileData.name}（${workspace}）`,{target:rpcRes.workerId||workerId});
    return {ok:true,message:`已直接发送「${fileData.name}」到微信（0 Token 消耗）`};
   }
   default:
    throw new Error('未知 RPC 操作');
  }
 }
 async executeConsoleAction(body:Record<string,unknown>,auth?:AuthContext) {
  const now=Date.now();
  const effectiveAuth:AuthContext=auth??{authenticated:true,visaId:'owner-master',label:'主人',role:'owner_master',tenantId:'owner',guardrails:OWNER_DEFAULT_GUARDRAILS,isMaster:true,isFamily:false,ttlSeconds:3600};
  const action=typeof body.action==='string'?body.action:'';

  const MASTER_ONLY_ACTIONS=new Set([
   'mint_visa','update_visa','revoke_visa','revoke_family_visas','revoke_all_visas',
   'approve_pairing','reject_pairing',
   'revoke_bookmark','revoke_all_keys',
   'gateway_settings','kick_worker','flush_outbox','clear_outbox',
   'save_job','toggle_job','delete_job','run_job_now',
  ]);
  if(MASTER_ONLY_ACTIONS.has(action)&&!effectiveAuth.isMaster){
   throw new Error('FORBIDDEN: 需要主人高权限会话（微信「控制台」/ Face ID / 令牌登录）才能管理签证与系统安全');
  }
  const FAMILY_ALLOWED_ACTIONS=new Set(['family_new','family_use','family_rename','family_route','delete_passkey']);
  if(effectiveAuth.isFamily&&!FAMILY_ALLOWED_ACTIONS.has(action)){
   throw new Error('FORBIDDEN: 家人签证受安全围栏限制，无权执行此操作');
  }

  if(effectiveAuth.isFamily){
   let fMsg='已完成';
   if(action==='family_new'){
    const name=typeof body.name==='string'?body.name.trim():undefined;
    const cur=ensureTenantActiveSession(this.ctx.storage.sql,effectiveAuth.tenantId,now);
    const created=createTenantSession(this.ctx.storage.sql,effectiveAuth.tenantId,name,cur.target,now);
    fMsg=`已新建对话「${created.name}」`;
   }else if(action==='family_use'){
    const sid=typeof body.sessionId==='string'?body.sessionId.trim():'';
    const sw=switchTenantSession(this.ctx.storage.sql,effectiveAuth.tenantId,sid,now);
    fMsg=`已切换至「${sw.name}」`;
   }else if(action==='family_rename'){
    const sid=typeof body.sessionId==='string'?body.sessionId.trim():'';
    const name=typeof body.name==='string'?body.name.trim():'';
    const rn=renameTenantSession(this.ctx.storage.sql,effectiveAuth.tenantId,sid,name,now);
    fMsg=`已重命名为「${rn.name}」`;
   }else if(action==='family_route'){
    const target=typeof body.target==='string'?body.target.trim():'';
    const allow=effectiveAuth.guardrails.allowedEngines;
    if(allow.length>0&&!allow.some(a=>a.toLowerCase()===target.toLowerCase())){
     throw new Error('FORBIDDEN: 该引擎不在您的签证允许范围内');
    }
    const cur=ensureTenantActiveSession(this.ctx.storage.sql,effectiveAuth.tenantId,now);
    setTenantSessionTarget(this.ctx.storage.sql,effectiveAuth.tenantId,cur.id,target,now);
    fMsg=`已切换 AI 引擎为 ${target}`;
   }else if(action==='delete_passkey'){
    const credId=typeof body.credentialId==='string'?body.credentialId:'';
    if(!deletePasskey(this.ctx.storage.sql,credId,effectiveAuth.tenantId))throw new Error('Passkey 不存在');
    fMsg='已解绑该设备的 Face ID';
   }
   return {ok:true,message:fMsg,state:await this.getConsoleState(Date.now(),effectiveAuth)};
  }

  const active=this.sessions().getActiveSession(now);
  let message='已完成';
  switch(action){
   case 'route':{
    const target=typeof body.target==='string'?body.target.trim():'';
    const {availableTargets,effectiveDefaultTarget,workers}=this.availableRouteTargets(now);
    const matched=availableTargets.find(t=>t.toLowerCase()===target.toLowerCase());
    if(!matched)throw new Error('目标不可用');
    const prevProfile=resolveHarnessProfile(active.target,effectiveDefaultTarget,workers);
    const nextProfile=resolveHarnessProfile(matched,effectiveDefaultTarget,workers);
    this.sessions().setSessionTarget(active.id,matched,now);
    if(prevProfile.runtime!==nextProfile.runtime){
     if(active.model)this.sessions().setSessionModel(active.id,'',now);
     if(active.effort)this.sessions().setSessionEffort(active.id,'',now);
    }
    this.recordGatewayEvent('info','operator',`控制台切换路由至 ${matched}`,{target:matched});
    message=`已切换路由至 ${matched}`;
    break;
   }
   case 'model':{
    const model=typeof body.model==='string'?body.model.trim():'';
    this.sessions().setSessionModel(active.id,model,now);
    message=model?`已切换模型至 ${model}`:'已恢复默认模型';
    break;
   }
   case 'effort':{
    const effort=typeof body.effort==='string'?body.effort.trim().toLowerCase():'';
    this.sessions().setSessionEffort(active.id,effort,now);
    message=effort?`已切换推理强度至 ${effort}`:'已恢复默认推理强度';
    break;
   }
   case 'workspace':{
    const ws=typeof body.workspace==='string'?body.workspace.trim():'';
    this.sessions().setSessionWorkspace(active.id,ws,now);
    message=ws?`已切换工作区至 ${ws}`:'已恢复默认工作区';
    break;
   }
   case 'view':{
    const mode=typeof body.mode==='string'?body.mode.trim().toLowerCase():'auto';
    this.sessions().setSessionViewMode(active.id,mode==='auto'?'':mode,now);
    message=`显示模式已切换为 ${mode}`;
    break;
   }
   case 'new':{
    const name=typeof body.name==='string'?body.name.trim():undefined;
    const {current}=this.sessions().createNewSession(name,active.target,now,{model:active.model,effort:active.effort,workspace:active.workspace,viewMode:active.viewMode});
    this.clearStagedMedia(now);
    message=`已开启新会话「${current.name}」`;
    break;
   }
   case 'use':{
    const sid=typeof body.sessionId==='string'?body.sessionId.trim():'';
    const res=this.sessions().switchSession(sid,now);
    if(!res.ok)throw new Error('会话不存在');
    message=`已切换至会话「${res.current.name}」`;
    break;
   }
   case 'rename':{
    const sid=typeof body.sessionId==='string'?body.sessionId.trim():active.id;
    const name=typeof body.name==='string'?body.name.trim():'';
    const updated=this.sessions().renameSession(sid,name,now);
    if(!updated)throw new Error('名称无效');
    message=`已重命名为「${updated.name}」`;
    break;
   }
   case 'stop':{
    this.ctx.waitUntil(this.stopTypingIndicator());
    const notified=this.wsPool().cancelSession(active.id,now);
    this.recordGatewayEvent('warn','operator',notified.length?`控制台中断当前会话任务（${notified.join('、')}）`:'控制台尝试中断任务，但无在线节点');
    message=notified.length?`已中断本地节点任务（${notified.join('、')}）`:'当前没有在线的本地节点可中断';
    break;
   }
   case 'force_grok':{
    const msgId=typeof body.messageId==='string'?body.messageId.trim():'';
    if(!msgId)throw new Error('缺少 messageId');
    const {targets,defaultTarget}=resolveWebhookTargets(this.env);
    const grokTarget=targets.get('grok')??defaultTarget;
    if(!grokTarget)throw new Error('未配置云端 Grok Webhook');
    const event=this.buildNormalizedForMessage(msgId,now);
    this.wsPool().cancelSession(event.sessionId||active.id,now);
    this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',msgId);
    this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',msgId);
    const result=await postWebhook(grokTarget,msgId,grokTarget.strategy.formatBody(event));
    if(!result.ok){
     this.recordGatewayEvent('error','operator',`人工转交 ${grokTarget.name} 失败（HTTP ${result.status??0}）`,{messageId:msgId,target:grokTarget.name});
     throw new Error(`转交 ${grokTarget.name} 失败（HTTP ${result.status??0}）`);
    }
    this.recordMessageRoute(msgId,grokTarget.name,'operator',now);
    this.recordGatewayEvent('warn','operator',`控制台人工中断本地并立即转交 ${grokTarget.name}`,{messageId:msgId,target:grokTarget.name});
    await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:msgId,target:'operator',workerId:null,label:null,runtime:grokTarget.name,tried:[],fallback:true});
    message=`已中断本地并立即转交 ${grokTarget.name} 处理`;
    break;
   }
   case 'retry_other_mac':{
    const msgId=typeof body.messageId==='string'?body.messageId.trim():'';
    if(!msgId)throw new Error('缺少 messageId');
    const excludeRaw=typeof body.excludeWorkerId==='string'?body.excludeWorkerId.trim():'';
    const currentInf=this.ctx.storage.sql.exec<{worker_id:string;target:string}>('SELECT worker_id,target FROM in_flight_dispatches WHERE message_id=?',msgId).toArray()[0];
    const excludeId=excludeRaw||currentInf?.worker_id||'';
    const event=this.buildNormalizedForMessage(msgId,now);
    this.wsPool().cancelSession(event.sessionId||active.id,now);
    this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',msgId);
    this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',msgId);
    const excluded=excludeId?new Set([excludeId]):undefined;
    const retryRuntime=this.inferRuntimeName(currentInf?.target||active.target||'agy',this.wsPool().listWorkers(now));
    const wsRes=await this.wsPool().dispatch(retryRuntime,event,now,excluded);
    if(!wsRes.ok||!wsRes.workerId){
     this.recordGatewayEvent('warn','operator','控制台换机重试失败：无其他就绪本地节点',{messageId:msgId});
     throw new Error('没有其他就绪的本地 Mac 可接单，可改点「立即转 Grok」');
    }
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO in_flight_dispatches (message_id,worker_id,target,normalized,dispatched_at) VALUES(?,?,?,?,?)',msgId,wsRes.workerId,'agy',JSON.stringify(event),now);
    this.recordMessageRoute(msgId,'local','',now);
    this.recordGatewayEvent('ok','operator',`控制台已改派至节点 ${wsRes.label||wsRes.workerId}`,{messageId:msgId,target:wsRes.workerId});
    await this.ctx.storage.put('lastWsDispatch',{at:new Date().toISOString(),messageId:msgId,target:'agy',workerId:wsRes.workerId,label:wsRes.label??null,runtime:wsRes.runtime??null,tried:wsRes.tried,fallback:false});
    message=`已改派至 ${wsRes.label||wsRes.workerId} 重新执行`;
    break;
   }
   case 'abort_message':{
    const msgId=typeof body.messageId==='string'?body.messageId.trim():'';
    if(!msgId)throw new Error('缺少 messageId');
    this.wsPool().cancelSession(active.id,now);
    this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',msgId);
    this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',msgId);
    this.ctx.storage.sql.exec("UPDATE messages SET state='aborted',reply='[控制台人工中止]' WHERE id=? AND state='pending'",msgId);
    this.ctx.storage.sql.exec("UPDATE messages SET state='aborted',reply='[控制台人工中止]' WHERE state='pending' AND id IN (SELECT message_id FROM merged_messages WHERE leader_id=?)",msgId);
    this.ctx.waitUntil(this.stopTypingIndicator());
    this.recordGatewayEvent('warn','operator','控制台强制中止消息并标记结束',{messageId:msgId});
    message='已强制中止该任务并关闭等待态';
    break;
   }
   case 'kick_worker':{
    const workerId=typeof body.workerId==='string'?body.workerId.trim():'';
    if(!workerId)throw new Error('缺少 workerId');
    const kicked=this.wsPool().kickWorker(workerId);
    this.recordGatewayEvent('warn','operator',kicked?`控制台强制踢下线节点：${workerId}`:`节点 ${workerId} 已离线`,{target:workerId});
    await this.failoverInFlightDispatches(workerId);
    message=kicked?`已断开 ${workerId} 并自动接管其未完成任务`:`节点 ${workerId} 当前不在线`;
    break;
   }
   case 'flush_outbox':{
    const b=await this.ctx.storage.get<Binding>('binding');
    if(!b)throw new Error('微信未连接');
    this.ctx.storage.sql.exec('UPDATE grok_outbox SET attempts=0,next=?',now);
    this.recordGatewayEvent('info','operator','控制台触发立即重试投递队列');
    await this.flushGrok(b.generation);
    message='已触发队列立即重新投递';
    break;
   }
   case 'clear_outbox':{
    this.ctx.storage.sql.exec('DELETE FROM grok_outbox');
    this.recordGatewayEvent('warn','operator','控制台已清空待投递/失败队列');
    message='已清空待投递队列';
    break;
   }
   case 'flush_staged':{
    const staged=this.getStagedMedia(now);
    if(!staged.length)throw new Error('当前暂存篮为空');
    const customText=typeof body.text==='string'?body.text.trim():'';
    const prompt=customText||'请分析并处理这些附件内容';
    const res=await this.dispatchSyntheticPrompt({text:prompt,includeStaged:true});
    this.recordGatewayEvent('ok','staged_flush',`控制台已打包 ${res.stagedCount} 条暂存附件派发至 ${res.target}`,{messageId:res.messageId,target:res.target});
    message=`已打包 ${res.stagedCount} 条暂存附件发给 ${res.target}，结果将发回微信`;
    break;
   }
   case 'clear_staged':{
    const cleared=this.clearStagedMedia(now);
    message=cleared>0?`已清空 ${cleared} 条暂存附件`:'暂存篮本来就是空的';
    break;
   }
   case 'gateway_settings':{
    const changes:string[]=[];
    if(typeof body.mediaStaging==='string'){
     const v=body.mediaStaging.trim().toLowerCase();
     if(v!=='all'&&v!=='images'&&v!=='off')throw new Error('无效的暂存模式');
     this.setGatewaySetting('media_staging',v,now);
     changes.push(`附件暂存=${v}`);
    }
    if(body.debounceMs!==undefined){
     const ms=Number(body.debounceMs);
     if(!Number.isFinite(ms)||ms<0||ms>30000)throw new Error('防抖窗口须在 0~30 秒内');
     this.setGatewaySetting('debounce_ms',String(Math.round(ms)),now);
     changes.push(`防抖=${Math.round(ms/1000)}s`);
    }
    if(body.mediaStageTtlMs!==undefined){
     const ttl=Number(body.mediaStageTtlMs);
     if(!Number.isFinite(ttl)||ttl<60000||ttl>1800000)throw new Error('暂存时长须在 1~30 分钟内');
     this.setGatewaySetting('media_stage_ttl_ms',String(Math.round(ttl)),now);
     changes.push(`暂存有效期=${Math.round(ttl/60000)}分钟`);
    }
    if(!changes.length)throw new Error('未提供要修改的配置项');
    this.recordGatewayEvent('info','operator',`控制台更新网关策略：${changes.join(' · ')}`);
    message=`网关策略已更新（${changes.join(' · ')}）`;
    break;
   }
   case 'dispatch':{
    const text=typeof body.text==='string'?body.text.trim():'';
    const preferredTarget=typeof body.target==='string'&&body.target.trim()?body.target.trim():undefined;
    const overrideModel=typeof body.model==='string'&&body.model.trim()?body.model.trim():undefined;
    const overrideWorkspace=typeof body.workspace==='string'&&body.workspace.trim()?body.workspace.trim():undefined;
    const res=await this.dispatchSyntheticPrompt({text,preferredTarget,overrideModel,overrideWorkspace,includeStaged:body.includeStaged!==false});
    message=res.stagedCount>0
     ?`已连同 ${res.stagedCount} 条暂存附件一起派发至 ${res.target}`
     :`已派发至 ${res.target}，结果将发回微信`;
    break;
   }
   case 'dispatch_media':{
    const text=typeof body.text==='string'?body.text.trim():'';
    const rawFiles=Array.isArray(body.files)?body.files as Array<{name:string;mimeType:string;base64:string}>:[];
    const stored=storeConsoleUploads(this.ctx.storage.sql,rawFiles,now);
    const includeStaged=body.includeStaged!==false;
    const res=await this.dispatchSyntheticPrompt({text,includeStaged,consoleAttachments:stored});
    const totalAtt=stored.length+res.stagedCount;
    this.recordGatewayEvent('ok','console_media',`控制台图文同发 ${totalAtt} 个附件 -> ${res.target}`,{messageId:res.messageId,target:res.target});
    message=totalAtt>0?`已连同 ${totalAtt} 个附件一次性派发至 ${res.target}`:`已派发至 ${res.target}`;
    break;
   }
   case 'steer_message':{
    const msgId=typeof body.messageId==='string'?body.messageId.trim():'';
    const steerText=typeof body.text==='string'?body.text.trim():'';
    if(!steerText)throw new Error('请输入纠偏或追加指令');
    if(msgId){
     this.wsPool().cancelSession(active.id,now);
     this.ctx.storage.sql.exec('DELETE FROM in_flight_dispatches WHERE message_id=?',msgId);
     this.ctx.storage.sql.exec('DELETE FROM grok_outbox WHERE id=?',msgId);
     this.ctx.storage.sql.exec("UPDATE messages SET state='aborted',reply='[控制台纠偏重发]' WHERE id=? AND state='pending'",msgId);
    }
    const res=await this.dispatchSyntheticPrompt({text:`【中途纠偏 / 改指令】请停止刚才偏离的思路，按以下最新要求直接继续：\n${steerText}`,includeStaged:false});
    this.recordGatewayEvent('warn','operator',`控制台已中止旧任务并纠偏重派至 ${res.target}`,{messageId:res.messageId,target:res.target});
    message=`已中止原任务并按新指令派发至 ${res.target}`;
    break;
   }
   case 'mint_visa':{
    const roleRaw=typeof body.role==='string'?body.role.trim():'family';
    const role:VisaRole=roleRaw==='owner_master'?'owner_master':'family';
    const label=typeof body.label==='string'?body.label.trim():'';
    const ttlDays=typeof body.ttlDays==='number'?body.ttlDays:Number(body.ttlDays)||undefined;
    const gr=body.guardrails&&typeof body.guardrails==='object'?body.guardrails as Partial<VisaGuardrails>:undefined;
    const visa=createVisaRecord(this.ctx.storage.sql,{label,role,guardrails:gr,ttlDays,now});
    this.recordGatewayEvent('ok','security',`创建签证规则「${visa.label}」（${visa.role}）`);
    return {
     ok:true,
     message:`已创建签证「${visa.label}」（零密钥链接）。请让目标设备打开公开地址 /console 点「请求设备登录」后在此一键批准绑定。`,
     visa,
     state:await this.getConsoleState(Date.now(),effectiveAuth),
    };
   }
   case 'approve_pairing':{
    const code=typeof body.code==='string'?body.code.trim():'';
    const pending=getPendingPairing(this.ctx.storage.sql,code,now);
    if(!pending)throw new Error('该设备配对请求不存在或已过期');
    const mode=typeof body.mode==='string'?body.mode.trim():'owner_master';
    const targetVisaId=typeof body.visaId==='string'?body.visaId.trim():'';
    let visa;
    if(targetVisaId){
     const found=findActiveVisaByIdOrLabel(this.ctx.storage.sql,targetVisaId,undefined,now);
     if(!found)throw new Error('所选签证不存在或已暂停');
     visa=found;
    }else if(mode==='family'){
     const customLabel=typeof body.label==='string'&&body.label.trim()?body.label.trim():pending.device_label;
     visa=createVisaRecord(this.ctx.storage.sql,{role:'family',label:customLabel,now});
    }else{
     const role:VisaRole='owner_master';
     const customLabel=typeof body.label==='string'&&body.label.trim()?body.label.trim():pending.device_label;
     visa=createVisaRecord(this.ctx.storage.sql,{role,label:customLabel,now});
    }
    approveDevicePairing(this.ctx.storage.sql,{code:pending.code,role:visa.role,visaId:visa.id,label:visa.label,now});
    this.recordGatewayEvent('ok','security',`控制台已批准设备「${pending.device_label}」绑定「${visa.label}」（${visa.role}）`);
    message=`已批准「${pending.device_label}」（${formatPairingCode(pending.code)}）接入「${visa.label}」`;
    break;
   }
   case 'reject_pairing':{
    const code=typeof body.code==='string'?body.code.trim():'';
    if(!rejectDevicePairing(this.ctx.storage.sql,code,now))throw new Error('配对请求不存在或已过期');
    this.recordGatewayEvent('warn','security',`控制台已拒绝设备配对 ${formatPairingCode(code)}`);
    message=`已拒绝配对请求 ${formatPairingCode(code)}`;
    break;
   }
   case 'update_visa':{
    const visaId=typeof body.id==='string'?body.id.trim():'';
    const status=body.status==='paused'?'paused':body.status==='active'?'active':undefined;
    const label=typeof body.label==='string'?body.label:undefined;
    const guardrails=body.guardrails&&typeof body.guardrails==='object'?body.guardrails as Partial<VisaGuardrails>:undefined;
    const updated=updateVisaGuardrails(this.ctx.storage.sql,visaId,{label,status,guardrails},now);
    this.recordGatewayEvent('info','security',`更新签证「${updated.label}」状态=${updated.status}`);
    message=`已更新签证「${updated.label}」`;
    break;
   }
   case 'revoke_visa':{
    const visaId=typeof body.id==='string'?body.id.trim():'';
    if(!revokeVisa(this.ctx.storage.sql,visaId))throw new Error('签证不存在');
    this.ctx.storage.sql.exec('DELETE FROM console_passkeys WHERE visa_id=?',visaId);
    this.recordGatewayEvent('warn','security',`已吊销签证 ${visaId}`);
    message='已吊销该签证及关联登录态与 Face ID';
    break;
   }
   case 'revoke_family_visas':{
    const cnt=revokeFamilyVisas(this.ctx.storage.sql);
    this.ctx.storage.sql.exec("DELETE FROM console_passkeys WHERE role='family'");
    this.recordGatewayEvent('warn','security',`已吊销全部家人签证（${cnt} 张）与家人 Face ID`);
    message=cnt>0?`已吊销全部 ${cnt} 张家人签证及关联 Face ID`:'当前没有生效中的家人签证';
    break;
   }
   case 'revoke_all_visas':{
    const includePasskeys=body.includePasskeys===true;
    revokeAllVisas(this.ctx.storage.sql);
    clearAllPendingPairings(this.ctx.storage.sql);
    await this.revokeConsoleKeys();
    if(includePasskeys){
     this.ctx.storage.sql.exec('DELETE FROM console_passkeys');
    }else{
     this.ctx.storage.sql.exec("DELETE FROM console_passkeys WHERE role='family'");
    }
    this.recordGatewayEvent('warn','security',includePasskeys?'已核按钮清零：吊销全部签证、旧会话与全部 Face ID':'已吊销全部签证与旧会话（保留主人 Face ID）');
    message=includePasskeys?'已吊销全部签证、会话与所有 Face ID 凭据':'已吊销全部签证与会话（主人已绑定的 Face ID 已保留）';
    break;
   }
   case 'delete_passkey':{
    const credId=typeof body.credentialId==='string'?body.credentialId:'';
    if(!deletePasskey(this.ctx.storage.sql,credId))throw new Error('Passkey 不存在');
    this.recordGatewayEvent('warn','security','已移除一个绑定的 Passkey');
    message='已移除该 Face ID / Touch ID 凭据';
    break;
   }
   case 'revoke_bookmark':{
    const prefix=typeof body.id==='string'?body.id.trim():'';
    if(!/^[A-Za-z0-9_-]{8,64}$/.test(prefix))throw new Error('无效的凭据 ID');
    this.ctx.storage.sql.exec('DELETE FROM console_keys WHERE key_hash LIKE ?',`${prefix}%`);
    this.recordGatewayEvent('warn','security',`控制台已作废设备登录凭据 ${prefix}`);
    message='已作废该设备登录凭据';
    break;
   }
   case 'revoke_all_keys':{
    await this.revokeConsoleKeys();
    this.recordGatewayEvent('warn','security','控制台已一键作废全部旧登录会话');
    message='已作废全部旧会话（请重新登录）';
    break;
   }
   case 'save_macro':{
    const saved=saveMacro(this.ctx.storage.sql,{
     id:typeof body.id==='string'?body.id:undefined,
     name:typeof body.name==='string'?body.name:'',
     icon:typeof body.icon==='string'?body.icon:'⚡',
     prompt:typeof body.prompt==='string'?body.prompt:'',
     target:typeof body.target==='string'?body.target:'',
     model:typeof body.model==='string'?body.model:'',
     workspace:typeof body.workspace==='string'?body.workspace:'',
    },now);
    message=`已保存快捷宏「${saved.name}」`;
    break;
   }
   case 'delete_macro':{
    const id=typeof body.id==='string'?body.id:'';
    if(!deleteMacro(this.ctx.storage.sql,id))throw new Error('快捷宏不存在');
    message='已删除快捷宏';
    break;
   }
   case 'run_macro':{
    const id=typeof body.id==='string'?body.id.trim():'';
    const overridePrompt=typeof body.prompt==='string'?body.prompt.trim():'';
    const macro=listMacros(this.ctx.storage.sql).find(m=>m.id===id);
    if(!macro)throw new Error('快捷宏不存在');
    bumpMacroUseCount(this.ctx.storage.sql,macro.id,now);
    const res=await this.dispatchSyntheticPrompt({
     text:overridePrompt||macro.prompt,
     preferredTarget:macro.target||undefined,
     overrideModel:macro.model||undefined,
     overrideWorkspace:macro.workspace||undefined,
     includeStaged:true,
    });
    message=`已运行「${macro.name}」-> ${res.target}`;
    break;
   }
   case 'save_job':{
    const saved=upsertScheduledJob(this.ctx.storage.sql,{
     id:typeof body.id==='string'?body.id:undefined,
     name:typeof body.name==='string'?body.name:'',
     prompt:typeof body.prompt==='string'?body.prompt:'',
     target:typeof body.target==='string'?body.target:'',
     model:typeof body.model==='string'?body.model:'',
     workspace:typeof body.workspace==='string'?body.workspace:'',
     scheduleKind:(typeof body.scheduleKind==='string'?body.scheduleKind:'daily') as ScheduleKind,
     timeHhmm:typeof body.timeHhmm==='string'?body.timeHhmm:'09:00',
     weekdays:typeof body.weekdays==='string'?body.weekdays:'1,2,3,4,5',
     intervalMinutes:typeof body.intervalMinutes==='number'?body.intervalMinutes:Number(body.intervalMinutes)||60,
     runAt:typeof body.runAt==='number'?body.runAt:null,
     enabled:body.enabled!==false,
    },now);
    if(saved.enabled&&saved.next_run_at){
     const curAlarm=await this.ctx.storage.getAlarm();
     if(!curAlarm||saved.next_run_at<curAlarm)await this.ctx.storage.setAlarm(Math.max(Date.now()+1000,saved.next_run_at));
    }
    this.recordGatewayEvent('ok','scheduled_job',`已保存定时任务「${saved.name}」`);
    message=`已保存定时任务「${saved.name}」`;
    break;
   }
   case 'toggle_job':{
    const id=typeof body.id==='string'?body.id:'';
    const enabled=Boolean(body.enabled);
    const updated=toggleScheduledJob(this.ctx.storage.sql,id,enabled,now);
    if(updated.enabled&&updated.next_run_at){
     const curAlarm=await this.ctx.storage.getAlarm();
     if(!curAlarm||updated.next_run_at<curAlarm)await this.ctx.storage.setAlarm(Math.max(Date.now()+1000,updated.next_run_at));
    }
    message=updated.enabled?`已启用定时任务「${updated.name}」`:`已暂停定时任务「${updated.name}」`;
    break;
   }
   case 'delete_job':{
    const id=typeof body.id==='string'?body.id:'';
    if(!deleteScheduledJob(this.ctx.storage.sql,id))throw new Error('定时任务不存在');
    message='已删除定时任务';
    break;
   }
   case 'run_job_now':{
    const id=typeof body.id==='string'?body.id.trim():'';
    const job=listScheduledJobs(this.ctx.storage.sql).find(j=>j.id===id);
    if(!job)throw new Error('定时任务不存在');
    const res=await this.dispatchSyntheticPrompt({
     text:`【手动试跑定时任务：${job.name}】\n${job.prompt}`,
     preferredTarget:job.target||undefined,
     overrideModel:job.model||undefined,
     overrideWorkspace:job.workspace||undefined,
     includeStaged:false,
    });
    recordScheduledJobRun(this.ctx.storage.sql,{jobId:job.id,jobName:job.name,status:'ok',target:res.target,messageId:res.messageId,now});
    message=`已立即试跑「${job.name}」-> ${res.target}`;
    break;
   }
   case 'reanswer_message':{
    const promptText=typeof body.text==='string'?body.text.trim():'';
    const target=typeof body.target==='string'?body.target.trim():'';
    const sid=typeof body.sessionId==='string'&&body.sessionId.trim()?body.sessionId.trim():active.id;
    if(!promptText)throw new Error('缺少要重答的问题内容');
    const res=await this.dispatchSyntheticPrompt({text:promptText,sessionId:sid,preferredTarget:target||undefined,includeStaged:false});
    this.recordGatewayEvent('info','operator',`控制台单轮换引擎重答 -> ${res.target}`,{messageId:res.messageId,target:res.target});
    message=`已交由 ${res.target} 重新作答，结果将回传微信`;
    break;
   }
   case 'adopt_pk':{
    const pkId=typeof body.id==='string'?body.id.trim():'';
    const side=body.side==='b'?'b':'a';
    const pk=this.ctx.storage.sql.exec<PkRunRecord>('SELECT * FROM pk_runs WHERE id=?',pkId).toArray()[0];
    if(!pk)throw new Error('PK 记录不存在');
    const chosenText=side==='b'?pk.result_b:pk.result_a;
    const chosenTarget=side==='b'?pk.target_b:pk.target_a;
    if(!chosenText.trim())throw new Error('该侧没有可采纳的结果');
    const sid=pk.session_id||active.id;
    try{
     this.context().append({sessionId:sid,role:'user',content:pk.prompt,now});
     this.context().append({sessionId:sid,role:'assistant',content:chosenText,now:now+1});
    }catch{/* ignore */}
    if(body.sendWechat!==false){
     const pushText=`⚔️ 双引擎 PK 采纳结果（胜出：${chosenTarget}）：\n\n${chosenText.slice(0,1800)}`;
     try{await this.push(`pk:${pk.id}:${side}`,pushText);}catch{/* best-effort push */}
    }
    message=`已采纳 ${chosenTarget} 的回答并同步到会话与微信`;
    break;
   }
   case 'edit_summary':{
    const sid=typeof body.sessionId==='string'&&body.sessionId.trim()?body.sessionId.trim():active.id;
    const summary=typeof body.summary==='string'?body.summary.trim().slice(0,4000):'';
    this.ctx.storage.sql.exec('UPDATE sessions SET summary=?, updated_at=? WHERE id=?',summary,now,sid);
    message=summary?'已更新跨端滚动记忆摘要':'已清空该会话的记忆摘要';
    break;
   }
   case 'compact_session':{
    const sid=typeof body.sessionId==='string'&&body.sessionId.trim()?body.sessionId.trim():active.id;
    const keepRecent=typeof body.keepRecent==='number'?Math.max(4,Math.min(40,body.keepRecent)):12;
    const data=this.context().getTranscript({sessionId:sid,limit:80,now});
    if(data.entries.length<=keepRecent){
     message=`当前仅 ${data.entries.length} 条记录，无需压缩`;
     break;
    }
    const older=data.entries.slice(0,data.entries.length-keepRecent);
    const condensed=older.slice(-16).map(e=>`[${e.role==='user'?'我':'AI'}] ${String(e.content||'').replace(/\s+/g,' ').trim().slice(0,90)}`).join('；');
    const prevSum=data.session.summary?`${data.session.summary.trim()}\n`:'';
    const nextSummary=`${prevSum}压缩归档（${older.length} 条）：${condensed}`.slice(0,2200);
    const res=this.context().compact({sessionId:sid,summary:nextSummary,keepRecent,now});
    message=`已压缩归档 ${res.compacted_now} 条较早记录，保留最近 ${res.remaining_uncompacted} 条`;
    break;
   }
   default:
    throw new Error('未知操作');
  }
  return {ok:true,message,state:await this.getConsoleState(Date.now(),effectiveAuth)};
 }
 async disconnect() {
  return this.ctx.blockConcurrencyWhile(async()=>{
   const grant=await this.ctx.storage.get<OAuthGrant|null>('oauthGrant');
   await this.ctx.storage.deleteAlarm();await this.ctx.storage.deleteAll();
   if(grant!==undefined)await this.ctx.storage.put('oauthGrant',grant);
   this.ctx.storage.sql.exec(CREATE_MESSAGES);
   this.ctx.storage.sql.exec(CREATE_PUSHES);
   this.ctx.storage.sql.exec(CREATE_REPLY_DIGESTS);
   this.ctx.storage.sql.exec(CREATE_ATTACHMENTS);
   this.ctx.storage.sql.exec(CREATE_GROK_OUTBOX);
   this.ctx.storage.sql.exec(CREATE_INSTANT_ACKS);
   this.ctx.storage.sql.exec(CREATE_OFFLINE_NOTICES);
   this.ctx.storage.sql.exec(CREATE_MESSAGE_ROUTES);
   this.ctx.storage.sql.exec(CREATE_IN_FLIGHT);
   this.ctx.storage.sql.exec(CREATE_GATEWAY_EVENTS);
   this.ctx.storage.sql.exec(CREATE_GROK_BURST);
   this.ctx.storage.sql.exec(CREATE_STAGED_MEDIA);
   this.ctx.storage.sql.exec(CREATE_GATEWAY_SETTINGS);
   this.ctx.storage.sql.exec(CREATE_MERGED_MESSAGES);
   this.ctx.storage.sql.exec(CREATE_READER_DOCS);
   this.ctx.storage.sql.exec(CREATE_APPROVALS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_KEYS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_MACROS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_UPLOADS);
   this.ctx.storage.sql.exec(CREATE_PK_RUNS);
   this.ctx.storage.sql.exec(CREATE_SCHEDULED_JOBS);
   this.ctx.storage.sql.exec(CREATE_SCHEDULED_JOB_RUNS);
   this.ctx.storage.sql.exec(CREATE_ROUTE_TELEMETRY);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_VISAS);
   this.ctx.storage.sql.exec(CREATE_VISA_TOKENS);
   this.ctx.storage.sql.exec(CREATE_PASSKEYS);
   this.ctx.storage.sql.exec(CREATE_PASSKEY_CHALLENGES);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_PAIRINGS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_RATE_LIMITS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_JOBS);
   this.ctx.storage.sql.exec(CREATE_CONSOLE_JOB_RPC_MAP);
   this.ctx.storage.sql.exec(CREATE_TENANT_SESSIONS);
   this.ctx.storage.sql.exec(CREATE_TENANT_MESSAGES);
   this.ensureOutboxColumns();
   this.sessions().init();
   this._context=new ContextStore(this.ctx.storage.sql);
   this._context.init();
   return {connected:false};
  });
 }
}
