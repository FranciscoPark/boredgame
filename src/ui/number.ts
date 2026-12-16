/**
 * A number as the app writes it on screen: negatives take a real minus sign (U+2212), as in −23,
 * the way the trading game writes money going out. Zero and positives are left as they are.
 */
export const num = (n: number): string => (n < 0 ? `−${-n}` : String(n));
