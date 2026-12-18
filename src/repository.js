// Repository: SQL로 데이터를 읽고 쓰는 일만 담당한다. 권한·상태 같은 업무 규칙은 판단하지 않는다(12주차 계층 분리).
const RENTAL_SELECT = `SELECT r.id, r.equipment_id AS equipmentId, e.name AS equipmentName, e.category,
  r.user_id AS userId, u.name AS userName, u.username, r.start_date AS startDate, r.end_date AS endDate,
  r.purpose, r.status, r.returned_at AS returnedAt, r.created_at AS createdAt, r.updated_at AS updatedAt
  FROM rentals r JOIN equipment e ON e.id = r.equipment_id JOIN users u ON u.id = r.user_id`;

const EQUIP_SELECT = `SELECT e.id, e.name, e.category, e.description, e.status,
  e.created_at AS createdAt, e.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM rentals r WHERE r.equipment_id = e.id AND r.status = 'REQUESTED') AS pendingCount,
  (SELECT json_group_array(json_object('startDate', r.start_date, 'endDate', r.end_date))
     FROM (SELECT start_date, end_date FROM rentals r WHERE r.equipment_id = e.id AND r.status = 'RENTED'
           ORDER BY start_date) r) AS bookedJson
  FROM equipment e`;

// 기간 겹침: [기존 시작 <= 새 끝] AND [새 시작 <= 기존 끝]
const OVERLAP = 'start_date <= ? AND ? <= end_date';

function shapeEquipment(e) {
  if (!e) return e;
  const { bookedJson, ...rest } = e;
  return { ...rest, booked: JSON.parse(bookedJson || '[]') };
}

export function createRepository(db) {
  const now = () => new Date().toISOString();
  return {
    db,
    // ---------- 장비 ----------
    equipment: (id) => shapeEquipment(db.prepare(EQUIP_SELECT + ' WHERE e.id = ?').get(id)),
    equipmentList: (activeOnly) =>
      db.prepare(EQUIP_SELECT + (activeOnly ? " WHERE e.status = 'ACTIVE'" : '') + ' ORDER BY e.id').all().map(shapeEquipment),
    insertEquipment({ name, category, description }) {
      return Number(db.prepare('INSERT INTO equipment(name, category, description) VALUES (?,?,?)')
        .run(name, category, description).lastInsertRowid);
    },
    updateEquipment(id, { name, category, description }) {
      db.prepare('UPDATE equipment SET name = ?, category = ?, description = ?, updated_at = ? WHERE id = ?')
        .run(name, category, description, now(), id);
    },
    setEquipmentStatus(id, status) {
      db.prepare('UPDATE equipment SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), id);
    },

    // ---------- 대여 조회 ----------
    rental: (id) => db.prepare(RENTAL_SELECT + ' WHERE r.id = ?').get(id),
    rentalsOfUser: (userId) => db.prepare(RENTAL_SELECT + ' WHERE r.user_id = ? ORDER BY r.id DESC').all(userId),
    // 담당자 목록: 검색(신청자·아이디·장비·목적) → 정렬 → 페이지 자르기 (9주차 순서)
    searchRentals({ status, q, page, size }) {
      const where = [], params = [];
      if (status) { where.push('r.status = ?'); params.push(status); }
      if (q) {
        where.push("(u.name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' OR e.name LIKE ? ESCAPE '\\' OR r.purpose LIKE ? ESCAPE '\\')");
        const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
        params.push(like, like, like, like);
      }
      const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
      const total = db.prepare(`SELECT COUNT(*) AS n FROM rentals r JOIN equipment e ON e.id = r.equipment_id
        JOIN users u ON u.id = r.user_id${w}`).get(...params).n;
      const totalPages = Math.max(1, Math.ceil(total / size));
      const safePage = Math.min(page, totalPages);
      const items = db.prepare(RENTAL_SELECT + w + ' ORDER BY r.start_date, r.id LIMIT ? OFFSET ?')
        .all(...params, size, (safePage - 1) * size);
      return { items, page: safePage, size, total, totalPages };
    },
    history(rentalId) {
      return db.prepare(`SELECT h.id, h.rental_id AS rentalId, h.actor_id AS actorId, u.name AS actorName, h.action,
        h.from_status AS fromStatus, h.to_status AS toStatus, h.note, h.cause_history_id AS causeHistoryId,
        h.created_at AS createdAt FROM rental_history h JOIN users u ON u.id = h.actor_id
        WHERE h.rental_id = ? ORDER BY h.id`).all(rentalId);
    },

    // ---------- 규칙 판단에 쓰는 조회 ----------
    hasOverdue: (userId, today) =>
      !!db.prepare("SELECT 1 FROM rentals WHERE user_id = ? AND status = 'RENTED' AND end_date < ?").get(userId, today),
    findOwnOverlap: (userId, equipmentId, start, end, excludeId = 0) =>
      db.prepare(`SELECT id FROM rentals WHERE user_id = ? AND equipment_id = ? AND id <> ?
        AND status IN ('REQUESTED','RENTED') AND ${OVERLAP}`).get(userId, equipmentId, excludeId, end, start),
    findBookedOverlap: (equipmentId, start, end, excludeId = 0) =>
      db.prepare(`SELECT id FROM rentals WHERE equipment_id = ? AND id <> ? AND status = 'RENTED' AND ${OVERLAP}`)
        .get(equipmentId, excludeId, end, start),
    pendingOverlaps: (equipmentId, start, end, excludeId) =>
      db.prepare(`SELECT id FROM rentals WHERE equipment_id = ? AND id <> ? AND status = 'REQUESTED' AND ${OVERLAP}`)
        .all(equipmentId, excludeId, end, start),
    pendingOfEquipment: (equipmentId) =>
      db.prepare("SELECT id FROM rentals WHERE equipment_id = ? AND status = 'REQUESTED'").all(equipmentId),
    hasBooked: (equipmentId) =>
      !!db.prepare("SELECT 1 FROM rentals WHERE equipment_id = ? AND status = 'RENTED'").get(equipmentId),

    // ---------- 대여 저장 ----------
    insertRental({ equipmentId, userId, startDate, endDate, purpose }) {
      return Number(db.prepare('INSERT INTO rentals(equipment_id, user_id, start_date, end_date, purpose) VALUES (?,?,?,?,?)')
        .run(equipmentId, userId, startDate, endDate, purpose).lastInsertRowid);
    },
    updateRental(id, { startDate, endDate, purpose }) {
      db.prepare('UPDATE rentals SET start_date = ?, end_date = ?, purpose = ?, updated_at = ? WHERE id = ?')
        .run(startDate, endDate, purpose, now(), id);
    },
    setRentalStatus(id, status) {
      const t = now();
      if (status === 'RETURNED') {
        db.prepare("UPDATE rentals SET status = 'RETURNED', returned_at = ?, updated_at = ? WHERE id = ?").run(t, t, id);
      } else {
        db.prepare('UPDATE rentals SET status = ?, updated_at = ? WHERE id = ?').run(status, t, id);
      }
    },
    addHistory({ rentalId, actorId, action, from = null, to, note = null, causeId = null }) {
      return Number(db.prepare(`INSERT INTO rental_history(rental_id, actor_id, action, from_status, to_status, note, cause_history_id)
        VALUES (?,?,?,?,?,?,?)`).run(rentalId, actorId, action, from, to, note, causeId).lastInsertRowid);
    }
  };
}
