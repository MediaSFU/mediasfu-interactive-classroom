import assert from 'node:assert/strict';
import test from 'node:test';
import { createClassroomServer } from '../src/app.mjs';

async function withServer(run, { fetchImpl: customFetch, env: customEnv } = {}) {
  const upstreamCalls = [];
  const defaultFetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    upstreamCalls.push({ payload, headers: options.headers });
    const data = payload.action === 'create'
      ? { success: true, meetingID: 'class123', secret: 'host-secret', link: 'https://media.example.test' }
      : payload.action === 'join'
        ? { success: true, meetingID: 'class123', secret: 'learner-secret', link: 'https://media.example.test' }
        : { success: true };
    return new Response(JSON.stringify(data), { status: 200 });
  };
  const fetchImpl = customFetch || defaultFetch;
  const server = createClassroomServer({ env: { MEDIASFU_API_USERNAME: 'account', MEDIASFU_API_KEY: 'private-key', ...customEnv }, fetchImpl });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await run({ base, upstreamCalls }); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

async function post(base, path, body, key) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:4179', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  });
  return { status: response.status, value: await response.json() };
}

async function postFromOrigin(base, path, origin) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ mode: 'guest', pack: 'interactive-classroom' }),
  });
  return { status: response.status, value: await response.json() };
}

test('create, invite, redeem, join, and end use bounded authority', async () => {
  await withServer(async ({ base, upstreamCalls }) => {
    const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    assert.equal(context.value.data.action, 'create');

    const created = await post(base, '/v1/solution-capsules/rooms', { grant: context.value.data.grant, pack: 'interactive-classroom', payload: { action: 'create', userName: 'Teacher' } }, 'classroom-create-0001');
    assert.equal(created.status, 201);
    assert.equal(created.value.data.roomName, 'class123');

    const invitation = await post(base, '/v1/solution-capsules/invitations', { grant: created.value.data.endGrant, pack: 'interactive-classroom', assignedName: 'Learner' }, 'classroom-invite-0001');
    const redeemed = await post(base, '/v1/solution-capsules/invitations/redeem', { reference: invitation.value.data.invite, pack: 'interactive-classroom' });
    assert.equal(redeemed.value.data.assignedName, 'Learner');

    const joined = await post(base, '/v1/solution-capsules/rooms/join', { grant: redeemed.value.data.grant, pack: 'interactive-classroom', payload: { action: 'join', userName: 'Learner' } }, 'classroom-join-0001');
    assert.equal(joined.value.data.secret, 'learner-secret');

    const ended = await post(base, '/v1/solution-capsules/rooms/end', { grant: created.value.data.endGrant, pack: 'interactive-classroom' });
    assert.equal(ended.value.data.residue, 'clear');
    assert.equal(upstreamCalls[0].headers['idempotency-key'], 'classroom-create-0001');
    assert.equal(upstreamCalls[1].headers['idempotency-key'], 'classroom-join-0001');
    assert.deepEqual(upstreamCalls.map(({ payload }) => payload.action), ['create', 'join', 'delete']);
  });
});

test('a full learner name joins with a short room name and goes along as displayName', async () => {
  await withServer(async ({ base, upstreamCalls }) => {
    const pack = 'interactive-classroom';
    const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack });
    const created = await post(base, '/v1/solution-capsules/rooms', { grant: context.value.data.grant, pack, payload: { userName: 'Teacher' } }, 'names-create-0001');
    const invitation = await post(base, '/v1/solution-capsules/invitations', { grant: created.value.data.endGrant, pack, assignedName: 'Maria Gonzalez' }, 'names-invite-0001');
    const redeemed = await post(base, '/v1/solution-capsules/invitations/redeem', { reference: invitation.value.data.invite, pack });
    assert.equal(redeemed.value.data.assignedName, 'MariaGonza');
    await post(base, '/v1/solution-capsules/rooms/join', { grant: redeemed.value.data.grant, pack, payload: { userName: 'MariaGonza' } }, 'names-join-0001');
    assert.equal(upstreamCalls[1].payload.userName, 'MariaGonza');
    assert.equal(upstreamCalls[1].payload.displayName, 'Maria Gonzalez');
    const refused = await post(base, '/v1/solution-capsules/invitations', { grant: created.value.data.endGrant, pack, assignedName: '1st learner' }, 'names-invite-0002');
    assert.equal(refused.status, 400);
  });
});

test('creation requires an Idempotency-Key and a valid grant', async () => {
  await withServer(async ({ base }) => {
    const response = await post(base, '/v1/solution-capsules/rooms', { grant: 'invalid', pack: 'interactive-classroom', payload: {} });
    assert.equal(response.status, 400);
  });
});

test('room authority rejects a cross-site browser origin before issuing a grant', async () => {
  await withServer(async ({ base, upstreamCalls }) => {
    const response = await postFromOrigin(base, '/v1/studio/solution-capsules/room-context', 'https://unrelated.example');
    assert.equal(response.status, 403);
    assert.equal(response.value.success, false);
    assert.equal(upstreamCalls.length, 0);
  });
});

test('idempotency replay still validates a fresh authority and rejects a different body', async () => {
  await withServer(async ({ base }) => {
    const firstContext = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const first = await post(base, '/v1/solution-capsules/rooms', { grant: firstContext.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } }, 'same-create-key');
    assert.equal(first.status, 201);
    const secondContext = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const mismatch = await post(base, '/v1/solution-capsules/rooms', { grant: secondContext.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Another' } }, 'same-create-key');
    assert.equal(mismatch.status, 409);
    const invalid = await post(base, '/v1/solution-capsules/rooms', { grant: 'not-a-grant', pack: 'interactive-classroom', payload: { userName: 'Teacher' } }, 'same-create-key');
    assert.equal(invalid.status, 403);
  });
});

test('concurrent create requests with one key call MediaSFU once', async () => {
  let createCalls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fetchImpl = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (payload.action === 'create') {
      createCalls += 1;
      await gate;
      return new Response(JSON.stringify({ success: true, meetingID: 'concurrent-room', secret: 'secret', link: 'https://media.example.test' }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  await withServer(async ({ base }) => {
    const contextA = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const contextB = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const bodyA = { grant: contextA.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } };
    const bodyB = { grant: contextB.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } };
    const a = post(base, '/v1/solution-capsules/rooms', bodyA, 'concurrent-key');
    const b = post(base, '/v1/solution-capsules/rooms', bodyB, 'concurrent-key');
    for (let attempt = 0; attempt < 50 && createCalls === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(createCalls, 1);
    release();
    const [resultA, resultB] = await Promise.all([a, b]);
    assert.equal(createCalls, 1);
    assert.equal(resultA.status, 201);
    assert.equal(resultB.status, 201);
    assert.equal(resultA.value.data.roomName, resultB.value.data.roomName);
  }, { fetchImpl });
});

test('failed upstream create leaves its grant reusable and does not expose upstream text', async () => {
  let calls = 0;
  const fetchImpl = async (_url, options) => {
    calls += 1;
    if (calls === 1) return new Response(JSON.stringify({ success: false, error: 'secret internal database detail' }), { status: 500 });
    return new Response(JSON.stringify({ success: true, meetingID: 'retry-room', secret: 'secret', link: 'https://media.example.test' }), { status: 200 });
  };
  await withServer(async ({ base }) => {
    const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const body = { grant: context.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } };
    const failed = await post(base, '/v1/solution-capsules/rooms', body, 'retryable-key');
    assert.equal(failed.status, 502);
    assert.equal(failed.value.error, 'MediaSFU room request was rejected.');
    assert.doesNotMatch(JSON.stringify(failed.value), /secret internal/);
    const retried = await post(base, '/v1/solution-capsules/rooms', body, 'retryable-key');
    assert.equal(retried.status, 201);
  }, { fetchImpl });
});

test('ended rooms reject invitations and redeemed joins', async () => {
  await withServer(async ({ base }) => {
    const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const created = await post(base, '/v1/solution-capsules/rooms', { grant: context.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } }, 'end-create');
    const invite = await post(base, '/v1/solution-capsules/invitations', { grant: created.value.data.endGrant, pack: 'interactive-classroom', assignedName: 'Learner' }, 'end-invite');
    const redeemed = await post(base, '/v1/solution-capsules/invitations/redeem', { reference: invite.value.data.invite, pack: 'interactive-classroom' });
    const ended = await post(base, '/v1/solution-capsules/rooms/end', { grant: created.value.data.endGrant, pack: 'interactive-classroom' });
    assert.equal(ended.status, 200);
    const newInvite = await post(base, '/v1/solution-capsules/invitations', { grant: created.value.data.endGrant, pack: 'interactive-classroom' }, 'end-invite-after');
    assert.equal(newInvite.status, 403);
    const join = await post(base, '/v1/solution-capsules/rooms/join', { grant: redeemed.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Learner' } }, 'end-join');
    assert.equal(join.status, 403);
  });
});

test('delete treats a confirmed upstream room-not-found and empty 2xx as already ended', async () => {
  let deleteMode = 'not-found';
  const fetchImpl = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (payload.action === 'create') return new Response(JSON.stringify({ success: true, meetingID: 'delete-room', secret: 'secret', link: 'https://media.example.test' }), { status: 200 });
    if (payload.action === 'delete') {
      if (deleteMode === 'not-found') return new Response(JSON.stringify({ success: false, error: 'Meeting not found' }), { status: 404 });
      return new Response('', { status: 204 });
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  await withServer(async ({ base }) => {
    const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const created = await post(base, '/v1/solution-capsules/rooms', { grant: context.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } }, 'delete-create');
    const end = await post(base, '/v1/solution-capsules/rooms/end', { grant: created.value.data.endGrant, pack: 'interactive-classroom' });
    assert.equal(end.status, 200);
    assert.equal(end.value.data.alreadyApplied, false);
    const again = await post(base, '/v1/solution-capsules/rooms/end', { grant: created.value.data.endGrant, pack: 'interactive-classroom' });
    assert.equal(again.status, 200);
    assert.equal(again.value.data.alreadyApplied, true);
    deleteMode = 'empty';
    const contextTwo = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
    const createdTwo = await post(base, '/v1/solution-capsules/rooms', { grant: contextTwo.value.data.grant, pack: 'interactive-classroom', payload: { userName: 'Teacher' } }, 'delete-create-two');
    const endTwo = await post(base, '/v1/solution-capsules/rooms/end', { grant: createdTwo.value.data.endGrant, pack: 'interactive-classroom' });
    assert.equal(endTwo.status, 200);
  });
});

test('SIGN_LANGUAGE adds a signing avatar without taking a learner\'s place, and says why it cannot', async () => {
  const start = async (env, answer) => {
    let body; let result;
    await withServer(async ({ base }) => {
      const context = await post(base, '/v1/studio/solution-capsules/room-context', { mode: 'guest', pack: 'interactive-classroom' });
      result = await post(base, '/v1/solution-capsules/rooms', { grant: context.value.data.grant, pack: 'interactive-classroom', payload: { action: 'create', userName: 'Teacher' } }, 'classroom-signed-0001');
    }, { env, fetchImpl: async (_url, init) => { body = JSON.parse(init.body); return answer(); } });
    return { body, result };
  };
  const ok = () => Response.json({ success: true, meetingID: 'class123', secret: 'host-secret', link: 'https://media.example.test' });
  const plain = await start({}, ok);
  assert.equal('signAssist' in plain.body, false);
  const signed = await start({ SIGN_LANGUAGE: 'asl' }, ok);
  assert.equal(signed.body.capacity, plain.body.capacity + 1);
  assert.deepEqual(signed.body.signAssist, { signLanguage: 'ase', signers: [], avatar: true });
  const refused = await start({ SIGN_LANGUAGE: 'asl' }, () => Response.json({ success: false, code: 'SIGN_ASSIST_NOT_ENABLED' }, { status: 403 }));
  assert.match(JSON.stringify(refused.result.value), /not turned on for your MediaSFU account/);
});
