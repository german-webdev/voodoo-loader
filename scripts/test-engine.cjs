// Real loopback transfers. No public trackers, DHT or external test content.
const { createServer } = require("node:http");
const { spawn } = require("node:child_process");
const { createHash, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const dgram = require("node:dgram");
const bin = process.env.VOODOO_ARIA2C;
if (!bin || !fs.existsSync(bin)) throw new Error("Set VOODOO_ARIA2C to a real aria2c binary");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vl-aria-"));
const bytes = randomBytes(1024 * 1024);
const hash = (data) => createHash("sha1").update(data).digest();
function encode(v) {
  if (typeof v === "number") return Buffer.from("i" + v + "e");
  if (typeof v === "string") return encode(Buffer.from(v));
  if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from(v.length + ":"), v]);
  if (Array.isArray(v))
    return Buffer.concat([Buffer.from("l"), ...v.map(encode), Buffer.from("e")]);
  return Buffer.concat([
    Buffer.from("d"),
    ...Object.keys(v)
      .sort()
      .flatMap((k) => [encode(k), encode(v[k])]),
    Buffer.from("e"),
  ]);
}

let port;
const server = createServer((req, res) => {
  if (req.url.startsWith("/announce")) {
    const peers = Buffer.from([127, 0, 0, 1, port >> 8, port & 255]);
    res.end(encode({ interval: 2, peers }));
  } else if (req.url === "/demo.torrent") {
    res.setHeader("Content-Type", "application/x-bittorrent");
    res.end(fs.readFileSync(path.join(dir, "demo.torrent")));
  } else if (req.url === "/redirect") {
    res.writeHead(302, { Location: "/payload.bin" });
    res.end();
  } else if (req.url === "/payload.bin") {
    const match = /bytes=(\d+)-(\d*)/.exec(req.headers.range || "");
    let from = match ? Number(match[1]) : 0;
    if (from > 0) fs.writeFileSync(path.join(dir, "ranged"), String(from));
    const to = match && match[2] ? Number(match[2]) + 1 : bytes.length;
    if (match)
      res.setHeader("Content-Range", "bytes " + from + "-" + (to - 1) + "/" + bytes.length);
    res.writeHead(match ? 206 : 200, { "Accept-Ranges": "bytes", "Content-Length": to - from });
    const timer = setInterval(() => {
      const end = Math.min(from + 32768, to);
      res.write(bytes.subarray(from, end));
      from = end;
      if (from >= to) {
        clearInterval(timer);
        res.end();
      }
    }, 45);
    res.on("close", () => clearInterval(timer));
  } else {
    res.writeHead(404);
    res.end();
  }
});
const info = {
  length: bytes.length,
  name: "payload.bin",
  "piece length": 65536,
  pieces: Buffer.concat(
    Array.from({ length: 16 }, (_, i) => hash(bytes.subarray(i * 65536, (i + 1) * 65536))),
  ),
};
const multi = {
  ...info,
  name: "folder",
  files: [
    { length: 524288, path: ["a.bin"] },
    { length: 524288, path: ["b.bin"] },
  ],
};
delete multi.length;
const metadata = encode(info);
const seed = net.createServer((socket) => {
  let delay = 0;
  let buf = Buffer.alloc(0),
    handshake = false,
    ext = 1;
  function send(id, ...parts) {
    const msg = Buffer.concat([Buffer.from([id]), ...parts]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(msg.length);
    socket.write(Buffer.concat([len, msg]));
  }
  socket.on("error", () => {
    socket.destroy();
  });
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (!handshake) {
      if (buf.length < 68) return;
      if (![metadata, encode(multi)].some((data) => buf.subarray(28, 48).equals(hash(data))))
        return socket.destroy();
      const header = Buffer.from(buf.subarray(0, 48));
      header.fill(0, 20, 28);
      header[25] = 16;
      socket.write(Buffer.concat([header, randomBytes(20)]));
      send(5, Buffer.from([255, 255]));
      send(20, Buffer.from([0]), encode({ m: { ut_metadata: 1 }, metadata_size: metadata.length }));
      send(1);
      handshake = true;
      buf = buf.subarray(68);
    }
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE()) {
      const msg = buf.subarray(4, 4 + buf.readUInt32BE());
      buf = buf.subarray(4 + msg.length);
      if (msg[0] === 20 && msg[1] === 0)
        ext = Number(/11:ut_metadatai(\d+)e/.exec(msg.toString())?.[1] || 1);
      if (msg[0] === 20 && msg[1] === 1)
        send(
          20,
          Buffer.from([ext]),
          encode({ msg_type: 1, piece: 0, total_size: metadata.length }),
          metadata,
        );
      if (msg[0] === 6 && msg.length === 13) {
        const start = msg.readUInt32BE(1) * 65536 + msg.readUInt32BE(5);
        setTimeout(
          () => {
            if (!socket.destroyed)
              send(7, msg.subarray(1, 9), bytes.subarray(start, start + msg.readUInt32BE(9)));
          },
          (delay += 25),
        );
      }
    }
  });
});
// A magnet with no tracker can only find the seeder via this loopback DHT node.
const router = dgram.createSocket("udp4");
const routerId = randomBytes(20);
router.on("message", (packet, remote) => {
  const field = /1:t(\d+):/.exec(packet.toString("latin1"));
  if (!field || remote.address !== "127.0.0.1") return;
  const offset = field.index + field[0].length;
  const t = packet.subarray(offset, offset + Number(field[1]));
  const r = { id: routerId };
  if (packet.includes("9:find_node")) r.nodes = Buffer.alloc(0);
  if (packet.includes("9:get_peers")) {
    if (!packet.includes(hash(metadata))) return;
    r.token = Buffer.from("ok");
    r.values = [Buffer.from([127, 0, 0, 1, port >> 8, port & 255])];
  }
  router.send(encode({ r, t, y: "r" }), remote.port, remote.address);
});
router.bind(0, "127.0.0.1", () =>
  seed.listen(0, "127.0.0.1", () => {
    port = seed.address().port;
    server.listen(0, "127.0.0.1", () => {
      const base = "http://127.0.0.1:" + server.address().port;
      const announce = base + "/announce";
      fs.writeFileSync(path.join(dir, "payload.bin"), bytes);
      fs.writeFileSync(path.join(dir, "demo.torrent"), encode({ announce, info }));
      fs.writeFileSync(path.join(dir, "multi.torrent"), encode({ announce, info: multi }));
      const magnet =
        "magnet:?xt=urn:btih:" +
        hash(encode(info)).toString("hex") +
        "&tr=" +
        encodeURIComponent(announce);
      const test = spawn(
        "cargo",
        [
          "test",
          "--locked",
          "-j",
          "2",
          "--lib",
          "real_transfers",
          "--",
          "--ignored",
          "--nocapture",
        ],
        {
          cwd: path.resolve(__dirname, "../src-tauri"),
          windowsHide: true,
          stdio: "inherit",
          env: {
            ...process.env,
            VL_SOURCE: dir,
            VL_HTTP: base,
            VL_MAGNET: magnet,
            VL_ROUTER_PORT: String(router.address().port),
            VL_ROUTER_ID: routerId.toString("base64"),
          },
        },
      );
      test.on("exit", (code) => {
        router.close();
        seed.close();
        fs.rmSync(dir, { recursive: true, force: true });
        server.close();
        server.closeAllConnections();
        process.exitCode = code ?? 1;
      });
    });
  }),
);
