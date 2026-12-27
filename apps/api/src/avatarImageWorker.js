import { avatarLimits as limits } from '../../../packages/shared/src/avatarLimits.js';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const watchdog = setTimeout(() => process.exit(75), limits.timeoutMs); watchdog.unref();

function rejectAnimation(image, mime) {
  if (mime === 'image/png') {
    let offset = 8, ended = false;
    while (offset + 12 <= image.length) {
      const length = image.readUInt32BE(offset), type = image.toString('ascii', offset + 4, offset + 8);
      if (length > image.length - offset - 12) fail('AVATAR_INVALID_IMAGE');
      if (type === 'acTL') fail('AVATAR_ANIMATION_UNSUPPORTED');
      offset += length + 12;
      if (type === 'IEND') { if (length) fail('AVATAR_INVALID_IMAGE'); ended = true; break; }
    }
    if (!ended) fail('AVATAR_INVALID_IMAGE');
  } else if (mime === 'image/webp') {
    // VP8X's animation flag is checked even when a decoder would select frame 1.
    let offset = 12;
    while (offset + 8 <= image.length) {
      const type = image.toString('ascii', offset, offset + 4), length = image.readUInt32LE(offset + 4);
      if (length > image.length - offset - 8) fail('AVATAR_INVALID_IMAGE');
      if (type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && length >= 1 && (image[offset + 8] & 2))) fail('AVATAR_ANIMATION_UNSUPPORTED');
      offset += 8 + length + (length % 2);
    }
  }
}

async function main() {
  const chunks = []; let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > limits.requestBytes) fail('AVATAR_INVALID_IMAGE');
    chunks.push(chunk);
  }
  const { data, mime } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime) || typeof data !== 'string') fail('AVATAR_UNSUPPORTED_FORMAT');
  const image = Buffer.from(data, 'base64');
  if (!image.length || image.length > limits.inputBytes) fail('AVATAR_TOO_LARGE');
  rejectAnimation(image, mime);
  const { default: sharp } = await import('sharp');
  sharp.cache(false); sharp.concurrency(1);
  const options = { limitInputPixels: limits.pixels, failOn: 'warning', sequentialRead: true, unlimited: false };
  const metadata = await sharp(image, options).metadata();
  if ({ png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[metadata.format] !== mime) fail('AVATAR_UNSUPPORTED_FORMAT');
  if ((metadata.pages ?? 1) !== 1) fail('AVATAR_ANIMATION_UNSUPPORTED');
  const { width, height } = metadata;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) fail('AVATAR_INVALID_IMAGE');
  if (width > limits.width || height > limits.height || width * height > limits.pixels) fail('AVATAR_DIMENSIONS_EXCEEDED');
  // Decode EVERY pixel first. Resizing directly may skip corrupt pixels via shrink-on-load.
  const raw = await sharp(image, options).rotate().toColourspace('srgb').ensureAlpha().raw().timeout({ seconds: limits.cpuSeconds }).toBuffer({ resolveWithObject: true });
  if (raw.info.channels !== 4 || raw.data.length !== raw.info.width * raw.info.height * 4 || raw.data.length > limits.pixels * 4) fail('AVATAR_INVALID_IMAGE');
  // A fresh raw-pixel encoder carries no EXIF, GPS, XMP, text chunks or file tail.
  const output = await sharp(raw.data, { raw: { width: raw.info.width, height: raw.info.height, channels: 4 } })
    .resize({ width: limits.outputEdge, height: limits.outputEdge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85, effort: 4 }).timeout({ seconds: limits.cpuSeconds }).toBuffer({ resolveWithObject: true });
  if (output.info.format !== 'webp' || output.data.length > limits.outputBytes) fail('AVATAR_TOO_LARGE');
  return { data: output.data.toString('base64'), mime: 'image/webp', width: output.info.width, height: output.info.height };
}

try { process.stdout.write(JSON.stringify(await main()), () => process.exit(0)); }
catch (error) {
  const allowed = new Set(['AVATAR_INVALID_IMAGE', 'AVATAR_UNSUPPORTED_FORMAT', 'AVATAR_TOO_LARGE', 'AVATAR_DIMENSIONS_EXCEEDED', 'AVATAR_ANIMATION_UNSUPPORTED']);
  const code = allowed.has(error.code) ? error.code : /pixel limit/i.test(error.message) ? 'AVATAR_DIMENSIONS_EXCEEDED' : /timeout/i.test(error.message) ? 'AVATAR_PROCESSING_TIMEOUT' : error.code === 'ERR_MODULE_NOT_FOUND' ? 'AVATAR_PROCESSING_UNAVAILABLE' : 'AVATAR_INVALID_IMAGE';
  process.stdout.write(JSON.stringify({ code }), () => process.exit(0));
}
