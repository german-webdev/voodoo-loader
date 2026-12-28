const { readFileSync } = require("node:fs");
const title = readFileSync(process.argv[2], "utf8").split(/\r?\n/, 1)[0].trim();
const conventional =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?: \S/;
const generated = /^(Merge |Revert "|fixup! |squash! |amend! )/;
if (!conventional.test(title) && !generated.test(title)) {
  console.error("Expected type(scope): summary, e.g. fix(queue): preserve paused downloads");
  process.exitCode = 1;
}
