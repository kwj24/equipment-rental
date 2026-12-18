// 서버 실행. 환경변수: PORT(기본 3000), HOST(기본 0.0.0.0), DB_PATH, JWT_SECRET
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedIfEmpty } from '../scripts/seed.js';

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  // JWT_SECRET이 없으면 data/jwt-secret.txt를 처음 실행할 때 만들어 재사용한다. (저장소에는 올리지 않음)
  const dir = fileURLToPath(new URL('../data/', import.meta.url));
  const file = dir + 'jwt-secret.txt';
  if (!existsSync(file)) { mkdirSync(dir, { recursive: true }); writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 }); }
  return readFileSync(file, 'utf8').trim();
}

const db = openDb();
const seeded = seedIfEmpty(db);
if (seeded) console.log(seeded);
const app = createApp({ db, secret: loadSecret() });
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
app.listen(port, host, () => console.log(`장비 대여 서비스 실행 중: http://${host}:${port}`));
