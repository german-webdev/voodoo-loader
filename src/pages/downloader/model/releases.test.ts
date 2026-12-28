import { selectRelease } from "./releases";

function release(version: string, suffix = "-windows-x64-setup.exe") {
  return {
    tag_name: "v" + version,
    prerelease: version.includes("-"),
    draft: false,
    assets: [{ name: "VoodooLoader-" + version + suffix, size: 64, state: "uploaded" }],
  };
}
const stable = release("0.3.0");
const beta = release("0.4.0-beta.10");
test("stable only, opt-in and numeric beta ordering", () => {
  const items = [
    beta,
    release("0.4.0-beta.2"),
    stable,
    release("0.5.0-rc.1"),
    { ...release("1.0.0"), draft: true },
  ];
  expect(selectRelease(items, "0.2.0", false, true).tag).toBe("v0.3.0");
  expect(selectRelease(items, "0.2.0", true, true).tag).toBe("v0.4.0-beta.10");
  expect(selectRelease(items, "0.4.0-beta.10", false, true).returnToStable).toBe(true);
  expect(selectRelease(items, "0.4.0-beta.10", true, true).newer).toBe(false);
});
test("stable outranks same beta, packages must match platform", () => {
  expect(selectRelease([beta, release("0.4.0")], "0.4.0-beta.10", true, true).tag).toBe("v0.4.0");
  expect(
    selectRelease([stable, release("0.2.0", "-ubuntu-x64-portable.tar.gz")], "0.1.0", false, false)
      .name,
  ).toMatch(/tar.gz$/);
  expect(() => selectRelease([stable], "0.2.0", true, false)).toThrow();
  expect(() => selectRelease([{ ...beta, prerelease: false }], "0.2.0", false, true)).toThrow();
});
test("update needs an installer and a published signature", () => {
  const items = [release("1.0.0")];
  const canInstall = () => selectRelease(items, "0.3.0", false, true).signed;
  expect(canInstall()).toBe(false);
  items[0].assets.push({ name: "SHA256SUMS.txt", size: 123, state: "uploaded" });
  expect(canInstall()).toBe(false);
  items[0].assets.push({ name: "SHA256SUMS.txt.sig", size: 64, state: "uploaded" });
  expect(canInstall()).toBe(true);
  items[0].assets[0].name = "VoodooLoader-1.0.0-windows-x64-portable.zip";
  expect(canInstall()).toBe(false);
});
