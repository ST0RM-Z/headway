/**
 * "Go" (start a journey and offer to share the ride) only makes sense close to the bus. It opens this long
 * before the departure from the rider's stop and stays open from then on.
 */
export const GO_LEAD_S = 30 * 60;

export const goOpensAt = (departs: number): number => departs - GO_LEAD_S;
export const goOpen = (departs: number, now: number): boolean => now >= goOpensAt(departs);
