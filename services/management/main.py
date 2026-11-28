import os
from pathlib import Path
import mysql.connector
from fastapi import FastAPI, HTTPException
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = ROOT / '.env'

def load_env():
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            os.environ.setdefault(key.strip(), value.strip())

load_env()

DB = {
    'host': os.getenv('DB_HOST', '127.0.0.1'),
    'port': int(os.getenv('DB_PORT', '3306')),
    'user': os.getenv('DB_USER', 'libaryxxx'),
    'password': os.getenv('DB_PASSWORD', ''),
    'database': os.getenv('DB_NAME', 'libaryxxx'),
}

app = FastAPI(title='LibaryXXX Management Service', version='1.0.0')

def db_query(sql, params=None):
    conn = mysql.connector.connect(**DB)
    try:
        cursor = conn.cursor(dictionary=True)
        cursor.execute(sql, params or [])
        return cursor.fetchall()
    finally:
        conn.close()

@app.get('/health')
def health():
    try:
        db_query('SELECT 1')
        return {'ok': True, 'service': 'management'}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc))

@app.get('/management/overview')
def overview():
    books = db_query('SELECT COUNT(*) AS total FROM Sach')[0]['total']
    readers = db_query("SELECT COUNT(*) AS total FROM DocGia WHERE trangThaiThe='HOAT_DONG'")[0]['total']
    staff = db_query("SELECT COUNT(*) AS total FROM NguoiDung WHERE vaiTro IN ('ADMIN','THU_THU')")[0]['total']
    loans = db_query('SELECT COUNT(DISTINCT p.maPhieu) AS total FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu) WHERE c.ngayTra IS NULL')[0]['total']
    holds = db_query("SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE trangThai IN ('CHO_SACH','SAN_SANG')")[0]['total']
    return {
        'books': books,
        'readers': readers,
        'staff': staff,
        'openLoans': loans,
        'activeHolds': holds
    }

@app.get('/management/services')
def services():
    urls = {
        'main': 'http://127.0.0.1:3100/health',
        'catalog-read': 'http://127.0.0.1:3101/health',
        'circulation': 'http://127.0.0.1:3102/health',
        'holds': 'http://127.0.0.1:3103/health',
    }
    result = {}
    for name, url in urls.items():
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                result[name] = response.status == 200
        except Exception:
            result[name] = False
    return result