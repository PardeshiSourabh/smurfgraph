import type { Transfer } from "@smurfgraph/contract";

let seq = 0;
export const tx = (src: string, dst: string, amount: number, ts: number): Transfer => ({
  id: `t${seq++}`,
  src,
  dst,
  amount,
  ts,
});
