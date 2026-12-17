import type { ComponentType, ReactNode } from 'react';
import type { GameResult } from '../core/engine.ts';
import type { Lang } from '../core/meta.ts';
import type { RoomView } from '../core/protocol.ts';
import type { GameText, T } from './i18n.ts';

/*
 * The client half of a game (src/games/<id>/client.tsx, default export).
 * The room shell (Online.tsx) draws everything around it: the top bar, the
 * seats with their timers and away badges, the chat, the rulebook drawer,
 * the results and rematch. The game draws its table and controls only.
 */

export interface GameScreenProps<V = any> {
  /** engine.view(state, me): only what this seat may see. */
  view: V;
  /** The room around the game: seats (names, pending, timers), config, phase, result. */
  room: RoomView;
  /** The viewer's seat. */
  me: number;
  /** Send a move; the server checks it and answers with a new view or an error toast. */
  act: (action: unknown) => void;
  /** Translate: the game's dictionary first, then the shell's. */
  t: T;
  lang: Lang;
}

export interface GameOptionsProps<O = any> {
  options: O;
  /** Only the host may change options. */
  disabled: boolean;
  /** Send a partial update; the server sanitizes it with engine.options.sanitize. */
  set: (patch: Partial<O>) => void;
  t: T;
  players: number;
}

export interface RulebookSection {
  /** Required ids: 'setup', 'turn', 'scoring', 'example', 'controls'. Others are allowed. */
  id: string;
  title: string;
  body: ReactNode;
}

export interface RulebookPage {
  /** One or two sentences: the goal of the game. */
  summary: string;
  sections: RulebookSection[];
}

export type Rulebook = Record<Lang, RulebookPage>;

export const REQUIRED_SECTIONS = ['setup', 'turn', 'scoring', 'example', 'controls'] as const;

export interface GameClient<V = any, O = any> {
  Screen: ComponentType<GameScreenProps<V>>;
  rulebook: Rulebook;
  /** Lobby controls for the game's own options (engine.options). */
  Options?: ComponentType<GameOptionsProps<O>>;
  /** The game's words: 'err.<code>' for every engine error code, option labels, the result's scoreLabel, and its own UI text. */
  text: GameText;
  /** Optional line under a seat's name on the results screen (e.g. the role someone had). */
  resultNote?: (result: GameResult, seat: number, t: T) => string | null;
  /**
   * The seat whose turn it is in this view, for the "your turn" cue (TurnCue.tsx), or null.
   * Only for a game whose turn can go to someone else and come back within one turn (an offer
   * the other player answers): the cue then fires once when the viewer's turn starts, not again
   * when it comes back. Without it the cue goes by who the game waits for (engine.pending).
   */
  turnOwner?: (view: V) => number | null;
  /**
   * The seats in the order they play, for a game that orders the table by its own rule (Dalmuti's
   * ranks), first player first. Without it the play order is the seat order: the room draws a new
   * one at every start and seats everyone in it.
   */
  playOrder?: (view: V) => number[] | null;
  /**
   * How long (ms) to hold the results back when the game ends while the table is watching, so the
   * screen can play the last moves first (World Trader's bankruptcy). Not applied when the page opens
   * on a finished game. Without it the results show at once.
   */
  resultDelay?: (view: V) => number;
  /**
   * The game draws the room chat itself, in a place of its own layout (src/ui/tableChat.tsx: useTableChat),
   * on a screen with a rail beside the table. Without it the table's rail has a chat button that opens the chat
   * as a panel over the play area.
   */
  ownChat?: boolean;
  /**
   * The game uses the table's log and chat dock (ui/LogChatDock.tsx): two pills at the bottom right of the window, the
   * game's log (given with useDockLog, ui/tableChat.tsx) and the room chat, each opening a panel over the screen. The game keeps no
   * chat button, chat column or log box on a screen with a rail, and marks the box where the player decides with
   * data-decision="mine" so the panel keeps clear of it. Replaces ownChat.
   */
  dock?: boolean;
}

export const defineGame = <V, O = any>(client: GameClient<V, O>) => client;
