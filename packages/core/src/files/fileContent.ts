import { readFileSync } from 'node:fs';

export type FileContentKind =
  /** Contains NUL bytes and is not UTF-16: copied byte-for-byte, never edited. */
  | 'binary'
  /** ASCII / UTF-8 (with or without BOM) or any single-byte encoding: edited through a latin1 view. */
  | 'byteText'
  | 'utf16le'
  | 'utf16be';

/** A NUL byte within this many leading bytes marks a file as binary. */
export const BINARY_SNIFF_LENGTH = 8000;

/**
 * A file read so it can be written back byte-identical except where the text changed.
 * Byte text is decoded as latin1 (one char per byte), which is lossless for any byte sequence:
 * ASCII patterns can never match inside a UTF-8 multibyte sequence, so BOMs, line endings and
 * non-ASCII text outside the replaced names come back exactly as they were.
 */
export class FileContent {
  private constructor(
    readonly kind: FileContentKind,
    /** Decoded text (latin1 view for byteText, empty for binary). */
    readonly text: string,
    readonly raw: Buffer,
  ) {}

  get isBinary(): boolean {
    return this.kind === 'binary';
  }

  /** True when `text` is a latin1 view of UTF-8 bytes rather than real Unicode text. */
  get isLatin1View(): boolean {
    return this.kind === 'byteText';
  }

  static fromBytes(bytes: Buffer): FileContent {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new FileContent('utf16le', bytes.subarray(2).toString('utf16le'), bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      const swapped = Buffer.from(bytes.subarray(2));
      swapped.swap16();
      return new FileContent('utf16be', swapped.toString('utf16le'), bytes);
    }
    if (bytes.subarray(0, BINARY_SNIFF_LENGTH).includes(0)) {
      return new FileContent('binary', '', bytes);
    }
    return new FileContent('byteText', bytes.toString('latin1'), bytes);
  }

  static read(path: string): FileContent {
    return FileContent.fromBytes(readFileSync(path));
  }

  /** Encodes changed text back with the original encoding and BOM. */
  encode(newText: string): Buffer {
    switch (this.kind) {
      case 'byteText':
        return Buffer.from(newText, 'latin1');
      case 'utf16le':
        return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(newText, 'utf16le')]);
      case 'utf16be': {
        const body = Buffer.from(newText, 'utf16le');
        body.swap16();
        return Buffer.concat([Buffer.from([0xfe, 0xff]), body]);
      }
      default:
        throw new Error('Binary files are never re-encoded.');
    }
  }
}
