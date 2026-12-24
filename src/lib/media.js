import crypto from 'node:crypto';
import { config } from '../config.js';
import { UploadError, saveUpload, deleteUpload, validateFile } from './uploads.js';

/**
 * Stockage des images : Cloudinary si les identifiants sont configurés, sinon disque local.
 * Aucune dépendance : envoi signé (SHA-1) par l'API REST avec fetch/FormData de Node.
 * L'URL enregistrée en base est l'URL https complète (Cloudinary) ou « /uploads/… » (local).
 */
const API = 'https://api.cloudinary.com/v1_1';
const HOST_RE = /^https:\/\/res\.cloudinary\.com\//;

export const cloudinaryEnabled = () => Boolean(config.cloudinary);
export const storageLabel = () => (config.cloudinary ? `Cloudinary (${config.cloudinary.cloud})` : 'Stockage local (disque du serveur)');

/** Signature Cloudinary : paramètres triés « k=v » joints par « & », + secret, hachés en SHA-1 (hex). */
export function signParams(params, secret) {
  const base = Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort().map((k) => `${k}=${params[k]}`).join('&');
  return crypto.createHash('sha1').update(base + secret).digest('hex');
}

async function call(endpoint, params, file) {
  const { cloud, key, secret } = config.cloudinary;
  const signed = { ...params, timestamp: Math.floor(Date.now() / 1000) };
  const form = new FormData();
  for (const [k, v] of Object.entries(signed)) form.append(k, String(v));
  form.append('api_key', key);
  form.append('signature', signParams(signed, secret));
  if (file) form.append('file', new Blob([file.data]), file.filename || 'image');
  let res;
  try { res = await fetch(`${API}/${cloud}/${endpoint}`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) }); }
  catch { throw new UploadError('Cloudinary est injoignable. Réessayez dans un instant.'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[cloudinary]', res.status, json?.error?.message);
    throw new UploadError(`Cloudinary a refusé l’envoi (${json?.error?.message || res.status}).`);
  }
  return json;
}

/** Valide puis enregistre une image. Retourne { url, ext, size }. */
export async function saveImage(file, { sub = 'misc' } = {}) {
  if (!config.cloudinary) { const s = saveUpload(file, { allow: ['image'], sub }); return { url: s.url, ext: s.ext, size: s.size }; }
  const ext = validateFile(file, { allow: ['image'] });
  const folder = `${config.cloudinary.folder}/${String(sub).replace(/[^a-z0-9-]/gi, '')}`;
  const out = await call('image/upload', { folder, transformation: 'c_limit,w_1600,h_1600,q_auto:good' }, file);
  if (!HOST_RE.test(out.secure_url || '')) throw new UploadError('Réponse Cloudinary inattendue.');
  return { url: out.secure_url, ext, size: file.data.length };
}

/** Identifiant public Cloudinary d'après son URL (sans transformation, version ni extension). */
export function publicIdFromUrl(url) {
  const m = String(url).match(/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?(.+?)(?:\.[a-z0-9]+)?$/i);
  return m ? decodeURIComponent(m[1]) : '';
}

/** Supprime une image (Cloudinary ou locale). N'échoue jamais : un fichier orphelin vaut mieux qu'une erreur. */
export function deleteImage(ref) {
  if (!ref) return;
  if (HOST_RE.test(ref)) {
    if (!config.cloudinary) return;
    const id = publicIdFromUrl(ref);
    if (id) call('image/destroy', { public_id: id, invalidate: 'true' }).catch((e) => console.error('[cloudinary] suppression :', e.message));
    return;
  }
  deleteUpload(ref);
}

/**
 * URL d'affichage optimisée : pour Cloudinary, insère f_auto,q_auto et une largeur maximale
 * (formats WebP/AVIF automatiques). À l'envoi, l'original est déjà réduit à 1600 px (économie du quota Cloudinary) ; les images locales sont servies telles quelles.
 */
export function imgUrl(url, w = 600) {
  if (!url || !HOST_RE.test(url)) return url || '';
  const width = Math.max(40, Math.min(2000, Math.round(w)));
  return url.replace('/image/upload/', `/image/upload/f_auto,q_auto${width <= 480 ? ':eco' : ''},c_limit,w_${width}/`);
}
