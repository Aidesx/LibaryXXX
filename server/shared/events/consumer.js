import { fetchPendingEvents, markEventProcessed, markEventFailed } from './outbox.js';

async function loadBookForReadModel(db, maSach) {
  const [[row]] = await db.execute(
    `SELECT s.maSach,s.tenSach,t.tenTG,l.tenTL,s.soLuongTong,s.soLuongCon
     FROM Sach s JOIN TacGia t USING(maTG) JOIN TheLoai l USING(maTL)
     WHERE s.maSach=?`,
    [maSach]
  );
  if (!row) return null;
  const [[reserved]] = await db.execute(
    "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai='SAN_SANG'",
    [maSach]
  );
  return {
    maSach: row.maSach,
    tenSach: row.tenSach,
    tenTG: row.tenTG,
    tenTL: row.tenTL,
    soLuongTong: Number(row.soLuongTong),
    soLuongCon: Number(row.soLuongCon),
    banSanSang: Math.max(0, Number(row.soLuongCon) - Number(reserved.total))
  };
}

async function handleBookChanged(db, payload) {
  const maSach = payload?.maSach;
  if (!maSach) return;
  const book = await loadBookForReadModel(db, maSach);
  if (!book) return;
  await db.execute(
    `INSERT INTO CatalogReadModel(maSach,tenSach,tenTG,tenTL,soLuongTong,soLuongCon,banSanSang)
     VALUES (?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE
       tenSach=VALUES(tenSach),
       tenTG=VALUES(tenTG),
       tenTL=VALUES(tenTL),
       soLuongTong=VALUES(soLuongTong),
       soLuongCon=VALUES(soLuongCon),
       banSanSang=VALUES(banSanSang)`,
    [book.maSach, book.tenSach, book.tenTG, book.tenTL, book.soLuongTong, book.soLuongCon, book.banSanSang]
  );
}

async function loadHoldCounts(db, maSach) {
  const [[cho]] = await db.execute(
    "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai='CHO_SACH'",
    [maSach]
  );
  const [[san]] = await db.execute(
    "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai='SAN_SANG'",
    [maSach]
  );
  return { soCho: Number(cho.total), soSanSang: Number(san.total) };
}

async function handleHoldChanged(db, payload) {
  const maSach = payload?.maSach;
  if (!maSach) return;
  const counts = await loadHoldCounts(db, maSach);
  await db.execute(
    `INSERT INTO HoldQueueReadModel(maSach,soCho,soSanSang)
     VALUES (?,?,?)
     ON DUPLICATE KEY UPDATE
       soCho=VALUES(soCho),
       soSanSang=VALUES(soSanSang)`,
    [maSach, counts.soCho, counts.soSanSang]
  );
}

export async function backfillReadModels(pool) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    await db.execute('DELETE FROM CatalogReadModel');
    await db.execute('DELETE FROM HoldQueueReadModel');
    const [books] = await db.execute(
      `SELECT s.maSach FROM Sach s`
    );
    for (const row of books) {
      await handleBookChanged(db, { maSach: row.maSach });
    }
    const [holds] = await db.execute(
      `SELECT DISTINCT maSach FROM YeuCauGiuSach`
    );
    for (const row of holds) {
      await handleHoldChanged(db, { maSach: row.maSach });
    }
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

export async function processOutboxOnce(pool, handlers = {}) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const events = await fetchPendingEvents(db, 100);
    for (const event of events) {
      try {
        const payload = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
        if (handlers[event.loaiSuKien]) {
          await handlers[event.loaiSuKien](db, payload, event);
        } else if (event.loaiSuKien.startsWith('Book')) {
          await handleBookChanged(db, payload);
        } else if (event.loaiSuKien.startsWith('Hold')) {
          await handleHoldChanged(db, payload);
        }
        await markEventProcessed(db, event.maSuKien);
      } catch (error) {
        await markEventFailed(db, event.maSuKien, error);
      }
    }
    await db.commit();
    return events.length;
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    db.release();
  }
}

export function startOutboxWorker(pool, handlers, intervalMs = 5000) {
  const timer = setInterval(() => {
    processOutboxOnce(pool, handlers).catch(error => console.error('Outbox worker error:', error.message));
  }, intervalMs);
  return timer;
}