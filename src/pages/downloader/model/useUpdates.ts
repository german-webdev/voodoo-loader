import { useEffect, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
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
  type Progress = {
    phase: "prepare" | "download" | "verify" | "save" | "install";
    percent: number;
  };
  const [progress, setProgress] = useState<Progress>();
  const [failure, setFailure] = useState<string>();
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
  const enabled = !progress && (open || background);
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
  async function install() {
    const offer = current?.offer;
    if (!offer?.newer || progress || !offer.signed) return;
    const channel = new Channel<Progress>();
    let listening = true;
    channel.onmessage = (message) => {
      if (listening) setProgress(message);
    };
    setFailure(undefined);
    setProgress({ phase: "prepare", percent: 0 });
    try {
      await invoke("install_update", { tag: offer.tag, beta, progress: channel });
    } catch (error) {
      listening = false;
      setProgress(undefined);
      setFailure(String(error));
    }
  }
  return {
    install,
    progress,
    failure,
    version,
    beta,
    offer: current?.offer,
    error: current?.error,
    toggle: () => {
      setFailure(undefined);
      localStorage.setItem(key, String(!beta));
      setBeta(!beta);
      setResult(undefined);
    },
    retry: () => {
      setFailure(undefined);
      setResult(undefined);
      setRefresh((r) => r + 1);
    },
  };
}
