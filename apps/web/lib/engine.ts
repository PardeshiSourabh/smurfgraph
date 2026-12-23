"use client";

import type { ControlRequest, InjectRequest, TraceDirection, VerdictRequest } from "@graphanalysis/contract";
import { AlertDetail, Frame, Trace } from "@graphanalysis/contract";
import { useEffect, useState } from "react";
import { z } from "zod";

const BASE = "/api/engine";
const STALE_MS = 3_000;
const Failure = z.object({ error: z.string() });

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${BASE}${path}`, init);
  const body: unknown = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(Failure.safeParse(body).data?.error ?? `Engine returned ${response.status}`);
  return body;
}

const post = (path: string, body: object) =>
  request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const engine = {
  control: (body: ControlRequest) => post("/control", body),
  inject: (body: InjectRequest) => post("/inject", body),
  decide: async (id: string, body: VerdictRequest) =>
    AlertDetail.parse(await post(`/alerts/${encodeURIComponent(id)}/verdict`, body)),
  alert: async (id: string, signal: AbortSignal) =>
    AlertDetail.parse(await request(`/alerts/${encodeURIComponent(id)}`, { signal })),
  trace: async (account: string, direction: TraceDirection, from: number) =>
    Trace.parse(await request(`/trace/${encodeURIComponent(account)}?direction=${direction}&from=${from}`)),
};

/** Latest frame, plus whether the stream is currently delivering. */
export function useFrame() {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let stale: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource;
    const connect = () => {
      source = new EventSource(`${BASE}/stream`);
      source.onmessage = (event) => {
        setFrame(Frame.parse(JSON.parse(event.data)));
        setLive(true);
        clearTimeout(stale);
        stale = setTimeout(() => setLive(false), STALE_MS);
      };
      source.onerror = () => {
        setLive(false);
        // EventSource retries dropped streams itself but gives up for good on an HTTP error.
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, STALE_MS);
      };
    };
    connect();
    return () => {
      clearTimeout(stale);
      clearTimeout(retry);
      source.close();
    };
  }, []);

  return { frame, live };
}
