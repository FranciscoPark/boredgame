import { mergeConfig } from 'vite';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import viteConfig from './vite.config.ts';

/**
 * Almost all test time is the per-game random-play simulations, each split into several files
 * (src/games/<id>/__tests__/sim-<n>.test.ts) so they spread over the workers. Vitest's own order
 * runs unknown files largest first, which would leave those small files for last and end the run on
 * one long simulation; its sharding hashes file paths, which can put most simulations on one shard.
 * So: simulations first, then everything else largest first, and `--shard=i/n` deals that order out
 * round-robin, which gives every shard a near-equal share of the simulations.
 */
const SIM = /\/__tests__\/sim(-\d+)?\.test\.ts$/;

class SimsFirst extends BaseSequencer {
  async sort(files: TestSpecification[]) {
    const rest = await super.sort(files.filter((f) => !SIM.test(f.moduleId)));
    const sims = files.filter((f) => SIM.test(f.moduleId)).sort((a, b) => (a.moduleId < b.moduleId ? -1 : 1));
    return [...sims, ...rest];
  }

  async shard(files: TestSpecification[]) {
    const { index, count } = (this as any).ctx.config.shard as { index: number; count: number };
    return (await this.sort(files)).filter((_, i) => i % count === index - 1);
  }
}

export default mergeConfig(viteConfig, {
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
    // Every core: the workers run the simulations, the main process mostly waits.
    maxWorkers: '100%',
    sequence: { sequencer: SimsFirst },
  },
});
