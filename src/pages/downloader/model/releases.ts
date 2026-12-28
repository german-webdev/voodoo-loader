const repo = "german-webdev/voodoo-loader";
const api = "https://api.github.com/repos/" + repo + "/releases";
const number = "(0|[1-9]\\d*)";
const tag = new RegExp(
  "^v" + number + "\\." + number + "\\." + number + "(?:-beta\\.([1-9]\\d*))?$",
);

function parts(name: string) {
  const match = tag.exec(name);
  if (!match) return null;
  const result = match.slice(1).map((value) => (value === undefined ? Infinity : Number(value)));
  return result.every((n, i) => Number.isSafeInteger(n) || (i === 3 && !match[4])) ? result : null;
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

interface Release {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; size: number; state: string }[];
}

export function selectRelease(list: Release[], current: string, beta: boolean, windows: boolean) {
  const installed = parts("v" + current);
  if (!installed) throw new Error("Unsupported version");
  const releases = list.flatMap((release) => {
    const v = parts(release.tag_name);
    if (
      !v ||
      release.draft !== false ||
      release.prerelease !== Number.isFinite(v[3]) ||
      (release.prerelease && !beta)
    )
      return [];
    const prefix =
      "VoodooLoader-" + release.tag_name.slice(1) + (windows ? "-windows-x64" : "-ubuntu-x64");
    const names = windows
      ? [prefix + "-setup.exe", prefix + "-portable.zip"]
      : [prefix + ".deb", prefix + "-portable.tar.gz"];
    const uploaded = (file: string) =>
      release.assets.some((a) => a.name === file && a.size > 0 && a.state === "uploaded");
    const name = names.find(uploaded);
    if (!name) return [];
    return [
      {
        v,
        name,
        beta: release.prerelease,
        tag: release.tag_name,
        signed: name === names[0] && uploaded("SHA256SUMS.txt") && uploaded("SHA256SUMS.txt.sig"),
      },
    ];
  });
  const result = releases.sort((a, b) => compare(b.v, a.v))[0];
  if (!result) throw new Error("No compatible packages");
  return {
    ...result,
    newer: compare(result.v, installed) > 0,
    returnToStable: !beta && Number.isFinite(installed[3]) && compare(result.v, installed) < 0,
  };
}

export async function checkReleases(current: string, beta: boolean, signal: AbortSignal) {
  async function get(path: string) {
    const response = await fetch(api + path, { signal, credentials: "omit", cache: "no-store" });
    if (!response.ok) throw new Error("GitHub: " + response.status);
    return response.json();
  }
  const stable: Release = await get("/latest");
  const list: Release[] = beta ? await get("?per_page=100") : [];
  return selectRelease([stable, ...list], current, beta, /Windows/i.test(navigator.userAgent));
}
