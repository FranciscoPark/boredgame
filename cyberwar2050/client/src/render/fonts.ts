// Pixel fonts used on canvas (neon signs) and Phaser text (name tags). Loaded before the game starts.
import 'galmuri/dist/galmuri.css';

export const TAG_FONT = 'Galmuri9';

export async function loadFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load(`10px Galmuri9`, '넷카페 라멘 ABC 24'),
      document.fonts.load(`8px Galmuri7`, 'ABC 가'),
      document.fonts.load(`12px Galmuri11`, 'ABC 가'),
    ]);
  } catch {
    // fall back to whatever the browser has; signs still render
  }
}
