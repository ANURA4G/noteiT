/**
 * V1 LEGACY — Browser-side crypto (NOT used by the Tauri desktop app)
 *
 * This module was the encryption layer for the original NOTEit! V1 architecture,
 * which ran an Express server and performed all encryption in the browser using the
 * Web Crypto API. It is kept here solely as a reference for understanding the
 * V1 wire format that the Rust migration layer (src-tauri/src/lib.rs) reads and
 * re-encrypts into the current V2 vault format.
 *
 * In the current Tauri desktop app:
 *   - Key derivation : Argon2id in Rust (not PBKDF2 in the browser)
 *   - Encryption     : AES-256-GCM in Rust (not the browser Web Crypto API)
 *   - Key storage    : Rust Mutex<Zeroizing<Vec<u8>>> (never crosses the IPC boundary)
 *
 * Do NOT import or call any function from this file in Tauri frontend code.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const KDF_ITERATIONS = 310_000;

const DAY_NAME_CONTEXT = encoder.encode('NOTEit!:v1:day-name');
const STORY_CONTEXT = encoder.encode('NOTEit!:v1:story');
const VERIFIER_CONTEXT = encoder.encode('NOTEit!:v1:password-verifier');

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function joinBytes(...parts) {
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

async function buildVerifier(verifierMaterial) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    joinBytes(verifierMaterial, VERIFIER_CONTEXT),
  );
  return bytesToBase64(new Uint8Array(digest));
}

export function createSalt() {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveCredentials(password, saltBase64, iterations = KDF_ITERATIONS) {
  const passwordMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: base64ToBytes(saltBase64),
      iterations,
    },
    passwordMaterial,
    512,
  );

  const material = new Uint8Array(bits);
  const encryptionMaterial = material.slice(0, 32);
  const verifierMaterial = material.slice(32, 64);
  material.fill(0);

  const key = await crypto.subtle.importKey(
    'raw',
    encryptionMaterial,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
  encryptionMaterial.fill(0);

  return {
    key,
    verifier: await buildVerifier(verifierMaterial),
  };
}

export function verifierMatches(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || actual.length !== expected.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) {
    difference |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return difference === 0;
}

async function encryptText(value, key, additionalData) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoder.encode(value),
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
  };
}

async function decryptText(ciphertext, iv, key, additionalData) {
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(iv),
      additionalData,
    },
    key,
    base64ToBytes(ciphertext),
  );
  return decoder.decode(plaintext);
}

export const encryptDayName = (value, key) => encryptText(value, key, DAY_NAME_CONTEXT);
export const encryptStory = (value, key) => encryptText(value, key, STORY_CONTEXT);
export const decryptDayName = (value, iv, key) => decryptText(value, iv, key, DAY_NAME_CONTEXT);
export const decryptStory = (value, iv, key) => decryptText(value, iv, key, STORY_CONTEXT);

