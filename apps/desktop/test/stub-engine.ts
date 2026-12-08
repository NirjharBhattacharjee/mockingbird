export {};

// Stands in for the engine in the smoke test: same first line, same token check, same exit on stdin close.
const token = crypto.randomUUID();
const page = `<!doctype html><title>mockingbird stub</title><h1>stub engine</h1>
<script>document.documentElement.dataset.ready = "true"</script>`;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (req) =>
    new URL(req.url).searchParams.get("token") === token
      ? new Response(page, { headers: { "content-type": "text/html" } })
      : new Response("no token", { status: 401 }),
});

console.log(
  JSON.stringify({
    url: `http://127.0.0.1:${server.port}/?token=${token}`,
    port: server.port,
    token,
  }),
);
for await (const _ of process.stdin);
process.exit(0);
