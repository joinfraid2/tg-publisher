// Writes dist/sw.js from sw-template.js with the app shell list and a
// version hash of everything the app needs to start.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

module.exports = function buildServiceWorker(output) {
  const shell = ["index.html", "app.js", "style.css", "manifest.webmanifest",
    "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
    "icons/logo-256.png", "icons/logo-head-96.png", "icons/favicon-32.png", "icons/favicon-48.png"];
  const hashed = [...shell, "vision.js", ...fs.readdirSync(path.join(output, "fonts")).map(name => "fonts/" + name)];
  const hash = crypto.createHash("sha256");
  for (const name of hashed) {
    const file = path.join(output, name);
    if (fs.existsSync(file)) hash.update(name).update(fs.readFileSync(file));
  }
  const version = hash.digest("hex").slice(0, 12);
  const assets = ["./", ...shell.map(name => "./" + name)];
  const template = fs.readFileSync(path.join(__dirname, "sw-template.js"), "utf8");
  fs.writeFileSync(path.join(output, "sw.js"), template.replace("__VERSION__", version).replace("__ASSETS__", JSON.stringify(assets)));
};
