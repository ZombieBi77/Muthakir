// Tiny static server to preview the UI in a browser (uses the built-in mock backend).
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "ui");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
http.createServer((req, res) => {
  let u = decodeURIComponent(req.url.split("?")[0]);
  let base = root;
  if (u.startsWith("/setup/")) { base = path.join(__dirname, "..", "setup", "ui"); u = u.slice(6); } // installer UI
  if (u === "/") u = "/index.html";
  const p = path.join(base, u);
  if (!p.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  });
}).listen(5180, () => console.log("UI preview on http://localhost:5180"));
