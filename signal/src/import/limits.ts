// Import safety limits. Documented in SECURITY.md § "Spreadsheet import". Each limit is checked
// before the corresponding data is expanded or loaded: file size before reading, declared ZIP
// sizes before inflating, actual inflated bytes while inflating, rows/columns while parsing.

export const LIMITS = {
  /** Largest file accepted, checked before the file is read into memory. */
  maxFileBytes: 20 * 1024 * 1024,
  /** Total uncompressed size of the parts Signal reads from an XLSX. */
  maxExpandedBytes: 120 * 1024 * 1024,
  /** Largest single uncompressed part. */
  maxEntryBytes: 60 * 1024 * 1024,
  /** Highest compression ratio accepted for a part larger than 1 MB (zip-bomb guard). */
  maxCompressionRatio: 200,
  maxZipEntries: 5000,
  maxSheets: 50,
  maxRowsPerSheet: 20_000,
  maxColumns: 200,
  maxCellChars: 32_767,
  /** Wall-clock parsing budget. */
  maxParseMs: 20_000,
} as const;

export class ImportRejected extends Error {
  constructor(
    message: string,
    readonly code:
      | "too-large"
      | "unsupported-format"
      | "macro-enabled"
      | "encrypted"
      | "corrupt"
      | "limit-exceeded"
      | "timeout"
      | "unsafe-content",
  ) {
    super(message);
  }
}

export const ACCEPTED_EXTENSIONS = [".xlsx", ".csv"];
