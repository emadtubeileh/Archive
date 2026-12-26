// Camera barcode scanner. Uses the browser's BarcodeDetector where it exists
// (Chrome on Android, recent Safari), and ZXing everywhere else.

import { normalizeIsbn } from './isbn.js';

let stream = null;
let running = false;
let timer = 0;

async function nativeDetector() {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const formats = await window.BarcodeDetector.getSupportedFormats();
    if (!formats.includes('ean_13')) return null;
    return new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] });
  } catch {
    return null;
  }
}

function zxingDecoder() {
  const Z = window.ZXing;
  if (!Z) return null;
  const hints = new Map([
    [Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13]],
    [Z.DecodeHintType.TRY_HARDER, true],
  ]);
  const reader = new Z.MultiFormatReader();
  reader.setHints(hints);
  return canvas => {
    try {
      const src = new Z.HTMLCanvasElementLuminanceSource(canvas);
      return reader.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src))).getText();
    } catch {
      return null; // NotFoundException etc. — no code in this frame
    }
  };
}

/** Returns an async fn(source) -> raw barcode text | null for a video or image element. */
async function makeDecoder() {
  const det = await nativeDetector();
  if (det) {
    return async src => {
      const codes = await det.detect(src).catch(() => []);
      return codes.map(c => c.rawValue).find(v => normalizeIsbn(v)) || null;
    };
  }
  const z = zxingDecoder();
  if (!z) throw new Error('No barcode decoder available');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async src => {
    const w = src.videoWidth || src.naturalWidth || src.width;
    const h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return null;
    // First the whole picture, scaled down. Then, if nothing was read, only the middle of it at full sharpness: a barcode
    // that is small in the frame loses its thin bars when the whole picture is shrunk.
    const k = Math.min(1, 1280 / w);
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const whole = z(canvas);
    if (whole || k === 1) return whole;
    const cw = Math.round(w * .7), ch = Math.round(h * .5);
    canvas.width = cw;
    canvas.height = ch;
    ctx.drawImage(src, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cw, ch);
    return z(canvas);
  };
}

/**
 * Start scanning into `video`. Calls onIsbn(isbn13) once, then stops.
 * Rejects with a DOMException (e.g. NotAllowedError) if the camera can't start.
 */
export async function startScanner(video, onIsbn, { ignore = null, ignoreMs = 3500 } = {}) {
  stopScanner();
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException('Camera API unavailable (the page must be served over HTTPS).', 'NotSupportedError');
  }
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  // Ask for continuous autofocus where supported; barcodes are close-up.
  const [track] = stream.getVideoTracks();
  try {
    if (track.getCapabilities?.().focusMode?.includes('continuous')) {
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    }
  } catch { /* not supported */ }

  video.srcObject = stream;
  await video.play();
  const decode = await makeDecoder();
  running = true;
  const started = Date.now();

  const tick = async () => {
    if (!running) return;
    const raw = video.readyState >= 2 ? await decode(video) : null;
    const isbn = raw && normalizeIsbn(raw);
    // Skip the book that was just added while it is probably still in front of the camera.
    if (isbn && running && !(isbn === ignore && Date.now() - started < ignoreMs)) {
      stopScanner();
      onIsbn(isbn);
      return;
    }
    timer = setTimeout(tick, 120);
  };
  tick();
}

export function stopScanner() {
  running = false;
  clearTimeout(timer);
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
}

/** Decode an ISBN from a photo File. Resolves to an ISBN-13 or null. */
export async function scanImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const decode = await makeDecoder();
    const raw = await decode(img);
    return raw ? normalizeIsbn(raw) : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
