import { aesDecryptAsync, aesEncryptAsync, AESEncryptionKey, AESSealedData } from 'expo-crypto';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useState } from 'react';
import { mediaUrl } from '@/lib/api';
import { fileKeyFor } from '../e2e/fileKeys';

// Chat media is downloaded once and kept on the phone, so reopening a chat costs no data and no waiting.

const folder = () => {
  const d = new Directory(Paths.document, 'chat-media');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};
const cached = (key: string, ext = '') => new File(folder(), key.replace(/\//g, '_') + ext);
const pending = new Map<string, Promise<string>>();

export function localMedia(key: string, ext = ''): Promise<string> {
  const f = cached(key, ext);
  if (f.exists) return Promise.resolve(f.uri);
  let p = pending.get(f.uri);
  if (!p) {
    p = (async () => {
      const url = await mediaUrl(key);
      const part = new File(folder(), `${f.name}.part`);
      if (part.exists) part.delete();
      await File.downloadFileAsync(url, part);
      const fk = fileKeyFor(key);
      if (fk) {
        f.write(await decrypt(await part.bytes(), fk));
        part.delete();
      } else part.move(f);
      return f.uri;
    })().finally(() => pending.delete(f.uri));
    pending.set(f.uri, p);
  }
  return p;
}

// Attachments of encrypted chats are encrypted with the phone's own AES-256-GCM before they are uploaded.

const temp = () => new File(Paths.cache, `sealed-${Crypto.randomUUID()}`);

async function decrypt(bytes: Uint8Array, fk: string): Promise<Uint8Array> {
  return aesDecryptAsync(AESSealedData.fromCombined(bytes), await AESEncryptionKey.import(fk, 'base64'));
}

export async function encryptFile(uri: string): Promise<{ uri: string; fk: string }> {
  const key = await AESEncryptionKey.generate();
  const sealed = await aesEncryptAsync(await new File(uri).bytes(), key);
  const out = temp();
  out.write(await sealed.combined());
  return { uri: out.uri, fk: await key.encoded('base64') };
}

/** A view-once photo: decrypted for this one look and never kept. The caller deletes it with `discardFile`. */
export async function openOnce(key: string): Promise<string> {
  const url = await mediaUrl(key);
  const fk = fileKeyFor(key);
  if (!fk) return url;
  const part = temp();
  await File.downloadFileAsync(url, part);
  const out = new File(Paths.cache, `once-${Crypto.randomUUID()}.jpg`);
  out.write(await decrypt(await part.bytes(), fk));
  part.delete();
  return out.uri;
}

export function discardFile(uri: string) {
  if (!uri.startsWith('file:')) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    /* the system clears the cache folder anyway */
  }
}

/** Keeps our own upload so it is never downloaded back. */
export function keepCopy(key: string, uri: string, ext = '') {
  try {
    const target = cached(key, ext);
    if (!target.exists) new File(uri).copy(target);
  } catch {
    /* it will be downloaded when shown */
  }
}

export function useLocalMedia(key: string | null | undefined, localUri?: string, ext = '') {
  const [uri, setUri] = useState<string | null>(localUri ?? null);
  useEffect(() => {
    let live = true;
    if (localUri) setUri(localUri);
    else if (key) localMedia(key, ext).then((u) => live && setUri(u)).catch(() => {});
    else setUri(null);
    return () => {
      live = false;
    };
  }, [key, localUri, ext]);
  return uri;
}

export function wipeChatMedia() {
  try {
    const d = new Directory(Paths.document, 'chat-media');
    if (d.exists) d.delete();
  } catch {
    /* nothing to remove */
  }
}

async function render(uri: string, width: number | undefined, height: number | undefined, longest: number, compress: number, base64 = false) {
  const ctx = ImageManipulator.manipulate(uri);
  if (!width || !height) ctx.resize({ width: longest });
  else if (Math.max(width, height) > longest) ctx.resize(width >= height ? { width: longest } : { height: longest });
  const img = await ctx.renderAsync();
  return img.saveAsync({ compress, format: SaveFormat.JPEG, base64 });
}

/** Shrinks a photo before upload and makes the tiny preview shown while it loads. */
export async function preparePhoto(uri: string, width?: number, height?: number, hd = false) {
  const full = await render(uri, width, height, hd ? 2560 : 1600, hd ? 0.85 : 0.72);
  const thumb = await render(full.uri, full.width, full.height, 28, 0.4, true);
  return { uri: full.uri, w: full.width, h: full.height, thumb: thumb.base64 ?? '' };
}

/** A square WebP for the sticker maker. */
export async function makeSticker(uri: string, width: number, height: number) {
  const side = Math.min(width, height);
  const ctx = ImageManipulator.manipulate(uri).crop({ originX: (width - side) / 2, originY: (height - side) / 2, width: side, height: side }).resize({ width: 384 });
  const img = await ctx.renderAsync();
  return (await img.saveAsync({ compress: 0.8, format: SaveFormat.WEBP })).uri;
}

/** How much space downloaded chat media takes on this phone. */
export function mediaUsage(): { files: number; bytes: number } {
  try {
    const d = new Directory(Paths.document, 'chat-media');
    if (!d.exists) return { files: 0, bytes: 0 };
    const files = d.list().filter((x): x is File => x instanceof File);
    return { files: files.length, bytes: files.reduce((n, f) => n + (f.size ?? 0), 0) };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

export const isCached = (key: string, ext = '') => cached(key, ext).exists;
