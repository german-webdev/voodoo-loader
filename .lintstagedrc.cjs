const { execFileSync } = require("node:child_process");

function changedFiles(...options) {
  return execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", ...options], {
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

// Reapplying unstaged additions by line number after formatting can move them.
// Check the index without rewriting files whenever a partial commit is in progress.
const unstaged = new Set(changedFiles());
const partial = changedFiles("--cached").some((file) => unstaged.has(file));
if (partial) {
  console.info("Partial staging detected. Checking without auto-fixes to preserve unstaged edits.");
}
const prettier = partial ? "prettier --check" : "prettier --write";
const rustfmt = "rustfmt --edition 2021 --config skip_children=true";

module.exports = {
  "*.{ts,tsx,js,jsx,cjs,mjs}": [
    partial ? "eslint --max-warnings=0" : "eslint --fix --max-warnings=0",
    prettier,
  ],
  "*.rs": partial ? rustfmt + " --check" : rustfmt,
  "*.{json,md,css,scss,yml,yaml,html}": prettier,
};
