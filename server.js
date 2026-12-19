const express = require("express"),
  { rateLimit } = require("express-rate-limit");
const { WebSocketServer } = require("ws");
const { randomBytes, scrypt } = require("node:crypto");
const hash = require("node:util").promisify(scrypt);
const app = express();
const db = process.env.DATABASE_URL
  ? new (require("pg").Pool)({ connectionString: process.env.DATABASE_URL })
  : new (require("@electric-sql/pglite").PGlite)(
      process.env.DATA_DIR || "data",
    );
async function query(sql, ...params) {
  return (await db.query(sql, params)).rows;
}
async function init() {
  await query(
    "CREATE TABLE IF NOT EXISTS accounts (username text primary key, salt text, digest text)",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS sessions (token text primary key, owner text references accounts, expires timestamptz)",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS equipment (id serial primary key, owner text references accounts, name varchar(80) not null, type varchar(40) not null, status text check(status in ('Available','In use','Maintenance')) not null)",
  );
  const seeded = await query(
    "INSERT INTO accounts VALUES ('demo',null,null) ON CONFLICT DO NOTHING RETURNING username",
  );
  if (seeded.length)
    await query(`INSERT INTO equipment(owner,name,type,status) VALUES
('demo','Sony Alpha A7 IV','Camera','Available'),
('demo','Beyerdynamic DT 770 Pro','Headphones','In use'),
('demo','Aputure 120d II','Lighting','Maintenance'),
('demo','RØDE VideoMic Pro','Microphone','Available'),
('demo','MacBook Pro 14″','Laptop','In use'),
('demo','Canon EOS R5','Camera','Available')`);
}
app.set("trust proxy", 1);
app.use(express.static("public"));
for (const font of ["dm-sans", "bricolage-grotesque"])
  app.use(
    "/" + font,
    express.static("node_modules/@fontsource-variable/" + font + "/files"),
  );
app.get("/health", async (req, res) => {
  await query("SELECT 1");
  res.send("ok");
});
app.use(express.json({ limit: "4kb" }));
const validOrigin = (req) =>
  !req.headers.origin || new URL(req.headers.origin).host === req.headers.host;
async function session(req) {
  const token = req.headers.cookie?.match(/(?:^|; )sid=(\w+)/)?.[1];
  if (token)
    return (
      await query(
        "SELECT * FROM sessions WHERE token=$1 AND expires>now()",
        token,
      )
    )[0];
}
app.use("/api", async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (
    req.method !== "GET" &&
    (!req.is("application/json") || !validOrigin(req))
  )
    return res.sendStatus(403);
  req.session = await session(req);
  next();
});
app.post(
  "/api/login",
  rateLimit({ windowMs: 60000, limit: 25 }),
  async (req, res) => {
    const { username, password, register } = req.body;
    if (username !== "demo") {
      if (
        typeof username !== "string" ||
        !/^\w{3,24}$/.test(username) ||
        typeof password !== "string" ||
        password.length < 8 ||
        password.length > 128
      )
        return res
          .status(400)
          .send(
            "Use 3–24 letters, digits or underscores and an 8–128 character password.",
          );
      const [user] = await query(
        "SELECT * FROM accounts WHERE username=$1",
        username,
      );
      const salt = user?.salt || randomBytes(16).toString("hex");
      const digest = (await hash(password, salt, 64)).toString("hex");
      if (register) {
        if (
          !(
            await query(
              "INSERT INTO accounts VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING username",
              username,
              salt,
              digest,
            )
          ).length
        )
          return res.status(409).send("Username already taken.");
      } else if (user?.digest !== digest)
        return res.status(401).send("Incorrect username or password.");
    }
    const token = randomBytes(32).toString("hex");
    await query(
      "DELETE FROM sessions WHERE expires<=now() OR token=$1",
      req.session?.token || "",
    );
    await query(
      "INSERT INTO sessions VALUES ($1,$2,now()+interval '7 days')",
      token,
      username,
    );
    res
      .cookie("sid", token, {
        httpOnly: true,
        sameSite: "lax",
        secure: !!process.env.RENDER,
        maxAge: 604800000,
      })
      .json({ username });
  },
);
app.use("/api", (req, res, next) =>
  req.session ? next() : res.sendStatus(401),
);
app.post("/api/logout", async (req, res) => {
  await query("DELETE FROM sessions WHERE token=$1", req.session.token);
  for (const client of sockets.clients)
    if (client.token === req.session.token) client.close();
  res.clearCookie("sid").json({});
});
app.get("/api/items", async (req, res) => {
  const username = req.session.owner;
  res.json({
    username,
    items: await query(
      "SELECT id,name,type,status FROM equipment WHERE owner=$1 ORDER BY id",
      username,
    ),
  });
});
async function save(req, res) {
  const owner = req.session.owner,
    { name, type, status } = req.body;
  const id = Number(req.params.id);
  if (
    req.method !== "POST" &&
    (!Number.isInteger(id) || id < 1 || id > 2147483647)
  )
    return res.sendStatus(400);
  let rows;
  if (req.method === "DELETE")
    rows = await query(
      "DELETE FROM equipment WHERE owner=$1 AND id=$2 RETURNING id",
      owner,
      id,
    );
  else {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      typeof type !== "string" ||
      !type.trim() ||
      type.length > 40 ||
      !["Available", "In use", "Maintenance"].includes(status)
    )
      return res.status(400).send("Check the name, type and status.");
    const args = [owner, name.trim(), type.trim(), status];
    rows =
      req.method === "POST"
        ? await query(
            "INSERT INTO equipment(owner,name,type,status) VALUES ($1,$2,$3,$4) RETURNING id",
            ...args,
          )
        : await query(
            "UPDATE equipment SET name=$2,type=$3,status=$4 WHERE owner=$1 AND id=$5 RETURNING id",
            ...args,
            id,
          );
  }
  if (!rows.length) return res.sendStatus(404);
  for (const client of sockets.clients)
    if (client.owner === owner && client.readyState === 1)
      client.send("refresh");
  res.status(req.method === "POST" ? 201 : 200).json(rows[0]);
}
app.post("/api/items", save);
app.put("/api/items/:id", save);
app.delete("/api/items/:id", save);
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).send("Request failed. Try again.");
});
const server = require("http").createServer(app);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
server.on("upgrade", async (req, socket, head) => {
  try {
    if (req.url !== "/live" || !validOrigin(req)) return socket.destroy();
    const user = await session(req);
    if (!user) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (client) => {
      Object.assign(client, user);
      client.on("error", () => client.terminate());
    });
  } catch {
    socket.destroy();
  }
});
setInterval(() => {
  for (const client of sockets.clients)
    if (new Date(client.expires) < new Date()) client.close();
    else client.ping();
}, 25000).unref();
init().then(() =>
  server.listen(process.env.PORT || 3000, () =>
    console.log("Listening on", server.address().port),
  ),
);
