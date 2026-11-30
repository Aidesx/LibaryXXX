import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';
import { hashPassword } from '../server/modules/auth/index.js';

const database = process.env.TEST_DB_NAME || process.env.DB_NAME+'_test';
if (!database.endsWith('_test') || database===process.env.DB_NAME) throw new Error('Cần database kiểm thử riêng có hậu tố _test');
const pool=makePool(database);
const tag=randomUUID().slice(0,8).toUpperCase();
const card='D'+tag, other='E'+tag, readerCard='R'+tag, a='A'+tag, b='B'+tag, empty='Z'+tag;
const password=process.env.DEMO_PASSWORD;
let server, base, cookie, day='2026-11-01';
const call=async(path,method='GET',body,session=cookie)=>{
  const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',Cookie:session || ''},body:body?JSON.stringify(body):undefined});
  return {status:response.status,body:response.status===204?null:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
};
const loan=(sach,maDG=card,maYeuCau=randomUUID())=>call('/loans','POST',{maDG,maYeuCau,sach});
const giveBack=(id,sach)=>call('/loans/'+id+'/returns','POST',{sach});
async function stock(id) {
  const [[row]]=await pool.execute('SELECT soLuongCon FROM Sach WHERE maSach=?',[id]);
  return row.soLuongCon;
}
before(async()=>{
  await setup(pool,password);
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe) VALUES (?, 'Test A'),(?, 'Test B')",[card,other]);
  const [readerUser]=await pool.execute("INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro) VALUES (?,?,'Test Reader','DOC_GIA')",[tag,await hashPassword(password)]);
  await pool.execute('INSERT INTO DocGia(maDG,maND,tenTrenThe) VALUES (?,?,?)',[readerCard,readerUser.insertId,'Test Reader']);
  const [genre] = await pool.execute("INSERT INTO TheLoai(tenTL) VALUES (?)",['Test '+tag]);
  const [writer] = await pool.execute("INSERT INTO TacGia(tenTG) VALUES (?)",['Test '+tag]);
  for(const [id,qty] of [[a,1],[b,1],[empty,0]]) {
    await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,?,?)',[id,id,genre.insertId,writer.insertId,Math.max(1,qty),qty]);
  }
  server=createApp(pool,()=>day).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve)); base='http://127.0.0.1:'+server.address().port+'/api';
  const signed=await call('/session','POST',{username:'thuthu',password});
  assert.equal(signed.status,200); cookie=signed.cookie;
});
after(async()=>{
  if(server) await new Promise(resolve=>server.close(resolve));
  try {
    const like='%'+tag+'%';
    const [cards]=await pool.execute(
      'SELECT maDG FROM DocGia WHERE maDG IN (?,?,?,?) OR maND IN (SELECT maND FROM NguoiDung WHERE tenDangNhap LIKE ?)',
      [card,other,readerCard,'Q'+tag,like]
    );
    const cardIds=cards.map(row=>row.maDG);
    if(cardIds.length) {
      const marks=cardIds.map(()=>'?').join(',');
      await pool.execute(`DELETE c FROM ChiTietPhieuMuon c JOIN PhieuMuon p USING(maPhieu) WHERE p.maDG IN (${marks})`,cardIds);
      await pool.execute(`DELETE FROM YeuCauGiuSach WHERE maDG IN (${marks})`,cardIds);
      await pool.execute(`DELETE FROM PhieuMuon WHERE maDG IN (${marks})`,cardIds);
      await pool.execute(`DELETE FROM DocGia WHERE maDG IN (${marks})`,cardIds);
    }
    const books=[a,b,empty,'M'+tag,'H'+tag,'J'+tag];
    const bookMarks=books.map(()=>'?').join(',');
    await pool.execute(`DELETE FROM YeuCauGiuSach WHERE maSach IN (${bookMarks})`,books);
    await pool.execute(`DELETE FROM Sach WHERE maSach IN (${bookMarks})`,books);
    await pool.execute('DELETE FROM NguoiDung WHERE tenDangNhap LIKE ?',[like]);
    await pool.execute('DELETE FROM TacGia WHERE tenTG=?',['Test '+tag]);
    await pool.execute('DELETE FROM TheLoai WHERE tenTL=?',['Test '+tag]);
  } catch(error) {
    console.error('Không dọn được dữ liệu kiểm thử:',error.message);
  }
  await pool.end();
});

test('TC01 · đăng nhập, phân quyền và hết phiên sau đăng xuất',async()=>{
  assert.equal((await call('/loans','GET',null,'')).status,401);
  assert.equal((await call('/session','POST',{username:'thuthu',password:'wrong'})).status,401);
  const readerLogin=await call('/session','POST',{username:tag,password});
  assert.equal(readerLogin.status,200);
  assert.equal((await call('/reader/me','GET',null,readerLogin.cookie)).body.maDG,readerCard);
  assert.equal((await call('/loans','GET',null,readerLogin.cookie)).status,403);
  const second=await call('/session','POST',{username:'thuthu',password});
  assert.equal((await call('/session','DELETE',null,second.cookie)).status,204);
  assert.equal((await call('/loans','GET',null,second.cookie)).status,401);
});
test('TC02 · thẻ không tồn tại hoặc bị khóa sau lúc tra',async()=>{
  assert.equal((await loan([a],'NO'+tag)).status,404);
  assert.equal((await call('/readers/'+card)).status,200);
  await pool.execute("UPDATE DocGia SET trangThaiThe='KHOA' WHERE maDG=?",[card]);
  assert.equal((await loan([a])).status,409);
  await pool.execute("UPDATE DocGia SET trangThaiThe='HOAT_DONG' WHERE maDG=?",[card]);
  assert.equal(await stock(a),1);
});
test('TC03 · danh sách rỗng, trùng và rollback khi cuốn thứ hai hết',async()=>{
  for (const items of [[],[a,a]]) assert.equal((await loan(items)).status,400);
  assert.equal((await loan([a,empty])).status,409);
  const [[row]]=await pool.execute('SELECT COUNT(*) n FROM PhieuMuon WHERE maDG=?',[card]);
  assert.equal(Number(row.n),0); assert.equal(await stock(a),1);
});
test('TC04 · hai quầy tranh cuốn cuối',async()=>{
  const outcomes=await Promise.all([loan([a]),loan([a],other)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[201,409]);
  assert.equal(await stock(a),0);
  const winner=outcomes.find(r=>r.status===201);
  assert.equal((await giveBack(winner.body.maPhieu,[a])).status,200);
});
test('TC05 · gửi đồng thời cùng mã yêu cầu tạo đúng một phiếu',async()=>{
  const key=randomUUID();
  const outcomes=await Promise.all([loan([a],card,key),loan([a],card,key)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,201]);
  assert.equal(outcomes[0].body.maPhieu,outcomes[1].body.maPhieu);
  assert.equal((await loan([b],card,key)).status,409); assert.equal(await stock(a),0);
  assert.equal((await giveBack(outcomes[0].body.maPhieu,[a])).status,200);
});
test('TC06 · hai ngày trả, lịch sử và phí 6.000 đồng',async()=>{
  const {body}=await loan([a,b]); const id=body.maPhieu;
  day='2026-11-15'; const first=await giveBack(id,[a]);
  assert.equal(first.body.trangThai,'DANG_MUON'); assert.equal(first.body.phiLanNay,0);
  day='2026-11-18'; const open=await call('/loans/'+id);
  assert.equal(open.body.trangThai,'QUA_HAN'); assert.equal(open.body.items.find(x=>x.maSach===b).tienPhat,6000);
  assert.equal(open.body.tongPhat,0);
  const last=await giveBack(id,[b]); assert.equal(last.body.trangThai,'DA_TRA'); assert.equal(last.body.tongPhat,6000);
  assert.deepEqual(last.body.items.map(x=>x.ngayTra),['2026-11-15','2026-11-18']);
  assert.equal(await stock(a),1); assert.equal(await stock(b),1);
  day='2026-11-01';
});
test('TC07 · hai quầy trả một cuốn cùng lúc',async()=>{
  const {body}=await loan([a]);
  const outcomes=await Promise.all([giveBack(body.maPhieu,[a]),giveBack(body.maPhieu,[a])]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]); assert.equal(await stock(a),1);
});
test('TC08 · chọn lẫn sách đã trả và chưa trả, rollback toàn bộ',async()=>{
  const {body}=await loan([a,b]);
  assert.equal((await giveBack(body.maPhieu,[b])).status,200);
  assert.equal((await giveBack(body.maPhieu,[a,b])).status,409); assert.equal(await stock(a),0);
  assert.equal((await giveBack(body.maPhieu,[a])).status,200);
});
test('TC09 · biên đúng hạn và trễ một ngày',async()=>{
  const {body}=await loan([a,b]);
  day='2026-11-15'; assert.equal((await giveBack(body.maPhieu,[a])).body.phiLanNay,0);
  day='2026-11-16'; assert.equal((await giveBack(body.maPhieu,[b])).body.phiLanNay,2000);
  assert.equal((await call('/loans/'+body.maPhieu)).body.tongPhat,2000);
});

test('TC10 · trang quản trị chỉ dành cho Admin và CRUD sách bảo toàn số đang mượn',async()=>{
  assert.equal((await call('/admin/overview')).status,403);
  const logged=await call('/session','POST',{username:'admin',password});
  assert.equal(logged.status,200); const admin=logged.cookie;
  assert.equal((await call('/admin/overview','GET',null,admin)).status,200);
  const created=await call('/admin/books','POST',{maSach:'M'+tag,tenSach:'Book '+tag,tenTL:'Văn học',tenTG:'Author '+tag,soLuongTong:1},admin);
  assert.equal(created.status,201);
  const borrowed=await call('/loans','POST',{maDG:card,sach:['M'+tag],maYeuCau:randomUUID()},cookie);
  assert.equal(borrowed.status,201);
  assert.equal((await call('/admin/books/M'+tag,'PUT',{tenSach:'Book revised '+tag,tenTL:'Văn học',tenTG:'Author '+tag,soLuongTong:2},admin)).status,200);
  const book=(await call('/admin/books','GET',null,admin)).body.find(row=>row.maSach==='M'+tag);
  assert.equal(book.soLuongTong,2); assert.equal(book.soLuongCon,1);
  assert.equal((await call('/admin/books/M'+tag,'DELETE',null,admin)).status,409);
  assert.equal((await giveBack(borrowed.body.maPhieu,['M'+tag])).status,200);
  assert.equal((await call('/admin/books/M'+tag,'DELETE',null,admin)).status,409);
});

test('TC11 · Admin quản lý độc giả và tài khoản; thủ thư bị chặn',async()=>{
  const adminLogin=await call('/session','POST',{username:'admin',password}), admin=adminLogin.cookie;
  assert.equal((await call('/admin/users/'+adminLogin.body.maND,'DELETE',null,admin)).status,409);
  assert.equal((await call('/admin/users','GET',null,cookie)).status,403);
  const readerId='Q'+tag;
  assert.equal((await call('/admin/readers','POST',{maDG:readerId,tenTrenThe:'Reader '+tag},admin)).status,201);
  assert.equal((await call('/admin/readers/'+readerId,'PUT',{tenTrenThe:'Reader Updated '+tag,trangThaiThe:'KHOA'},admin)).status,200);
  assert.equal((await call('/readers/'+readerId,'GET',null,cookie)).body.trangThaiThe,'KHOA');
  assert.equal((await call('/admin/readers/'+readerId,'DELETE',null,admin)).status,204);
  const username='staff'+tag.toLowerCase();
  const created=await call('/admin/users','POST',{tenDangNhap:username,hoTen:'Staff '+tag,vaiTro:'THU_THU',matKhau:password},admin);
  assert.equal(created.status,201);
  assert.equal((await call('/admin/users/'+created.body.maND,'PUT',{tenDangNhap:username,hoTen:'Staff Updated '+tag,vaiTro:'THU_THU',matKhau:''},admin)).status,200);
  const staff=(await call('/session','POST',{username,password})); assert.equal(staff.status,200);
  assert.equal((await call('/loans','GET',null,staff.cookie)).status,200);
  assert.equal((await call('/admin/users/'+created.body.maND,'DELETE',null,admin)).status,204);
});

test('TC12 · độc giả đăng ký, giữ sách theo FIFO, nhận phiếu và theo dõi lịch sử',async()=>{
  day='2026-11-01';
  const usernameA='reader'+tag.toLowerCase(), usernameB='readerb'+tag.toLowerCase();
  const registeredA=await call('/register','POST',{hoTen:'Reader A '+tag,email:usernameA+'@test.local',tenDangNhap:usernameA,matKhau:password});
  const registeredB=await call('/register','POST',{hoTen:'Reader B '+tag,email:usernameB+'@test.local',tenDangNhap:usernameB,matKhau:password});
  assert.equal(registeredA.status,201); assert.equal(registeredB.status,201);
  const loginA=await call('/session','POST',{username:usernameA,password}), loginB=await call('/session','POST',{username:usernameB,password});
  assert.equal(loginA.status,200); assert.equal(loginA.body.vaiTro,'DOC_GIA');
  assert.equal((await call('/catalog?q=Dế Mèn','GET',null,'')).status,200);
  const [listed]= (await call('/catalog?q='+a,'GET',null,'')).body;
  assert.equal(Number(listed.soLuongKhaDung),1);
  const first=await call('/reader/holds','POST',{maSach:a},loginA.cookie);
  const second=await call('/reader/holds','POST',{maSach:a},loginB.cookie);
  assert.equal(first.body.trangThai,'SAN_SANG'); assert.equal(second.body.trangThai,'CHO_SACH');
  assert.equal(Number((await call('/books?q='+a,'GET',null,cookie)).body.find(row=>row.maSach===a).soLuongCon),0);
  const queue=(await call('/holds','GET',null,cookie)).body.filter(row=>row.maSach===a);
  assert.deepEqual(queue.map(row=>row.trangThai),['SAN_SANG','CHO_SACH']);
  const checkout=await call('/holds/'+first.body.maYeuCauGiu+'/checkout','POST',{},cookie);
  assert.equal(checkout.status,201);
  assert.equal((await call('/reader/loans','GET',null,loginA.cookie)).body[0].maPhieu,checkout.body.maPhieu);
  assert.equal((await call('/loans/'+checkout.body.maPhieu+'/returns','POST',{sach:[a]},cookie)).status,200);
  const secondHold=(await call('/reader/holds','GET',null,loginB.cookie)).body[0];
  assert.equal(secondHold.trangThai,'SAN_SANG');
  assert.equal(Number((await call('/catalog?q='+a,'GET',null,'')).body[0].soLuongKhaDung),0);
  assert.equal((await call('/reader/holds/'+secondHold.maYeuCauGiu,'DELETE',null,loginB.cookie)).status,204);
  assert.equal(Number((await call('/catalog?q='+a,'GET',null,'')).body[0].soLuongKhaDung),1);
  assert.equal((await call('/loans','GET',null,loginA.cookie)).status,403);
});

test('TC13 · giảm tổng sách không lấn bản đang giữ; xóa thẻ tự đăng ký không để tài khoản mồ côi',async()=>{
  day='2026-11-01';
  const admin=(await call('/session','POST',{username:'admin',password})).cookie;
  const book='H'+tag;
  assert.equal((await call('/admin/books','POST',{maSach:book,tenSach:'Hold '+tag,tenTL:'Văn học',tenTG:'Author '+tag,soLuongTong:2},admin)).status,201);
  const usernameA='holda'+tag.toLowerCase(), usernameB='holdb'+tag.toLowerCase();
  assert.equal((await call('/register','POST',{hoTen:'Hold A',email:usernameA+'@test.local',tenDangNhap:usernameA,matKhau:password})).status,201);
  assert.equal((await call('/register','POST',{hoTen:'Hold B',email:usernameB+'@test.local',tenDangNhap:usernameB,matKhau:password})).status,201);
  const loginA=await call('/session','POST',{username:usernameA,password});
  const loginB=await call('/session','POST',{username:usernameB,password});
  const holdA=await call('/reader/holds','POST',{maSach:book},loginA.cookie);
  const holdB=await call('/reader/holds','POST',{maSach:book},loginB.cookie);
  assert.equal(holdA.body.trangThai,'SAN_SANG'); assert.equal(holdB.body.trangThai,'SAN_SANG');
  const queueB=await call('/reader/holds','GET',null,loginB.cookie);
  assert.equal(Number(queueB.body.find(row=>String(row.maYeuCauGiu)===String(holdB.body.maYeuCauGiu)).viTriCho),2);

  const edit=qty=>call('/admin/books/'+book,'PUT',{tenSach:'Hold '+tag,tenTL:'Văn học',tenTG:'Author '+tag,soLuongTong:qty},admin);
  const blocked=await edit(1);
  assert.equal(blocked.status,409); assert.match(blocked.body.message,/đang giữ/);
  assert.equal((await call('/reader/holds/'+holdB.body.maYeuCauGiu,'DELETE',null,loginB.cookie)).status,204);
  assert.equal((await edit(1)).status,200);
  assert.equal((await call('/admin/books/'+book,'DELETE',null,admin)).status,409);
  assert.equal((await call('/reader/holds/'+holdA.body.maYeuCauGiu,'DELETE',null,loginA.cookie)).status,204);
  assert.equal((await call('/admin/books/'+book,'DELETE',null,admin)).status,409);

  const fresh='J'+tag;
  assert.equal((await call('/admin/books','POST',{maSach:fresh,tenSach:'Fresh '+tag,tenTL:'Văn học',tenTG:'Author '+tag,soLuongTong:1},admin)).status,201);
  assert.equal((await call('/admin/books/'+fresh,'DELETE',null,admin)).status,204);

  const orphan='orphan'+tag.toLowerCase();
  const registered=await call('/register','POST',{hoTen:'Orphan',email:orphan+'@test.local',tenDangNhap:orphan,matKhau:password});
  assert.equal(registered.status,201);
  assert.equal((await call('/admin/readers/'+registered.body.maDG,'DELETE',null,admin)).status,204);
  const [[left]]=await pool.execute('SELECT COUNT(*) AS n FROM NguoiDung WHERE tenDangNhap=?',[orphan]);
  assert.equal(Number(left.n),0);
  assert.equal((await call('/session','POST',{username:orphan,password})).status,401);
});

test('TC14 · Origin sai định dạng bị từ chối như lỗi 403, không phải 500',async()=>{
  const response=await fetch(base+'/session',{
    method:'POST',
    headers:{'Content-Type':'application/json',Origin:'http://[invalid'},
    body:JSON.stringify({username:'thuthu',password})
  });
  assert.equal(response.status,403);
  assert.deepEqual(await response.json(),{message:'Nguồn yêu cầu không hợp lệ.'});
});
