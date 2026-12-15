// Images students and instructors attach to a chat question. They're scaled in the browser
// and sent as base64 with the question; the server uses them for that answer only and never
// saves them.

/** At most this many images per question (the backend and QA service enforce it too). */
export const MAX_IMAGES = 3;

/** Largest image sent, after scaling (the backend and QA service reject anything bigger). */
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** Largest file accepted before scaling. */
export const MAX_ORIGINAL_BYTES = 15 * 1024 * 1024;

/**
 * Longest edge sent, in pixels: the answer model's limit (Sonnet 4.6, the QA service's
 * TEXT_MODEL). Larger images are scaled down by the model anyway. Raise to 2576 if
 * TEXT_MODEL moves to Sonnet 5.5 or later.
 */
export const MAX_IMAGE_EDGE = 1568;

export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

/** An image ready to send: what the API takes, plus a preview for the chat. */
export interface AttachedImage {
  id: string;
  name: string;
  mediaType: 'image/png' | 'image/jpeg';
  data: string;
  previewUrl: string;
}

/** Width and height scaled down (never up) so the longest edge is at most maxEdge. */
export function scaledSize(width: number, height: number, maxEdge: number = MAX_IMAGE_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest === 0) {
    return { width, height };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Why this file can't be attached when `attached` images are already there, or null if it can. */
export function checkImageFile(file: { type: string; size: number }, attached: number): string | null {
  if (attached >= MAX_IMAGES) {
    return `You can attach up to ${MAX_IMAGES} images.`;
  }
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'Only PNG, JPEG, WebP and GIF images can be attached.';
  }
  if (file.size > MAX_ORIGINAL_BYTES) {
    return `Images can be at most ${MAX_ORIGINAL_BYTES / (1024 * 1024)} MB.`;
  }
  return null;
}

/** Decoded size of base64 data, in bytes. */
export function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That image couldn't be opened."));
    };
    img.src = url;
  });
}

/**
 * Scales an image to MAX_IMAGE_EDGE and re-encodes it: PNG for PNG, WebP and GIF
 * (keeps screenshot text sharp; a GIF keeps its first frame), JPEG at quality 0.85 for
 * JPEG, and JPEG for anything still over MAX_IMAGE_BYTES. Throws with a message for
 * the user if it can't be attached.
 */
export async function prepareImage(file: File): Promise<AttachedImage> {
  const img = await loadImage(file);
  const { width, height } = scaledSize(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error("That image couldn't be processed.");
  }
  ctx.drawImage(img, 0, 0, width, height);

  let mediaType: AttachedImage['mediaType'] = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  let dataUrl = canvas.toDataURL(mediaType, 0.85);
  if (base64Bytes(dataUrl.split(',')[1] ?? '') > MAX_IMAGE_BYTES && mediaType === 'image/png') {
    mediaType = 'image/jpeg';
    // JPEG has no transparency: put the image on white first
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    dataUrl = canvas.toDataURL(mediaType, 0.85);
  }
  const data = dataUrl.split(',')[1] ?? '';
  if (!data || base64Bytes(data) > MAX_IMAGE_BYTES) {
    throw new Error('That image is too large to attach, even after scaling it down.');
  }
  return { id: newId(), name: file.name || 'image', mediaType, data, previewUrl: dataUrl };
}

/**
 * A saved question starts with one line per attached image: "[Image not saved: <description>]",
 * or "[Image not saved]" without a description (the backend's ChatService writes them).
 */
export const IMAGE_PLACEHOLDER_PATTERN = /^\[Image not saved(?::\s*(.*))?\]$/;

/**
 * Splits a saved question into its leading image placeholders (each one's description,
 * or null) and the question itself. Only whole lines at the start count.
 */
export function splitImagePlaceholders(text: string): { descriptions: (string | null)[]; question: string } {
  const lines = text.split('\n');
  const descriptions: (string | null)[] = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const match = IMAGE_PLACEHOLDER_PATTERN.exec(lines[i]);
    if (!match) break;
    descriptions.push(match[1]?.trim() || null);
  }
  return { descriptions, question: lines.slice(i).join('\n') };
}
