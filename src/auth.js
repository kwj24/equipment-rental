// 회원가입·로그인·JWT 검증
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError, unauthorized, conflict } from './errors.js';

const TOKEN_TTL = '2h';
const ISSUER = 'equipment-rental';
const AUDIENCE = 'rental-api';

// 비밀번호는 평문으로 저장하지 않는다. 사용자마다 다른 salt + scrypt 해시만 저장한다.
export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}
export function verifyPassword(password, salt, hash) {
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createAuth(db, secret) {
  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

  function signup({ username, name, password }) {
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) {
      throw conflict('USERNAME_TAKEN', '이미 사용 중인 아이디입니다.');
    }
    const { salt, hash } = hashPassword(password);
    // 회원가입으로는 학생 계정만 만들 수 있다. 담당자 계정은 서버 관리자가 시드로 만든다.
    const r = db.prepare("INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,'STUDENT',?,?)")
      .run(username, name, salt, hash);
    return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(Number(r.lastInsertRowid)));
  }

  function login(username, password) {
    const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
    if (!u || !verifyPassword(password, u.salt, u.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    const accessToken = jwt.sign({ role: u.role }, secret, {
      subject: String(u.id), expiresIn: TOKEN_TTL, algorithm: 'HS256', issuer: ISSUER, audience: AUDIENCE
    });
    return { accessToken, expiresIn: 7200, user: publicUser(u) };
  }

  // 보호 API 앞에 붙는 미들웨어: 토큰을 검증하고, DB에서 사용자를 다시 읽어 req.user에 넣는다.
  function middleware(req, _res, next) {
    const h = req.get('authorization') || '';
    const m = /^Bearer (.+)$/.exec(h);
    if (!m) return next(unauthorized());
    let payload;
    try {
      // 서명·만료·발급자(iss)·사용 대상(aud)을 검사한다 (6주차)
      payload = jwt.verify(m[1], secret, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE });
    } catch (e) {
      return next(e.name === 'TokenExpiredError'
        ? unauthorized('TOKEN_EXPIRED', '로그인이 만료되었습니다. 다시 로그인하세요.')
        : unauthorized('INVALID_TOKEN', '유효하지 않은 토큰입니다.'));
    }
    // sub는 양의 정수 사용자 ID여야 한다
    if (!/^[1-9]\d*$/.test(payload.sub ?? '')) return next(unauthorized('INVALID_TOKEN', '유효하지 않은 토큰입니다.'));
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(payload.sub));
    if (!u) return next(unauthorized('INVALID_TOKEN', '유효하지 않은 토큰입니다.'));
    req.user = publicUser(u);
    next();
  }

  return { signup, login, middleware };
}
