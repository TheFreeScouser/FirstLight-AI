// Platform services. The desktop build routes everything through narrowly scoped Rust commands
// (file dialogs, reads with size limits, writes to user-chosen destinations, window backdrop).
// The browser preview uses downloads and file inputs, and simulates the backdrop.

import { invoke } from "@tauri-apps/api/core";
import { BrowserStorage } from "../storage/browser";
import { TauriStorage } from "../storage/tauri";
import type { StorageBackend } from "../storage/types";
import { LIMITS } from "../import/limits";

export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type SaveKind = "pdf" | "backup" | "csv" | "xlsx";
export type OpenKind = "spreadsheet" | "backup";

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

export interface Platform {
  kind: "desktop" | "browser";
  storage: StorageBackend;
  /** Asks the user where to save. Returns the chosen location (for display) or null if cancelled. */
  saveFile(bytes: Uint8Array, suggestedName: string, kind: SaveKind): Promise<string | null>;
  /** Asks the user for a file. Size limits are checked before the file is read. */
  openFile(kind: OpenKind): Promise<PickedFile | null>;
  setBackdrop(mode: "frosted" | "reduced" | "opaque"): Promise<{ supported: boolean }>;
  systemPrefersReducedTransparency(): Promise<boolean>;
  appVersion(): Promise<string>;
}

const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

class DesktopPlatform implements Platform {
  kind = "desktop" as const;
  storage = new TauriStorage();
  async saveFile(bytes: Uint8Array, suggestedName: string, kind: SaveKind) {
    return invoke<string | null>("export_file", bytes, { headers: { "x-signal-name": encodeURIComponent(suggestedName), "x-signal-kind": kind } });
  }
  async openFile(kind: OpenKind) {
    const picked = await invoke<{ token: string; name: string } | null>("pick_file", { kind });
    if (!picked) return null;
    const buf = await invoke<ArrayBuffer>("read_picked_file", { token: picked.token });
    return { name: picked.name, bytes: new Uint8Array(buf) };
  }
  async setBackdrop(mode: "frosted" | "reduced" | "opaque") {
    return invoke<{ supported: boolean }>("set_backdrop", { mode });
  }
  async systemPrefersReducedTransparency() {
    try {
      return await invoke<boolean>("system_reduced_transparency");
    } catch {
      return false;
    }
  }
  async appVersion() {
    return invoke<string>("app_version");
  }
}

class BrowserPlatform implements Platform {
  kind = "browser" as const;
  storage = new BrowserStorage();
  async saveFile(bytes: Uint8Array, suggestedName: string, kind: SaveKind) {
    const type = { pdf: "application/pdf", backup: "application/vnd.sqlite3", csv: "text/csv", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }[kind];
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = suggestedName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return `Downloads/${suggestedName}`;
  }
  openFile(kind: OpenKind): Promise<PickedFile | null> {
    return new Promise((resolve, reject) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = kind === "spreadsheet" ? ".xlsx,.csv" : ".signal-backup,.sqlite,.db";
      input.style.display = "none";
      input.onchange = async () => {
        const f = input.files?.[0];
        input.remove();
        if (!f) return resolve(null);
        const max = kind === "spreadsheet" ? LIMITS.maxFileBytes : MAX_BACKUP_BYTES;
        if (f.size > max) return reject(new Error(`The file is larger than ${Math.round(max / 1024 / 1024)} MB.`));
        resolve({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      };
      input.oncancel = () => {
        input.remove();
        resolve(null);
      };
      document.body.appendChild(input);
      input.click();
    });
  }
  async setBackdrop() {
    return { supported: false };
  }
  async systemPrefersReducedTransparency() {
    return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-transparency: reduce)").matches;
  }
  async appVersion() {
    return `${__APP_VERSION__} (browser preview)`;
  }
}

declare const __APP_VERSION__: string;

export const platform: Platform = isDesktop ? new DesktopPlatform() : new BrowserPlatform();
