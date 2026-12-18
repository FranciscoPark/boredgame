// The round's weather as this client knows it (from RoundInfo.weather), shared by the renderer,
// HUD, sound and prediction. GameScene refreshes it every frame.
//
// Fog is enforced on this client: other players, robots and cars further than WEATHER.fog.visible
// from me are not drawn, not on the minimap, get no edge arrow and are not offered to aim assist.
// (The server still sends them, as it sends one snapshot to everyone; a modified client could see
// through fog. Accepted for a game among friends.)
import { WEATHER } from '../../shared/constants.ts';
import type { WeatherInfo } from '../../shared/types.ts';
import type { RenderState } from './contracts.ts';

export const CLEAR_WEATHER: WeatherInfo = { kind: 'clear', wx: 0, wy: 0, grip: 1, vgrip: 1, snow: 0, misfire: 0 };

export const wx: { info: WeatherInfo; me: { x: number; y: number } | null } = { info: CLEAR_WEATHER, me: null };

/** True when (x, y) is lost in the fog for me. */
export function fogHidden(x: number, y: number): boolean {
  const me = wx.me;
  return wx.info.kind === 'fog' && !!me && Math.hypot(x - me.x, y - me.y) > WEATHER.fog.visible;
}

/** Guns may misfire this round (local shot prediction waits for the server). */
export function wetGuns(): boolean {
  return wx.info.misfire > 0;
}

/** The render state with everything hidden by fog removed (my own player and car always stay). */
export function fogFilter(rs: RenderState): RenderState {
  if (wx.info.kind !== 'fog' || !rs.me) return rs;
  const me = rs.me;
  return {
    ...rs,
    players: rs.players.filter((p) => p === me || p.id === me.id || !fogHidden(p.x, p.y)),
    npcs: rs.npcs.filter((n) => !fogHidden(n.x, n.y)),
    vehicles: rs.vehicles.filter((v) => v.id === me.vehicle || !fogHidden(v.x, v.y)),
  };
}
