// Test helper: in-memory BroadcastChannel. Like the real one, a message is
// delivered (asynchronously) to every OTHER instance with the same name.
export class MockBroadcastChannel {
  static instances: MockBroadcastChannel[] = [];
  static posted: Array<{ name: string; data: unknown }> = [];
  static reset(): void {
    MockBroadcastChannel.instances = [];
    MockBroadcastChannel.posted = [];
  }
  onmessage: ((e: MessageEvent) => void) | null = null;
  private listeners = new Set<(e: MessageEvent) => void>();
  closed = false;
  constructor(readonly name: string) {
    MockBroadcastChannel.instances.push(this);
  }
  addEventListener(_type: 'message', fn: (e: MessageEvent) => void): void {
    this.listeners.add(fn);
  }
  removeEventListener(_type: 'message', fn: (e: MessageEvent) => void): void {
    this.listeners.delete(fn);
  }
  postMessage(data: unknown): void {
    MockBroadcastChannel.posted.push({ name: this.name, data });
    for (const other of MockBroadcastChannel.instances) {
      if (other === this || other.closed || other.name !== this.name) continue;
      setTimeout(() => {
        if (other.closed) return;
        const e = { data } as MessageEvent;
        other.onmessage?.(e);
        for (const l of other.listeners) l(e);
      }, 0);
    }
  }
  close(): void {
    this.closed = true;
  }
}
