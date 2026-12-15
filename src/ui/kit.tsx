import type { ReactNode } from 'react';

/*
 * Shared table pieces for game screens. They paint only with the theme tokens
 * (--color-face, --color-back, --radius-card…), so every game's cards look
 * right in every theme. Use them, or build your own on the same tokens.
 */

/** A playing card. `value` is what the face shows (a number, a word, a small piece of markup). */
export function Card({
  value,
  down = false,
  label,
  selected = false,
  onClick,
  disabled,
  size = 'md',
  testid,
  marks,
}: {
  value?: ReactNode;
  /** Face down: shows the card back and nothing else. */
  down?: boolean;
  /** Accessible name (required for a face-down or pictorial card). */
  label?: string;
  selected?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  size?: 'sm' | 'md' | 'lg';
  testid?: string;
  /** Small marks in the card's corner (e.g. penalty symbols). */
  marks?: ReactNode;
}) {
  const cls = `card ${size} ${down ? 'down' : 'up'} ${selected ? 'selected' : ''}`;
  const body = down ? null : (
    <>
      <span className="card-value">{value}</span>
      {marks && <span className="card-marks">{marks}</span>}
    </>
  );
  if (onClick)
    return (
      <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={selected} data-testid={testid}>
        {body}
      </button>
    );
  return (
    <span className={cls} role="img" aria-label={label ?? (typeof value === 'string' || typeof value === 'number' ? String(value) : undefined)} data-testid={testid}>
      {body}
    </span>
  );
}

/** The viewer's hand: a row of cards that wraps, along the bottom of the game screen. */
export function Hand({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="hand" aria-label={label} data-testid="hand">
      {children}
    </section>
  );
}

/** The play surface (the felt, the mat, the board): a themed area for the shared middle of the table. */
export function Felt({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section className="felt" aria-label={label}>
      {children}
    </section>
  );
}
