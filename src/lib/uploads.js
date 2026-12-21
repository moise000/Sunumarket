import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { safeResolve } from './http.js';

export class UploadError extends Error {}

const TYPES = {
  jpg: { mime: 'image/jpeg', kind: 'image' },
  png: { mime: 'image/png', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' },
  pdf: { mime: 'application/pdf', kind: 'doc' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'doc' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'doc' },
};
const EXT_ALIASES = { jpeg: 'jpg' };
const MAX_PIXELS = 40_000_000; // protège contre les « bombes de décompression » d'images

/** Détecte le vrai format d'après les octets magiques (jamais d'après le nom ni le type MIME déclarés). */
export function detectType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    const text = buf.toString('latin1');
    if (!text.includes('[Content_Types].xml')) return null;
    if (text.includes('word/document.xml')) return 'docx';
    if (text.includes('xl/workbook.xml')) return 'xlsx';
  }
  return null;
}

function imagePixels(buf, ext) {
  try {
    if (ext === 'png') return buf.readUInt32BE(16) * buf.readUInt32BE(20);
    if (ext === 'jpg') {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return buf.readUInt16BE(i + 5) * buf.readUInt16BE(i + 7);
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    if (ext === 'webp' && buf.toString('latin1', 12, 16) === 'VP8X') {
      return (buf.readUIntLE(24, 3) + 1) * (buf.readUIntLE(27, 3) + 1);
    }
  } catch { /* dimensions illisibles : on laisse passer, la taille en octets reste limitée */ }
  return 0;
}

const mb = (n) => `${Math.round(n / 1024 / 1024)} Mo`;

/**
 * Valide puis enregistre un fichier téléversé.
 * @param file   { filename, data } issu du parseur multipart
 * @param opts   { allow: ['image','doc'], maxBytes, sub: 'activities', private: false }
 * @returns { path, url, size, mime, ext, originalName } — `url` n'existe que pour un fichier public.
 */
/** Valide un fichier (taille, vrai format, cohérence avec l'extension). Retourne l'extension détectée. */
export function validateFile(file, opts = {}) {
  const { allow = ['image'] } = opts;
  const maxBytes = opts.maxBytes ?? (allow.includes('doc') ? config.maxDocBytes : config.maxImageBytes);
  const data = file.data;
  if (!data?.length) throw new UploadError('Le fichier est vide.');
  if (data.length > maxBytes) throw new UploadError(`Fichier trop volumineux (maximum ${mb(maxBytes)}).`);

  const ext = detectType(data);
  const labels = { image: 'JPG, PNG ou WEBP', doc: 'PDF, DOCX ou XLSX' };
  const allowedLabel = allow.map((k) => labels[k]).join(', ');
  if (!ext || !allow.includes(TYPES[ext].kind)) throw new UploadError(`Format non autorisé. Formats acceptés : ${allowedLabel}.`);

  const declared = path.extname(file.filename || '').slice(1).toLowerCase();
  const declaredNorm = EXT_ALIASES[declared] || declared;
  if (declaredNorm && declaredNorm !== ext) {
    throw new UploadError('Le contenu du fichier ne correspond pas à son extension.');
  }
  if (TYPES[ext].kind === 'image' && imagePixels(data, ext) > MAX_PIXELS) {
    throw new UploadError('Image trop grande (dimensions excessives).');
  }
  return ext;
}

/**
 * Valide puis enregistre un fichier téléversé sur le disque local.
 * @returns { path, url, size, mime, ext, originalName } — `url` n'existe que pour un fichier public.
 */
export function saveUpload(file, opts) {
  const { sub = 'misc', isPrivate = false } = opts;
  const ext = validateFile(file, opts);
  const data = file.data;
  const cleanSub = String(sub).replace(/[^a-z0-9-]/gi, '');
  const root = isPrivate ? config.privateDir : config.uploadDir;
  const dir = path.join(root, cleanSub);
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(9).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, name), data, { mode: 0o640 });

  const rel = `${cleanSub}/${name}`;
  return {
    path: rel,
    url: isPrivate ? null : `/uploads/${rel}`,
    size: data.length,
    mime: TYPES[ext].mime,
    ext,
    originalName: path.basename(file.filename || name).slice(0, 200),
  };
}

/** Supprime un fichier public (`/uploads/...`) ou privé (`sub/nom.ext`), sans jamais sortir du dossier. */
export function deleteUpload(ref, { isPrivate = false } = {}) {
  if (!ref) return;
  const rel = isPrivate ? ref : String(ref).replace(/^\/uploads\//, '');
  if (!isPrivate && !String(ref).startsWith('/uploads/')) return;
  const abs = safeResolve(isPrivate ? config.privateDir : config.uploadDir, rel);
  if (abs) fs.promises.unlink(abs).catch(() => {});
}

export const privateFilePath = (rel) => safeResolve(config.privateDir, rel);
export const publicFilePath = (rel) => safeResolve(config.uploadDir, rel);
export const UPLOAD_EXTENSIONS = new Set(Object.keys(TYPES));
