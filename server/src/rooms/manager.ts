import { randomBytes } from "node:crypto";
import { Room, type GameMode } from "@racer/shared";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Random code of `len` easy-to-read characters not in `taken`. */
export function makeCode(len: number, taken: { has(code: string): boolean }): string {
  for (;;) {
    let code = "";
    for (const b of randomBytes(len)) code += ALPHABET[b % ALPHABET.length];
    if (!taken.has(code)) return code;
  }
}

const ROOM_TTL_MS = 10 * 60 * 1000;
const BOT_ONLY_TTL_MS = 30 * 1000; // bot-only rooms expire faster
const CODES = new Set<string>();

export class RoomManager {
  rooms = new Map<string, Room>();

  getOrCreate(code: string | undefined, trackId?: string, mode: GameMode = "multi"): Room {
    if (code) {
      const existing = this.rooms.get(code.toUpperCase());
      if (existing) return existing;
    }
    const newCode = makeCode(5, CODES);
    CODES.add(newCode);
    const room = new Room(newCode, trackId, mode);
    this.rooms.set(newCode, room);
    return room;
  }

  /** Evict empty / stale rooms. Called from the global loop. */
  gc() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const hasHumans = [...room.players.values()].some((p) => !p.bot && !p.gone);
      // Empty rooms OR rooms with only bots
      if (room.players.size === 0 || !hasHumans) {
        const ttl = !hasHumans && room.players.size > 0 ? BOT_ONLY_TTL_MS : ROOM_TTL_MS;
        if (now - room.lastActivity > ttl) {
          this.rooms.delete(code);
          CODES.delete(code);
        }
      }
    }
  }
}
