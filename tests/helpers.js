// 테스트 공통: 임시 DB 파일로 서버를 띄우고, 시드 계정으로 로그인해 API를 호출한다.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedIfEmpty } from '../scripts/seed.js';
import { today } from '../src/service.js';

export const PW = 'Test-pass-2026!';
export const day = (n) => new Date(Date.parse(today()) + n * 86400000).toISOString().slice(0, 10);

export async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rental-test-'));
  const dbPath = join(dir, 'test.sqlite');
  const db = openDb(dbPath);
  seedIfEmpty(db, PW);
  const server = createApp({ db, secret: 'test-secret-only-for-tests' }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, raw } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }
  async function login(username, password = PW) {
    const r = await call('POST', '/api/auth/login', { body: { username, password } });
    if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status}`);
    return r.body.accessToken;
  }
  const tokens = {
    manager: await login('manager1'), alice: await login('alice'),
    bob: await login('bob'), charlie: await login('charlie')
  };
  const count = (sql, ...p) => db.prepare(sql).get(...p).n;
  const snapshot = () => ({
    rentals: db.prepare('SELECT id, status, start_date, end_date, purpose FROM rentals ORDER BY id').all(),
    history: count('SELECT COUNT(*) AS n FROM rental_history'),
    equipment: db.prepare('SELECT id, name, status FROM equipment ORDER BY id').all()
  });
  async function close() {
    await new Promise((r) => server.close(r));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return { db, dbPath, base, call, login, tokens, count, snapshot, close };
}
