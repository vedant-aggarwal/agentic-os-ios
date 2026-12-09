// Phone-side storage. The pairing token goes to the Keychain (expo-secure-store);
// everything else is non-secret and lives in AsyncStorage.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { TargetsResponse } from './types';

const TOKEN = 'share.token';
const DEVICE = 'share.deviceId';
const K = {
  lan: 'share.lan',
  remote: 'share.remote',
  targets: 'share.targets',
  pins: 'share.pins',
  hideSendToPc: 'share.hideSendToPc',
  uploads: 'share.uploads',
};

export const DEFAULT_REMOTE = 'https://share.norrita.com';
export const MAX_PINS = 2;

const keychain = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export async function getToken() {
  return SecureStore.getItemAsync(TOKEN, keychain);
}
export async function setToken(token: string, deviceId?: string) {
  await SecureStore.setItemAsync(TOKEN, token, keychain);
  if (deviceId) await SecureStore.setItemAsync(DEVICE, deviceId, keychain);
}
export async function clearToken() {
  await SecureStore.deleteItemAsync(TOKEN, keychain);
  await SecureStore.deleteItemAsync(DEVICE, keychain);
}

async function getJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const setJson = (key: string, value: unknown) => AsyncStorage.setItem(key, JSON.stringify(value));

export const getLan = () => AsyncStorage.getItem(K.lan);
export const setLan = (ip: string | null) => (ip ? AsyncStorage.setItem(K.lan, ip) : AsyncStorage.removeItem(K.lan));

export async function getRemote() {
  return (await AsyncStorage.getItem(K.remote)) || DEFAULT_REMOTE;
}
export const setRemote = (url: string) => AsyncStorage.setItem(K.remote, url.replace(/\/$/, ''));

export const getCachedTargets = () => getJson<TargetsResponse | null>(K.targets, null);
export const setCachedTargets = (t: TargetsResponse) => setJson(K.targets, t);

export const getPins = () => getJson<string[]>(K.pins, []);
export const setPins = (pins: string[]) => setJson(K.pins, pins.slice(0, MAX_PINS));

export async function getHideSendToPc() {
  return (await AsyncStorage.getItem(K.hideSendToPc)) === '1';
}
export const setHideSendToPc = (hide: boolean) => AsyncStorage.setItem(K.hideSendToPc, hide ? '1' : '0');

// Upload ids by file fingerprint, so an interrupted upload resumes instead of restarting.
type UploadMap = Record<string, string>;
export async function getUploadId(key: string) {
  return (await getJson<UploadMap>(K.uploads, {}))[key] || null;
}
export async function setUploadId(key: string, id: string | null) {
  const map = await getJson<UploadMap>(K.uploads, {});
  if (id) map[key] = id;
  else delete map[key];
  await setJson(K.uploads, map);
}

/** Forget everything tied to the pairing (unpair). Pins stay: they are only target ids. */
export async function clearPairing() {
  await clearToken();
  await AsyncStorage.multiRemove([K.targets, K.uploads]);
}
