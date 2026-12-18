// 계약 테스트(14주차): 실제 응답 JSON이 OpenAPI 명세의 스키마(필수 필드·타입·허용값)와 맞는지 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { setup, day } from './helpers.js';
import { openapi } from '../src/openapi.js';

const S = openapi.components.schemas;
function check(value, schema, path = '$') {
  if (schema.$ref) return check(value, S[schema.$ref.split('/').pop()], path);
  if (value === null) { assert.ok(schema.nullable, `${path}: null 불가`); return; }
  const t = schema.type;
  if (t === 'object') {
    assert.equal(typeof value, 'object', `${path}: object 아님`);
    for (const k of schema.required ?? []) assert.ok(k in value, `${path}.${k} 필수 필드 없음`);
    for (const [k, sub] of Object.entries(schema.properties ?? {})) if (k in value) check(value[k], sub, `${path}.${k}`);
  } else if (t === 'array') {
    assert.ok(Array.isArray(value), `${path}: array 아님`);
    value.forEach((v, i) => check(v, schema.items, `${path}[${i}]`));
  } else if (t === 'integer') {
    assert.ok(Number.isInteger(value), `${path}: integer 아님 (${JSON.stringify(value)})`);
  } else if (t === 'string') {
    assert.equal(typeof value, 'string', `${path}: string 아님`);
  }
  if (schema.enum) assert.ok(schema.enum.includes(value), `${path}: 허용값 아님 ${value}`);
}
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

test('K01 주요 성공 응답이 OpenAPI 스키마와 일치', async () => {
  const t = await setup();
  try {
    const login = await t.call('POST', '/api/auth/login', { body: { username: 'alice', password: 'Test-pass-2026!' } });
    check(login.body, ref('Login'));
    check((await t.call('GET', '/api/me', { token: t.tokens.alice })).body, ref('User'));
    const eq = await t.call('GET', '/api/equipment', { token: t.tokens.alice });
    check(eq.body, { type: 'array', items: ref('Equipment') });
    const r = await t.call('POST', '/api/rentals', { token: t.tokens.alice, body: { equipmentId: 4, startDate: day(1), endDate: day(2), purpose: '계약 확인' } });
    assert.equal(r.status, 201);
    check(r.body, ref('Rental'));
    const ap = await t.call('POST', `/api/rentals/${r.body.id}/approve`, { token: t.tokens.manager });
    check(ap.body, ref('Approval'));
    check((await t.call('GET', `/api/rentals/${r.body.id}/history`, { token: t.tokens.alice })).body, { type: 'array', items: ref('History') });
    check((await t.call('GET', '/api/rentals?page=1&size=2', { token: t.tokens.manager })).body, ref('RentalPage'));
  } finally { await t.close(); }
});

test('K02 오류 응답은 {code, message} 형식, 401은 WWW-Authenticate 헤더 포함', async () => {
  const t = await setup();
  try {
    for (const res of [
      await t.call('GET', '/api/me'),
      await t.call('POST', '/api/rentals', { token: t.tokens.alice, raw: '{bad json', body: {} }),
      await t.call('POST', '/api/equipment', { token: t.tokens.alice, body: { name: 'x', category: 'y' } }),
      await t.call('GET', '/api/rentals/9999', { token: t.tokens.manager })
    ]) check(res.body, ref('Error'));
    assert.equal((await t.call('GET', '/api/me')).headers.get('www-authenticate'), 'Bearer');
  } finally { await t.close(); }
});

test('K03 발급자·사용 대상이 다른 토큰은 같은 키로 서명해도 401, 만료 토큰은 TOKEN_EXPIRED', async () => {
  const t = await setup();
  try {
    const noAud = jwt.sign({}, 'test-secret-only-for-tests', { subject: '2', expiresIn: 60 });
    assert.equal((await t.call('GET', '/api/me', { token: noAud })).body.code, 'INVALID_TOKEN');
    const expired = jwt.sign({}, 'test-secret-only-for-tests', { subject: '2', expiresIn: -10, issuer: 'equipment-rental', audience: 'rental-api' });
    assert.equal((await t.call('GET', '/api/me', { token: expired })).body.code, 'TOKEN_EXPIRED');
  } finally { await t.close(); }
});

test('K04 운영 확인: /healthz·/readyz 200, Swagger UI(/docs)와 /openapi.json 제공', async () => {
  const t = await setup();
  try {
    assert.equal((await t.call('GET', '/healthz')).body.status, 'ok');
    assert.equal((await t.call('GET', '/readyz')).body.status, 'ready');
    assert.equal((await t.call('GET', '/openapi.json')).body.openapi, '3.0.3');
    const docs = await fetch(t.base + '/docs/');
    assert.equal(docs.status, 200);
  } finally { await t.close(); }
});

test('K05 담당자 목록 검색·페이지네이션: 검색 후 자르기, 범위 초과 page는 마지막 페이지로, 잘못된 값 400', async () => {
  const t = await setup();
  try {
    for (let i = 0; i < 5; i++) {
      await t.call('POST', '/api/rentals', { token: t.tokens.charlie, body: { equipmentId: 6, startDate: day(1 + i * 2), endDate: day(1 + i * 2), purpose: `발표 연습 ${i}` } });
    }
    const p1 = await t.call('GET', '/api/rentals?q=' + encodeURIComponent('발표 연습') + '&size=2', { token: t.tokens.manager });
    assert.equal(p1.body.total, 5);
    assert.equal(p1.body.totalPages, 3);
    assert.equal(p1.body.items.length, 2);
    const last = await t.call('GET', '/api/rentals?q=' + encodeURIComponent('발표 연습') + '&size=2&page=99', { token: t.tokens.manager });
    assert.equal(last.body.page, 3);
    assert.equal(last.body.items.length, 1);
    const none = await t.call('GET', '/api/rentals?q=zzz', { token: t.tokens.manager });
    assert.equal(none.body.total, 0);
    assert.equal((await t.call('GET', '/api/rentals?page=0', { token: t.tokens.manager })).status, 400);
    assert.equal((await t.call('GET', '/api/rentals?size=500', { token: t.tokens.manager })).status, 400);
    assert.equal((await t.call('GET', '/api/rentals?q=%25', { token: t.tokens.manager })).body.total, 0);
  } finally { await t.close(); }
});
