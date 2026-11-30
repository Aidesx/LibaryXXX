import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { makePool, transaction } from '../server/db/index.js';
import { hashPassword } from '../server/modules/auth/index.js';

export async function setup(pool, password, adminPassword = password) {
  if (!password || password.length < 8) throw new Error('Đặt DEMO_PASSWORD tối thiểu 8 ký tự trong .env');
  if (!adminPassword || adminPassword.length < 8) throw new Error('Đặt ADMIN_PASSWORD tối thiểu 8 ký tự trong .env');
  for (const file of ['05_schema.sql','06_sessions.sql','07_reader_portal.sql','08_outbox.sql','09_profile.sql','10_metadata_detail.sql','11_copies.sql','12_loan_lifecycle.sql','13_book_detail.sql','14_renewal.sql','15_fines.sql','16_config.sql','17_lost_overdue.sql','18_email.sql','19_audit.sql','20_stock_check.sql','21_news.sql','22_reservation_expiry.sql','23_social.sql','24_metadata_detail2.sql','25_lock_reason.sql','26_review_moderation.sql','27_auth_code_rules.sql','28_lost_report_request.sql','29_notification_ref.sql']) {
    const source = await readFile(new URL(file,import.meta.url),'utf8');
    for (const sql of source.replace(/^--.*$/gm,'').split(';').map(s => s.trim()).filter(Boolean)) {
      const stmt = sql.replace(/^CREATE TABLE (?!IF NOT EXISTS)/i,'CREATE TABLE IF NOT EXISTS ');
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          await pool.query(stmt);
          break;
        } catch (error) {
          if (error?.code === 'ER_LOCK_DEADLOCK' || error?.errno === 1213) {
            await new Promise(r => setTimeout(r, 50 * (attempt + 1)));
            if (attempt === 4) throw error;
            continue;
          }
          if (!['ER_DUP_FIELDNAME','ER_DUP_KEYNAME','ER_CANT_CREATE_TABLE','ER_FK_DUP_NAME'].includes(error?.code) && ![1060,1061,1005,1826].includes(error?.errno)) throw error;
          break;
        }
      }
    }
  }
  await transaction(pool,async db => {
    const demoHash = await hashPassword(password);
    const adminHash = adminPassword===password?demoHash:await hashPassword(adminPassword);
    await db.execute(
      "INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro) VALUES ('thuthu',?,'Thủ thư Minh An','THU_THU') ON DUPLICATE KEY UPDATE maND=maND",
      [demoHash]
    );
    await db.execute(
      "INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro) VALUES ('admin',?,'Quản trị thư viện','ADMIN') ON DUPLICATE KEY UPDATE maND=maND",
      [adminHash]
    );
    await db.query("INSERT IGNORE INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES ('DG01','Nguyễn Minh Anh','HOAT_DONG'),('DG02','Lê Gia Huy','HOAT_DONG'),('DG03','Trần Thanh An','KHOA')");
    await db.query("INSERT IGNORE INTO TheLoai(tenTL) VALUES ('Văn học')");
    const [[genre]] = await db.execute("SELECT maTL FROM TheLoai WHERE tenTL='Văn học'");
    const titles = [['S01','Dế Mèn phiêu lưu ký','Tô Hoài','A1',1],['S02','Mắt biếc','Nguyễn Nhật Ánh','A2',1],['S03','Đất rừng phương Nam','Đoàn Giỏi','B1',0],['S04','Quê nội','Võ Quảng','B2',3]];
    for (const [id,title,author,shelf,available] of titles) {
      await db.execute('INSERT INTO TacGia(tenTG) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM TacGia WHERE tenTG=?)',[author,author]);
      const [[writer]] = await db.execute('SELECT maTG FROM TacGia WHERE tenTG=? ORDER BY maTG LIMIT 1',[author]);
      await db.execute('INSERT IGNORE INTO Sach(maSach,tenSach,maTL,maTG,viTriKe,soLuongTong,soLuongCon) VALUES (?,?,?,?,?,?,?)',[id,title,genre.maTL,writer.maTG,shelf,Math.max(1,available),available]);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = makePool();
  try { await setup(pool,process.env.DEMO_PASSWORD,process.env.ADMIN_PASSWORD || process.env.DEMO_PASSWORD); console.log('Đã chuẩn bị CSDL thư viện.'); }
  finally { await pool.end(); }
}
