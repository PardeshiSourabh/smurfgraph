import type { Transfer } from "@graphanalysis/contract";

let seq = 0;
export const tx = (src: string, dst: string, amount: number, ts: number): Transfer => ({
  id: `t${seq++}`,
  src,
  dst,
  amount,
  ts,
});
