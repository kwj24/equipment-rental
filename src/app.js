// Controller: HTTP 요청을 받아 입력 형식을 검사하고 Service로 연결한다(12주차 Controller–Service–Repository).
// 검사 순서: 인증(401) → 형식(400) → 존재(404) → 권한(403) → 상태·규칙(409)
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { createService } from './service.js';
import { createRepository } from './repository.js';
import { openapi } from './openapi.js';
import swaggerUi from 'swagger-ui-express';
import { AppError, badInput } from './errors.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function id(value) {
  if (!/^[1-9]\d{0,9}$/.test(value)) throw badInput('ID 형식이 올바르지 않습니다.');
  return Number(value);
}
// 본문 검사: 허용한 필드만, 정해진 타입과 길이만 받는다. (userId·role·status 같은 위조 필드는 400)
function body(req, spec, { partial = false } = {}) {
  const b = req.body ?? {};
  if (typeof b !== 'object' || Array.isArray(b)) throw badInput();
  for (const k of Object.keys(b)) if (!(k in spec)) throw badInput(`허용하지 않는 필드입니다: ${k}`);
  const out = {};
  for (const [k, rule] of Object.entries(spec)) {
    let v = b[k];
    if (v === undefined) {
      if (rule.optional || partial) continue;
      throw badInput(`${rule.label}을(를) 입력하세요.`);
    }
    if (rule.type === 'int') {
      if (!Number.isSafeInteger(v) || v < 1) throw badInput(`${rule.label} 형식이 올바르지 않습니다.`);
    } else {
      if (typeof v !== 'string') throw badInput(`${rule.label} 형식이 올바르지 않습니다.`);
      v = v.trim();
      if (rule.date) {
        if (!DATE_RE.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) {
          throw badInput(`${rule.label}은(는) YYYY-MM-DD 형식이어야 합니다.`);
        }
      } else if (rule.pattern && !rule.pattern.test(v)) {
        throw badInput(rule.patternMessage);
      } else if (v.length < (rule.min ?? 0) || v.length > rule.max) {
        throw badInput(`${rule.label}은(는) ${rule.min ?? 0}~${rule.max}자여야 합니다.`);
      }
    }
    out[k] = v;
  }
  return out;
}

const SIGNUP = {
  username: { label: '아이디', pattern: /^[a-z0-9_]{3,20}$/, patternMessage: '아이디는 영문 소문자·숫자·_ 3~20자입니다.' },
  name: { label: '이름', min: 1, max: 30 },
  password: { label: '비밀번호', min: 8, max: 72 }
};
const LOGIN = { username: { label: '아이디', min: 1, max: 40 }, password: { label: '비밀번호', min: 1, max: 100 } };
const EQUIPMENT = {
  name: { label: '장비 이름', min: 1, max: 50 },
  category: { label: '분류', min: 1, max: 30 },
  description: { label: '설명', max: 300, optional: true }
};
const RENTAL = {
  equipmentId: { label: '장비', type: 'int' },
  startDate: { label: '시작일', date: true },
  endDate: { label: '종료일', date: true },
  purpose: { label: '사용 목적', min: 2, max: 200 }
};
const RENTAL_UPDATE = { startDate: RENTAL.startDate, endDate: RENTAL.endDate, purpose: RENTAL.purpose };
const REJECT = { reason: { label: '거절 사유', min: 2, max: 200 } };
const STATUSES = ['REQUESTED', 'RENTED', 'RETURNED', 'CANCELLED', 'REJECTED'];

function emptyBody(req) {
  const b = req.body;
  if (b !== undefined && (typeof b !== 'object' || b === null || Array.isArray(b) || Object.keys(b).length)) throw badInput();
}

export function createApp({ db, secret }) {
  const app = express();
  const auth = createAuth(db, secret);
  const svc = createService(createRepository(db));
  const A = auth.middleware;

  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  // 생존 확인과 준비 상태 확인(14주차): 준비 상태는 DB를 실제로 조회할 수 있는지 본다.
  const alive = (_req, res) => res.json({ status: 'ok' });
  app.get('/healthz', alive);
  app.get('/api/health', alive);
  app.get('/readyz', (_req, res) => {
    try { db.prepare('SELECT 1 FROM users LIMIT 1').get(); res.json({ status: 'ready' }); }
    catch { res.status(503).json({ status: 'not ready' }); }
  });
  // API 문서: OpenAPI 명세와 Swagger UI
  app.get('/openapi.json', (_req, res) => res.json(openapi));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { swaggerOptions: { persistAuthorization: true } }));

  // 인증
  app.post('/api/auth/signup', (req, res) => {
    const b = body(req, SIGNUP);
    res.status(201).json(auth.signup(b));
  });
  app.post('/api/auth/login', (req, res) => {
    const b = body(req, LOGIN);
    res.json(auth.login(b.username, b.password));
  });
  app.get('/api/me', A, (req, res) => res.json(req.user));

  // 장비
  app.get('/api/equipment', A, (req, res) => res.json(svc.listEquipment(req.user)));
  app.post('/api/equipment', A, (req, res) => {
    const e = svc.createEquipment(req.user, body(req, EQUIPMENT));
    res.status(201).location(`/api/equipment/${e.id}`).json(e);
  });
  app.patch('/api/equipment/:id', A, (req, res) => {
    res.json(svc.updateEquipment(req.user, id(req.params.id), body(req, EQUIPMENT, { partial: true })));
  });
  app.post('/api/equipment/:id/deactivate', A, (req, res) => {
    const eid = id(req.params.id); emptyBody(req);
    res.json(svc.deactivateEquipment(req.user, eid));
  });
  app.post('/api/equipment/:id/activate', A, (req, res) => {
    const eid = id(req.params.id); emptyBody(req);
    res.json(svc.activateEquipment(req.user, eid));
  });

  // 대여
  app.get('/api/rentals/mine', A, (req, res) => res.json(svc.myRentals(req.user)));
  app.get('/api/rentals', A, (req, res) => {
    const { status, q = '', page = '1', size = '10' } = req.query;
    for (const v of [status, q, page, size]) if (v !== undefined && typeof v !== 'string') throw badInput();
    if (status !== undefined && status !== '' && !STATUSES.includes(status)) throw badInput('status 값이 올바르지 않습니다.');
    if (!/^[1-9]\d{0,5}$/.test(page) || !/^[1-9]\d?$/.test(size) || Number(size) > 50) throw badInput('page는 1 이상, size는 1~50입니다.');
    if (q.length > 50) throw badInput('검색어는 50자 이하입니다.');
    res.json(svc.searchRentals(req.user, { status: status || undefined, q: q.trim(), page: Number(page), size: Number(size) }));
  });
  app.post('/api/rentals', A, (req, res) => {
    const b = body(req, RENTAL);
    if (b.startDate > b.endDate) throw badInput('종료일은 시작일 이후여야 합니다.');
    const r = svc.requestRental(req.user, b);
    res.status(201).location(`/api/rentals/${r.id}`).json(r);
  });
  app.get('/api/rentals/:id', A, (req, res) => res.json(svc.getRental(req.user, id(req.params.id))));
  app.get('/api/rentals/:id/history', A, (req, res) => res.json(svc.history(req.user, id(req.params.id))));
  app.patch('/api/rentals/:id', A, (req, res) => {
    const rid = id(req.params.id);
    res.json(svc.updateRental(req.user, rid, body(req, RENTAL_UPDATE, { partial: true })));
  });
  for (const action of ['cancel', 'approve', 'return']) {
    app.post(`/api/rentals/:id/${action}`, A, (req, res) => {
      const rid = id(req.params.id); emptyBody(req);
      const fn = { cancel: 'cancelRental', approve: 'approveRental', return: 'returnRental' }[action];
      res.json(svc[fn](req.user, rid));
    });
  }
  app.post('/api/rentals/:id/reject', A, (req, res) => {
    const rid = id(req.params.id);
    res.json(svc.rejectRental(req.user, rid, body(req, REJECT).reason));
  });

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'API를 찾을 수 없습니다.')));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  // 오류 응답 형식 {code, message}. 예상하지 못한 오류는 내부 내용을 숨기고 500으로 응답한다.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') err = badInput();
    const status = err instanceof AppError ? err.status : 500;
    if (status === 401) res.set('WWW-Authenticate', 'Bearer');
    if (status === 500) console.error('[500]', err.message);
    res.status(status).json({
      code: status === 500 ? 'INTERNAL_ERROR' : err.code,
      message: status === 500 ? '서버에서 처리하지 못했습니다. 변경 사항은 저장되지 않았습니다.' : err.message
    });
  });
  return app;
}
