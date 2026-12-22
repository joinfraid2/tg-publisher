const fs = require("node:fs");
const path = require("node:path");
const webpack = require("webpack");

const output = path.resolve(__dirname, "dist");

module.exports = {
  target: "web",
  entry: "./app.mjs",
  output: { path: output, filename: "app.js", clean: true },
  resolve: {
    fallback: {
      fs: false, net: false, crypto: false, assert: false, stream: false, events: false, constants: false,
      path: require.resolve("path-browserify"),
      os: require.resolve("os-browserify/browser"),
      util: require.resolve("util/"),
    },
    alias: { "process/browser": require.resolve("process/browser") },
  },
  plugins: [
    new webpack.ProvidePlugin({ Buffer: ["buffer", "Buffer"], process: "process/browser" }),
    {
      apply(compiler) {
        compiler.hooks.afterEmit.tapPromise("Vision", () => require("./vision-build.cjs")(output));
        compiler.hooks.afterEmit.tap("StaticFiles", () => {
          fs.cpSync(path.resolve(__dirname, "fonts"), path.join(output, "fonts"), {recursive:true});
          for (const name of ["index.html", "style.css", "icon.svg", "rates.json", "_headers", "manifest.webmanifest"]) {
            fs.copyFileSync(path.resolve(__dirname, name), path.join(output, name));
          }
          fs.cpSync(path.resolve(__dirname, "icons"), path.join(output, "icons"), {recursive:true});
        });
        // The service worker carries a version derived from the built files,
        // so any change to the app produces a new worker and a new cache.
        compiler.hooks.afterEmit.tap("ServiceWorker", () => require("./sw-build.cjs")(output));
      },
    },
  ],
};
