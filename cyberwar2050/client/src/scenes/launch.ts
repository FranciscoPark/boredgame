// Creates the Phaser game (pixel-art, fills the window) and installs window.__cw.
import Phaser from 'phaser';
import type { CreateFx, Hud, InputIntent, NetClient, Sfx, TestHook } from '../contracts.ts';
import { BootScene } from './BootScene.ts';
import { GameScene, type GameDeps, type HookState } from './GameScene.ts';

export interface LaunchDeps {
  net: NetClient;
  createFx: CreateFx;
  sfx: Sfx;
  hud: Hud;
}

declare global {
  interface Window {
    __cw?: TestHook;
    __cwGame?: Phaser.Game;
  }
}

export function launchGame(parent: HTMLElement, d: LaunchDeps): Phaser.Game {
  const hook: HookState = {
    rs: { serverTime: 0, me: null, players: [], vehicles: [], npcs: [], projectiles: [], pickups: [], vaults: [] },
    events: [],
    override: null,
    aimMode: 'keyboard',
    aimTarget: null,
  };
  const deps: GameDeps = { ...d, hook };
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: '#07060d',
    pixelArt: true,
    roundPixels: true,
    antialias: false,
    scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
    input: { mouse: { preventDefaultWheel: false } },
    fps: { target: 60 },
    banner: false,
    scene: [],
  });
  game.scene.add('boot', BootScene, false);
  game.scene.add('game', GameScene, false);
  game.scene.start('boot', deps);
  window.__cwGame = game;
  window.__cw = {
    net: d.net,
    state: () => hook.rs,
    events: hook.events,
    fps: () => game.loop.actualFps,
    setIntentOverride: (i: Partial<InputIntent> | null) => {
      hook.override = i;
    },
    aim: () => ({ mode: hook.aimMode, target: hook.aimTarget }),
  };
  return game;
}
