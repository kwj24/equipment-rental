import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

test('A01 회원가입: 201, 학생 역할, 비밀번호는 해시로만 저장되고 로그인 가능', async () => {
  const t = await setup();
  try {
    const r = await t.call('POST', '/api/auth/signup', { body: { username: 'dave_01', name: '최다빈', password: 'Secret-1234' } });
    assert.equal(r.status, 201);
    assert.equal(r.body.role, 'STUDENT');
    assert.equal(r.body.password_hash, undefined);
    const row = t.db.prepare('SELECT salt, password_hash FROM users WHERE username=?').get('dave_01');
    assert.notEqual(row.password_hash, 'Secret-1234');
    assert.equal(row.password_hash.length, 128);
    const token = await t.login('dave_01', 'Secret-1234');
    const me = await t.call('GET', '/api/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.username, 'dave_01');
  } finally { await t.close(); }
});

test('A02 회원가입 거절: 중복 아이디 409, 형식 오류 400, role 위조 필드 400', async () => {
  const t = await setup();
  try {
    const before = t.count('SELECT COUNT(*) AS n FROM users');
    assert.equal((await t.call('POST', '/api/auth/signup', { body: { username: 'alice', name: 'x', password: 'Secret-1234' } })).body.code, 'USERNAME_TAKEN');
    assert.equal((await t.call('POST', '/api/auth/signup', { body: { username: 'AB', name: 'x', password: 'Secret-1234' } })).status, 400);
    assert.equal((await t.call('POST', '/api/auth/signup', { body: { username: 'eve', name: 'x', password: 'short' } })).status, 400);
    const forged = await t.call('POST', '/api/auth/signup', { body: { username: 'eve', name: 'x', password: 'Secret-1234', role: 'MANAGER' } });
    assert.equal(forged.status, 400);
    assert.equal(t.count('SELECT COUNT(*) AS n FROM users'), before);
  } finally { await t.close(); }
});

test('A03 인증 실패: 틀린 비밀번호 401, 토큰 없음·변조 401', async () => {
  const t = await setup();
  try {
    const bad = await t.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'wrong-password' } });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.code, 'INVALID_CREDENTIALS');
    assert.equal((await t.call('GET', '/api/rentals/mine')).body.code, 'TOKEN_REQUIRED');
    const tampered = t.tokens.alice.slice(0, -3) + (t.tokens.alice.endsWith('aaa') ? 'bbb' : 'aaa');
    assert.equal((await t.call('GET', '/api/rentals/mine', { token: tampered })).body.code, 'INVALID_TOKEN');
  } finally { await t.close(); }
});
