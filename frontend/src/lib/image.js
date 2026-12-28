import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE_PX } from '../../../shared/constants.js';

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('JPEG encoding failed.'));
        else resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

export async function resizeImageToJpeg(file, direction = 'photo') {
  if (!file || !(file instanceof Blob)) {
    throw new Error('Select a valid image file.');
  }

  let width;
  let height;
  let source;
  let cleanup = () => {};

  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    width = bmp.width;
    height = bmp.height;
    source = bmp;
    cleanup = () => bmp.close();
  } else {
    const img = await loadImageElement(file);
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    source = img;
  }

  try {
    const longest = Math.max(width, height);
    const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(source, 0, 0, targetW, targetH);

    let blob = await canvasToBlob(canvas, 0.85);
    for (const q of [0.75, 0.62, 0.5]) {
      if (blob.size <= MAX_IMAGE_BYTES) break;
      blob = await canvasToBlob(canvas, q);
    }

    if (blob.size > MAX_IMAGE_BYTES) {
      throw new Error('Image remains larger than 2 MiB even after resizing. Choose a smaller photo.');
    }

    const filename = `${direction.toLowerCase()}-${Date.now()}.jpg`;
    return new File([blob], filename, { type: 'image/jpeg' });
  } finally {
    cleanup();
  }
}

export async function computeBlobSha256(blob) {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
