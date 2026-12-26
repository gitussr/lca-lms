/**
 * What an uploaded file really is, judged from its first bytes (F-702). The
 * client's file name and content type are never believed.
 */

export type VideoContentType = 'video/mp4' | 'video/webm';

/** Enough of a file for `detectVideoType`. */
export const HEAD_BYTES = 64;

/**
 * MP4 "major brands" that browsers play. Left out on purpose: QuickTime
 * (`qt  `), audio (`M4A `) and still images (`heic`, `avif`), which use the
 * same container.
 */
const MP4_BRANDS = /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/;
const EBML_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
/** The EBML DocType element with the value "webm" (Matroska's says "matroska"). */
const WEBM_DOCTYPE = Buffer.concat([Buffer.from([0x42, 0x82, 0x84]), Buffer.from('webm')]);

/** The type of a file that starts with `head`, or null if it isn't a video we accept. */
export function detectVideoType(head: Buffer): VideoContentType | null {
  if (
    head.length >= 12 &&
    head.toString('latin1', 4, 8) === 'ftyp' &&
    MP4_BRANDS.test(head.toString('latin1', 8, 12))
  ) {
    return 'video/mp4';
  }
  if (
    head.subarray(0, 4).equals(EBML_MAGIC) &&
    head.subarray(0, HEAD_BYTES).includes(WEBM_DOCTYPE)
  ) {
    return 'video/webm';
  }
  return null;
}

export type RangeResult = { start: number; end: number } | 'full' | 'unsatisfiable';

/**
 * A `Range` header against a file of `size` bytes; `end` is inclusive.
 * Anything but one plain byte range is ignored, as RFC 9110 allows, and the
 * whole file is sent.
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return 'full';
  if (match[1] === '') {
    const last = Number(match[2]);
    return last === 0 ? 'unsatisfiable' : { start: Math.max(0, size - last), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (match[2] !== '' && Number(match[2]) < start) return 'full';
  return start >= size ? 'unsatisfiable' : { start, end };
}
