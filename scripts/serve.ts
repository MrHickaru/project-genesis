const PORT = Number(Deno.env.get("PORT") ?? "5173");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

let lastBuildMtime = 0;

async function getLatestSrcMtime(dir: string): Promise<number> {
  let latest = 0;
  for await (const entry of Deno.readDir(dir)) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      latest = Math.max(latest, await getLatestSrcMtime(full));
    } else if (entry.isFile && entry.name.endsWith(".ts")) {
      const stat = await Deno.stat(full);
      const mtime = stat.mtime?.getTime() ?? 0;
      latest = Math.max(latest, mtime);
    }
  }
  return latest;
}

async function ensureBuilt(): Promise<boolean> {
  const latestSrc = await getLatestSrcMtime("src");
  if (latestSrc <= lastBuildMtime) return true;

  const cmd = new Deno.Command(Deno.execPath(), {
    args: ["bundle", "--platform", "browser", "src/main.ts", "-o", "dist/main.js"],
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  if (!out.success) {
    console.error("Bundle error:\n" + new TextDecoder().decode(out.stderr));
    return false;
  }
  lastBuildMtime = latestSrc;
  return true;
}

await ensureBuilt();

Deno.serve({ port: PORT, hostname: "127.0.0.1" }, async (req) => {
  const url = new URL(req.url);
  let pathname = url.pathname;
  if (pathname === "/") pathname = "/index.html";

  // Rebuild automatically if source files changed when requesting the bundle or HTML
  if (pathname === "/dist/main.js" || pathname === "/index.html") {
    const ok = await ensureBuilt();
    if (!ok && pathname === "/dist/main.js") {
      return new Response("Build error — check server console.", { status: 500 });
    }
  }

  // Prevent path traversal
  const cleanPath = pathname.replace(/^\/+/, "");
  if (cleanPath.includes("..")) {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    const data = await Deno.readFile(cleanPath);
    const ext = cleanPath.slice(cleanPath.lastIndexOf("."));
    const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
    return new Response(data, {
      headers: {
        "content-type": contentType,
        "cache-control": "no-store",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
});

console.log(`Project Genesis running at http://127.0.0.1:${PORT}`);
