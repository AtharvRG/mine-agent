import type { ServerResponse } from "http";
import type { DaemonGlobalEvent } from "./types";

class EventHub {
  private clients = new Set<ServerResponse>();

  subscribe(res: ServerResponse): () => void {
    this.clients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(`: ping\n\n`);
      } catch {
        this.clients.delete(res);
      }
    }, 20_000);

    return () => {
      clearInterval(keepAlive);
      this.clients.delete(res);
    };
  }

  emit(
    type: DaemonGlobalEvent["type"],
    payload: Record<string, unknown> = {}
  ): void {
    const evt: DaemonGlobalEvent = {
      type,
      payload,
      timestamp: new Date().toISOString(),
    };
    const serialized = `data: ${JSON.stringify(evt)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(serialized);
      } catch {
        this.clients.delete(res);
      }
    }
  }
}

export const eventHub = new EventHub();