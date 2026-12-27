"use client";
import { useCallback, useEffect, useState } from "react";
import { Chat } from "./chat";
import { AuthScreen, type Profile } from "./profile";
import { api, type AppState } from "./client";

export default function Page() {
  const [state, setState] = useState<AppState | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const r = await api<AppState>("/api/state");
    setFailed(!r.ok && r.status !== 401);
    setState(r.ok ? r.data : null);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (state === undefined) return <p className="panel wait">Loading</p>;
  if (failed) return <div className="panel"><h1>Twiggy can't be reached</h1><p>Check your connection and try again.</p><button className="btn" onClick={load}>Try again</button></div>;
  if (!state) return <AuthScreen onDone={load} />;
  return <Chat key={state.user.id} initial={state} reload={load} />;
}
export type { Profile };
