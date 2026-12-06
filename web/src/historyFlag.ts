// "Your earlier work" opens a room straight into its History: set before the room opens, taken once by the room screen.
// (Its own module so the start screens need not load the room-screen code.)
let openNext = false;
export const historyNext = () => { openNext = true; };
export const takeHistoryNext = () => { const o = openNext; openNext = false; return o; };
