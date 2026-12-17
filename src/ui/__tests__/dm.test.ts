import { describe, expect, it } from 'vitest';
import type { DmLine, RoomView, SeatView } from '../../core/protocol.ts';
import { dmEnabled, isSendKey, mergeDms, myPid, threads } from '../dm.ts';

const seat = (i: number, kind: SeatView['kind'], name: string, pid: string): SeatView => ({ seat: i, pid, kind, name, connected: true, botControl: false, pending: false, msLeft: null, clock: null, ready: false });
const line = (id: number, from: string, to: string, text = `#${id}`): DmLine => ({ id, from, to, text, at: id });

function room(over: Partial<RoomView> = {}): RoomView {
  return {
    code: 'ABCDE',
    gameId: 'highcard',
    you: 0,
    spectator: false,
    myPin: '0000',
    phase: 'lobby',
    hostSeat: 0,
    config: { players: 4, fillBots: true, timer: 0, options: {}, spectatorChat: true, dm: true },
    seats: [seat(0, 'human', 'Ana', 'a'), seat(1, 'human', 'Bo', 'b'), seat(2, 'bot', 'Robo', ''), seat(3, 'human', 'Cy', 'c')],
    startingPlayers: 4,
    minPlayers: 2,
    maxPlayers: 6,
    spectators: [],
    game: null,
    result: null,
    tally: [],
    gameNo: 0,
    chat: [],
    ...over,
  };
}

describe('messenger store', () => {
  it('merges history and live lines by id, without duplicates', () => {
    const live = [line(3, 'a', 'b'), line(1, 'b', 'a')];
    const merged = mergeDms(live, [line(1, 'b', 'a'), line(2, 'a', 'c'), line(3, 'a', 'b')]);
    expect(merged.map((l) => l.id)).toEqual([1, 2, 3]);
  });

  it('has one conversation per other person at the table (no computers, not yourself), with unread counts', () => {
    const lines = [line(1, 'b', 'a'), line(2, 'a', 'b'), line(3, 'b', 'a'), line(4, 'c', 'a'), line(5, 'b', 'a')];
    const list = threads(room(), lines, { b: 3 });
    expect(list.map((t) => t.pid)).toEqual(['b', 'c']);
    expect(list[0].lines.map((l) => l.id)).toEqual([1, 2, 3, 5]);
    // Seen up to 3 from Bo: only 5 is new. Your own lines never count.
    expect(list[0].unread).toBe(1);
    expect(list[1].unread).toBe(1);
  });

  it('counts every message that arrives while nothing marks the partner as seen, and clears at the last id', () => {
    const r = room();
    const total = (lines: DmLine[], seen: Record<string, number>) => threads(r, lines, seen).reduce((n, t) => n + t.unread, 0);
    // Never opened the messenger: no read marks at all, every incoming line is unread.
    expect(total([], {})).toBe(0);
    expect(total([line(1, 'b', 'a')], {})).toBe(1);
    expect(total([line(1, 'b', 'a'), line(2, 'b', 'a'), line(3, 'c', 'a')], {})).toBe(3);
    // A read mark for Bo does not hide Cy's line, and a newer line from Bo counts again.
    expect(total([line(1, 'b', 'a'), line(2, 'c', 'a'), line(3, 'b', 'a')], { b: 1 })).toBe(2);
    // Reading up to the last id clears that partner only; lines sent by the viewer never count.
    const lines = [line(1, 'b', 'a'), line(2, 'a', 'b'), line(3, 'c', 'a')];
    expect(threads(r, lines, { b: 2 }).map((t) => t.unread)).toEqual([0, 1]);
    // Lines between two other people are not the viewer's: they never reach the list.
    expect(total([line(1, 'b', 'c')], {})).toBe(0);
  });

  it('is off for a spectator, and when the host switched messages off', () => {
    expect(dmEnabled(room())).toBe(true);
    expect(myPid(room({ spectator: true, you: -1 }))).toBe('');
    expect(dmEnabled(room({ spectator: true, you: -1 }))).toBe(false);
    expect(dmEnabled(room({ config: { ...room().config, dm: false } }))).toBe(false);
    expect(threads(room({ spectator: true, you: -1 }), [line(1, 'a', 'b')], {})).toEqual([]);
  });

  it('sends on Enter, but not while an IME is still composing a syllable', () => {
    expect(isSendKey({ key: 'Enter' })).toBe(true);
    expect(isSendKey({ key: 'a' })).toBe(false);
    expect(isSendKey({ key: 'Enter', shiftKey: true })).toBe(false);
    // Chrome and Firefox: the Enter that ends a Korean composition says so.
    expect(isSendKey({ key: 'Enter', isComposing: true })).toBe(false);
    // Safari: that Enter comes after compositionend, as keyCode 229.
    expect(isSendKey({ key: 'Enter', keyCode: 229 })).toBe(false);
    // Our own compositionstart/end flag.
    expect(isSendKey({ key: 'Enter' }, true)).toBe(false);
  });
});
