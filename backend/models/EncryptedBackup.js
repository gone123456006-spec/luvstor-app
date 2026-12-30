const mongoose = require('mongoose');

/**
 * User-controlled E2EE key & session backup.
 * Encrypted on-device with PBKDF2-SHA256 + AES-256-GCM before upload.
 * Server stores ONLY ciphertext, nonce, and KDF parameters.
 */
const encryptedBackupSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    version: {
      type: Number,
      default: 1,
    },
    kdf: {
      algorithm: { type: String, default: 'PBKDF2-SHA256' },
      iterations: { type: Number, required: true, min: 100000 },
      salt: { type: String, required: true, trim: true },
    },
    cipher: {
      algorithm: { type: String, default: 'AES-256-GCM' },
      nonce: { type: String, required: true, trim: true },
      ciphertext: { type: String, required: true },
    },
    deviceId: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('EncryptedBackup', encryptedBackupSchema);
