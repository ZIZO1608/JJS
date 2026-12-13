/** Orders take any whole number from 1 up. The same rule for the client portal, the staff screens and the API. */
export const ORDER_QTY_STEP = 1;
export const ORDER_QTY_MAX = 1000;

export const isOrderQty = (q: number) => Number.isInteger(q) && q >= 1 && q <= ORDER_QTY_MAX;

/** Older carts and standing orders can hold anything: round to a whole number inside the allowed range. */
export const toOrderQty = (q: number) => Math.min(ORDER_QTY_MAX, Math.max(1, Math.round(Number(q) || 1)));
