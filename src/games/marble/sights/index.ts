// The arrival photos: one URL per file (Vite emits each picture as its own asset; none is inlined into a
// script) and their credits. Loaded by ui/sights.ts with a dynamic import, never with the game's code.
import type { SightBook } from '../ui/sights.ts';
import { CREDITS } from './credits.ts';

const files = import.meta.glob<string>('./*.webp', { eager: true, query: '?url', import: 'default' });

export const book: SightBook = {
  urls: Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(2), url])),
  credits: Object.fromEntries(CREDITS.map((c) => [c.file, c])),
};
