// Adapter for upstream mods/osd_fonts. It only reads mod.json and web files.
import { createModAdapter } from "../../scripts/lib/mod-adapter.mjs";

export default createModAdapter({ id: "osd_fonts" });
