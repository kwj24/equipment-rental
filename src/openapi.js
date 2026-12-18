// OpenAPI 3 명세. /openapi.json으로 제공하고 /docs(Swagger UI)에서 바로 호출해 볼 수 있다(7·14주차).
const err = (desc) => ({ description: desc, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
const json = (ref, desc = 'OK') => ({ description: desc, content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } } });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
const auth = [{ bearerAuth: [] }];
const STATUS = ['REQUESTED', 'RENTED', 'RETURNED', 'CANCELLED', 'REJECTED'];
const common = { 400: err('입력 형식 오류 BAD_INPUT'), 401: err('인증 필요·토큰 오류'), 403: err('권한 없음 FORBIDDEN'), 404: err('대상 없음 NOT_FOUND') };
const action = (summary, who, extra = {}) => ({
  post: {
    tags: ['rentals'], summary, description: who, security: auth, parameters: [idParam],
    responses: { 200: json('Rental'), ...common, 409: err('상태·규칙 위반'), ...extra }
  }
});

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: '학과 장비 대여 API', version: '1.0.0',
    description: '학생이 장비 대여를 신청하고 담당자가 승인·거절·반납을 확인합니다. 먼저 POST /api/auth/login으로 토큰을 받아 Authorize에 넣으세요.'
  },
  servers: [{ url: '/' }],
  tags: [{ name: 'auth' }, { name: 'equipment' }, { name: 'rentals' }, { name: 'ops' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } },
      User: { type: 'object', required: ['id', 'username', 'name', 'role'], properties: {
        id: { type: 'integer' }, username: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', enum: ['STUDENT', 'MANAGER'] } } },
      Login: { type: 'object', required: ['accessToken', 'expiresIn', 'user'], properties: {
        accessToken: { type: 'string' }, expiresIn: { type: 'integer' }, user: { $ref: '#/components/schemas/User' } } },
      Equipment: { type: 'object', required: ['id', 'name', 'category', 'description', 'status', 'pendingCount', 'booked'], properties: {
        id: { type: 'integer' }, name: { type: 'string' }, category: { type: 'string' }, description: { type: 'string' },
        status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] }, pendingCount: { type: 'integer' },
        booked: { type: 'array', items: { type: 'object', properties: { startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' } } } },
        createdAt: { type: 'string' }, updatedAt: { type: 'string' } } },
      Rental: { type: 'object', required: ['id', 'equipmentId', 'userId', 'startDate', 'endDate', 'purpose', 'status'], properties: {
        id: { type: 'integer' }, equipmentId: { type: 'integer' }, equipmentName: { type: 'string' }, category: { type: 'string' },
        userId: { type: 'integer' }, userName: { type: 'string' }, username: { type: 'string' },
        startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, purpose: { type: 'string' },
        status: { type: 'string', enum: STATUS }, returnedAt: { type: 'string', nullable: true },
        createdAt: { type: 'string' }, updatedAt: { type: 'string' } } },
      RentalPage: { type: 'object', required: ['items', 'page', 'size', 'total', 'totalPages'], properties: {
        items: { type: 'array', items: { $ref: '#/components/schemas/Rental' } },
        page: { type: 'integer' }, size: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } },
      History: { type: 'object', required: ['id', 'rentalId', 'actorId', 'action', 'toStatus'], properties: {
        id: { type: 'integer' }, rentalId: { type: 'integer' }, actorId: { type: 'integer' }, actorName: { type: 'string' },
        action: { type: 'string', enum: ['REQUEST', 'UPDATE', 'CANCEL', 'APPROVE', 'REJECT', 'AUTO_REJECT', 'RETURN'] },
        fromStatus: { type: 'string', nullable: true }, toStatus: { type: 'string' }, note: { type: 'string', nullable: true },
        causeHistoryId: { type: 'integer', nullable: true }, createdAt: { type: 'string' } } },
      Approval: { type: 'object', required: ['rental', 'autoRejected'], properties: {
        rental: { $ref: '#/components/schemas/Rental' }, autoRejected: { type: 'array', items: { type: 'integer' } } } }
    }
  },
  paths: {
    '/healthz': { get: { tags: ['ops'], summary: '생존 확인', responses: { 200: { description: '{status:"ok"}' } } } },
    '/readyz': { get: { tags: ['ops'], summary: '준비 상태 (DB 조회 가능)', responses: { 200: { description: 'ready' }, 503: { description: 'not ready' } } } },
    '/api/auth/signup': { post: {
      tags: ['auth'], summary: '학생 회원가입',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['username', 'name', 'password'], additionalProperties: false, properties: {
        username: { type: 'string', pattern: '^[a-z0-9_]{3,20}$' }, name: { type: 'string', maxLength: 30 }, password: { type: 'string', minLength: 8, maxLength: 72 } } } } } },
      responses: { 201: json('User', 'Created'), 400: common[400], 409: err('USERNAME_TAKEN') } } },
    '/api/auth/login': { post: {
      tags: ['auth'], summary: '로그인 (JWT 발급, 2시간)',
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['username', 'password'], properties: {
        username: { type: 'string', example: 'manager1' }, password: { type: 'string' } } } } } },
      responses: { 200: json('Login'), 400: common[400], 401: err('INVALID_CREDENTIALS') } } },
    '/api/me': { get: { tags: ['auth'], summary: '내 정보', security: auth, responses: { 200: json('User'), 401: common[401] } } },
    '/api/equipment': {
      get: { tags: ['equipment'], summary: '장비 목록 (학생은 ACTIVE만)', security: auth,
        responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Equipment' } } } } }, 401: common[401] } },
      post: { tags: ['equipment'], summary: '장비 등록 (담당자)', security: auth,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'category'], properties: {
          name: { type: 'string' }, category: { type: 'string' }, description: { type: 'string' } } } } } },
        responses: { 201: json('Equipment', 'Created'), ...common } }
    },
    '/api/equipment/{id}': { patch: { tags: ['equipment'], summary: '장비 수정 (담당자)', security: auth, parameters: [idParam],
      requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, category: { type: 'string' }, description: { type: 'string' } } } } } },
      responses: { 200: json('Equipment'), ...common } } },
    '/api/equipment/{id}/deactivate': { post: { tags: ['equipment'], summary: '비활성화 (담당자) — 대기 신청 자동 거절', security: auth, parameters: [idParam],
      responses: { 200: { description: '{equipment, autoRejected}' }, ...common, 409: err('INVALID_STATE · EQUIPMENT_IN_USE') } } },
    '/api/equipment/{id}/activate': { post: { tags: ['equipment'], summary: '재활성화 (담당자)', security: auth, parameters: [idParam],
      responses: { 200: json('Equipment'), ...common, 409: err('INVALID_STATE') } } },
    '/api/rentals': {
      get: { tags: ['rentals'], summary: '전체 신청 목록 (담당자) — 검색·상태·페이지', security: auth, parameters: [
        { name: 'status', in: 'query', schema: { type: 'string', enum: STATUS } },
        { name: 'q', in: 'query', schema: { type: 'string', maxLength: 50 }, description: '신청자·아이디·장비·목적 검색' },
        { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
        { name: 'size', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 10 } }],
        responses: { 200: json('RentalPage'), 400: common[400], 401: common[401], 403: common[403] } },
      post: { tags: ['rentals'], summary: '대여 신청 (학생)', security: auth,
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['equipmentId', 'startDate', 'endDate', 'purpose'], additionalProperties: false, properties: {
          equipmentId: { type: 'integer', example: 4 }, startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' },
          purpose: { type: 'string', minLength: 2, maxLength: 200, example: '센서 실습' } } } } } },
        responses: { 201: json('Rental', 'Created'), ...common, 409: err('INVALID_PERIOD · DUPLICATE_REQUEST · OVERDUE · PERIOD_UNAVAILABLE · EQUIPMENT_INACTIVE') } }
    },
    '/api/rentals/mine': { get: { tags: ['rentals'], summary: '내 신청 목록', security: auth,
      responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Rental' } } } } }, 401: common[401] } } },
    '/api/rentals/{id}': {
      get: { tags: ['rentals'], summary: '신청 상세 (본인·담당자)', security: auth, parameters: [idParam], responses: { 200: json('Rental'), ...common } },
      patch: { tags: ['rentals'], summary: '대기 신청 수정 (본인)', security: auth, parameters: [idParam],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: {
          startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, purpose: { type: 'string' } } } } } },
        responses: { 200: json('Rental'), ...common, 409: err('INVALID_STATE · 기간 규칙') } }
    },
    '/api/rentals/{id}/history': { get: { tags: ['rentals'], summary: '변경 이력 (본인·담당자)', security: auth, parameters: [idParam],
      responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/History' } } } } }, ...common } } },
    '/api/rentals/{id}/cancel': action('대기 신청 취소', '신청한 학생 본인 · REQUESTED만'),
    '/api/rentals/{id}/approve': { post: { tags: ['rentals'], summary: '승인 (담당자) — 겹치는 대기 신청 자동 거절', security: auth, parameters: [idParam],
      responses: { 200: json('Approval'), ...common, 409: err('INVALID_STATE · PERIOD_CONFLICT · EQUIPMENT_INACTIVE · REQUEST_EXPIRED'), 500: err('저장 실패 — 전체 롤백') } } },
    '/api/rentals/{id}/reject': { post: { tags: ['rentals'], summary: '거절 (담당자, 사유 필수)', security: auth, parameters: [idParam],
      requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 2, maxLength: 200 } } } } } },
      responses: { 200: json('Rental'), ...common, 409: err('INVALID_STATE') } } },
    '/api/rentals/{id}/return': action('반납 확인', '담당자 · RENTED만')
  }
};
