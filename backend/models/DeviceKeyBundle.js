const mongoose = require('mongoose');

/**
 * Public Signal-protocol (X3DH) prekey bundle per authenticated user device.
 * Private keys NEVER leave the user's device and are strictly rejected by the API.
 */
const oneTimePreKeySchema = new mongoose.Schema(
  {
    keyId: { type: Number, required: true },
    publicKey: { type: String, required: true, trim: true }, // base64 32-byte X25519
  },
  { _id: false },
);

const deviceKeyBundleSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    deviceId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128,
    },
    registrationId: {
      type: Number,
      required: true,
      min: 1,
    },
    /** Base64 32-byte X25519 identity public key */
    identityKeyPub: {
      type: String,
      required: true,
      trim: true,
    },
    /** Base64 32-byte Ed25519 identity signing public key */
    identitySignPub: {
      type: String,
      required: true,
      trim: true,
    },
    signedPreKey: {
      keyId: { type: Number, required: true },
      publicKey: { type: String, required: true, trim: true }, // base64 32-byte X25519
      signature: { type: String, required: true, trim: true }, // base64 64-byte Ed25519 signature over spkPub
      createdAt: { type: Date, default: Date.now },
    },
    oneTimePreKeys: {
      type: [oneTimePreKeySchema],
      default: [],
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

deviceKeyBundleSchema.index({ userId: 1, deviceId: 1 }, { unique: true });
deviceKeyBundleSchema.index({ userId: 1, active: 1, lastSeenAt: -1 });

module.exports = mongoose.model('DeviceKeyBundle', deviceKeyBundleSchema);
