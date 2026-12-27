const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

function plan(base, channel, candidate) {
  assert(/^\d+\.\d+\.\d+$/.test(base), "Expected stable base version on master");
  assert(["beta", "stable"].includes(channel), "Unknown channel");
  assert(
    /^v\d+\.\d+\.\d+-beta\.[1-9]\d*$/.test(candidate) &&
      candidate.startsWith("v" + base + "-beta."),
    "Specify a beta tag matching the version on master, e.g. v0.3.0-beta.1",
  );
  return channel === "beta" ? candidate.slice(1) : base;
}

// Only run in an ephemeral build checkout. Both platforms use the same release metadata.
function stage(root, version) {
  const file = (name) => path.join(root, name);
  const read = (name) => fs.readFileSync(file(name), "utf8");
  const write = (name, value) => fs.writeFileSync(file(name), value);
  const pkg = JSON.parse(read("package.json"));
  const config = JSON.parse(read("src-tauri/tauri.conf.json"));
  const suffix = process.platform === "linux" && version !== pkg.version ? "-beta" : "";
  config.bundle.externalBin = ["binaries/voodoo-aria2c" + suffix];
  config.bundle.resources = ["aria2-notices/*"];
  if (version === pkg.version) {
    write("src-tauri/tauri.conf.json", JSON.stringify(config, null, 2) + "\n");
    return;
  }
  assert.equal(plan(pkg.version, "beta", "v" + version), version);
  const lock = JSON.parse(read("package-lock.json"));
  const base = pkg.version;
  pkg.version = lock.version = lock.packages[""].version = config.version = version;
  config.identifier += ".beta";
  config.productName += " Beta";
  config.mainBinaryName = "voodooloader-beta";
  for (const [name, data] of Object.entries({
    "package.json": pkg,
    "package-lock.json": lock,
    "src-tauri/tauri.conf.json": config,
  }))
    write(name, JSON.stringify(data, null, 2) + "\n");
  for (const name of ["src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
    const source = read(name);
    const updated = source.replace(
      /(name = "voodooloadertauri"\r?\nversion = ")([^"]+)"/,
      (_, prefix, previous) => {
        assert.equal(previous, base);
        return prefix + version + '"';
      },
    );
    assert.notEqual(updated, source, "Version not found in " + name);
    write(name, updated);
  }
}

if (require.main === module) {
  const version = plan(
    require("../package.json").version,
    process.env.CHANNEL,
    process.env.CANDIDATE,
  );
  if (process.argv.includes("--stage")) {
    assert.equal(process.env.GITHUB_ACTIONS, "true");
    stage(path.join(__dirname, ".."), version);
  }
  console.log(version);
}
module.exports = { plan, stage };
