// Service: 업무 규칙. "누가 · 어떤 대상 · 어떤 상태"를 확인한 뒤에만 Repository로 저장한다(11주차).
// 모든 변경은 transaction() 안에서 "검사 → 저장 → 이력"을 한 번에 처리한다.
// 검사에서 throw하면 저장 전에 ROLLBACK되므로 거절된 요청은 데이터를 바꾸지 않는다.
import { transaction } from './db.js';
import { forbidden, notFound, conflict } from './errors.js';

// 서비스 기준 날짜는 서버 처리 시각의 한국 시간(Asia/Seoul, UTC+9) YYYY-MM-DD
export function today() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
export const MAX_RENTAL_DAYS = 14;

const isManager = (u) => u.role === 'MANAGER';
const isStudent = (u) => u.role === 'STUDENT';

export function createService(repo) {
  const db = repo.db;

  function requireRental(id) {
    const r = repo.rental(id);
    if (!r) throw notFound('대여 신청');
    return r;
  }
  function requireEquipment(id) {
    const e = repo.equipment(id);
    if (!e) throw notFound('장비');
    return e;
  }
  function requireManager(actor) {
    if (!isManager(actor)) throw forbidden('담당자만 할 수 있는 작업입니다.');
  }
  function requireOwnerOrManager(actor, r) {
    if (!isManager(actor) && r.userId !== actor.id) throw forbidden();
  }

  // 신청·수정에 공통으로 적용하는 기간 규칙
  function checkPeriodRules(actor, equipmentId, startDate, endDate, excludeId = 0) {
    if (startDate < today()) throw conflict('INVALID_PERIOD', '시작일은 오늘 이후여야 합니다.');
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1;
    if (days > MAX_RENTAL_DAYS) throw conflict('INVALID_PERIOD', `대여 기간은 최대 ${MAX_RENTAL_DAYS}일입니다.`);
    // 같은 학생이 같은 장비를 겹치는 기간으로 두 번 신청하는 것(중복 요청)을 막는다.
    if (repo.findOwnOverlap(actor.id, equipmentId, startDate, endDate, excludeId)) {
      throw conflict('DUPLICATE_REQUEST', '같은 장비에 겹치는 기간의 신청이 이미 있습니다.');
    }
    // 이미 승인(대여 확정)된 기간과 겹치면 신청할 수 없다.
    if (repo.findBookedOverlap(equipmentId, startDate, endDate, excludeId)) {
      throw conflict('PERIOD_UNAVAILABLE', '해당 기간에는 이미 대여가 확정되어 있습니다.');
    }
  }

  return {
    // ---------- 장비 ----------
    listEquipment(actor) {
      return repo.equipmentList(!isManager(actor));
    },
    createEquipment(actor, { name, category, description = '' }) {
      requireManager(actor);
      return transaction(db, () => repo.equipment(repo.insertEquipment({ name, category, description })));
    },
    updateEquipment(actor, id, patch) {
      return transaction(db, () => {
        const e = requireEquipment(id);
        requireManager(actor);
        repo.updateEquipment(id, {
          name: patch.name ?? e.name, category: patch.category ?? e.category, description: patch.description ?? e.description
        });
        return repo.equipment(id);
      });
    },
    // 장비는 대여 기록과 연결되어 있어 삭제하지 않고 비활성화한다.
    // 비활성화하면 대기 중인 신청은 같은 트랜잭션에서 모두 자동 거절한다.
    deactivateEquipment(actor, id) {
      return transaction(db, () => {
        const e = requireEquipment(id);
        requireManager(actor);
        if (e.status === 'INACTIVE') throw conflict('INVALID_STATE', '이미 비활성화된 장비입니다.');
        if (repo.hasBooked(id)) throw conflict('EQUIPMENT_IN_USE', '대여 중이거나 대여가 확정된 건이 있어 비활성화할 수 없습니다.');
        repo.setEquipmentStatus(id, 'INACTIVE');
        const pending = repo.pendingOfEquipment(id);
        for (const p of pending) {
          repo.setRentalStatus(p.id, 'REJECTED');
          repo.addHistory({ rentalId: p.id, actorId: actor.id, action: 'AUTO_REJECT', from: 'REQUESTED', to: 'REJECTED',
            note: '장비 비활성화로 자동 거절' });
        }
        return { equipment: repo.equipment(id), autoRejected: pending.map((p) => p.id) };
      });
    },
    activateEquipment(actor, id) {
      return transaction(db, () => {
        const e = requireEquipment(id);
        requireManager(actor);
        if (e.status === 'ACTIVE') throw conflict('INVALID_STATE', '이미 사용 가능한 장비입니다.');
        repo.setEquipmentStatus(id, 'ACTIVE');
        return repo.equipment(id);
      });
    },

    // ---------- 대여 조회 ----------
    myRentals: (actor) => repo.rentalsOfUser(actor.id),
    searchRentals(actor, query) {
      requireManager(actor);
      return repo.searchRentals(query);
    },
    getRental(actor, id) {
      const r = requireRental(id);
      requireOwnerOrManager(actor, r);
      return r;
    },
    history(actor, id) {
      const r = requireRental(id);
      requireOwnerOrManager(actor, r);
      return repo.history(id);
    },

    // ---------- 대여 상태 변경 ----------
    // 신청: 학생 → REQUESTED
    requestRental(actor, { equipmentId, startDate, endDate, purpose }) {
      return transaction(db, () => {
        const e = requireEquipment(equipmentId);
        if (!isStudent(actor)) throw forbidden('학생만 대여를 신청할 수 있습니다.');
        if (e.status !== 'ACTIVE') throw conflict('EQUIPMENT_INACTIVE', '현재 대여할 수 없는 장비입니다.');
        // 연체 중(반납 예정일이 지났는데 반납하지 않음)이면 새 신청을 받지 않는다.
        if (repo.hasOverdue(actor.id, today())) {
          throw conflict('OVERDUE', '연체 중인 대여가 있어 새로 신청할 수 없습니다. 먼저 반납하세요.');
        }
        checkPeriodRules(actor, equipmentId, startDate, endDate);
        const id = repo.insertRental({ equipmentId, userId: actor.id, startDate, endDate, purpose });
        repo.addHistory({ rentalId: id, actorId: actor.id, action: 'REQUEST', to: 'REQUESTED', note: `${startDate}~${endDate}` });
        return repo.rental(id);
      });
    },
    // 수정: 신청한 학생 본인, REQUESTED 상태에서만
    updateRental(actor, id, patch) {
      return transaction(db, () => {
        const r = requireRental(id);
        if (r.userId !== actor.id) throw forbidden('본인의 신청만 수정할 수 있습니다.');
        if (r.status !== 'REQUESTED') throw conflict('INVALID_STATE', '대기 중인 신청만 수정할 수 있습니다.');
        const s = patch.startDate ?? r.startDate, en = patch.endDate ?? r.endDate;
        if (s > en) throw conflict('INVALID_PERIOD', '종료일은 시작일 이후여야 합니다.');
        checkPeriodRules(actor, r.equipmentId, s, en, r.id);
        repo.updateRental(id, { startDate: s, endDate: en, purpose: patch.purpose ?? r.purpose });
        repo.addHistory({ rentalId: id, actorId: actor.id, action: 'UPDATE', from: 'REQUESTED', to: 'REQUESTED', note: `${s}~${en}` });
        return repo.rental(id);
      });
    },
    // 취소: 신청한 학생 본인, REQUESTED 상태에서만 (대여 확정 후에는 담당자 반납 처리)
    cancelRental(actor, id) {
      return transaction(db, () => {
        const r = requireRental(id);
        if (r.userId !== actor.id) throw forbidden('본인의 신청만 취소할 수 있습니다.');
        if (r.status !== 'REQUESTED') throw conflict('INVALID_STATE', '대기 중인 신청만 취소할 수 있습니다.');
        repo.setRentalStatus(id, 'CANCELLED');
        repo.addHistory({ rentalId: id, actorId: actor.id, action: 'CANCEL', from: 'REQUESTED', to: 'CANCELLED' });
        return repo.rental(id);
      });
    },
    // 승인: 담당자, REQUESTED → RENTED. 확정된 기간과 겹치면 거절.
    // 승인되면 같은 장비·겹치는 기간의 다른 대기 신청을 같은 트랜잭션에서 자동 거절한다.
    approveRental(actor, id) {
      return transaction(db, () => {
        const r = requireRental(id);
        requireManager(actor);
        if (r.status !== 'REQUESTED') throw conflict('INVALID_STATE', '대기 중인 신청만 승인할 수 있습니다.');
        if (repo.equipment(r.equipmentId).status !== 'ACTIVE') throw conflict('EQUIPMENT_INACTIVE', '비활성화된 장비입니다.');
        if (r.endDate < today()) throw conflict('REQUEST_EXPIRED', '대여 종료일이 이미 지난 신청입니다.');
        const clash = repo.findBookedOverlap(r.equipmentId, r.startDate, r.endDate, id);
        if (clash) throw conflict('PERIOD_CONFLICT', `이미 승인된 대여(#${clash.id})와 기간이 겹칩니다.`);

        repo.setRentalStatus(id, 'RENTED');
        const approveHistoryId = repo.addHistory({ rentalId: id, actorId: actor.id, action: 'APPROVE', from: 'REQUESTED', to: 'RENTED' });
        const losers = repo.pendingOverlaps(r.equipmentId, r.startDate, r.endDate, id);
        for (const l of losers) {
          repo.setRentalStatus(l.id, 'REJECTED');
          repo.addHistory({ rentalId: l.id, actorId: actor.id, action: 'AUTO_REJECT', from: 'REQUESTED', to: 'REJECTED',
            note: `같은 기간의 신청 #${id}이(가) 승인됨`, causeId: approveHistoryId });
        }
        return { rental: repo.rental(id), autoRejected: losers.map((l) => l.id) };
      });
    },
    // 거절: 담당자, REQUESTED → REJECTED, 사유 필수
    rejectRental(actor, id, reason) {
      return transaction(db, () => {
        const r = requireRental(id);
        requireManager(actor);
        if (r.status !== 'REQUESTED') throw conflict('INVALID_STATE', '대기 중인 신청만 거절할 수 있습니다.');
        repo.setRentalStatus(id, 'REJECTED');
        repo.addHistory({ rentalId: id, actorId: actor.id, action: 'REJECT', from: 'REQUESTED', to: 'REJECTED', note: reason });
        return repo.rental(id);
      });
    },
    // 반납 확인: 담당자, RENTED → RETURNED
    returnRental(actor, id) {
      return transaction(db, () => {
        const r = requireRental(id);
        requireManager(actor);
        if (r.status !== 'RENTED') throw conflict('INVALID_STATE', '대여 중인 건만 반납 처리할 수 있습니다.');
        const late = r.endDate < today();
        repo.setRentalStatus(id, 'RETURNED');
        repo.addHistory({ rentalId: id, actorId: actor.id, action: 'RETURN', from: 'RENTED', to: 'RETURNED',
          note: late ? '연체 반납' : '정상 반납' });
        return repo.rental(id);
      });
    }
  };
}
