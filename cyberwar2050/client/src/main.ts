// Entry: lobby -> connect -> Phaser game. The fx-ui agent owns the lobby/HUD/fx/sfx modules,
// the engine-net agent owns NetClient; this file only wires them together.
import './ui/style.css';
import { createSfx } from './audio/Sfx.ts';
import { createFx } from './fx/Fx.ts';
import { connect } from './net/NetClient.ts';
import { createHud } from './ui/Hud.ts';
import { createLobby } from './ui/lobby.ts';
import { loadFonts } from './render/fonts.ts';
import { launchGame } from './scenes/launch.ts';
import type { NetClient } from './contracts.ts';

async function main() {
  const gameEl = document.getElementById('game')!;
  const ui = document.getElementById('ui')!;
  const sfx = createSfx();
  const unlock = () => {
    sfx.unlock();
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);

  const fonts = loadFonts();
  const lobby = createLobby(ui);
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  let net: NetClient | null = null;
  while (!net) {
    const req = await lobby.waitForSubmit();
    lobby.setBusy(true);
    try {
      net = await connect(url, req);
    } catch (err) {
      lobby.showError(err instanceof Error ? err.message : String(err));
    } finally {
      lobby.setBusy(false);
    }
  }
  await fonts;
  lobby.hide();
  const hud = createHud({ net, root: ui, sfx });
  launchGame(gameEl, { net, createFx, sfx, hud });
}

void main();
