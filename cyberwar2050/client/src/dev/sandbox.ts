// Offline sandbox: client/dev.html?seed=2050 runs the real renderer against FakeNet.
// ?sheet=1 (or a frame prefix like ?sheet=m0_) shows the sprite atlas instead.
import Phaser from 'phaser';
import type { CreateFx, CreateHud, CreateSfx } from '../contracts.ts';
import { loadFonts } from '../render/fonts.ts';
import { launchGame } from '../scenes/launch.ts';
import { FakeNet } from './FakeNet.ts';
import { SheetScene } from './SheetScene.ts';
import { stubFx, stubHud, stubSfx } from './stubs.ts';

async function start() {
  const params = new URLSearchParams(location.search);
  await loadFonts();
  const gameEl = document.getElementById('game')!;
  const ui = document.getElementById('ui')!;
  if (params.has('sheet')) {
    new Phaser.Game({
      type: Phaser.AUTO,
      parent: gameEl,
      backgroundColor: '#0b0a12',
      pixelArt: true,
      scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
      scene: [SheetScene],
    });
    return;
  }
  // teammates' modules when they exist (and ?stub is not set), otherwise local stand-ins
  const fxMods = import.meta.glob<{ createFx: CreateFx }>('../fx/Fx.ts');
  const sfxMods = import.meta.glob<{ createSfx: CreateSfx }>('../audio/Sfx.ts');
  const hudMods = import.meta.glob<{ createHud: CreateHud }>('../ui/Hud.ts');
  const cssMods = import.meta.glob('../ui/style.css');
  const useReal = !params.has('stub');
  let createFx: CreateFx = stubFx;
  let sfx = stubSfx();
  const net = new FakeNet(Number(params.get('seed') ?? 2050));
  let hud = stubHud();
  if (useReal) {
    for (const load of Object.values(cssMods)) await load();
    for (const load of Object.values(fxMods)) createFx = (await load()).createFx;
    for (const load of Object.values(sfxMods)) sfx = (await load()).createSfx();
    if (!params.has('nohud')) for (const load of Object.values(hudMods)) hud = (await load()).createHud({ net, root: ui, sfx });
  }
  window.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
  launchGame(gameEl, { net, createFx, sfx, hud });
  (window as unknown as { __fake: FakeNet }).__fake = net;
}

void start();
