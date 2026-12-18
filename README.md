# 학과 장비 대여 서비스

웹서비스설계 Term Project (개인) · 202412863 김원준

학과 학생이 노트북·IoT 키트·카메라 같은 실습 장비를 기간을 정해 빌리고, 장비 담당자가 승인·거절과 반납 확인을 하는 웹서비스입니다.

> 한 문장 정의: **학생이 학과 장비를 기간을 정해 대여 신청하고, 담당자가 승인·반납을 확인하는 서비스**

- 배포 주소: `[JCloud 주소 입력]`
- 보고서: [docs/report.pdf](docs/report.pdf)
- 테스트 계정 비밀번호는 저장소에 적지 않고 LMS 제출란에 적었습니다.

## 주요 기능

| 사용자 | 기능 |
|---|---|
| 누구나 | 회원가입(학생 계정), 로그인 |
| 학생 | 장비 목록·확정된 대여 기간 조회, 대여 신청, 대기 중인 신청 수정·취소, 내 대여·변경 이력 조회 |
| 담당자 | 장비 등록·수정·비활성화·재활성화, 신청 목록(상태별·검색·페이지) 조회, 승인·거절(사유)·반납 확인, 변경 이력 조회 |
| 개발·채점 | Swagger UI `/docs`에서 API 직접 호출, `/healthz`(생존)·`/readyz`(준비 상태) |

## 업무 규칙 (서버에서 검사)

1. 학생만 신청할 수 있고, 담당자만 승인·거절·반납 처리·장비 관리를 할 수 있습니다.
2. 신청의 수정·취소는 **신청한 학생 본인**이, **승인 대기(REQUESTED)** 상태에서만 할 수 있습니다.
3. 대여 기간은 오늘 이후 시작, 최대 14일입니다.
4. 같은 학생이 같은 장비를 겹치는 기간으로 두 번 신청할 수 없습니다(중복 요청 방지).
5. 이미 대여가 확정된 기간과 겹치는 신청·승인은 거절합니다.
6. **연체 중**(반납 예정일이 지났는데 미반납)인 학생은 새로 신청할 수 없습니다.
7. 승인하면 같은 장비·겹치는 기간의 다른 대기 신청은 **같은 트랜잭션에서 자동 거절**하고 원인 이력을 연결합니다.
8. 장비는 대여 기록과 연결되어 있어 삭제하지 않고 **비활성화**합니다. 대여 확정 건이 있으면 비활성화할 수 없고, 비활성화하면 대기 신청은 자동 거절됩니다.
9. 반납 완료·취소·거절은 종료 상태이며 더 이상 바꿀 수 없습니다.
10. 모든 상태 변경은 상태와 변경 이력을 한 트랜잭션으로 저장하며, 중간에 실패하면 전부 롤백합니다.

상태: `REQUESTED(승인 대기) → RENTED(대여 확정) → RETURNED(반납 완료)`, `REQUESTED → CANCELLED(학생 취소) / REJECTED(담당자 거절·자동 거절)`

## 사용 기술

| 항목 | 버전 |
|---|---|
| 런타임 | Node.js 22.13 이상 (개발 22, 배포 Docker 이미지 `node:24-alpine`) |
| 서버 | Express 5.1 |
| 인증 | JWT (jsonwebtoken 9, HS256, 2시간), 비밀번호 scrypt + 사용자별 salt |
| DB | SQLite (Node 내장 `node:sqlite`, 별도 DB 서버 없음) |
| 화면 | HTML·CSS·JavaScript (서버가 `public/`을 함께 제공) |
| API 문서 | OpenAPI 3 + Swagger UI (swagger-ui-express 5) |
| 테스트 | Node 내장 테스트 러너 `node --test` |

## 폴더 구조

```text
src/
  server.js      서버 실행, 환경변수 처리
  app.js         Controller: 라우팅, 입력 형식 검사, 오류 응답, /docs·/healthz·/readyz
  service.js     Service: 업무 규칙과 트랜잭션 (신청·수정·취소·승인·거절·반납, 장비 관리)
  repository.js  Repository: SQL 조회·저장 (권한·규칙 판단 없음)
  auth.js        회원가입·로그인·JWT 발급/검증(iss·aud·exp), 비밀번호 해시
  db.js          스키마, 트랜잭션 함수
  openapi.js     OpenAPI 명세
  errors.js      오류 코드
scripts/
  seed.js      초기 계정·장비·시연 데이터
  reset-db.js  DB 초기화
public/        화면 (index.html, app.js, style.css)
tests/         자동화 테스트 28개
Dockerfile     배포용 이미지
docs/          보고서
```

## 로컬 실행

```sh
npm ci
npm test          # 자동화 테스트 28개
npm start         # http://127.0.0.1:3000  (API 문서: /docs)
```

- 처음 실행하면 `data/rental.sqlite`와 `data/jwt-secret.txt`가 자동 생성되고, 초기 계정·장비·시연 데이터가 들어갑니다.
- 초기 계정: `manager1`(담당자), `alice`·`bob`·`charlie`(학생). 공통 비밀번호는 `SEED_PASSWORD` 환경변수로 지정하거나, 지정하지 않으면 서버 첫 실행 로그에 한 번 출력됩니다.
  - PowerShell: `$env:SEED_PASSWORD="원하는비밀번호"; npm start`
  - macOS/Linux: `SEED_PASSWORD='원하는비밀번호' npm start`
- 시연 데이터: alice 반납 완료 1건·대여 예정 1건, **bob 연체 1건**(새 신청 불가 확인용), charlie 승인 대기 1건

### DB 초기화

서버를 끈 뒤 실행합니다. `RESET`을 입력하면 모든 신청·이력·가입 계정을 지우고 초기 데이터를 다시 넣습니다.

```sh
npm run db:reset
```

## 환경변수

`.env.example` 참고. 실제 값은 저장소에 올리지 않습니다.

| 이름 | 설명 | 기본값 |
|---|---|---|
| `PORT` | 서버 포트 | 3000 |
| `HOST` | 바인딩 주소 | 0.0.0.0 |
| `JWT_SECRET` | JWT 서명 키 (`openssl rand -hex 32`) | 없으면 `data/jwt-secret.txt` 자동 생성 |
| `SEED_PASSWORD` | 초기 계정 공통 비밀번호 (DB가 비어 있을 때만 사용) | 없으면 무작위 생성 후 로그 출력 |
| `DB_PATH` | SQLite 파일 경로 | `data/rental.sqlite` |

## JCloud 배포 (Ubuntu + Docker)

```sh
sudo apt update && sudo apt install -y docker.io git
git clone https://github.com/kwj24/equipment-rental.git
cd equipment-rental
sudo docker build -t rental .
sudo docker run -d --name rental --restart unless-stopped \
  -p <외부에서 연결되는 인스턴스 포트>:3000 \
  -v rental-data:/app/data \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  -e SEED_PASSWORD='<테스트 계정 비밀번호>' \
  rental
sudo docker logs rental                 # "장비 대여 서비스 실행 중" 확인
curl http://127.0.0.1:<포트>/readyz       # {"status":"ready"}
```

- DB는 Docker 볼륨 `rental-data`에 저장되어 컨테이너를 다시 만들어도 유지됩니다.
- 코드 갱신: `git pull && sudo docker build -t rental . && sudo docker rm -f rental` 후 위 `docker run`을 다시 실행합니다.
- 화면과 API를 같은 서버가 제공하므로 브라우저는 배포 주소의 `/api`를 호출합니다(localhost를 호출하지 않음).

## 주요 API

| 메서드 | 경로 | 권한 | 설명 |
|---|---|---|---|
| POST | /api/auth/signup | 공개 | 학생 회원가입 (201) |
| POST | /api/auth/login | 공개 | 로그인, JWT 발급 |
| GET | /api/me | 로그인 | 내 정보 |
| GET | /api/equipment | 로그인 | 장비 목록 (학생은 사용 가능 장비만) |
| POST | /api/equipment | 담당자 | 장비 등록 (201) |
| PATCH | /api/equipment/:id | 담당자 | 장비 수정 |
| POST | /api/equipment/:id/deactivate | 담당자 | 비활성화 + 대기 신청 자동 거절 |
| POST | /api/equipment/:id/activate | 담당자 | 재활성화 |
| POST | /api/rentals | 학생 | 대여 신청 (201) |
| GET | /api/rentals/mine | 로그인 | 내 신청 목록 |
| GET | /api/rentals?status=&q=&page=&size= | 담당자 | 전체 신청 목록 (검색·페이지, `{items,page,size,total,totalPages}`) |
| GET | /api/rentals/:id, /history | 본인·담당자 | 신청 상세, 변경 이력 |
| PATCH | /api/rentals/:id | 본인 | 대기 신청 수정 |
| POST | /api/rentals/:id/cancel | 본인 | 대기 신청 취소 |
| POST | /api/rentals/:id/approve | 담당자 | 승인 + 겹치는 신청 자동 거절 |
| POST | /api/rentals/:id/reject | 담당자 | 거절 (`{"reason":"..."}`) |
| POST | /api/rentals/:id/return | 담당자 | 반납 확인 |
| GET | /healthz, /readyz | 공개 | 생존 확인, 준비 상태(DB 조회 가능) |
| GET | /docs, /openapi.json | 공개 | Swagger UI, OpenAPI 명세 |

오류 응답은 `{code, message}`이며 400 BAD_INPUT, 401 TOKEN_REQUIRED·INVALID_TOKEN·INVALID_CREDENTIALS, 403 FORBIDDEN, 404 NOT_FOUND, 409 USERNAME_TAKEN·INVALID_STATE·INVALID_PERIOD·DUPLICATE_REQUEST·OVERDUE·PERIOD_UNAVAILABLE·PERIOD_CONFLICT·EQUIPMENT_INACTIVE·EQUIPMENT_IN_USE·REQUEST_EXPIRED, 500 INTERNAL_ERROR입니다.

## 테스트

```sh
npm test
```

| 파일 | 내용 |
|---|---|
| tests/auth.test.js | 가입·해시 저장·중복 아이디·위조 필드·토큰 없음/변조 (A01~A03) |
| tests/equipment.test.js | 장비 권한, 비활성화 자동 거절, 사용 중 비활성화 거절 (E01~E03) |
| tests/rental.test.js | 신청·입력 오류·중복 요청·연체·기간 겹침·수정·취소·승인·거절·반납·조회 권한 (R01~R12) |
| tests/consistency.test.js | 이력 저장 실패를 트리거로 주입해 전체 롤백 확인, 재연결 후 유지 (C01~C05) |
| tests/contract.test.js | 응답과 OpenAPI 스키마 일치, 오류 형식, iss·aud·만료 토큰, healthz·readyz·docs, 검색·페이지네이션 (K01~K05) |

테스트는 임시 DB를 따로 만들어 실행하므로 실제 DB에는 영향이 없습니다. `TEST_INJECTED_FAILURE` 로그는 롤백 테스트에서 일부러 낸 오류입니다.

## AI 활용

Claude(Anthropic)를 사용해 서버·화면·테스트 코드 초안, README, 보고서 초안을 작성했습니다. 코드 실행, 테스트 결과 확인, JCloud 배포, 화면 확인과 시연은 직접 수행했습니다. 자세한 내용은 보고서 5장에 적었습니다.
