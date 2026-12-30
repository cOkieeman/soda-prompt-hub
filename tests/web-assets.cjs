// Resolve the same single-level entries as prompt_hub.web_resources for the VM tests.
const {readFileSync} = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../src/prompt_hub/web_assets");
function source(name) {
  return readFileSync(path.join(root, name), "utf8").replace(/\r\n/g, "\n");
}

module.exports = function readWebAsset(name) {
  return source(name).replace(/^[ \t]*\/\* @include (\w+\/\w+\.(?:js|css)) \*\/\n/gm,
    (_, part) => source(part));
};
