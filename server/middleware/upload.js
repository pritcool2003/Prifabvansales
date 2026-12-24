const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const storageService = require('../services/storageService');

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

const memoryStorage = multer.memoryStorage();
const upload = multer({
  storage: memoryStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, ALLOWED_MIME_TYPES.includes(file.mimetype))
});

const hasValidSignature = (b, m) =>
  (m === 'image/jpeg' && b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) ||
  (m === 'image/png' && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
  (m === 'image/webp' && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') ||
  (m === 'application/pdf' && b.subarray(0, 5).toString() === '%PDF-');

const validateFileSignature = async (req, res, next) => {
  if (!req.file) return next();

  try {
    const buffer = req.file.buffer;
    if (!buffer || !hasValidSignature(buffer, req.file.mimetype)) {
      return res.status(400).json({ error: 'Uploaded file content does not match its type' });
    }

    // Generate unique filename
    const ext = path.extname(req.file.originalname).toLowerCase();
    const filename = `${crypto.randomUUID()}${ext}`;

    // Upload to Object Storage (S3 or local disk fallback)
    let result;
    try {
      result = await storageService.uploadFile({
        buffer,
        filename,
        mimetype: req.file.mimetype
      });
    } catch (storageErr) {
      console.error('Storage service upload failure:', storageErr);
      return res.status(502).json({ error: 'File storage is temporarily unavailable, please try again' });
    }

    req.file.filename = filename;
    req.file.key = result.key;
    req.file.storageDriver = result.driver;

    // Record the uploader: GET /api/files/:filename serves a file only to its uploader and back-office roles.
    try {
      await require('../database').prisma.storedFile.create({
        data: {
          filename,
          uploadedById: req.user?.userId || null,
          purpose: `${req.method} ${(req.baseUrl || '') + (req.route?.path || req.path || '')}`.slice(0, 200),
          mimeType: req.file.mimetype,
          sizeBytes: Number.isFinite(req.file.size) ? req.file.size : buffer.length
        }
      });
    } catch (recordErr) {
      console.error('Stored file record failure:', recordErr);
      return res.status(503).json({ error: 'File storage is temporarily unavailable, please try again' });
    }

    next();
  } catch (err) {
    console.error('File validation error:', err);
    return res.status(400).json({ error: 'Uploaded file could not be verified' });
  }
};

upload.validateFileSignature = validateFileSignature;
upload.uploadDir = storageService.uploadDir;
module.exports = upload;