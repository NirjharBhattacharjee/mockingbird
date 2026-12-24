// CI saves the font cache only when this passes (#1111): GitHub never overwrites
// a key, and `models pull chrome` exits 0 with a licence missing. A font that is
// in place has passed its checksum, so being there is enough.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { FONT_FILES, FONT_LICENCES } from "../apps/daemon/src/install/fonts.ts";
import { mockingbirdHome } from "../apps/daemon/src/runtime.ts";

const lacking = [
  ...FONT_FILES.map((f) => join("fonts", f.file)),
  ...FONT_LICENCES.map((f) => join("fonts", "licences", f.file)),
].filter((path) => !existsSync(join(mockingbirdHome(), path)));
if (lacking.length > 0) {
  console.error(`Not saving the fonts' cache, these are missing:\n${lacking.join("\n")}`);
  process.exit(1);
}
