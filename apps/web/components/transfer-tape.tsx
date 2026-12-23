import type { Frame } from "@graphanalysis/contract";
import { Panel } from "@/components/ui/panel";
import { clock, usd } from "@/lib/format";

export function TransferTape({ tape }: Pick<Frame, "tape">) {
  return (
    <Panel title="Latest transfers">
      <div className="min-h-0 flex-1 overflow-hidden">
        <table className="w-full tabular-nums">
          <thead className="sr-only">
            <tr>
              <th>Time</th>
              <th>From and to</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {tape.map((t) => (
              <tr key={t.id} className="border-line border-b">
                <td className="text-muted px-3 py-0.5">{clock(t.ts)}</td>
                <td className="font-mono text-xs">
                  {t.src} <span className="text-muted">to</span> {t.dst}
                </td>
                <td className="px-3 text-right">{usd(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
