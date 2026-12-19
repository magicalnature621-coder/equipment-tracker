const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
test(
  "authentication, isolated CRUD and live notifications",
  { timeout: 30000 },
  async (t) => {
    const proc = spawn(process.execPath, ["server.js"], {
      env: {
        ...process.env,
        PORT: "0",
        DATA_DIR: "memory://",
        DATABASE_URL: "",
        RENDER: "",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => proc.kill());
    const [line] = await once(proc.stdout, "data");
    const root = "http://127.0.0.1:" + line.toString().trim().split(" ").pop();
    let cookie = "";
    const send = (path, method = "GET", body) =>
      fetch(root + "/api/" + path, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    assert.equal((await send("items")).status, 401);
    const credentials = { username: "tester", password: "temporary-fixture" };
    for (const register of [true, false]) {
      const res = await send("login", "POST", { ...credentials, register });
      assert.equal(res.status, 200);
      cookie = res.headers.get("set-cookie").split(";")[0];
    }
    const ws = new (require("ws"))(root + "/live", { headers: { cookie } });
    t.after(() => ws.terminate());
    await once(ws, "open");
    const item = { name: "Camera", type: "Video", status: "Available" };
    assert.equal(
      (await send("items", "POST", { ...item, name: " " })).status,
      400,
    );
    const { id } = await (await send("items", "POST", item)).json();
    const path = "items/" + id;
    const event = once(ws, "message");
    assert.equal(
      (await send(path, "PUT", { ...item, status: "In use" })).status,
      200,
    );
    assert.equal((await event)[0].toString(), "refresh");
    assert.equal(
      (await (await send("items")).json()).items[0].status,
      "In use",
    );
    const original = cookie;
    cookie = "";
    cookie = (await send("login", "POST", { username: "demo" })).headers
      .get("set-cookie")
      .split(";")[0];
    assert.equal((await send(path, "DELETE", {})).status, 404);
    cookie = original;
    assert.equal((await send(path, "DELETE", {})).status, 200);
    assert.equal((await (await send("items")).json()).items.length, 0);
    await send("logout", "POST", {});
    assert.equal((await send("items")).status, 401);
  },
);
