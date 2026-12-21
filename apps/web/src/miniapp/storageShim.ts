// OGC-ADR-060: Zalo Mini Apps have no localStorage, sessionStorage or cookies. The Platform app
// already treats storage as optional; this gives it a working in-memory Storage for the session
// so every `localStorage.x` call behaves. Nothing is kept after the Mini App closes — it signs in
// with Zalo again on open.
class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
}

export function ensureStorage(w: Window & typeof globalThis = window): void {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    let works = false;
    try {
      const s = w[name];
      s.setItem("__ogc", "1");
      s.removeItem("__ogc");
      works = true;
    } catch {
      works = false;
    }
    if (!works) Object.defineProperty(w, name, { value: new MemoryStorage(), configurable: true });
  }
}
