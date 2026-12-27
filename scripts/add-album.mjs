#!/usr/bin/env node
/**
 * add-album.mjs
 * สร้างภาพ Thumbnail WebP (720px) จากโฟลเดอร์รูปใน albums/<folder>
 * และอัปเดต DEFAULT_ALBUMS ใน index.html อัตโนมัติ
 *
 * ตัวอย่างการใช้งาน:
 *   node scripts/add-album.mjs sports-day --title "กีฬาสี 2026" --title-en "Sports Day 2026" --date "20 NOV 2026"
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ALBUMS_DIR = path.join(ROOT_DIR, 'albums');
const INDEX_HTML_PATH = path.join(ROOT_DIR, 'index.html');
const SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function printHelp() {
  console.log(`
วิธีใช้งาน:
  node scripts/add-album.mjs <ชื่อโฟลเดอร์ใน albums> [ตัวเลือก]

ตัวอย่าง:
  node scripts/add-album.mjs sports-day --title "กีฬาสี 2026" --title-en "Sports Day 2026" --date "20 NOV 2026"
  node scripts/add-album.mjs christmas --dry-run

ตัวเลือกเพิ่มเติม:
  --title <ข้อความ>         ชื่ออัลบั้มภาษาไทย (ค่าเริ่มต้น: ชื่อโฟลเดอร์)
  --title-en <ข้อความ>      ชื่ออัลบั้มภาษาอังกฤษ (ค่าเริ่มต้น: เหมือน --title)
  --subtitle <ข้อความ>      คำอธิบายสั้นภาษาไทย
  --subtitle-en <ข้อความ>   คำอธิบายสั้นภาษาอังกฤษ
  --date <ข้อความ>          วันที่ของงาน เช่น "20 NOV 2026" (ค่าเริ่มต้น: วันที่วันนี้)
  --code <ข้อความ>          รหัสอัลบั้ม เช่น "ALBUM 02" (ค่าเริ่มต้น: รันเลขอัตโนมัติ)
  --id <ข้อความ>            Album ID เช่น "alb-sports-day" (ค่าเริ่มต้น: alb-<slug>)
  --camera <ข้อความ>        ป้ายกำกับสำรองเมื่อรูปไม่มี EXIF (ค่าเริ่มต้น: FULL-RES ARCHIVE)
  --no-exif                 ปิดการอ่านค่ากล้อง EXIF จริง (ใช้ค่า --camera แทนทั้งหมด)
  --cover <ชื่อไฟล์>         ชื่อไฟล์รูปหน้าปก (ค่าเริ่มต้น: รูปแรกในโฟลเดอร์)
  --width <พิกเซล>          ความกว้างสูงสุดของ Thumbnail (ค่าเริ่มต้น: 720)
  --quality <1-100>         คุณภาพ WebP (ค่าเริ่มต้น: 80)
  --force                   สร้าง Thumbnail ใหม่ทับไฟล์เดิมทั้งหมด
  --no-bump                 ไม่ขยับเวอร์ชัน ALBUMS_STORAGE_KEY ใน index.html
  --dry-run                 ทดสอบและดูสรุปโดยยังไม่เขียนไฟล์จริง
  -h, --help                แสดงวิธีใช้งานนี้
`);
}

function parseArgs(argv) {
  const opts = {
    folder: null,
    title: null,
    titleEn: null,
    subtitle: null,
    subtitleEn: null,
    date: null,
    code: null,
    id: null,
    camera: 'FULL-RES ARCHIVE',
    cover: null,
    width: 720,
    quality: 80,
    force: false,
    noExif: false,
    noBump: false,
    dryRun: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--no-exif') {
      opts.noExif = true;
    } else if (arg === '--no-bump') {
      opts.noBump = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`ตัวเลือก ${arg} ต้องระบุค่าต่อท้าย`);
      }
      i++;
      switch (arg) {
        case '--title': opts.title = next; break;
        case '--title-en': opts.titleEn = next; break;
        case '--subtitle': opts.subtitle = next; break;
        case '--subtitle-en': opts.subtitleEn = next; break;
        case '--date': opts.date = next; break;
        case '--code': opts.code = next; break;
        case '--id': opts.id = next; break;
        case '--camera': opts.camera = next; break;
        case '--cover': opts.cover = next; break;
        case '--width': opts.width = Math.max(160, Number.parseInt(next, 10) || 720); break;
        case '--quality': opts.quality = Math.min(100, Math.max(30, Number.parseInt(next, 10) || 80)); break;
        default:
          throw new Error(`ไม่รู้จักตัวเลือก: ${arg}`);
      }
    } else if (!opts.folder) {
      opts.folder = arg.replace(/^albums[\\/]+/i, '').replace(/[\\/]+$/, '');
    } else {
      throw new Error(`พารามิเตอร์เกินที่กำหนด: ${arg}`);
    }
  }

  return opts;
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'album';
}

function titleFromFolder(folder) {
  return folder
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatTodayDate() {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function loadSharp() {
  try {
    const mod = await import('sharp');
    return mod.default || mod;
  } catch {
    throw new Error(
      'ไม่พบแพ็กเกจ sharp ในเครื่อง กรุณารันคำสั่งติดตั้งก่อน:\n  npm install sharp'
    );
  }
}

async function generateThumbnails(albumDir, imageFiles, opts) {
  const thumbsDir = path.join(albumDir, 'thumbs');
  let sharp = null;
  let generated = 0;
  let skipped = 0;
  let totalOrigBytes = 0;
  let totalThumbBytes = 0;
  const thumbMap = new Map();

  if (!opts.dryRun) {
    await fs.mkdir(thumbsDir, { recursive: true });
  }

  for (const filename of imageFiles) {
    const srcPath = path.join(albumDir, filename);
    const base = path.parse(filename).name;
    const thumbName = `${base}.webp`;
    const destPath = path.join(thumbsDir, thumbName);
    thumbMap.set(filename, thumbName);

    const srcStat = await fs.stat(srcPath);
    totalOrigBytes += srcStat.size;

    let needsBuild = opts.force;
    if (!needsBuild) {
      try {
        const destStat = await fs.stat(destPath);
        if (destStat.mtimeMs < srcStat.mtimeMs || destStat.size === 0) {
          needsBuild = true;
        } else {
          totalThumbBytes += destStat.size;
        }
      } catch {
        needsBuild = true;
      }
    }

    if (!needsBuild) {
      skipped++;
      continue;
    }

    if (opts.dryRun) {
      generated++;
      continue;
    }

    if (!sharp) sharp = await loadSharp();
    await sharp(srcPath)
      .rotate()
      .resize({ width: opts.width, withoutEnlargement: true })
      .webp({ quality: opts.quality, effort: 5 })
      .toFile(destPath);

    const destStat = await fs.stat(destPath);
    totalThumbBytes += destStat.size;
    generated++;
  }

  return { thumbMap, generated, skipped, totalOrigBytes, totalThumbBytes };
}

function extractDefaultAlbumsRegion(html) {
  const startMarker = '// ==================== DEFAULT ALBUMS ====================';
  const endMarker = '// ==================== TRANSLATIONS ====================';
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error('ไม่พบบล็อก DEFAULT_ALBUMS ใน index.html');
  }

  const block = html.slice(startIdx, endIdx);
  const declMatch = block.match(/const\s+DEFAULT_ALBUMS\s*=\s*(\[[\s\S]*?\]);/);
  if (!declMatch) {
    throw new Error('ไม่พบการประกาศ const DEFAULT_ALBUMS = [...] ใน index.html');
  }

  const arraySource = declMatch[1];
  const existingAlbums = vm.runInNewContext(`(${arraySource})`);
  if (!Array.isArray(existingAlbums)) {
    throw new Error('DEFAULT_ALBUMS ใน index.html ไม่ใช่ Array');
  }

  return {
    startIdx,
    endIdx,
    block,
    declOffset: declMatch.index,
    declLength: declMatch[0].length,
    existingAlbums
  };
}

function indentBlock(str, spaces) {
  const pad = ' '.repeat(spaces);
  return str
    .split('\n')
    .map((line) => (line ? pad + line : line))
    .join('\n');
}

function formatAlbumEntry(album) {
  const json = JSON.stringify(album, null, 2);
  return `        // @album-start:${album.id}\n${indentBlock(json, 8)}\n        // @album-end:${album.id}`;
}

function validateHtmlScript(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!match) throw new Error('ไม่พบแท็ก <script> ใน index.html');
  new vm.Script(match[1], { filename: 'index.html' });
}

function updateIndexHtml(html, newAlbum, opts) {
  const region = extractDefaultAlbumsRegion(html);
  const existingIdx = region.existingAlbums.findIndex((a) => a.id === newAlbum.id);
  const existing = existingIdx >= 0 ? region.existingAlbums[existingIdx] : null;

  if (!opts.code) {
    newAlbum.code = existing
      ? existing.code
      : `ALBUM ${String(region.existingAlbums.length + 1).padStart(2, '0')}`;
  }

  let updatedHtml = html;
  const startTag = `        // @album-start:${newAlbum.id}`;
  const endTag = `        // @album-end:${newAlbum.id}`;
  const tagStart = html.indexOf(startTag);
  const tagEnd = html.indexOf(endTag);

  if (existing && tagStart !== -1 && tagEnd !== -1 && tagEnd > tagStart) {
    const formatted = formatAlbumEntry(newAlbum);
    updatedHtml = html.slice(0, tagStart) + formatted + html.slice(tagEnd + endTag.length);
  } else if (existing) {
    const merged = [...region.existingAlbums];
    merged[existingIdx] = newAlbum;
    const serialized = `const DEFAULT_ALBUMS = [\n${merged.map(formatAlbumEntry).join(',\n')}\n      ];`;
    const absStart = region.startIdx + region.declOffset;
    updatedHtml = html.slice(0, absStart) + serialized + html.slice(absStart + region.declLength);
  } else {
    const absStart = region.startIdx + region.declOffset;
    const declText = html.slice(absStart, absStart + region.declLength);
    const closeIdx = declText.lastIndexOf('];');
    if (closeIdx === -1) throw new Error('ไม่พบจุดปิด ]; ของ DEFAULT_ALBUMS');
    const beforeClose = declText.slice(0, closeIdx).trimEnd();
    const needsComma = region.existingAlbums.length > 0 && !beforeClose.endsWith(',');
    const insertion = `${needsComma ? ',' : ''}\n${formatAlbumEntry(newAlbum)}\n      `;
    const newDecl = beforeClose + insertion + declText.slice(closeIdx);
    updatedHtml = html.slice(0, absStart) + newDecl + html.slice(absStart + region.declLength);
  }

  let storageKeyChange = null;
  if (!opts.noBump) {
    const keyMatch = updatedHtml.match(/(const\s+ALBUMS_STORAGE_KEY\s*=\s*'myphoto_albums_v)(\d+)(')/);
    if (keyMatch) {
      const prevVer = Number.parseInt(keyMatch[2], 10);
      const nextVer = prevVer + 1;
      updatedHtml = updatedHtml.replace(keyMatch[0], `${keyMatch[1]}${nextVer}${keyMatch[3]}`);
      storageKeyChange = `myphoto_albums_v${prevVer} -> myphoto_albums_v${nextVer}`;
    }
  }

  validateHtmlScript(updatedHtml);
  return {
    updatedHtml,
    action: existing ? 'updated' : 'added',
    storageKeyChange
  };
}

function parseJpegExif(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xFF) break;
    const marker = buf[off + 1];
    if (marker === 0xDA || marker === 0xD9) break;
    const len = buf.readUInt16BE(off + 2);
    if (len < 2 || off + 2 + len > buf.length) break;
    if (marker === 0xE1 && off + 10 <= buf.length && buf.toString('ascii', off + 4, off + 10) === 'Exif\0\0') {
      const tiff = off + 10;
      if (tiff + 8 > buf.length) return null;
      const endian = buf.toString('ascii', tiff, tiff + 2);
      if (endian !== 'II' && endian !== 'MM') return null;
      const le = endian === 'II';
      const u16 = (p) => (p + 2 <= buf.length ? (le ? buf.readUInt16LE(p) : buf.readUInt16BE(p)) : 0);
      const u32 = (p) => (p + 4 <= buf.length ? (le ? buf.readUInt32LE(p) : buf.readUInt32BE(p)) : 0);
      const readVal = (type, count, valOff) => {
        if (type === 2) {
          const p = count <= 4 ? valOff : tiff + u32(valOff);
          if (p < 0 || p + count > buf.length) return '';
          return buf.toString('utf8', p, p + count).replace(/\0+$/, '').trim();
        }
        if (type === 3) return u16(valOff);
        if (type === 4) return u32(valOff);
        if (type === 5) {
          const p = tiff + u32(valOff);
          if (p < 0 || p + 8 > buf.length) return 0;
          const n = u32(p);
          const d = u32(p + 4);
          return d ? n / d : 0;
        }
        return null;
      };
      const out = {};
      const scanIfd = (ifdOff, map) => {
        if (ifdOff < tiff || ifdOff + 2 > buf.length) return 0;
        const cnt = u16(ifdOff);
        let exifPtr = 0;
        for (let i = 0; i < cnt; i++) {
          const e = ifdOff + 2 + i * 12;
          if (e + 12 > buf.length) break;
          const tag = u16(e);
          const type = u16(e + 2);
          const count = u32(e + 4);
          if (tag === 0x8769) exifPtr = tiff + u32(e + 8);
          else if (map[tag]) out[map[tag]] = readVal(type, count, e + 8);
        }
        return exifPtr;
      };
      const ifd0 = tiff + u32(tiff + 4);
      const exifPtr = scanIfd(ifd0, { 0x010F: 'make', 0x0110: 'model' });
      if (exifPtr) scanIfd(exifPtr, { 0x829A: 'exp', 0x829D: 'fnum', 0x8827: 'iso', 0x920A: 'focal' });
      return out;
    }
    off += 2 + len;
  }
  return null;
}

function formatExifCamera(exif) {
  if (!exif) return null;
  const parts = [];
  const make = String(exif.make || '').trim();
  const model = String(exif.model || '').trim();
  if (model) {
    const fullModel = make && !model.toLowerCase().includes(make.toLowerCase())
      ? `${make} ${model}`
      : model;
    parts.push(fullModel.toUpperCase());
  } else if (make) {
    parts.push(make.toUpperCase());
  }
  if (typeof exif.focal === 'number' && exif.focal > 0) {
    parts.push(`${Math.round(exif.focal)}MM`);
  }
  if (typeof exif.fnum === 'number' && exif.fnum > 0) {
    const f = Number.isInteger(exif.fnum) ? exif.fnum : Number(exif.fnum.toFixed(1));
    parts.push(`F${f}`);
  }
  if (typeof exif.exp === 'number' && exif.exp > 0) {
    const s = exif.exp < 1 ? `1/${Math.round(1 / exif.exp)}s` : `${Number(exif.exp.toFixed(1))}s`;
    parts.push(s);
  }
  if (typeof exif.iso === 'number' && exif.iso > 0) {
    parts.push(`ISO ${exif.iso}`);
  }
  return parts.length ? parts.join(' · ') : null;
}

async function readExifCameraLabel(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '.jpg' && ext !== '.jpeg') return null;
  let fh;
  try {
    fh = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(131072);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return formatExifCamera(parseJpegExif(buf.subarray(0, bytesRead)));
  } catch {
    return null;
  } finally {
    if (fh) await fh.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.folder) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  const albumDir = path.join(ALBUMS_DIR, opts.folder);
  try {
    const stat = await fs.stat(albumDir);
    if (!stat.isDirectory()) throw new Error();
  } catch {
    throw new Error(`ไม่พบโฟลเดอร์อัลบั้ม: ${albumDir}`);
  }

  const entries = await fs.readdir(albumDir, { withFileTypes: true });
  const imageFiles = entries
    .filter((e) => e.isFile() && SUPPORTED_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (imageFiles.length === 0) {
    throw new Error(`ไม่พบไฟล์รูปภาพ (.jpg/.jpeg/.png/.webp) ใน ${albumDir}`);
  }

  const slug = slugify(opts.folder);
  const albumId = opts.id || `alb-${slug}`;
  const titleTh = opts.title || titleFromFolder(opts.folder);
  const titleEn = opts.titleEn || titleTh;
  const subtitleTh = opts.subtitle || `รวมภาพความทรงจำ ${titleTh}`;
  const subtitleEn = opts.subtitleEn || `${titleEn} moments & memories`;
  const dateStr = opts.date || formatTodayDate();

  const { thumbMap, generated, skipped, totalOrigBytes, totalThumbBytes } =
    await generateThumbnails(albumDir, imageFiles, opts);

  const coverFile = opts.cover && imageFiles.includes(opts.cover) ? opts.cover : imageFiles[0];
  const coverThumb = `albums/${opts.folder}/thumbs/${thumbMap.get(coverFile)}`;
  const padLen = Math.max(3, String(imageFiles.length).length);

  let exifFoundCount = 0;
  const photos = [];
  for (let idx = 0; idx < imageFiles.length; idx++) {
    const filename = imageFiles[idx];
    const num = String(idx + 1).padStart(padLen, '0');
    const thumbName = thumbMap.get(filename);
    const exifLabel = opts.noExif ? null : await readExifCameraLabel(path.join(albumDir, filename));
    if (exifLabel) exifFoundCount++;
    photos.push({
      id: `${slug}-${num}`,
      title: { th: `${titleTh} #${num}`, en: `${titleEn} #${num}` },
      camera: exifLabel || opts.camera,
      thumb: `albums/${opts.folder}/thumbs/${thumbName}`,
      url: `albums/${opts.folder}/${filename}`
    });
  }

  const newAlbum = {
    id: albumId,
    code: opts.code || '',
    date: dateStr,
    title: { th: titleTh, en: titleEn },
    subtitle: { th: subtitleTh, en: subtitleEn },
    cover: coverThumb,
    photos
  };

  const currentHtml = await fs.readFile(INDEX_HTML_PATH, 'utf8');
  const { updatedHtml, action, storageKeyChange } = updateIndexHtml(currentHtml, newAlbum, opts);

  if (!opts.dryRun) {
    await fs.writeFile(INDEX_HTML_PATH, updatedHtml, 'utf8');
  }

  const modeLabel = opts.dryRun ? '[DRY-RUN ไม่ได้เขียนไฟล์จริง]' : '[สำเร็จ]';
  console.log(`\n${modeLabel} อัลบั้ม: ${newAlbum.title.th} (${newAlbum.id} · ${newAlbum.code})`);
  console.log(`- โฟลเดอร์: albums/${opts.folder}/ (${imageFiles.length} รูป)`);
  console.log(`- ข้อมูลกล้อง EXIF: พบ ${exifFoundCount}/${imageFiles.length} รูป${exifFoundCount < imageFiles.length ? ` (ส่วนที่เหลือใช้ "${opts.camera}")` : ''}`);
  console.log(`- Thumbnail WebP (${opts.width}px, q=${opts.quality}): สร้างใหม่ ${generated} รูป, ข้ามที่มีอยู่แล้ว ${skipped} รูป`);
  if (!opts.dryRun && totalThumbBytes > 0) {
    const pct = ((1 - totalThumbBytes / totalOrigBytes) * 100).toFixed(1);
    console.log(`- ขนาดรวม: ${formatMB(totalOrigBytes)} -> ${formatMB(totalThumbBytes)} (-${pct}%)`);
  }
  console.log(`- อัปเดต index.html: ${action === 'added' ? 'เพิ่มอัลบั้มใหม่' : 'อัปเดตอัลบั้มเดิม'} เรียบร้อย (ผ่านการตรวจ syntax JS)`);
  if (storageKeyChange) {
    console.log(`- Storage Key: ${storageKeyChange}`);
  }
  if (!opts.dryRun) {
    console.log('\nขั้นตอนถัดไปสำหรับอัปขึ้น GitHub Pages:');
    console.log(`  git add index.html albums/${opts.folder}`);
    console.log(`  git commit -m "Add album: ${newAlbum.title.en}"`);
    console.log('  git push\n');
  }
}

main().catch((err) => {
  console.error(`\n[ผิดพลาด] ${err.message}\n`);
  process.exit(1);
});
