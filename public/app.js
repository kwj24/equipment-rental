// 화면은 서버 결과를 보여주기만 한다. 권한·상태 규칙은 서버가 최종 검사하며, 버튼 표시는 안내용이다.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

let token = sessionStorage.getItem('token');
let me = null;
let tab = null;

async function api(method, path, body) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && token) { logout(); }
  if (!res.ok) throw Object.assign(new Error(data?.message || `요청 실패 (${res.status})`), { status: res.status, code: data?.code });
  return data;
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 3500);
}
const fail = (e) => toast(`${e.message}${e.code ? ` [${e.status} ${e.code}]` : ''}`, true);

const STATUS_LABEL = { REQUESTED: '승인 대기', RENTED: '대여 확정', RETURNED: '반납 완료', CANCELLED: '취소', REJECTED: '거절' };
function badge(r) {
  if (r.status === 'RENTED') {
    const t = todayKst();
    if (r.endDate < t) return '<span class="badge b-OVERDUE">연체</span>';
    if (r.startDate > t) return '<span class="badge b-RENTED">대여 예정</span>';
    return '<span class="badge b-RENTED">대여 중</span>';
  }
  return `<span class="badge b-${r.status}">${STATUS_LABEL[r.status]}</span>`;
}

// ---------- 인증 ----------
document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-auth]').forEach((x) => x.classList.toggle('active', x === b));
  $('#loginForm').classList.toggle('hidden', b.dataset.auth !== 'login');
  $('#signupForm').classList.toggle('hidden', b.dataset.auth !== 'signup');
}));
$('#loginForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    const r = await api('POST', '/api/auth/login', { username: f.get('username'), password: f.get('password') });
    token = r.accessToken; sessionStorage.setItem('token', token);
    ev.target.reset();
    await start();
  } catch (e) { fail(e); }
});
$('#signupForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(ev.target));
  try {
    await api('POST', '/api/auth/signup', f);
    toast('가입했습니다. 로그인하세요.');
    ev.target.reset();
    document.querySelector('[data-auth="login"]').click();
    $('#loginForm [name=username]').value = f.username;
  } catch (e) { fail(e); }
});
function logout() {
  token = null; me = null; sessionStorage.removeItem('token');
  $('#appView').classList.add('hidden'); $('#authView').classList.remove('hidden'); $('#who').innerHTML = '';
}

async function start() {
  if (!token) return;
  try { me = await api('GET', '/api/me'); } catch { return logout(); }
  $('#authView').classList.add('hidden'); $('#appView').classList.remove('hidden');
  $('#who').innerHTML = `<span>${esc(me.name)} (${me.role === 'MANAGER' ? '담당자' : '학생'})</span>
    <button id="refreshBtn">최신 정보 새로고침</button><button id="logoutBtn">로그아웃</button>`;
  $('#logoutBtn').onclick = logout;
  $('#refreshBtn').onclick = () => render();
  const tabs = me.role === 'MANAGER'
    ? [['requests', '신청 관리'], ['equipAdmin', '장비 관리']]
    : [['equipment', '장비 목록·신청'], ['mine', '내 대여']];
  tab = tabs[0][0];
  $('#mainTabs').innerHTML = tabs.map(([k, l]) => `<button class="tab" data-tab="${k}">${l}</button>`).join('');
  document.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; render(); });
  render();
}

// 10주차: 응답이 늦게 도착해도 가장 최근에 요청한 화면만 반영한다.
let renderSeq = 0;
async function render() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const my = ++renderSeq;
  const latest = () => my === renderSeq;
  $('#status').textContent = '불러오는 중…';
  try { await VIEWS[tab]($('#panel'), latest); } catch (e) { if (latest()) fail(e); }
  finally { if (latest()) $('#status').textContent = ''; }
}
// 요청 중에는 누른 버튼을 비활성화해 같은 요청이 두 번 가지 않게 한다(중복 클릭 방지).
async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { fail(e); } finally { btn.disabled = false; }
}

// ---------- 공용 대화상자 ----------
function dialog(html, onSubmit) {
  const d = $('#dlg'), f = $('#dlgForm');
  f.innerHTML = html + '<div class="row"><button value="cancel" formnovalidate>닫기</button>' +
    (onSubmit ? '<button class="primary" value="ok">확인</button>' : '') + '</div>';
  f.onsubmit = async (ev) => {
    if (ev.submitter?.value !== 'ok') return;
    ev.preventDefault();
    const ok = ev.submitter;
    if (ok.disabled) return;
    ok.disabled = true;
    try { await onSubmit(new FormData(f)); d.close(); render(); } catch (e) { fail(e); } finally { ok.disabled = false; }
  };
  d.showModal();
}
async function showHistory(id) {
  try {
    const h = await api('GET', `/api/rentals/${id}/history`);
    const ACT = { REQUEST: '신청', UPDATE: '수정', CANCEL: '취소', APPROVE: '승인', REJECT: '거절', AUTO_REJECT: '자동 거절', RETURN: '반납' };
    dialog(`<h3>신청 #${id} 변경 이력</h3><ol class="hist">${h.map((x) =>
      `<li><b>${ACT[x.action]}</b> ${esc(x.fromStatus ?? '없음')} → ${esc(x.toStatus)} · ${esc(x.actorName)}
       · ${new Date(x.createdAt).toLocaleString('ko-KR')}${x.note ? `<br><small>${esc(x.note)}</small>` : ''}
       ${x.causeHistoryId ? `<br><small>원인 이력 #${x.causeHistoryId}</small>` : ''} <small>(이력 #${x.id})</small></li>`).join('')}</ol>`);
  } catch (e) { fail(e); }
}
function periodFields(s = addDays(todayKst(), 1), e = addDays(todayKst(), 2), purpose = '') {
  return `<label>시작일<input type="date" name="startDate" value="${s}" required></label>
    <label>종료일 <small>최대 14일</small><input type="date" name="endDate" value="${e}" required></label>
    <label>사용 목적<input name="purpose" value="${esc(purpose)}" required></label>`;
}

// ---------- 학생 화면 ----------
const VIEWS = {
  async equipment(el, latest) {
    const list = await api('GET', '/api/equipment');
    if (!latest()) return;
    el.innerHTML = `<div class="toolbar"><h2>대여 가능한 장비</h2></div><div class="grid">${list.map((e) => `
      <div class="card equip"><span class="cat">${esc(e.category)}</span><h3>${esc(e.name)}</h3><p>${esc(e.description)}</p>
      <div class="booked">확정된 대여: ${e.booked.length ? e.booked.map((b) => `${b.startDate}~${b.endDate}`).join(', ') : '없음'}
        · 대기 ${e.pendingCount}건</div>
      <button class="primary" data-req="${e.id}" data-name="${esc(e.name)}">대여 신청</button></div>`).join('')}</div>`;
    el.querySelectorAll('[data-req]').forEach((b) => b.onclick = () => dialog(
      `<h3>${esc(b.dataset.name)} 대여 신청</h3>${periodFields()}`,
      async (f) => {
        await api('POST', '/api/rentals', { equipmentId: Number(b.dataset.req), startDate: f.get('startDate'), endDate: f.get('endDate'), purpose: f.get('purpose') });
        toast('신청했습니다. 담당자 승인을 기다리세요.');
        tab = 'mine';
      }));
  },
  async mine(el, latest) {
    const list = await api('GET', '/api/rentals/mine');
    if (!latest()) return;
    el.innerHTML = `<div class="toolbar"><h2>내 대여</h2></div>` + (list.length ? `<table><thead><tr>
      <th>#</th><th>장비</th><th>기간</th><th>목적</th><th>상태</th><th></th></tr></thead><tbody>${list.map((r) => `<tr>
      <td>${r.id}</td><td>${esc(r.equipmentName)}</td><td>${r.startDate} ~ ${r.endDate}</td><td>${esc(r.purpose)}</td><td>${badge(r)}</td>
      <td><div class="actions">${r.status === 'REQUESTED' ? `<button data-edit="${r.id}">수정</button><button class="danger" data-cancel="${r.id}">취소</button>` : ''}
      <button data-hist="${r.id}">이력</button></div></td></tr>`).join('')}</tbody></table>` : '<p class="empty">신청 내역이 없습니다.</p>');
    el.querySelectorAll('[data-hist]').forEach((b) => b.onclick = () => showHistory(b.dataset.hist));
    el.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => busy(b, async () => {
      await api('POST', `/api/rentals/${b.dataset.cancel}/cancel`); toast('신청을 취소했습니다.'); render();
    }));
    el.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
      const r = list.find((x) => x.id === Number(b.dataset.edit));
      dialog(`<h3>신청 #${r.id} 수정</h3>${periodFields(r.startDate, r.endDate, r.purpose)}`, async (f) => {
        await api('PATCH', `/api/rentals/${r.id}`, { startDate: f.get('startDate'), endDate: f.get('endDate'), purpose: f.get('purpose') });
        toast('수정했습니다.');
      });
    });
  },

  // ---------- 담당자 화면 ----------
  async requests(el, latest) {
    const st = VIEWS.requests.state ??= { status: 'REQUESTED', q: '', page: 1, size: 10 };
    const qs = new URLSearchParams({ q: st.q, page: st.page, size: st.size });
    if (st.status) qs.set('status', st.status);
    const data = await api('GET', '/api/rentals?' + qs);
    if (!latest()) return;
    st.page = data.page; // 서버가 범위를 넘은 page를 마지막 페이지로 보정한 값
    const list = data.items;
    el.innerHTML = `<div class="toolbar"><h2>대여 신청 관리</h2>
      <input id="q" placeholder="신청자·아이디·장비·목적 검색" value="${esc(st.q)}">
      <select id="flt">${[['REQUESTED', '승인 대기'], ['RENTED', '대여 확정·연체'], ['RETURNED', '반납 완료'], ['REJECTED', '거절'], ['CANCELLED', '취소'], ['', '전체']]
        .map(([v, l]) => `<option value="${v}" ${v === st.status ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` +
      (list.length ? `<table><thead><tr><th>#</th><th>신청자</th><th>장비</th><th>기간</th><th>목적</th><th>상태</th><th></th></tr></thead><tbody>${list.map((r) => `<tr>
      <td>${r.id}</td><td>${esc(r.userName)}<br><small>${esc(r.username)}</small></td><td>${esc(r.equipmentName)}</td>
      <td>${r.startDate} ~ ${r.endDate}</td><td>${esc(r.purpose)}</td><td>${badge(r)}</td><td><div class="actions">
      ${r.status === 'REQUESTED' ? `<button class="primary" data-approve="${r.id}">승인</button><button class="danger" data-reject="${r.id}">거절</button>` : ''}
      ${r.status === 'RENTED' ? `<button class="primary" data-return="${r.id}">반납 확인</button>` : ''}
      <button data-hist="${r.id}">이력</button></div></td></tr>`).join('')}</tbody></table>`
        : `<p class="empty">${st.q ? '검색 결과가 없습니다. 검색어나 상태를 바꿔 보세요.' : '해당하는 신청이 없습니다.'}</p>`) +
      `<div class="pager"><button id="prev" ${data.page <= 1 ? 'disabled' : ''}>이전</button>
        <span>${data.page} / ${data.totalPages} 페이지 · 총 ${data.total}건</span>
        <button id="next" ${data.page >= data.totalPages ? 'disabled' : ''}>다음</button></div>`;
    // 9주차: 조건(검색어·상태)이 바뀌면 1페이지부터, 입력은 300ms 디바운스
    $('#flt').onchange = (e) => { st.status = e.target.value; st.page = 1; render(); };
    let timer;
    $('#q').oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { st.q = e.target.value.trim(); st.page = 1; render().then(() => { const q = $('#q'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }); }, 300); };
    $('#prev').onclick = () => { st.page -= 1; render(); };
    $('#next').onclick = () => { st.page += 1; render(); };
    el.querySelectorAll('[data-hist]').forEach((b) => b.onclick = () => showHistory(b.dataset.hist));
    el.querySelectorAll('[data-approve]').forEach((b) => b.onclick = () => busy(b, async () => {
      const r = await api('POST', `/api/rentals/${b.dataset.approve}/approve`);
      toast(`승인했습니다.${r.autoRejected.length ? ` 기간이 겹친 신청 #${r.autoRejected.join(', #')}은(는) 자동 거절되었습니다.` : ''}`);
      render();
    }));
    el.querySelectorAll('[data-return]').forEach((b) => b.onclick = () => busy(b, async () => {
      await api('POST', `/api/rentals/${b.dataset.return}/return`); toast('반납을 확인했습니다.'); render();
    }));
    el.querySelectorAll('[data-reject]').forEach((b) => b.onclick = () => dialog(
      `<h3>신청 #${b.dataset.reject} 거절</h3><label>거절 사유 <small>2~200자</small><input name="reason" required></label>`,
      async (f) => { await api('POST', `/api/rentals/${b.dataset.reject}/reject`, { reason: f.get('reason') }); toast('거절했습니다.'); }));
  },
  async equipAdmin(el, latest) {
    const list = await api('GET', '/api/equipment');
    if (!latest()) return;
    el.innerHTML = `<div class="toolbar"><h2>장비 관리</h2><button class="primary" id="addEq">장비 등록</button></div>
      <table><thead><tr><th>#</th><th>이름</th><th>분류</th><th>설명</th><th>상태</th><th></th></tr></thead><tbody>${list.map((e) => `<tr>
      <td>${e.id}</td><td>${esc(e.name)}</td><td>${esc(e.category)}</td><td>${esc(e.description)}</td>
      <td><span class="badge b-${e.status}">${e.status === 'ACTIVE' ? '사용 가능' : '비활성'}</span><br><small>대기 ${e.pendingCount}건</small></td>
      <td><div class="actions"><button data-edit="${e.id}">수정</button>
      ${e.status === 'ACTIVE' ? `<button class="danger" data-off="${e.id}">비활성화</button>` : `<button data-on="${e.id}">활성화</button>`}</div></td></tr>`).join('')}</tbody></table>
      <p class="hint">장비는 대여 기록과 연결되어 있어 삭제하지 않고 비활성화합니다. 비활성화하면 대기 중인 신청은 자동 거절됩니다.</p>`;
    const form = (e = {}) => `<label>장비 이름<input name="name" value="${esc(e.name)}" required></label>
      <label>분류<input name="category" value="${esc(e.category)}" required></label>
      <label>설명<input name="description" value="${esc(e.description)}"></label>`;
    $('#addEq').onclick = () => dialog('<h3>장비 등록</h3>' + form(), async (f) => {
      await api('POST', '/api/equipment', Object.fromEntries(f)); toast('등록했습니다.');
    });
    el.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
      const e = list.find((x) => x.id === Number(b.dataset.edit));
      dialog(`<h3>장비 #${e.id} 수정</h3>` + form(e), async (f) => {
        await api('PATCH', `/api/equipment/${e.id}`, Object.fromEntries(f)); toast('수정했습니다.');
      });
    });
    el.querySelectorAll('[data-off]').forEach((b) => b.onclick = () => busy(b, async () => {
      const r = await api('POST', `/api/equipment/${b.dataset.off}/deactivate`);
      toast(`비활성화했습니다.${r.autoRejected.length ? ` 대기 신청 ${r.autoRejected.length}건 자동 거절.` : ''}`); render();
    }));
    el.querySelectorAll('[data-on]').forEach((b) => b.onclick = () => busy(b, async () => {
      await api('POST', `/api/equipment/${b.dataset.on}/activate`); toast('활성화했습니다.'); render();
    }));
  }
};

start();
