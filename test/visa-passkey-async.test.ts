import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { buildFamilyGuardrailPrompt, isPathBlockedByGuardrails } from '../src/visa';
import { bytesToBase64Url, verifyPasskeyAssertion } from '../src/passkey';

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
            ws.send(
              JSON.stringify({
                type: 'rpc_result',
                rpcId: msg.rpcId,
                ok: true,
                data: { text: `家人隔离回答（${label}）：欢迎体验家庭 AI 助手！`, workerLabel: label, latencyMs: 420 },
              }),
            );
          }
        }
      });
      return ws;
    };

    const wsAgy = await connectWorker('mac-agy', 'agy', 'Mac (agy)');
    const wsCodex = await connectWorker('mac-codex', 'codex', 'Mac (codex)');

    // 1. Owner Master unlocks via AGENT_TOKEN
    const unlock = await mf.dispatchFetch(`${ORIGIN}/api/console/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ key: AGENT_TOK }),
    });
    assert.equal(unlock.status, 200);
    const ownerCookie = (unlock.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const ownerHeaders = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: ownerCookie };

    // 2. Verify legacy base64url bookmark revocation fix (never fails with 无效的书签 ID)
    const legacyMint = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'mint_bookmark', label: 'Legacy Test' }),
    });
    const legacyState = (await legacyMint.json()) as { state: { bookmarks: Array<{ id: string; label: string }> } };
    const legId = legacyState.state.bookmarks.find((b) => b.label === 'Legacy Test')?.id;
    assert.ok(legId);
    const legRevoke = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'revoke_bookmark', id: legId }),
    });
    assert.equal(legRevoke.status, 200);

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

    // 5. Mint a Family Visa with dynamic engines (empty allowedEngines = all) & inote/personal blocked
    const mintFam = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        action: 'mint_visa',
        role: 'family',
        label: '老婆的 iPhone',
        guardrails: {
          allowedEngines: [],
          blockedPaths: ['inote/personal', 'personal', '.env', '.ssh'],
          allowPromptEnhance: true,
          allowMediaUpload: true,
        },
      }),
    });
    assert.equal(mintFam.status, 200);
    const famIssued = (await mintFam.json()) as { ok: boolean; activateUrl: string; visa: { id: string } };
    assert.match(famIssued.activateUrl, /\/console\?activate=actv_/);

    // 6. Activate one-time link -> gets HttpOnly Family Cookie, and second use of same link FAILS (burned!)
    const firstOpen = await mf.dispatchFetch(famIssued.activateUrl);
    assert.equal(firstOpen.status, 200);
    const famCookie = (firstOpen.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    assert.match(famCookie, /^wx_console=vs_/);

    const replayOpen = await mf.dispatchFetch(famIssued.activateUrl);
    assert.equal(replayOpen.status, 200);
    const replayHtml = await replayOpen.text();
    assert.match(replayHtml, /已被使用并自动焚毁/);

    // 7. Verify Family state is strictly isolated & dynamic engines available
    const famHeaders = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: famCookie };
    const famStateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: famCookie } });
    const famState = (await famStateRes.json()) as {
      auth: { isFamily: boolean; isMaster: boolean };
      routes: Array<{ id: string }>;
      visas?: unknown;
      pipeline?: unknown;
    };
    assert.equal(famState.auth.isFamily, true);
    assert.equal(famState.auth.isMaster, false);
    assert.equal(famState.routes.length, 2); // Both mac-agy and mac-codex dynamically selectable!
    assert.equal(famState.visas, undefined); // Owner visas never leaked!
    assert.equal(famState.pipeline, undefined); // Owner pipeline never leaked!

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
    const famDone = (await famPoll.json()) as { status: string; result: { message: { content: string } } };
    assert.equal(famDone.status, 'done');
    assert.match(famDone.result.message.content, /家人隔离回答/);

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
