import { CONFIG } from '../../config';

const DB_NAME = 'socialempires-asset-cache';
const STORE_NAME = 'blobs';

export class AssetCache {
  private images = new Map<string, HTMLImageElement>();
  private loading = new Set<string>();
  private failed = new Set<string>();
  private dbPromise: Promise<IDBDatabase | null>;

  constructor() {
    this.dbPromise = this.openDb();
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async getBlob(key: string): Promise<Blob | null> {
    const db = await this.dbPromise;
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async putBlob(key: string, blob: Blob): Promise<void> {
    const db = await this.dbPromise;
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, key);
    } catch {
      // Ignore quota errors
    }
  }

  getThumbnailUrl(filename: string): string {
    return `${CONFIG.thumbBase}/${encodeURIComponent(filename)}`;
  }

  getThumbnailImage(filename: string | null | undefined): HTMLImageElement | null {
    if (!filename) return null;
    const cached = this.images.get(filename);
    if (cached) return cached;
    if (this.loading.has(filename) || this.failed.has(filename)) return null;

    this.loading.add(filename);
    void this.loadIntoMemory(filename);
    return null;
  }

  private async loadIntoMemory(filename: string): Promise<void> {
    const url = this.getThumbnailUrl(filename);
    try {
      let srcUrl = url;
      const stored = await this.getBlob(filename);
      if (stored) {
        srcUrl = URL.createObjectURL(stored);
      } else {
        const res = await fetch(url);
        if (!res.ok) {
          this.failed.add(filename);
          return;
        }
        const blob = await res.blob();
        void this.putBlob(filename, blob);
        srcUrl = URL.createObjectURL(blob);
      }

      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.images.set(filename, img);
        this.loading.delete(filename);
      };
      img.onerror = () => {
        this.failed.add(filename);
        this.loading.delete(filename);
      };
      img.src = srcUrl;
    } catch {
      this.failed.add(filename);
      this.loading.delete(filename);
    }
  }
}
