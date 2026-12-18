// Generates every procedural texture, then hands over to the game scene with the same deps.
import Phaser from 'phaser';
import { generateAllTextures } from '../art/textures.ts';
import type { GameDeps } from './GameScene.ts';

export class BootScene extends Phaser.Scene {
  private deps!: GameDeps;
  constructor() {
    super('boot');
  }
  init(data: GameDeps) {
    this.deps = data;
  }
  create() {
    generateAllTextures(this);
    this.scene.start('game', this.deps);
  }
}
