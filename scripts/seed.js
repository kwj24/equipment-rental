// 초기 계정·장비·시연용 대여 데이터. DB가 비어 있을 때만 넣는다.
// 테스트 계정 비밀번호는 저장소에 적지 않는다: SEED_PASSWORD 환경변수로 주거나, 없으면 무작위로 만들어 한 번만 출력한다.
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../src/auth.js';
import { transaction } from '../src/db.js';
import { today } from '../src/service.js';

const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

export function seedIfEmpty(db, password = process.env.SEED_PASSWORD) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return null;
  const pw = password || randomBytes(6).toString('base64url') + '!7';
  const t = today();
  transaction(db, () => {
    const users = [
      ['manager1', '장비 담당자', 'MANAGER'],
      ['alice', '김민지', 'STUDENT'],
      ['bob', '이준호', 'STUDENT'],
      ['charlie', '박서연', 'STUDENT']
    ];
    for (const [u, n, r] of users) {
      const { salt, hash } = hashPassword(pw);
      db.prepare('INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,?,?,?)').run(u, n, r, salt, hash);
    }
    const eq = [
      ['노트북 A (Galaxy Book)', '노트북', '실습용 노트북, 충전기 포함'],
      ['노트북 B (MacBook Air)', '노트북', '실습용 노트북, USB-C 어댑터 포함'],
      ['라즈베리파이 키트 1', 'IoT', 'Raspberry Pi 5 + 센서 세트'],
      ['라즈베리파이 키트 2', 'IoT', 'Raspberry Pi 5 + 센서 세트'],
      ['DSLR 카메라', '촬영', 'Canon EOS, 삼각대 별도'],
      ['빔프로젝터', '발표', 'HDMI 케이블 포함']
    ];
    for (const [n, c, d] of eq) db.prepare('INSERT INTO equipment(name,category,description) VALUES (?,?,?)').run(n, c, d);
    const ids = Object.fromEntries(db.prepare('SELECT username, id FROM users').all().map((r) => [r.username, r.id]));
    const rent = (eqId, user, s, e, purpose, status, actions) => {
      const r = db.prepare('INSERT INTO rentals(equipment_id,user_id,start_date,end_date,purpose,status) VALUES (?,?,?,?,?,?)')
        .run(eqId, ids[user], s, e, purpose, status);
      const rid = Number(r.lastInsertRowid);
      for (const [actor, action, from, to, note] of actions) {
        db.prepare('INSERT INTO rental_history(rental_id,actor_id,action,from_status,to_status,note) VALUES (?,?,?,?,?,?)')
          .run(rid, ids[actor], action, from, to, note ?? null);
      }
    };
    // 반납 완료된 기록
    rent(1, 'alice', addDays(t, -10), addDays(t, -7), '캡스톤 발표 준비', 'RETURNED', [
      ['alice', 'REQUEST', null, 'REQUESTED'], ['manager1', 'APPROVE', 'REQUESTED', 'RENTED'], ['manager1', 'RETURN', 'RENTED', 'RETURNED', '정상 반납']]);
    // 연체 중인 대여 (반납 예정일이 지남) → bob은 새 신청 불가
    rent(5, 'bob', addDays(t, -5), addDays(t, -1), '동아리 행사 촬영', 'RENTED', [
      ['bob', 'REQUEST', null, 'REQUESTED'], ['manager1', 'APPROVE', 'REQUESTED', 'RENTED']]);
    // 대여 확정(예정)
    rent(3, 'alice', addDays(t, 2), addDays(t, 5), 'IoT 과제 실습', 'RENTED', [
      ['alice', 'REQUEST', null, 'REQUESTED'], ['manager1', 'APPROVE', 'REQUESTED', 'RENTED']]);
    // 대기 중인 신청
    rent(2, 'charlie', addDays(t, 1), addDays(t, 3), '웹서비스설계 시연 녹화', 'REQUESTED', [['charlie', 'REQUEST', null, 'REQUESTED']]);
  });
  return password
    ? '초기 데이터 생성: manager1 / alice / bob / charlie (비밀번호는 SEED_PASSWORD 값)'
    : `초기 데이터 생성: manager1 / alice / bob / charlie, 공통 비밀번호 = ${pw}  (이 값을 따로 보관하세요)`;
}
