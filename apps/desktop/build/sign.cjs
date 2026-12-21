// Ad-hoc signs the packed app. Apple Silicon won't open an app whose signature
// is broken, and electron-builder breaks Electron's when it edits Info.plist.
// No Apple identity is used: the app isn't notarized, so it's for this Mac or
// for a user who chooses to open it.
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

exports.default = ({ appOutDir, packager, electronPlatformName }) => {
  if (electronPlatformName !== "darwin") return;
  const app = join(appOutDir, `${packager.appInfo.productFilename}.app`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
};
