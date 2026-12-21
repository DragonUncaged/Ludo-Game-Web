import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Client } from '@colyseus/sdk';
import type { Room } from '@colyseus/sdk';
import { JOIN_ERROR, REACTION_COOLDOWN_MS } from '@ludo/shared';
import type { ReactionEvent } from '@ludo/shared';

let gameServer: Server;
let port = 0;

beforeAll(async () => {
  process.env.LUDO_FAST = '1'; // must be set before the room module is imported
  const { LudoRoom } = await import('../src/rooms/LudoRoom.js');
  const server = http.createServer();
  gameServer = new Server({
    transport: new WebSocketTransport({ server }),
    greet: false,
    gracefullyShutdown: false,
  });
  gameServer.define('ludo', LudoRoom);
  await gameServer.listen(0);
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await gameServer.gracefullyShutdown(false);
});

function connect(): Client {
  return new Client(`ws://127.0.0.1:${port}`);
}

function registerNoops(room: Room) {
  for (const type of [
    'turnChanged',
    'diceRolled',
    'moveApplied',
    'playerFinished',
    'gameOver',
    'timeResult',
    'reaction',
  ]) {
    room.onMessage(type, () => {});
  }
}

describe('LudoRoom', () => {
  it('active human + 3 bots plays a full match to gameOver with consistent ranks', async () => {
    const client = connect();
    const room = await client.create('ludo', {
      nickname: 'Tester',
      deviceToken: 'device-a',
      create: { seats: 4, diceMode: 'fair', turnSeconds: 5 },
    });
    const mySeat = 0;
    const gameOver = new Promise<{ ranking: { rank: number }[] }>((resolve) =>
      room.onMessage('gameOver', resolve)
    );
    room.onMessage<{ seat: number }>('turnChanged', ({ seat }) => {
      if (seat === mySeat) room.send('roll');
    });
    room.onMessage<{ seat: number; legalTokens: number[]; autoPass: boolean; forfeit: boolean }>(
      'diceRolled',
      ({ seat, legalTokens, autoPass, forfeit }) => {
        if (seat === mySeat && !autoPass && !forfeit && legalTokens.length > 0) {
          room.send('move', { tokenIndex: legalTokens[0] });
        }
      }
    );
    room.onMessage('moveApplied', () => {});
    room.onMessage('playerFinished', () => {});

    room.send('startGame');
    const result = await gameOver;
    expect(result.ranking).toHaveLength(4);
    expect(result.ranking.map((r) => r.rank).sort()).toEqual([1, 2, 3, 4]);
    await room.leave();
  }, 300_000); // real dice, so length varies (85-130s seen in FAST mode)

  it('turn timeout auto-rolls and auto-moves for an idle human', async () => {
    process.env.FIXED_ROLLS = '6'; // idle human's first (auto) roll can leave base
    const client = connect();
    const room = await client.create('ludo', {
      nickname: 'Idle',
      deviceToken: 'device-b',
      create: { seats: 2, diceMode: 'fair', turnSeconds: 5 },
    });
    delete process.env.FIXED_ROLLS;
    registerNoops(room);

    const autoMove = new Promise<{ seat: number }>((resolve) => {
      room.onMessage<{ seat: number }>('moveApplied', (m) => {
        if (m.seat === 0) resolve(m);
      });
    });
    room.send('startGame');
    const m = await autoMove; // only the turn timer can produce this; we never roll or move
    expect(m.seat).toBe(0);
    await room.leave();
  }, 30_000);

  it('rejects duplicate device tokens and joins after start', async () => {
    const client = connect();
    const room = await client.create('ludo', {
      nickname: 'Host',
      deviceToken: 'device-c',
      create: { seats: 4, diceMode: 'fair', turnSeconds: 5 },
    });
    registerNoops(room);

    await expect(
      connect().joinById(room.roomId, { nickname: 'Dup', deviceToken: 'device-c' })
    ).rejects.toMatchObject({ code: JOIN_ERROR.ALREADY_IN_ROOM });

    room.send('startGame');
    await new Promise((r) => setTimeout(r, 200));
    await expect(
      connect().joinById(room.roomId, { nickname: 'Late', deviceToken: 'device-d' })
    ).rejects.toBeTruthy();
    await room.leave();
  }, 20_000);

  it('relays reactions to the room, dropping junk, spam and lobby ones', async () => {
    const host = await connect().create('ludo', {
      nickname: 'Host',
      deviceToken: 'device-e',
      create: { seats: 2, diceMode: 'fair', turnSeconds: 60 },
    });
    const guest = await connect().joinById(host.roomId, { nickname: 'Guest', deviceToken: 'device-f' });
    registerNoops(host);
    registerNoops(guest);

    const seen: ReactionEvent[] = [];
    host.onMessage<ReactionEvent>('reaction', (msg) => seen.push(msg));
    // Messages arrive in order, so once this is answered everything sent before it was handled.
    const flush = (room: Room) =>
      new Promise<void>((resolve) => {
        const off = room.onMessage('timeResult', () => {
          off();
          resolve();
        });
        room.send('time', { t0: 0 });
      });

    host.send('react', { emoji: '🔥' }); // still in the lobby
    await flush(host);
    expect(seen).toEqual([]);

    host.send('startGame');
    host.send('react', { emoji: 'not an emoji' });
    host.send('react');
    host.send('react', { emoji: '😂' });
    host.send('react', { emoji: '👏' }); // inside the cooldown
    await flush(host);
    expect(seen).toEqual([{ seat: 0, emoji: '😂' }]);

    // The cooldown is per player, so the guest isn't blocked by the host.
    const fromGuest = new Promise((resolve) => host.onMessage('reaction', resolve));
    guest.send('react', { emoji: '😮' });
    expect(await fromGuest).toEqual({ seat: 1, emoji: '😮' });

    await new Promise((r) => setTimeout(r, REACTION_COOLDOWN_MS + 50));
    host.send('react', { emoji: '👏' });
    await flush(host);
    expect(seen.at(-1)).toEqual({ seat: 0, emoji: '👏' });
    expect(seen).toHaveLength(3);

    await Promise.all([host.leave(), guest.leave()]);
  }, 20_000);
});
