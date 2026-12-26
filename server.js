import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const pageRoutes = [
  "auth",
  "search",
  "account",
  "box-office",
  "library",
  "watch",
  "about",
  "contact",
  "privacy",
  "terms",
  "cookies",
  "refunds",
  "legal",
];
const staticDirs = ["assets", "css", "js", ...pageRoutes];

// Ensure clean folder routes include a trailing slash so relative asset URLs resolve cleanly.
app.use((req, res, next) => {
  const seg = req.path.replace(/^\/+|\/+$/g, "");
  if (pageRoutes.includes(seg) && !req.path.endsWith("/")) {
    const queryIndex = req.originalUrl.indexOf("?");
    const qs = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : "";
    return res.redirect(302, `/${seg}/${qs}`);
  }
  if (seg === "home" || seg === "browse") {
    return res.redirect(302, "/");
  }
  if (seg === "profile") {
    return res.redirect(302, "/account/");
  }
  next();
});

// PWA manifest & service worker headers
app.get("/manifest.json", (_req, res) => {
  res
    .type("application/manifest+json")
    .sendFile(path.join(__dirname, "manifest.json"));
});

app.get("/sw.js", (_req, res) => {
  res
    .setHeader("Service-Worker-Allowed", "/")
    .setHeader("Cache-Control", "no-cache, no-store, must-revalidate")
    .type("text/javascript")
    .sendFile(path.join(__dirname, "sw.js"));
});

app.get("/404.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "404.html"));
});

// Serve installed hls.js bundle locally (zero-bundler setup)
app.use(
  "/vendor/hls",
  express.static(path.join(__dirname, "node_modules", "hls.js", "dist"), {
    dotfiles: "ignore",
  })
);

for (const dir of staticDirs) {
  app.use(
    `/${dir}`,
    express.static(path.join(__dirname, dir), {
      index: "index.html",
      dotfiles: "ignore",
    })
  );
}

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/index.html", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use((req, res) => {
  if (path.extname(req.path)) {
    return res.status(404).type("text/plain").send("Not Found");
  }
  return res.status(404).sendFile(path.join(__dirname, "404.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`WatchStream Plus running at http://${HOST}:${PORT}`);
});
