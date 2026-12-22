import { DurableObject } from 'cloudflare:workers';

/** Joins and leaves within this window are sent out as one update. */
const BROADCAST_DELAY_MS = 1000;

/**
 * Counts open games. Each tab holds one WebSocket, and the object hibernates
 * between updates so idle players cost nothing.
 */
export class Presence extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ online: this.count() }));
    await this.scheduleBroadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  count(): number {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length;
  }

  override webSocketMessage(ws: WebSocket): void {
    // Clients only ever send "ping", which is handled above.
    ws.close(1008, 'Unexpected message');
  }

  override async webSocketClose(): Promise<void> {
    await this.scheduleBroadcast();
  }

  override async webSocketError(): Promise<void> {
    await this.scheduleBroadcast();
  }

  override alarm(): void {
    const message = JSON.stringify({ online: this.count() });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(message);
      } catch {
        // The socket closed in the meantime; its close event updates the count.
      }
    }
  }

  private async scheduleBroadcast(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + BROADCAST_DELAY_MS);
    }
  }
}
