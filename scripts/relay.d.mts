import type http from "node:http";
import type https from "node:https";

export interface RelayFrameEvent {
  room: string;
  direction: "pc->phone" | "phone->pc";
  bytes: Buffer;
}

export interface RelayLogEntry {
  at: string;
  event: string;
  [key: string]: unknown;
}

export interface RelayServerOptions {
  host?: string;
  port?: number;
  registerToken: string;
  trustProxy?: boolean;
  tls?: { key: string; cert: string };
  maxRooms?: number;
  maxConnections?: number;
  maxConnectionsPerIp?: number;
  maxFrameBytes?: number;
  maxControlBytes?: number;
  maxSessionBytes?: number;
  maxQueueBytes?: number;
  maxQueueFrames?: number;
  idleTimeoutMs?: number;
  maxSessionMs?: number;
  minQrTtlMs?: number;
  maxQrTtlMs?: number;
  joinIpFailMax?: number;
  joinRoomMax?: number;
  registerIpFailMax?: number;
  rateWindowMs?: number;
  logger?: (entry: RelayLogEntry) => void;
  onRelayFrame?: (event: RelayFrameEvent) => void;
}

export interface RelayListenInfo {
  host: string;
  port: number;
  wsUrl: string;
  httpUrl: string;
}

export interface RelayServerInstance {
  server: http.Server | https.Server;
  listen(port?: number, host?: string): Promise<RelayListenInfo>;
  getStats(): {
    rooms: number;
    connections: number;
    totalBytesRelayed: number;
    totalFramesRelayed: number;
  };
  close(): Promise<void>;
}

export function createRelayServer(options: RelayServerOptions): RelayServerInstance;
