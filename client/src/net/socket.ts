import { unpackSnapshot, type PackedSnapshot, type ServerMsg } from "@racer/shared";

export type MsgHandler = (msg: ServerMsg) => void;

export class GameSocket {
  private ws: WebSocket | null = null;
  private handlers: MsgHandler[] = [];
  private url: string;
  private closed = false;
  /** An open connection dropped (not called for failed connects or close()). */
  onDrop: (() => void) | null = null;

  constructor(url?: string) {
    this.url =
      url ??
      `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  }

  connect(): Promise<void> {
    this.closed = false;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        resolve();
      };
      ws.onerror = () => reject(new Error("ws error"));
      ws.onclose = () => {
        if (!this.closed && opened && ws === this.ws) this.onDrop?.();
      };
      ws.onmessage = (ev) => {
        if (this.closed || ws !== this.ws) return; // left that room
        let msg: ServerMsg;
        try {
          const m = JSON.parse(String(ev.data)) as ServerMsg | PackedSnapshot;
          msg = m.t === "s" ? unpackSnapshot(m) : m;
        } catch {
          return;
        }
        for (const h of this.handlers) h(msg);
      };
    });
  }

  /** Connect and keep reconnecting for as long as the page lives. */
  stayConnected(onOpen: () => void, onLost: () => void): void {
    const go = () => {
      this.connect().then(onOpen, () => setTimeout(go, 1000));
    };
    this.onDrop = () => {
      onLost();
      setTimeout(go, 300);
    };
    go();
  }

  /** Replace a connection that may be dead without knowing it. */
  restart(): void {
    const old = this.ws;
    if (!old || old.readyState !== WebSocket.OPEN) return;
    this.ws = null;
    old.close();
    this.onDrop?.();
  }

  on(h: MsgHandler): void {
    this.handlers.push(h);
  }

  send(msg: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}