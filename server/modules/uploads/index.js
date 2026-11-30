import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../../errors.js';
import fs from 'node:fs';

const uploadDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext) ? ext : '.bin';
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2) + safeExt);
  }
});

const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext) || !ALLOWED_MIME.has(file.mimetype)) {
      return cb(new HttpError(400, 'Chỉ chấp nhận ảnh JPG, PNG, GIF, WEBP.'));
    }
    cb(null, true);
  }
});

export function registerUploads(api, pool) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (req.user) return next();
    next(new HttpError(401, 'Vui lòng đăng nhập.'));
  });
  router.post('/upload', upload.single('file'), (req, res) => {
    if (!req.file) throw new HttpError(400, 'Thiếu file.');
    res.json({ url: '/uploads/' + req.file.filename });
  });
  api.use(router);
}