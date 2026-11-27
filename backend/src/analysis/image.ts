import { HttpError } from "../lib/errors.js";

export type SupportedMediaType = "image/jpeg" | "image/png";

export interface ValidatedImage {
  base64: string;
  mediaType: SupportedMediaType;
  bytes: number;
  width: number;
  height: number;
}

/** Anthropic accepts images up to 5 MB; the iOS app sends ~0.3-1.5 MB JPEGs. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MIN_IMAGE_SIDE = 320;
export const MAX_IMAGE_SIDE = 8000;

function jpegDimensions(buffer: Buffer): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1]!;
    // Standalone markers without a length.
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

function pngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24 || buffer.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * Validates an uploaded photo entirely in memory. The bytes are never written to disk or logs.
 */
export function validateImage(base64: string, declaredType: string): ValidatedImage {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
  if (cleaned.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new HttpError(400, "invalid_image", "The photo could not be read. Please choose it again.");
  }
  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, "image_too_large", "The photo is too large. Please choose a smaller one.");
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const mediaType: SupportedMediaType | null = isJpeg ? "image/jpeg" : isPng ? "image/png" : null;
  if (!mediaType || mediaType !== declaredType) {
    throw new HttpError(415, "unsupported_image", "Please upload a JPEG or PNG photo.");
  }

  const dimensions = isJpeg ? jpegDimensions(buffer) : pngDimensions(buffer);
  if (!dimensions) {
    throw new HttpError(400, "invalid_image", "The photo could not be read. Please choose it again.");
  }
  const shortSide = Math.min(dimensions.width, dimensions.height);
  const longSide = Math.max(dimensions.width, dimensions.height);
  if (shortSide < MIN_IMAGE_SIDE) {
    throw new HttpError(
      422,
      "image_too_small",
      "The photo resolution is too low for a reliable analysis. Please use a sharper photo.",
    );
  }
  if (longSide > MAX_IMAGE_SIDE) {
    throw new HttpError(413, "image_too_large", "The photo dimensions are too large.");
  }

  return { base64: cleaned, mediaType, bytes: buffer.length, ...dimensions };
}
