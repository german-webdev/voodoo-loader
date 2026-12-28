// Run only in the protected release job, never in the application or a PR build.
const fs = require("node:fs");
const nodeCrypto = require("node:crypto");
const path = require("node:path");
const assert = require("node:assert/strict");

function sign(data, secret, publicKey) {
  const key = nodeCrypto.createPrivateKey({
    key: Buffer.from(secret, "base64"),
    format: "der",
    type: "pkcs8",
  });
  assert.equal(key.asymmetricKeyType, "ed25519");
  const verifier = nodeCrypto.createPublicKey(key);
  assert.equal(verifier.export({ format: "jwk" }).x, publicKey, "Signing key does not match app");
  const sig = nodeCrypto.sign(null, data, key);
  assert(nodeCrypto.verify(null, data, verifier, sig));
  return sig;
}
if (require.main === module) {
  const data = fs.readFileSync("SHA256SUMS.txt");
  const publicKey = fs
    .readFileSync(path.join(__dirname, "../src-tauri/update-public.key"), "utf8")
    .trim();
  const sig = sign(data, process.env.VOODOO_UPDATE_SIGNING_KEY, publicKey);
  fs.writeFileSync("SHA256SUMS.txt.sig", sig, { flag: "wx" });
}
module.exports = { sign };
