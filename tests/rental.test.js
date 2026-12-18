import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, day } from './helpers.js';

const req = (t, who, body) => t.call('POST', '/api/rentals', { token: t.tokens[who], body });

test('R01 정상 신청: 201 REQUESTED, Location, 이력 기록, 다시 조회해도 보임', async () => {
  const t = await setup();
  try {
    const r = await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(3), purpose: '센서 실습' });
    assert.equal(r.status, 201);
    assert.equal(r.body.status, 'REQUESTED');
    assert.equal(r.headers.get('location'), `/api/rentals/${r.body.id}`);
    const mine = await t.call('GET', '/api/rentals/mine', { token: t.tokens.alice });
    assert.ok(mine.body.some((x) => x.id === r.body.id && x.status === 'REQUESTED'));
    const h = await t.call('GET', `/api/rentals/${r.body.id}/history`, { token: t.tokens.alice });
    assert.deepEqual(h.body.map((x) => x.action), ['REQUEST']);
  } finally { await t.close(); }
});

test('R02 신청 입력 오류: 담당자 403, 날짜 형식·순서 400, 과거 시작·14일 초과 409, 위조 필드 400', async () => {
  const t = await setup();
  try {
    const before = t.snapshot();
    assert.equal((await req(t, 'manager', { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '테스트' })).status, 403);
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: '2026/12/30', endDate: day(2), purpose: '테스트' })).status, 400);
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: day(3), endDate: day(1), purpose: '테스트' })).status, 400);
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(2) })).status, 400);
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: day(-1), endDate: day(2), purpose: '테스트' })).body.code, 'INVALID_PERIOD');
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(15), purpose: '테스트' })).body.code, 'INVALID_PERIOD');
    assert.equal((await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '테스트', status: 'RENTED' })).status, 400);
    assert.equal((await req(t, 'alice', { equipmentId: 999, startDate: day(1), endDate: day(2), purpose: '테스트' })).status, 404);
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});

test('R03 중복 요청: 같은 신청을 연속 두 번 보내면 한 건만 저장(201 + 409)', async () => {
  const t = await setup();
  try {
    const body = { equipmentId: 6, startDate: day(1), endDate: day(2), purpose: '발표 연습' };
    const [a, b] = await Promise.all([req(t, 'alice', body), req(t, 'alice', body)]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    assert.equal([a, b].find((x) => x.status === 409).body.code, 'DUPLICATE_REQUEST');
    assert.equal(t.count("SELECT COUNT(*) AS n FROM rentals WHERE equipment_id=6 AND user_id=(SELECT id FROM users WHERE username='alice')"), 1);
  } finally { await t.close(); }
});

test('R04 연체 중인 학생(bob)은 새 신청 불가 409 OVERDUE, 반납 후에는 가능', async () => {
  const t = await setup();
  try {
    const body = { equipmentId: 6, startDate: day(1), endDate: day(2), purpose: '발표 연습' };
    const r = await req(t, 'bob', body);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'OVERDUE');
    const overdue = t.db.prepare("SELECT id FROM rentals WHERE status='RENTED' AND end_date < ?").get(day(0));
    const ret = await t.call('POST', `/api/rentals/${overdue.id}/return`, { token: t.tokens.manager });
    assert.equal(ret.body.status, 'RETURNED');
    const h = await t.call('GET', `/api/rentals/${overdue.id}/history`, { token: t.tokens.bob });
    assert.equal(h.body.at(-1).note, '연체 반납');
    assert.equal((await req(t, 'bob', body)).status, 201);
  } finally { await t.close(); }
});

test('R05 이미 대여가 확정된 기간과 겹치는 신청은 409 PERIOD_UNAVAILABLE', async () => {
  const t = await setup();
  try {
    // 장비 3은 alice가 day(2)~day(5) 대여 확정(시드)
    const r = await req(t, 'charlie', { equipmentId: 3, startDate: day(4), endDate: day(6), purpose: '실습' });
    assert.equal(r.body.code, 'PERIOD_UNAVAILABLE');
    assert.equal((await req(t, 'charlie', { equipmentId: 3, startDate: day(6), endDate: day(7), purpose: '실습' })).status, 201);
  } finally { await t.close(); }
});

test('R06 수정: 본인 대기 신청만 가능, 타인 403, 취소 후 409', async () => {
  const t = await setup();
  try {
    const r = await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '센서 실습' });
    const u = await t.call('PATCH', `/api/rentals/${r.body.id}`, { token: t.tokens.alice, body: { endDate: day(4), purpose: '센서 실습 연장' } });
    assert.equal(u.status, 200);
    assert.equal(u.body.endDate, day(4));
    assert.equal((await t.call('PATCH', `/api/rentals/${r.body.id}`, { token: t.tokens.charlie, body: { purpose: '가로채기' } })).status, 403);
    await t.call('POST', `/api/rentals/${r.body.id}/cancel`, { token: t.tokens.alice });
    assert.equal((await t.call('PATCH', `/api/rentals/${r.body.id}`, { token: t.tokens.alice, body: { purpose: '다시' } })).status, 409);
  } finally { await t.close(); }
});

test('R07 취소: 본인 대기 신청 → CANCELLED, 타인·담당자 403, 두 번째 취소 409', async () => {
  const t = await setup();
  try {
    const r = await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '센서 실습' });
    const before = t.snapshot();
    assert.equal((await t.call('POST', `/api/rentals/${r.body.id}/cancel`, { token: t.tokens.charlie })).status, 403);
    assert.equal((await t.call('POST', `/api/rentals/${r.body.id}/cancel`, { token: t.tokens.manager })).status, 403);
    assert.deepEqual(t.snapshot(), before);
    assert.equal((await t.call('POST', `/api/rentals/${r.body.id}/cancel`, { token: t.tokens.alice })).body.status, 'CANCELLED');
    const again = await t.call('POST', `/api/rentals/${r.body.id}/cancel`, { token: t.tokens.alice });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'INVALID_STATE');
  } finally { await t.close(); }
});

test('R08 승인: RENTED, 겹치는 다른 대기 신청은 자동 거절(원인 이력 연결), 안 겹치는 신청은 유지', async () => {
  const t = await setup();
  try {
    const a = await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(3), purpose: '실습A' });
    const c = await req(t, 'charlie', { equipmentId: 4, startDate: day(3), endDate: day(5), purpose: '실습C' });
    const far = await req(t, 'charlie', { equipmentId: 4, startDate: day(8), endDate: day(9), purpose: 'far' });
    const ap = await t.call('POST', `/api/rentals/${a.body.id}/approve`, { token: t.tokens.manager });
    assert.equal(ap.status, 200);
    assert.equal(ap.body.rental.status, 'RENTED');
    assert.deepEqual(ap.body.autoRejected, [c.body.id]);
    const ha = await t.call('GET', `/api/rentals/${a.body.id}/history`, { token: t.tokens.manager });
    const hc = await t.call('GET', `/api/rentals/${c.body.id}/history`, { token: t.tokens.charlie });
    assert.equal(hc.body.at(-1).action, 'AUTO_REJECT');
    assert.equal(hc.body.at(-1).causeHistoryId, ha.body.at(-1).id);
    assert.equal((await t.call('GET', `/api/rentals/${far.body.id}`, { token: t.tokens.charlie })).body.status, 'REQUESTED');
  } finally { await t.close(); }
});

test('R09 승인 거절 사례: 학생 403, 취소된 신청 409, 같은 승인 연속 두 번은 한 번만 성공', async () => {
  const t = await setup();
  try {
    const r = await req(t, 'alice', { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '실습A' });
    assert.equal((await t.call('POST', `/api/rentals/${r.body.id}/approve`, { token: t.tokens.alice })).status, 403);
    const [x, y] = await Promise.all([
      t.call('POST', `/api/rentals/${r.body.id}/approve`, { token: t.tokens.manager }),
      t.call('POST', `/api/rentals/${r.body.id}/approve`, { token: t.tokens.manager })]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]);
    assert.equal(t.count("SELECT COUNT(*) AS n FROM rental_history WHERE rental_id=? AND action='APPROVE'", r.body.id), 1);
    const c = await req(t, 'alice', { equipmentId: 6, startDate: day(1), endDate: day(2), purpose: '실습B' });
    await t.call('POST', `/api/rentals/${c.body.id}/cancel`, { token: t.tokens.alice });
    const ap = await t.call('POST', `/api/rentals/${c.body.id}/approve`, { token: t.tokens.manager });
    assert.equal(ap.status, 409);
    assert.equal(t.db.prepare('SELECT status FROM rentals WHERE id=?').get(c.body.id).status, 'CANCELLED');
  } finally { await t.close(); }
});

test('R10 이미 확정된 기간과 겹치는 신청 승인은 409 PERIOD_CONFLICT, 데이터 불변', async () => {
  const t = await setup();
  try {
    // 확정 기간(장비 3, day2~5)과 겹치는 대기 신청을 DB에 직접 만들어 둔다(예: 예전 화면에서 만들어진 신청)
    const charlie = t.db.prepare("SELECT id FROM users WHERE username='charlie'").get().id;
    const rid = Number(t.db.prepare("INSERT INTO rentals(equipment_id,user_id,start_date,end_date,purpose) VALUES (3,?,?,?,'겹침')")
      .run(charlie, day(3), day(4)).lastInsertRowid);
    const before = t.snapshot();
    const ap = await t.call('POST', `/api/rentals/${rid}/approve`, { token: t.tokens.manager });
    assert.equal(ap.status, 409);
    assert.equal(ap.body.code, 'PERIOD_CONFLICT');
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});

test('R11 거절(사유 필수)과 반납: 상태·이력 기록, 반복 반납 409, 학생 반납 403', async () => {
  const t = await setup();
  try {
    const pending = t.db.prepare("SELECT id FROM rentals WHERE status='REQUESTED'").get().id;
    assert.equal((await t.call('POST', `/api/rentals/${pending}/reject`, { token: t.tokens.manager, body: {} })).status, 400);
    const rj = await t.call('POST', `/api/rentals/${pending}/reject`, { token: t.tokens.manager, body: { reason: '수리 예정' } });
    assert.equal(rj.body.status, 'REJECTED');
    const rented = t.db.prepare("SELECT id FROM rentals WHERE status='RENTED' AND end_date >= ?").get(day(0)).id;
    assert.equal((await t.call('POST', `/api/rentals/${rented}/return`, { token: t.tokens.alice })).status, 403);
    assert.equal((await t.call('POST', `/api/rentals/${rented}/return`, { token: t.tokens.manager })).body.status, 'RETURNED');
    assert.equal((await t.call('POST', `/api/rentals/${rented}/return`, { token: t.tokens.manager })).status, 409);
  } finally { await t.close(); }
});

test('R12 조회 권한: 다른 학생의 신청·이력 403, 전체 목록은 담당자만', async () => {
  const t = await setup();
  try {
    const pending = t.db.prepare("SELECT id FROM rentals WHERE status='REQUESTED'").get().id; // charlie
    assert.equal((await t.call('GET', `/api/rentals/${pending}`, { token: t.tokens.alice })).status, 403);
    assert.equal((await t.call('GET', `/api/rentals/${pending}/history`, { token: t.tokens.alice })).status, 403);
    assert.equal((await t.call('GET', '/api/rentals', { token: t.tokens.alice })).status, 403);
    assert.equal((await t.call('GET', '/api/rentals?status=REQUESTED', { token: t.tokens.manager })).body.total, 1);
    assert.equal((await t.call('GET', '/api/rentals/abc', { token: t.tokens.manager })).status, 400);
    assert.equal((await t.call('GET', '/api/rentals/9999', { token: t.tokens.manager })).status, 404);
  } finally { await t.close(); }
});
