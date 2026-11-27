// Protocol router shared by the game worker and its main-thread fallback.
import { createCaHandler, type CaReply } from './ca-engine.js';
import { TICK_PROTOCOL, createTickHandler, type TickReply } from './tick-engine.js';
import { WATER_PROTOCOL, createWaterHandler, type WaterReply } from './water-engine.js';

export type GameReply = CaReply | TickReply | WaterReply;
export type PostGameReply = (reply: GameReply, transfer: ArrayBuffer[]) => void;

export function createGameHandler(post: PostGameReply): (data: unknown) => void {
  const ca = createCaHandler(post);
  const fvm = createTickHandler(post);
  const water = createWaterHandler(post);
  return (data: unknown): void => {
    const protocol = typeof data === 'object' && data !== null ? (data as Record<string, unknown>)['protocol'] : undefined;
    // Anything that is neither the FVM nor the water protocol, garbage included, gets the CA handler's fail-closed error reply.
    if (protocol === TICK_PROTOCOL) fvm(data);
    else if (protocol === WATER_PROTOCOL) water(data);
    else ca(data);
  };
}
