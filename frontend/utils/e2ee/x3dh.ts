/**
 * Signal-style X3DH (Extended Triple Diffie-Hellman) key agreement.
 * Matches backend/services/e2eeProtocol.js byte-for-byte.
 */
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  dhSharedSecret,
  edSign,
  edVerify,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  hkdfSha256,
  randomBytes,
  utf8ToBytes,
} from './cryptoPrimitives';

const INFO_X3DH = utf8ToBytes('Luvstor-X3DH-v1');

export type SerializedKeyPair = { priv: string; pub: string };

export type DeviceIdentityBundle = {
  registrationId: number;
  identityDh: SerializedKeyPair;
  identitySign: SerializedKeyPair;
  signedPreKey: {
    keyId: number;
    priv: string;
    pub: string;
    signature: string;
  };
  oneTimePreKeys: { keyId: number; priv: string; pub: string }[];
  nextOpkId: number;
};

export type PublicPreKeyBundle = {
  userId?: string;
  deviceId: string;
  registrationId: number;
  identityKeyPub: string;
  identitySignPub: string;
  signedPreKey: {
    keyId: number;
    publicKey: string;
    signature: string;
  };
  oneTimePreKey?: { keyId: number; publicKey: string } | null;
};

export type X3DHHeader = {
  identityKeyPub: string;
  ephemeralKeyPub: string;
  signedPreKeyId: number;
  oneTimePreKeyId: number | null;
};

export function generateIdentityAndPreKeys(oneTimePreKeyCount = 20): DeviceIdentityBundle {
  const idDh = generateX25519KeyPair();
  const idSign = generateEd25519KeyPair();
  const spk = generateX25519KeyPair();
  const spkSig = edSign(idSign.privateKey, spk.publicKey);
  const rand = randomBytes(2);
  const registrationId = (((rand[0] << 8) | rand[1]) & 0x3fff) + 1;
  // Namespace key IDs by registrationId so fresh-install keys never collide with
  // stale key IDs (1..20) even if talking to an older server deployment.
  const startKeyId = registrationId * 1000 + 1;

  const oneTimePreKeys: { keyId: number; priv: string; pub: string }[] = [];
  for (let i = 0; i < oneTimePreKeyCount; i += 1) {
    const kp = generateX25519KeyPair();
    oneTimePreKeys.push({
      keyId: startKeyId + i,
      priv: bytesToBase64(kp.privateKey),
      pub: bytesToBase64(kp.publicKey),
    });
  }

  return {
    registrationId,
    identityDh: {
      priv: bytesToBase64(idDh.privateKey),
      pub: bytesToBase64(idDh.publicKey),
    },
    identitySign: {
      priv: bytesToBase64(idSign.privateKey),
      pub: bytesToBase64(idSign.publicKey),
    },
    signedPreKey: {
      keyId: registrationId,
      priv: bytesToBase64(spk.privateKey),
      pub: bytesToBase64(spk.publicKey),
      signature: bytesToBase64(spkSig),
    },
    oneTimePreKeys,
    nextOpkId: startKeyId + oneTimePreKeyCount,
  };
}

export function generateExtraPreKeys(
  startKeyId: number,
  count = 20,
): { keyId: number; priv: string; pub: string }[] {
  const out: { keyId: number; priv: string; pub: string }[] = [];
  for (let i = 0; i < count; i += 1) {
    const kp = generateX25519KeyPair();
    out.push({
      keyId: startKeyId + i,
      priv: bytesToBase64(kp.privateKey),
      pub: bytesToBase64(kp.publicKey),
    });
  }
  return out;
}

export function toPublicRegistrationPayload(bundle: DeviceIdentityBundle, deviceId: string) {
  return {
    deviceId,
    registrationId: bundle.registrationId,
    identityKeyPub: bundle.identityDh.pub,
    identitySignPub: bundle.identitySign.pub,
    signedPreKey: {
      keyId: bundle.signedPreKey.keyId,
      publicKey: bundle.signedPreKey.pub,
      signature: bundle.signedPreKey.signature,
    },
    oneTimePreKeys: bundle.oneTimePreKeys.map((k) => ({
      keyId: k.keyId,
      publicKey: k.pub,
    })),
  };
}

export function x3dhInitiate(
  myIdentity: DeviceIdentityBundle,
  peerBundle: PublicPreKeyBundle,
): { sharedSecret: Uint8Array; x3dhHeader: X3DHHeader } {
  const peerSignPub = base64ToBytes(peerBundle.identitySignPub);
  const peerSpkPub = base64ToBytes(peerBundle.signedPreKey.publicKey);
  const peerSpkSig = base64ToBytes(peerBundle.signedPreKey.signature);

  if (!edVerify(peerSignPub, peerSpkPub, peerSpkSig)) {
    throw new Error('E2EE_INVALID_SPK_SIGNATURE');
  }

  const peerIk = base64ToBytes(peerBundle.identityKeyPub);
  const myIkPriv = base64ToBytes(myIdentity.identityDh.priv);
  const ek = generateX25519KeyPair();

  const dh1 = dhSharedSecret(myIkPriv, peerSpkPub);
  const dh2 = dhSharedSecret(ek.privateKey, peerIk);
  const dh3 = dhSharedSecret(ek.privateKey, peerSpkPub);

  const opkPub = peerBundle.oneTimePreKey?.publicKey
    ? base64ToBytes(peerBundle.oneTimePreKey.publicKey)
    : null;
  const opkId = peerBundle.oneTimePreKey?.keyId ?? null;
  const ikm = opkPub
    ? concatBytes(dh1, dh2, dh3, dhSharedSecret(ek.privateKey, opkPub))
    : concatBytes(dh1, dh2, dh3);

  const sharedSecret = hkdfSha256(ikm, new Uint8Array(32), INFO_X3DH, 32);
  return {
    sharedSecret,
    x3dhHeader: {
      identityKeyPub: myIdentity.identityDh.pub,
      ephemeralKeyPub: bytesToBase64(ek.publicKey),
      signedPreKeyId: peerBundle.signedPreKey.keyId,
      oneTimePreKeyId: opkId,
    },
  };
}

export function x3dhRespond(
  myIdentity: DeviceIdentityBundle,
  x3dhHeader: X3DHHeader,
): { sharedSecret: Uint8Array; usedOpkId: number | null } {
  if (x3dhHeader.signedPreKeyId !== myIdentity.signedPreKey.keyId) {
    throw new Error('E2EE_UNKNOWN_SPK');
  }
  const peerIk = base64ToBytes(x3dhHeader.identityKeyPub);
  const peerEk = base64ToBytes(x3dhHeader.ephemeralKeyPub);
  const mySpkPriv = base64ToBytes(myIdentity.signedPreKey.priv);
  const myIkPriv = base64ToBytes(myIdentity.identityDh.priv);

  const dh1 = dhSharedSecret(mySpkPriv, peerIk);
  const dh2 = dhSharedSecret(myIkPriv, peerEk);
  const dh3 = dhSharedSecret(mySpkPriv, peerEk);

  let ikm = concatBytes(dh1, dh2, dh3);
  let usedOpkId: number | null = null;
  if (x3dhHeader.oneTimePreKeyId != null) {
    const opk = myIdentity.oneTimePreKeys.find((k) => k.keyId === x3dhHeader.oneTimePreKeyId);
    if (!opk) throw new Error('E2EE_UNKNOWN_OPK');
    usedOpkId = opk.keyId;
    ikm = concatBytes(ikm, dhSharedSecret(base64ToBytes(opk.priv), peerEk));
  }
  const sharedSecret = hkdfSha256(ikm, new Uint8Array(32), INFO_X3DH, 32);
  return { sharedSecret, usedOpkId };
}
