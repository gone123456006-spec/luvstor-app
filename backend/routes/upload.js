const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const Upload = require('../models/Upload');
const { persistMediaBuffer } = require('../services/mediaStore');
const { publicApiBase } = require('../utils/absoluteUrl');
const { signMediaUrl } = require('../utils/mediaSign');

function parseDataUri(base64) {
  const matches = String(base64 || '').match(/^data:([A-Za-z0-9-+/.]+);base64,(.+)$/);
  if (matches) {
    return { mime: matches[1], data: matches[2] };
  }
  return { mime: 'application/octet-stream', data: String(base64 || '') };
}

function extensionForMime(mime, fallback = 'bin') {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('m4a') || m.includes('mp4') || m.includes('aac') || m === 'audio/mp4') return 'm4a';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('3gpp') || m.includes('3gp')) return '3gp';
  if (m.includes('caf') || m.includes('x-caf')) return 'caf';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  return fallback;
}

/**
 * Store file bytes in MongoDB and return durable `/api/media/{id}` URL.
 * Same Atlas DB as production → images survive redeploy / reinstall / device transfer.
 */
async function persistUploadBuffer(req, { buffer, mime, originalName, prefix, defaultMime, defaultExt }) {
  const resolvedMime = mime || defaultMime;
  const isPrivate =
    prefix === 'aud' ||
    String(req.headers['x-media-scope'] || req.body?.scope || '').toLowerCase() === 'chat';
  const result = await persistMediaBuffer({
    userId: req.userId,
    buffer,
    mime: resolvedMime,
    originalName,
    prefix,
    defaultMime,
    isPrivate,
  });

  if (prefix === 'img' && !isPrivate && Buffer.isBuffer(buffer) && buffer.length) {
    const { recordSuspiciousImageUpload } = require('../services/antiSpam');
    void recordSuspiciousImageUpload(req.userId, { buffer, originalName }).catch(() => {});
  }

  const publicBase = publicApiBase();
  const hostBase =
    publicBase && !/localhost|127\.0\.0\.1/i.test(publicBase)
      ? publicBase
      : `${req.protocol}://${req.get('host')}`;
  // Private files come back signed so the uploader can show them right away
  const url = isPrivate ? signMediaUrl(result.url) : result.url;
  const absoluteUrl = `${hostBase}${url}`;

  // Optional ext hint for clients that append types (not required for serve)
  const ext = extensionForMime(resolvedMime, defaultExt);

  return {
    url,
    absoluteUrl,
    uploadId: result.id,
    mediaId: result.id,
    mimeType: result.mimeType,
    size: result.size,
    ext,
  };
}

async function saveUpload(req, res, { prefix, defaultMime, defaultExt }) {
  try {
    const { base64, originalName } = req.body;
    if (!base64) {
      return res.status(400).json({ error: 'base64 is required' });
    }

    const { mime, data } = parseDataUri(base64);
    const json = await persistUploadBuffer(req, {
      buffer: Buffer.from(data, 'base64'),
      mime: mime || defaultMime,
      originalName,
      prefix,
      defaultMime,
      defaultExt,
    });
    res.json(json);
  } catch (err) {
    console.error('upload error:', err);
    const msg = err?.message || 'Failed to upload file';
    if (/too large/i.test(msg)) {
      return res.status(413).json({ error: msg });
    }
    res.status(500).json({ error: 'Failed to upload file' });
  }
}

// POST /api/upload/image
router.post('/image', auth, (req, res) =>
  saveUpload(req, res, { prefix: 'img', defaultMime: 'image/jpeg', defaultExt: 'jpg' })
);

// POST /api/upload/image-bin  — raw JPEG/PNG (much faster than base64 JSON)
router.post('/image-bin', auth, async (req, res) => {
    try {
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
      if (!buffer.length) {
        return res.status(400).json({ error: 'Empty file' });
      }
      const mime = String(req.headers['content-type'] || 'image/jpeg').split(';')[0].trim();
      if (!mime.startsWith('image/')) {
        return res.status(400).json({ error: 'Only images are allowed' });
      }
      const originalName = String(req.headers['x-original-name'] || '').slice(0, 180);
      const json = await persistUploadBuffer(req, {
        buffer,
        mime,
        originalName,
        prefix: 'img',
        defaultMime: 'image/jpeg',
        defaultExt: 'jpg',
      });
      res.json(json);
    } catch (err) {
      console.error('binary image upload error:', err);
      res.status(500).json({ error: 'Failed to upload file' });
    }
});

// POST /api/upload/audio  — voice notes for chat (base64 JSON — legacy)
router.post('/audio', auth, (req, res) =>
  saveUpload(req, res, { prefix: 'aud', defaultMime: 'audio/m4a', defaultExt: 'm4a' })
);

// POST /api/upload/audio-bin  — raw AAC/M4A (faster than base64; preferred for voice notes)
router.post('/audio-bin', auth, async (req, res) => {
  try {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
    if (!buffer.length) {
      return res.status(400).json({ error: 'Empty file' });
    }
    const mime = String(req.headers['content-type'] || 'audio/mp4').split(';')[0].trim();
    if (!mime.startsWith('audio/') && mime !== 'application/octet-stream') {
      return res.status(400).json({ error: 'Only audio is allowed' });
    }
    const originalName = String(req.headers['x-original-name'] || '').slice(0, 180);
    const json = await persistUploadBuffer(req, {
      buffer,
      mime: mime.startsWith('audio/') ? mime : 'audio/mp4',
      originalName,
      prefix: 'aud',
      defaultMime: 'audio/m4a',
      defaultExt: 'm4a',
    });
    res.json(json);
  } catch (err) {
    console.error('binary audio upload error:', err);
    res.status(500).json({ error: 'Failed to upload file' });
  }
});

// POST /api/upload/encrypted-bin — E2EE attachment ciphertext (opaque bytes only)
router.post('/encrypted-bin', auth, async (req, res) => {
  try {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
    if (!buffer.length) {
      return res.status(400).json({ error: 'Empty encrypted payload' });
    }
    if (buffer.length > 25 * 1024 * 1024) {
      return res.status(413).json({ error: 'Encrypted attachment too large (max 25MB)' });
    }
    const crypto = require('crypto');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('base64');
    const originalName = String(req.headers['x-original-name'] || 'encrypted.bin').slice(0, 180);
    const json = await persistUploadBuffer(req, {
      buffer,
      mime: 'application/octet-stream',
      originalName,
      prefix: 'enc',
      defaultMime: 'application/octet-stream',
      defaultExt: 'bin',
    });
    res.json({ ...json, encrypted: true, sha256 });
  } catch (err) {
    console.error('encrypted upload error:', err);
    res.status(500).json({ error: 'Failed to upload encrypted attachment' });
  }
});

// POST /api/upload/file-bin — private video & document uploads (strict MIME allowlist)
const ALLOWED_FILE_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
]);

router.post('/file-bin', auth, async (req, res) => {
  try {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || []);
    if (!buffer.length) {
      return res.status(400).json({ error: 'Empty file' });
    }
    if (buffer.length > 25 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 25MB)' });
    }
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_FILE_MISMATCH_SAFE(mime)) {
      return res.status(400).json({ error: 'File type not allowed', code: 'INVALID_MIME' });
    }
    const originalName = String(req.headers['x-original-name'] || 'attachment').slice(0, 180);
    const prefix = mime.startsWith('video/') ? 'vid' : 'doc';
    const result = await require('../services/mediaStore').persistMediaBuffer({
      userId: req.userId,
      buffer,
      mime,
      originalName,
      prefix,
      defaultMime: mime,
      isPrivate: true,
    });
    const publicBase = publicApiBase();
    const hostBase =
      publicBase && !/localhost|127\.0\.0\.1/i.test(publicBase)
        ? publicBase
        : `${req.protocol}://${req.get('host')}`;
    const url = signMediaUrl(result.url);
    res.json({
      url,
      absoluteUrl: `${hostBase}${url}`,
      uploadId: result.id,
      mediaId: result.id,
      mimeType: result.mimeType,
      size: result.size,
      fileName: originalName,
    });
  } catch (err) {
    console.error('file-bin upload error:', err);
    res.status(500).json({ error: 'Failed to upload file' });
  }
});

function ALLOWED_FILE_MISMATCH_SAFE(mime) {
  return ALLOWED_FILE_MIMES.has(mime);
}

// GET /api/upload/verify/:uploadId
router.get('/verify/:uploadId', auth, async (req, res) => {
  try {
    const upload = await Upload.findById(req.params.uploadId);
    if (!upload) {
      // Also accept MediaAsset id
      const MediaAsset = require('../models/MediaAsset');
      const media = await MediaAsset.findById(req.params.uploadId);
      if (!media) {
        return res.status(404).json({ error: 'File not found' });
      }
      if (String(media.userId) !== String(req.userId)) {
        return res.status(403).json({
          error: 'Access denied. This file is not yours.',
          code: 'OWNERSHIP_MISMATCH',
        });
      }
      return res.json({
        id: media._id,
        fileName: media.fileName,
        url: `/api/media/${media._id}`,
        uploadedAt: media.createdAt,
        isOwnedByUser: true,
      });
    }
    if (upload.userId.toString() !== req.userId.toString()) {
      return res.status(403).json({
        error: 'Access denied. This file is not yours.',
        code: 'OWNERSHIP_MISMATCH',
      });
    }
    res.json({
      id: upload._id,
      fileName: upload.fileName,
      url: upload.url,
      uploadedAt: upload.uploadedAt,
      isOwnedByUser: true,
    });
  } catch (err) {
    console.error('upload/verify error:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
});

// GET /api/upload/my-files
router.get('/my-files', auth, async (req, res) => {
  try {
    const uploads = await Upload.find({ userId: req.userId })
      .sort({ uploadedAt: -1 })
      .limit(100);

    res.json({
      count: uploads.length,
      files: uploads.map(u => ({
        id: u._id,
        fileName: u.fileName,
        originalName: u.originalName,
        url: u.url,
        uploadedAt: u.uploadedAt,
        size: u.size,
      })),
    });
  } catch (err) {
    console.error('upload/my-files error:', err);
    res.status(500).json({ error: 'Failed to list uploads' });
  }
});

module.exports = router;
