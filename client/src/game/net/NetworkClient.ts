import { CONFIG, getAuthToken } from '../../config';
import type { ChatEntry } from '../types';

export interface WsCallbacks {
  onChat: (msg: ChatEntry) => void;
  onPresence: (online: number) => void;
  onStatus: (connected: boolean) => void;
}

export class NetworkClient {
  private ws: WebSocket | null = null;
  private retryMs = 1500;
  private closedManually = false;
  private pingTimer: number | null = null;

  constructor(private cb: WsCallbacks) {}

  connect(): void {
    this.closedManually = false;
    const token = getAuthToken();
    const url = token ? `${CONFIG.wsUrl}?token=${encodeURIComponent(token)}` : CONFIG.wsUrl;
    try {
      this.ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.retryMs = 1500;
      this.cb.onStatus(true);
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as Record<string, unknown>;
        if (msg.type === 'chat') {
          this.cb.onChat({
            channel: String(msg.channel ?? 'global'),
            sender: String(msg.sender ?? 'Anónimo'),
            body: String(msg.body ?? ''),
            createdAt: String(msg.createdAt ?? new Date().toISOString()),
          });
        } else if (msg.type === 'presence' || msg.type === 'pong') {
          this.cb.onPresence(Number(msg.online ?? 1));
        }
      } catch {
        // Ignore malformed frames
      }
    };

    this.ws.onclose = () => {
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.cb.onStatus(false);
      if (!this.closedManually) this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  private scheduleReconnect(): void {
    window.setTimeout(() => {
      if (!this.closedManually) this.connect();
    }, this.retryMs);
    this.retryMs = Math.min(20000, this.retryMs * 1.6);
  }

  sendChat(body: string, channel = 'global'): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type: 'chat', channel, body }));
    return true;
  }

  disconnect(): void {
    this.closedManually = true;
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.ws?.close();
  }
}
