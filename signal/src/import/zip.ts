// Minimal, defensive ZIP reader for XLSX packages. Reads the central directory first, rejects
// encrypted, ZIP64, unusual-compression and oversized entries, and inflates only the parts the
// caller asks for, counting bytes as they are produced so a lying header cannot exhaust memory.

import { Inflate } from "fflate";
import { ImportRejected, LIMITS } from "./limits";

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  encrypted: boolean;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export class ZipReader {
  readonly entries = new Map<string, ZipEntry>();
  private expanded = 0;

  constructor(private bytes: Uint8Array) {
    this.readCentralDirectory();
  }

  private readCentralDirectory(): void {
    const b = this.bytes;
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
      if (u32(b, i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ImportRejected("The file is not a valid Excel workbook (no ZIP directory found).", "corrupt");
    const count = u16(b, eocd + 10);
    const cdSize = u32(b, eocd + 12);
    const cdOffset = u32(b, eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new ImportRejected("Very large (ZIP64) workbooks are not supported.", "unsupported-format");
    }
    if (count > LIMITS.maxZipEntries) throw new ImportRejected("The workbook contains too many internal parts.", "limit-exceeded");
    if (cdOffset + cdSize > b.length) throw new ImportRejected("The workbook is truncated or corrupt.", "corrupt");
    let p = cdOffset;
    let declaredTotal = 0;
    for (let i = 0; i < count; i++) {
      if (u32(b, p) !== 0x02014b50) throw new ImportRejected("The workbook directory is corrupt.", "corrupt");
      const flags = u16(b, p + 8);
      const method = u16(b, p + 10);
      const compressedSize = u32(b, p + 20);
      const uncompressedSize = u32(b, p + 24);
      const nameLen = u16(b, p + 28);
      const extraLen = u16(b, p + 30);
      const commentLen = u16(b, p + 32);
      const localHeaderOffset = u32(b, p + 42);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/")) continue;
      if (name.startsWith("/") || name.split("/").includes("..")) throw new ImportRejected("The workbook contains an unsafe part name.", "unsafe-content");
      declaredTotal += uncompressedSize;
      this.entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset, encrypted: (flags & 1) === 1 });
    }
    if (declaredTotal > LIMITS.maxExpandedBytes * 4) {
      throw new ImportRejected("The workbook expands to more data than Signal accepts.", "limit-exceeded");
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  /** Reads and inflates one part, enforcing per-part and cumulative limits. */
  read(name: string): Uint8Array {
    const e = this.entries.get(name);
    if (!e) throw new ImportRejected(`The workbook is missing ${name}.`, "corrupt");
    if (e.encrypted) throw new ImportRejected("The workbook is encrypted or password-protected.", "encrypted");
    if (e.uncompressedSize > LIMITS.maxEntryBytes) throw new ImportRejected("A worksheet in this workbook is larger than Signal accepts.", "limit-exceeded");
    if (e.uncompressedSize > 1_000_000 && e.compressedSize > 0 && e.uncompressedSize / e.compressedSize > LIMITS.maxCompressionRatio) {
      throw new ImportRejected("The workbook has an abnormal compression ratio and was rejected.", "unsafe-content");
    }
    if (this.expanded + e.uncompressedSize > LIMITS.maxExpandedBytes) {
      throw new ImportRejected("The workbook expands to more data than Signal accepts.", "limit-exceeded");
    }
    const b = this.bytes;
    const lh = e.localHeaderOffset;
    if (lh + 30 > b.length || u32(b, lh) !== 0x04034b50) throw new ImportRejected("The workbook is corrupt.", "corrupt");
    const start = lh + 30 + u16(b, lh + 26) + u16(b, lh + 28);
    const end = start + e.compressedSize;
    if (end > b.length) throw new ImportRejected("The workbook is truncated or corrupt.", "corrupt");
    const data = b.subarray(start, end);
    const cap = e.uncompressedSize;
    let out: Uint8Array;
    if (e.method === 0) {
      out = data.slice();
    } else if (e.method === 8) {
      out = new Uint8Array(cap);
      let written = 0;
      let overflow = false;
      const inf = new Inflate((chunk) => {
        if (written + chunk.length > cap) {
          overflow = true;
          return;
        }
        out.set(chunk, written);
        written += chunk.length;
      });
      // Feed small slices so a single push can never produce an unbounded amount of output.
      const STEP = 4096;
      try {
        for (let i = 0; i < data.length && !overflow; i += STEP) inf.push(data.subarray(i, Math.min(data.length, i + STEP)), i + STEP >= data.length);
      } catch {
        throw new ImportRejected("The workbook is corrupt (a part could not be decompressed).", "corrupt");
      }
      if (overflow) throw new ImportRejected("A workbook part is larger than its header declares and was rejected.", "unsafe-content");
      if (written !== cap) throw new ImportRejected("The workbook is corrupt (a part is shorter than declared).", "corrupt");
    } else {
      throw new ImportRejected("The workbook uses an unsupported compression method.", "unsupported-format");
    }
    this.expanded += out.length;
    return out;
  }

  readText(name: string): string {
    return new TextDecoder("utf-8").decode(this.read(name));
  }
}
