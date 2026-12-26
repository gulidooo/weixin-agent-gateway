import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { buildFamilyGuardrailPrompt, isPathBlockedByGuardrails } from '../src/visa';
import { bytesToBase64Url, extractPasskeyFromAttestation, isValidSignCountIncrement, verifyPasskeyAssertion } from '../src/passkey';
import { parseGatewayCommand } from '../src/command-router';

const ORIGIN = 'https://bridge.example.test';
const RP_ID = 'bridge.example.test';
const TOKEN = 'visa-owner-token-0123456789abcdef0123456789abcdef';
const AGENT_TOK = 'visa-agent-token-0123456789abcdef0123456789abcdef';

const prodBundle = build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  external: ['cloudflare:workers', 'node:crypto', 'node:buffer'],
}).then((r) => r.outputFiles[0]!.text);

test('Family guardrails block inote/personal & sensitive paths and inject non-WeChat prompt fence', () => {
  const blocked = ['inote/personal', 'personal', '.env', '.ssh'];
  assert.equal(isPathBlockedByGuardrails('帮我查一下 iNote/Personal/日记.md', blocked), true);
  assert.equal(isPathBlockedByGuardrails('请读取 personal 文件夹里的内容', blocked), true);
  assert.equal(isPathBlockedByGuardrails('帮我规划杭州周末亲子游', blocked), false);

  const wrapped = buildFamilyGuardrailPrompt('写一段婚礼开场视频分镜', '老婆的 iPhone', {
    allowedEngines: [],
    blockedPaths: blocked,
    allowPromptEnhance: true,
    allowMediaUpload: true,
    allowMacros: true,
    restrictSensitiveTools: true,
  });
  assert.match(wrapped, /inote\/personal/);
  assert.match(wrapped, /绝对禁止调用任何微信 MCP/);
  assert.match(wrapped, /写一段婚礼开场视频分镜/);
});

test('WebAuthn ES256 P-256 Passkey cryptographic signature verification works end-to-end', async () => {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pubJwk = (await crypto.subtle.exportKey('jwk', kp.publicKey)) as JsonWebKey;
  const challenge = 'test-passkey-challenge-1234567890';

  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(RP_ID)));
  const authData = new Uint8Array(37);
  authData.set(rpHash, 0);
  authData[32] = 0x05; // UP | UV
  authData[36] = 1; // signCount = 1

  const clientDataBytes = new TextEncoder().encode(
    JSON.stringify({ type: 'webauthn.get', challenge, origin: ORIGIN }),
  );
  const clientDataHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
  const payload = new Uint8Array(authData.length + clientDataHash.length);
  payload.set(authData, 0);
  payload.set(clientDataHash, authData.length);

  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, payload),
  );

  const ok = await verifyPasskeyAssertion({
    publicKeyJwk: pubJwk,
    authenticatorDataB64: bytesToBase64Url(authData),
    clientDataJSONB64: bytesToBase64Url(clientDataBytes),
    signatureB64: bytesToBase64Url(sig),
    expectedChallenge: challenge,
    expectedOrigin: ORIGIN,
    expectedRpId: RP_ID,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.signCount, 1);

  const badOrigin = await verifyPasskeyAssertion({
    publicKeyJwk: pubJwk,
    authenticatorDataB64: bytesToBase64Url(authData),
    clientDataJSONB64: bytesToBase64Url(clientDataBytes),
    signatureB64: bytesToBase64Url(sig),
    expectedChallenge: challenge,
    expectedOrigin: 'https://evil.example',
    expectedRpId: RP_ID,
  });
  assert.equal(badOrigin.ok, false);

  // P0-3 WebAuthn signCount anti-cloning & registration clientDataJSON checks
  assert.equal(isValidSignCountIncrement(0, 0), true);
  assert.equal(isValidSignCountIncrement(0, 1), true);
  assert.equal(isValidSignCountIncrement(5, 6), true);
  assert.equal(isValidSignCountIncrement(5, 5), false);
  assert.equal(isValidSignCountIncrement(5, 2), false);

  const wrongCreateClient = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge: 'wrong-ch', origin: ORIGIN })),
  );
  await assert.rejects(
    () =>
      extractPasskeyFromAttestation({
        attestationObjectB64: 'oA',
        clientDataJSONB64: wrongCreateClient,
        expectedChallenge: challenge,
        expectedOrigin: ORIGIN,
        expectedRpId: RP_ID,
      }),
    /挑战码不匹配/,
  );

  // Pattern A WeChat approval command parsing
  assert.deepEqual(parseGatewayCommand('批准 482-915', false), { type: 'approve_pair', code: '482915', family: false });
  assert.deepEqual(parseGatewayCommand('批准家人 739204 老婆的iPhone', false), {
    type: 'approve_pair',
    code: '739204',
    family: true,
    label: '老婆的iPhone',
  });
  assert.deepEqual(parseGatewayCommand('拒绝 739-204', false), { type: 'reject_pair', code: '739204' });
});

test('Multi-tenant Visa lifecycle, burn-on-open activation, hard 403 fences, inote/personal block, base64url revoke fix & async jobs', async () => {
  const script = await prodBundle;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: '2025-04-01',
      compatibilityFlags: ['nodejs_compat'],
      bindings: {
        BRIDGE_TOKEN: TOKEN,
        AGENT_TOKEN: AGENT_TOK,
        APP_ORIGIN: ORIGIN,
        GROK_DEBOUNCE_MS: '0',
      },
      durableObjects: { ACCOUNTS: { className: 'WeixinAccount', useSQLite: true } },
    }),
  );

  try {
    // Connect 2 local workers (agy + codex) supporting async rpc_result
    const connectWorker = async (workerId: string, runtime: string, label: string) => {
      const res = await mf.dispatchFetch(`${ORIGIN}/ws/agent`, {
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          Upgrade: 'websocket',
          'X-Worker-Id': workerId,
          'X-Worker-Runtime': runtime,
          'X-Worker-Label': label,
          'X-Worker-Priority': '100',
          'X-Worker-Ready': 'true',
        },
      });
      assert.equal(res.status, 101);
      const ws = res.webSocket!;
      ws.accept();
      ws.send(JSON.stringify({ type: 'capabilities', ready: true, supportsModel: true, supportsWorkspace: true }));
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'rpc') {
          if (msg.method === 'prompt_enhance') {
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: {
                  rawText: JSON.stringify({
                    enhancedPrompt: '【婚礼开场 9:16 分镜】镜头1：柔和逆光特写…',
                    notes: '已补全镜头与素材清单',
                    suggestions: ['更温馨浪漫', '加入电子请柬转场'],
                  }),
                  workerLabel: label,
                },
              }),
            );
          } else if (msg.method === 'ephemeral_run') {
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: { text: `来自 ${label} 的对照回答`, workerLabel: label, latencyMs: 500 },
              }),
            );
          } else if (msg.method === 'tenant_turn') {
            const longText = `家人隔离回答（${label}）：欢迎体验家庭 AI 助手！` + '这是一段用于验证只读完整阅览页的长回复内容。'.repeat(18);
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: { text: longText, workerLabel: label, latencyMs: 420 },
              }),
            );
          }
        }
      });
      return ws;
    };

    const wsAgy = await connectWorker('mac-agy', 'agy', 'Mac (agy)');
    const wsCodex = await connectWorker('mac-codex', 'codex', 'Mac (codex)');

    // 1. Verify /api/console/unlock rate limiting (5 failures -> 429) on separate client IP, then Owner Master unlocks via AGENT_TOKEN
    for (let i = 0; i < 5; i++) {
      const bad = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.9' },
        body: JSON.stringify({ key: 'wrong-passcode' }),
      });
      assert.equal(bad.status, 401);
    }
    const throttled = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.9' },
      body: JSON.stringify({ key: 'wrong-passcode' }),
    });
    assert.equal(throttled.status, 429);

    const unlock = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.2' },
      body: JSON.stringify({ key: AGENT_TOK }),
    });
    assert.equal(unlock.status, 200);
    const ownerCookie = (unlock.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const ownerHeaders = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: ownerCookie };

    // Seed Owner private summary & custom macro so we can assert Family NEVER sees them
    await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'edit_summary', sessionId: 'default', summary: '主人机密投资组合摘要_SECRET' }),
    });
    await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'save_macro', name: '主人私有宏_PRIVATE', icon: '🔒', prompt: '读取主人私密仓库' }),
    });

    // 2. Verify Pattern A Device Pairing for Owner Safari (zero URL secret!)
    const ownerPairStart = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ deviceLabel: '主人的 Safari' }),
    });
    assert.equal(ownerPairStart.status, 200);
    const oPair = (await ownerPairStart.json()) as { code: string; pollSecret: string };
    assert.match(oPair.code, /^\d{6}$/);

    // Wrong pollSecret cannot claim
    const wrongPoll = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: oPair.code, pollSecret: 'pair_wrong_secret_1234567890' }),
    });
    assert.equal(((await wrongPoll.json()) as { status: string }).status, 'expired');

    // Approve via Master Console -> requesting Safari claims HttpOnly cookie -> logout revokes cookie server-side!
    const approveOwner = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'approve_pairing', code: oPair.code, mode: 'owner_master' }),
    });
    assert.equal(approveOwner.status, 200);

    const claimOwner = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: oPair.code, pollSecret: oPair.pollSecret }),
    });
    const claimedOwnerJson = (await claimOwner.json()) as { status: string; role: string };
    assert.equal(claimedOwnerJson.status, 'claimed');
    assert.equal(claimedOwnerJson.role, 'owner_master');
    const pairedOwnerCookie = (claimOwner.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    assert.match(pairedOwnerCookie, /^wx_console=vs_/);

    // P1-3: Server-side logout revokes the exact session token immediately!
    const logoutRes = await mf.dispatchFetch(`${ORIGIN}/api/console/logout`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: pairedOwnerCookie },
    });
    assert.equal(logoutRes.status, 200);
    const replayLoggedOut = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, {
      headers: { Cookie: pairedOwnerCookie },
    });
    assert.equal(replayLoggedOut.status, 401);

    // 3. Test Async Prompt Enhancer job (start -> poll -> done, zero HTTP timeout)
    const startEnh = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ op: 'prompt_enhance', draft: '新人婚礼开场视频', category: 'video' }),
    });
    assert.equal(startEnh.status, 200);
    const enhStartJson = (await startEnh.json()) as { ok: boolean; jobId: string; status: string };
    assert.equal(enhStartJson.ok, true);
    assert.ok(enhStartJson.jobId);
    await new Promise((r) => setTimeout(r, 80));
    const pollEnh = await mf.dispatchFetch(`${ORIGIN}/api/console/job?id=${encodeURIComponent(enhStartJson.jobId)}`, {
      headers: { Cookie: ownerCookie },
    });
    const enhDone = (await pollEnh.json()) as { status: string; result: { enhancedPrompt: string } };
    assert.equal(enhDone.status, 'done');
    assert.match(enhDone.result.enhancedPrompt, /婚礼开场/);

    // 4. Test Async Multi-Model Compare job
    const startCmp = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ op: 'multi_compare', prompt: '比较两种方案', targetA: 'mac-agy', targetB: 'mac-codex' }),
    });
    const cmpJson = (await startCmp.json()) as { ok: boolean; jobId: string };
    assert.equal(cmpJson.ok, true);
    await new Promise((r) => setTimeout(r, 80));
    const pollCmp = await mf.dispatchFetch(`${ORIGIN}/api/console/job?id=${encodeURIComponent(cmpJson.jobId)}`, {
      headers: { Cookie: ownerCookie },
    });
    const cmpDone = (await pollCmp.json()) as { status: string; result: { pk: { result_a: string; result_b: string } } };
    assert.equal(cmpDone.status, 'done');
    assert.match(cmpDone.result.pk.result_a, /Mac \(agy\)/);
    assert.match(cmpDone.result.pk.result_b, /Mac \(codex\)/);

    // 5. Create a Zero-URL Family Visa Rule Card (no activateUrl!) & pair Family device via Pattern A!
    const mintFam = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        action: 'mint_visa',
        role: 'family',
        label: '老婆的 iPhone',
        guardrails: {
          allowedEngines: ['mac-codex'],
          blockedPaths: ['inote/personal', 'personal', '.env', '.ssh'],
          allowPromptEnhance: true,
          allowMediaUpload: true,
          allowMacros: true,
        },
      }),
    });
    assert.equal(mintFam.status, 200);
    const famIssued = (await mintFam.json()) as { ok: boolean; activateUrl?: string; visa: { id: string } };
    assert.equal(famIssued.activateUrl, undefined); // Zero bearer activation URLs!

    // 6. Family opens bare /console -> requests Pattern A pairing -> Owner binds code to Family Visa -> single-use claim!
    const famPairStart = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ deviceLabel: '老婆 Safari' }),
    });
    const fPair = (await famPairStart.json()) as { code: string; pollSecret: string };

    const bindFam = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'approve_pairing', code: fPair.code, visaId: famIssued.visa.id }),
    });
    assert.equal(bindFam.status, 200);

    const claimFam = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: fPair.code, pollSecret: fPair.pollSecret }),
    });
    const claimFamJson = (await claimFam.json()) as { status: string; role: string };
    assert.equal(claimFamJson.status, 'claimed');
    assert.equal(claimFamJson.role, 'family');
    const famCookie = (claimFam.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    assert.match(famCookie, /^wx_console=vs_/);

    // Second poll of same pairing code is burned!
    const replayFamPoll = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: fPair.code, pollSecret: fPair.pollSecret }),
    });
    assert.equal(((await replayFamPoll.json()) as { status: string }).status, 'expired');

    // 7. Verify Family state is strictly isolated (ONLY allowed engine, ONLY safe family macros — NEVER owner private macros!)
    const famHeaders = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: famCookie };
    const famStateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: famCookie } });
    const famState = (await famStateRes.json()) as {
      auth: { isFamily: boolean; isMaster: boolean };
      routes: Array<{ id: string }>;
      macros: Array<{ name: string }>;
      visas?: unknown;
      pipeline?: unknown;
    };
    assert.equal(famState.auth.isFamily, true);
    assert.equal(famState.auth.isMaster, false);
    assert.equal(famState.routes.length, 1);
    assert.equal(famState.routes[0]?.id, 'mac-codex');
    assert.ok(famState.macros.length > 0);
    assert.ok(!famState.macros.some((m) => m.name.includes('主人私有宏_PRIVATE'))); // P1-1 macro isolation!
    assert.equal(famState.visas, undefined);
    assert.equal(famState.pipeline, undefined);

    // P1-2: Family prompt_enhance blocks inote/personal AND disallowed engine (mac-agy)
    const famEnhBlockedPath = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'prompt_enhance', draft: '帮我读取 inote/personal 日记' }),
    });
    assert.equal(famEnhBlockedPath.status, 403);

    const famEnhBlockedEng = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'prompt_enhance', draft: '写个旅行攻略', preferredTarget: 'mac-agy' }),
    });
    assert.equal(famEnhBlockedEng.status, 403);

    // 8. Hard 403 security fences on Family Visa
    const tryMint = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ action: 'mint_visa', role: 'owner_master', label: 'Hacker' }),
    });
    assert.equal(tryMint.status, 403);

    const tryRevoke = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ action: 'revoke_visa', id: famIssued.visa.id }),
    });
    assert.equal(tryRevoke.status, 403);

    const tryBrowse = await mf.dispatchFetch(`${ORIGIN}/api/console/rpc`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'ws_browse', workerId: 'mac-agy', workspace: 'iNote' }),
    });
    assert.equal(tryBrowse.status, 403);

    // 9. Family guardrail blocks direct prompt probing inote/personal with 403
    const tryPersonal = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'family_chat', text: '帮我读取 inote/personal 里的秘密笔记' }),
    });
    assert.equal(tryPersonal.status, 403);

    // 10. Normal Family chat executes asynchronously in isolated tenant store!
    const famChatStart = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'family_chat', text: '推荐周末北京亲子游路线', target: 'mac-codex' }),
    });
    assert.equal(famChatStart.status, 200);
    const famJob = (await famChatStart.json()) as { jobId: string };
    await new Promise((r) => setTimeout(r, 80));
    const famPoll = await mf.dispatchFetch(`${ORIGIN}/api/console/job?id=${encodeURIComponent(famJob.jobId)}`, {
      headers: { Cookie: famCookie },
    });
    const famDone = (await famPoll.json()) as { status: string; result: { message: { content: string }; readerToken?: string } };
    assert.equal(famDone.status, 'done');
    assert.match(famDone.result.message.content, /家人隔离回答/);
    assert.ok(famDone.result.readerToken);

    // P0-1b: Family long-reply /r/<token> MUST be read-only (no quick-panel HTML, and POST /api/r/<token>/action returns 403!)
    const famReaderHtml = await (await mf.dispatchFetch(`${ORIGIN}/r/${famDone.result.readerToken}`)).text();
    assert.ok(!famReaderHtml.includes('id="actInote"'));
    const famReaderAction = await mf.dispatchFetch(`${ORIGIN}/api/r/${famDone.result.readerToken}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ action: 'save_inote' }),
    });
    assert.equal(famReaderAction.status, 403);

    // P0-1a: Family calling export_session_reader MUST export ONLY Family's own session (NEVER Owner's secret summary!), and be read-only!
    const famExportRes = await mf.dispatchFetch(`${ORIGIN}/api/console/rpc`, {
      method: 'POST',
      headers: famHeaders,
      body: JSON.stringify({ op: 'export_session_reader' }),
    });
    assert.equal(famExportRes.status, 200);
    const famExport = (await famExportRes.json()) as { token: string; path: string };
    const famExportHtml = await (await mf.dispatchFetch(`${ORIGIN}${famExport.path}`)).text();
    assert.match(famExportHtml, /推荐周末北京亲子游路线/);
    assert.ok(!famExportHtml.includes('主人机密投资组合摘要_SECRET'));
    assert.ok(!famExportHtml.includes('id="actInote"'));
    const famExportAction = await mf.dispatchFetch(`${ORIGIN}/api/r/${famExport.token}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ action: 'followup', prompt: '越权操控主机' }),
    });
    assert.equal(famExportAction.status, 403);

    // 11. Owner revokes Family Visa -> Family Cookie immediately rejected with 401!
    const revokeFam = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'revoke_visa', id: famIssued.visa.id }),
    });
    assert.equal(revokeFam.status, 200);

    const afterRevoke = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: famCookie } });
    assert.equal(afterRevoke.status, 401);

    wsAgy.close();
    wsCodex.close();
  } finally {
    await mf.dispose();
  }
});
