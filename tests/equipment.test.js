import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, day } from './helpers.js';

test('E01 장비 등록·수정은 담당자만, 학생은 403이고 데이터 불변', async () => {
  const t = await setup();
  try {
    const c = await t.call('POST', '/api/equipment', { token: t.tokens.manager, body: { name: '태블릿', category: '모바일' } });
    assert.equal(c.status, 201);
    assert.equal(c.headers.get('location'), `/api/equipment/${c.body.id}`);
    const u = await t.call('PATCH', `/api/equipment/${c.body.id}`, { token: t.tokens.manager, body: { description: '펜 포함' } });
    assert.equal(u.body.description, '펜 포함');
    const before = t.snapshot();
    assert.equal((await t.call('POST', '/api/equipment', { token: t.tokens.alice, body: { name: 'x', category: 'y' } })).status, 403);
    assert.equal((await t.call('PATCH', `/api/equipment/${c.body.id}`, { token: t.tokens.alice, body: { name: '해킹' } })).status, 403);
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});

test('E02 비활성화: 대기 신청은 자동 거절, 학생 목록에서 숨김, 다시 활성화 가능', async () => {
  const t = await setup();
  try {
    // 장비 2에는 charlie의 대기 신청이 있다(시드)
    const d = await t.call('POST', '/api/equipment/2/deactivate', { token: t.tokens.manager });
    assert.equal(d.status, 200);
    assert.equal(d.body.equipment.status, 'INACTIVE');
    assert.equal(d.body.autoRejected.length, 1);
    const charlie = await t.call('GET', '/api/rentals/mine', { token: t.tokens.charlie });
    assert.equal(charlie.body[0].status, 'REJECTED');
    const list = await t.call('GET', '/api/equipment', { token: t.tokens.alice });
    assert.ok(!list.body.some((e) => e.id === 2));
    const req = await t.call('POST', '/api/rentals', { token: t.tokens.alice, body: { equipmentId: 2, startDate: day(1), endDate: day(2), purpose: '테스트' } });
    assert.equal(req.body.code, 'EQUIPMENT_INACTIVE');
    assert.equal((await t.call('POST', '/api/equipment/2/activate', { token: t.tokens.manager })).body.status, 'ACTIVE');
  } finally { await t.close(); }
});

test('E03 대여가 확정된 장비는 비활성화 거절(409), 장비·신청 상태 불변', async () => {
  const t = await setup();
  try {
    const before = t.snapshot();
    const d = await t.call('POST', '/api/equipment/3/deactivate', { token: t.tokens.manager });
    assert.equal(d.status, 409);
    assert.equal(d.body.code, 'EQUIPMENT_IN_USE');
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});
