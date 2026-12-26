import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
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

test('WebAuthn ES256 P-256 Passkey verification, signCount anti-cloning & single-owner pairing command parsing', async () => {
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

  // WebAuthn signCount anti-cloning & registration clientDataJSON checks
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

  // Pattern A single-owner WeChat approval command parsing (family commands removed)
  assert.deepEqual(parseGatewayCommand('批准 482-915', false), { type: 'approve_pair', code: '482915' });
  assert.equal(parseGatewayCommand('批准家人 739204 老婆的iPhone', false), null);
  assert.deepEqual(parseGatewayCommand('拒绝 739-204', false), { type: 'reject_pair', code: '739204' });
});

test('Single-owner Pattern A pairing, unlock 429 rate-limit, logout revocation, device revocation & async prompt_enhance', async () => {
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
        if (msg.type === 'rpc' && msg.method === 'prompt_enhance') {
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
        }
      });
      return ws;
    };

    const wsCodex = await connectWorker('mac-codex', 'codex', 'Mac (codex)');

    // 1. /api/console/unlock rate limiting (5 failures -> 429), then Owner unlocks via AGENT_TOKEN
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

    // 2. Pattern A Device Pairing for Owner Safari (zero URL secret!)
    const ownerPairStart = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ deviceLabel: '我的 Safari' }),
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

    // Approve via Console -> requesting Safari claims single-use HttpOnly vs_ cookie
    const approveOwner = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'approve_pairing', code: oPair.code }),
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

    // Replay poll is burned
    const replayPoll = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: oPair.code, pollSecret: oPair.pollSecret }),
    });
    assert.equal(((await replayPoll.json()) as { status: string }).status, 'expired');

    // Server-side logout revokes the exact session token immediately
    const logoutRes = await mf.dispatchFetch(`${ORIGIN}/api/console/logout`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Cookie: pairedOwnerCookie },
    });
    assert.equal(logoutRes.status, 200);
    const replayLoggedOut = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, {
      headers: { Cookie: pairedOwnerCookie },
    });
    assert.equal(replayLoggedOut.status, 401);

    // 3. Pair a second device, verify it appears in state.visas, then revoke_visa rejects it with 401
    const pair2Start = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ deviceLabel: 'iPad Safari' }),
    });
    const p2 = (await pair2Start.json()) as { code: string; pollSecret: string };
    await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'approve_pairing', code: p2.code }),
    });
    const claim2 = await mf.dispatchFetch(`${ORIGIN}/api/console/pair/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ code: p2.code, pollSecret: p2.pollSecret }),
    });
    const ipadCookie = (claim2.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const stateRes = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: ipadCookie } });
    assert.equal(stateRes.status, 200);
    const stateJson = (await stateRes.json()) as { visas: Array<{ id: string; label: string }> };
    const ipadRec = stateJson.visas.find((v) => v.label === 'iPad Safari');
    assert.ok(ipadRec);

    const revRes = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'revoke_visa', id: ipadRec!.id }),
    });
    assert.equal(revRes.status, 200);
    const afterRev = await mf.dispatchFetch(`${ORIGIN}/api/console/state`, { headers: { Cookie: ipadCookie } });
    assert.equal(afterRev.status, 401);

    // 4. Async Prompt Enhancer job (start -> poll -> done, zero HTTP timeout)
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

    // 5. Removed multi-tenant endpoints (mint_visa, family_chat, revoke_family_visas) are cleanly rejected
    const mintRemoved = await mf.dispatchFetch(`${ORIGIN}/api/console/action`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ action: 'mint_visa', role: 'family', label: 'removed' }),
    });
    assert.equal(mintRemoved.status, 400);

    const familyChatRemoved = await mf.dispatchFetch(`${ORIGIN}/api/console/job`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ op: 'family_chat', text: 'hello' }),
    });
    assert.equal(familyChatRemoved.status, 400);

    wsCodex.close();
  } finally {
    await mf.dispose();
  }
});
