import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import metadata from "../../../../package.json";
import { checkReleases } from "./releases";

const { version } = metadata;
const key = "voodoo-loader-beta";
type Offer = Awaited<ReturnType<typeof checkReleases>>;
type Result = { offer?: Offer; error?: boolean; channel: boolean };

export function useUpdates(open: boolean) {
  const [beta, setBeta] = useState(() => localStorage.getItem(key) === "true");
  const [result, setResult] = useState<Result>();
  const [refresh, setRefresh] = useState(0);
  const [background, setBackground] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    const id = setTimeout(() => setBackground(true), 1200);
    const timer = setInterval(() => setRefresh((r) => r + 1), 30 * 60 * 1000);
    return () => {
      clearTimeout(id);
      clearInterval(timer);
    };
  }, []);
  const enabled = open || background;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 15000);
    checkReleases(version, beta, abort.signal)
      .then((offer) => {
        if (!active) return;
        setResult({ offer, channel: beta });
      })
      .catch(() => {
        if (active)
          setResult((prev) =>
            prev?.channel === beta && prev.offer?.newer ? prev : { error: true, channel: beta },
          );
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      abort.abort();
      clearTimeout(timeout);
    };
  }, [enabled, beta, refresh, open]);
  const current = result?.channel === beta ? result : undefined;
  return {
    version,
    beta,
    offer: current?.offer,
    error: current?.error,
    toggle: () => {
      localStorage.setItem(key, String(!beta));
      setBeta(!beta);
      setResult(undefined);
    },
    retry: () => {
      setResult(undefined);
      setRefresh((r) => r + 1);
    },
  };
}
