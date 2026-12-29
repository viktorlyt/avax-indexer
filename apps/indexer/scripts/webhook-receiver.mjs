import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.WEBHOOK_PORT ?? 3199);
const secret = process.env.WEBHOOK_SECRET ?? "";

if (!secret || secret.length < 32) {
  console.error("WEBHOOK_SECRET must be set to at least 32 characters");
  process.exit(1);
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const signature = req.headers["x-avax-indexer-signature"];
    const expected = createHmac("sha256", secret).update(raw).digest("hex");
    const ok =
      typeof signature === "string" &&
      signature.length === expected.length &&
      timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
    if (!ok) {
      res.writeHead(401);
      res.end("invalid signature");
      return;
    }
    console.log(raw);
    res.writeHead(200);
    res.end("ok");
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Sample webhook receiver on http://127.0.0.1:${port}`);
});
