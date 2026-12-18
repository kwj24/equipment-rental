// 처리 도중 저장 오류: 테스트 DB에 트리거를 심어 특정 이력 INSERT를 실패시키고, 전체가 롤백되는지 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, day } from './helpers.js';
import { openDb } from '../src/db.js';

const failOn = (db, action) => db.exec(`CREATE TRIGGER inject_fail BEFORE INSERT ON rental_history
  WHEN NEW.action = '${action}' BEGIN SELECT RAISE(ABORT, 'TEST_INJECTED_FAILURE'); END;`);
const removeFail = (db) => db.exec('DROP TRIGGER inject_fail');

test('C01 승인 중 자동 거절 이력 저장 실패 → 500, 승인·자동 거절·이력 모두 롤백, 이후 재시도 성공', async () => {
  const t = await setup();
  try {
    const a = await t.call('POST', '/api/rentals', { token: t.tokens.alice, body: { equipmentId: 4, startDate: day(1), endDate: day(3), purpose: '실습A' } });
    const c = await t.call('POST', '/api/rentals', { token: t.tokens.charlie, body: { equipmentId: 4, startDate: day(2), endDate: day(4), purpose: '실습C' } });
    failOn(t.db, 'AUTO_REJECT');
    const before = t.snapshot();
    const ap = await t.call('POST', `/api/rentals/${a.body.id}/approve`, { token: t.tokens.manager });
    assert.equal(ap.status, 500);
    assert.equal(ap.body.code, 'INTERNAL_ERROR');
    assert.deepEqual(t.snapshot(), before);
    for (const id of [a.body.id, c.body.id]) assert.equal(t.db.prepare('SELECT status FROM rentals WHERE id=?').get(id).status, 'REQUESTED');
    removeFail(t.db);
    const retry = await t.call('POST', `/api/rentals/${a.body.id}/approve`, { token: t.tokens.manager });
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body.autoRejected, [c.body.id]);
  } finally { await t.close(); }
});

test('C02 신청 이력 저장 실패 → 500, 신청 레코드도 남지 않음', async () => {
  const t = await setup();
  try {
    failOn(t.db, 'REQUEST');
    const before = t.snapshot();
    const r = await t.call('POST', '/api/rentals', { token: t.tokens.alice, body: { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '실습A' } });
    assert.equal(r.status, 500);
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});

test('C03 비활성화 중 자동 거절 이력 저장 실패 → 장비는 ACTIVE, 대기 신청도 그대로', async () => {
  const t = await setup();
  try {
    failOn(t.db, 'AUTO_REJECT');
    const before = t.snapshot();
    const d = await t.call('POST', '/api/equipment/2/deactivate', { token: t.tokens.manager });
    assert.equal(d.status, 500);
    assert.deepEqual(t.snapshot(), before);
  } finally { await t.close(); }
});

test('C04 반납·취소 이력 저장 실패도 상태 변경까지 롤백', async () => {
  const t = await setup();
  try {
    failOn(t.db, 'RETURN');
    const rented = t.db.prepare("SELECT id FROM rentals WHERE status='RENTED'").get().id;
    assert.equal((await t.call('POST', `/api/rentals/${rented}/return`, { token: t.tokens.manager })).status, 500);
    assert.equal(t.db.prepare('SELECT status, returned_at FROM rentals WHERE id=?').get(rented).status, 'RENTED');
    removeFail(t.db);
    failOn(t.db, 'CANCEL');
    const pending = t.db.prepare("SELECT id FROM rentals WHERE status='REQUESTED'").get().id;
    assert.equal((await t.call('POST', `/api/rentals/${pending}/cancel`, { token: t.tokens.charlie })).status, 500);
    assert.equal(t.db.prepare('SELECT status FROM rentals WHERE id=?').get(pending).status, 'REQUESTED');
  } finally { await t.close(); }
});

test('C05 DB를 닫았다 다시 열어도 신청·상태·이력 유지 (새로고침·서버 재시작)', async () => {
  const t = await setup();
  try {
    const r = await t.call('POST', '/api/rentals', { token: t.tokens.alice, body: { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '실습A' } });
    await t.call('POST', `/api/rentals/${r.body.id}/approve`, { token: t.tokens.manager });
    const db2 = openDb(t.dbPath);
    assert.equal(db2.prepare('SELECT status FROM rentals WHERE id=?').get(r.body.id).status, 'RENTED');
    assert.equal(db2.prepare('SELECT COUNT(*) AS n FROM rental_history WHERE rental_id=?').get(r.body.id).n, 2);
    db2.close();
  } finally { await t.close(); }
});
