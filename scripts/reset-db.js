// DB 초기화: 서버를 끈 뒤 실행. 대여·이력·가입 계정을 모두 지우고 초기 데이터를 다시 넣는다.
import { rmSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { openDb, defaultDbPath } from '../src/db.js';
import { seedIfEmpty } from './seed.js';

const path = process.env.DB_PATH || defaultDbPath;
if (!process.argv.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${path}을(를) 초기화합니다. 계속하려면 RESET 입력: `);
  rl.close();
  if (answer.trim() !== 'RESET') { console.log('취소했습니다.'); process.exit(0); }
}
for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
const db = openDb(path);
console.log(seedIfEmpty(db));
db.close();
