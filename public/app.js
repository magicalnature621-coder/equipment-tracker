const $ = (s) => document.querySelector(s),
  dialog = $("dialog"),
  form = $("form");
const states = ["Available", "In use", "Maintenance"];
function options(select) {
  states.forEach((s) => select.add(new Option(s, s)));
}
options($("#filter"));
let items = [],
  socket,
  version = 0,
  timer;
function notice(message) {
  $("#notice").textContent = message;
  $("#notice").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#notice").hidden = true), 5000);
}
async function api(path, method = "GET", body = {}) {
  const response = await fetch(
    "/api/" + path,
    method === "GET"
      ? {}
      : {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (response.status === 401 && path !== "login") {
    if (socket) location.reload();
    return null;
  }
  if (!response.ok)
    throw Error(
      response.status === 404
        ? "This item has already been deleted."
        : await response.text(),
    );
  return response.json();
}
async function load() {
  const current = ++version;
  const data = await api("items");
  if (!data || version !== current) return;
  items = data.items;
  $("main").hidden = false;
  $("#welcome").hidden = true;
  $("#account").textContent = "Sign out";
  $("#account").onclick = async () => {
    try {
      await api("logout", "POST");
      location.reload();
    } catch (e) {
      notice(e.message);
    }
  };
  $("#action").textContent = "＋ Add equipment";
  $("#action").onclick = () => edit();
  $("#summary").textContent =
    (data.username === "demo" ? "Shared demo" : data.username) +
    " · " +
    items.filter((i) => i.status === states[0]).length +
    " of " +
    items.length +
    " available";
  render();
  if (!socket) connect();
}
function refresh() {
  load().catch((e) => notice(e.message));
}
function connect() {
  socket = new WebSocket("/live");
  socket.onopen = () => {
    $("#connection").textContent = "● Live";
    refresh();
  };
  socket.onmessage = refresh;
  socket.onclose = () => {
    $("#connection").textContent = "Reconnecting…";
    setTimeout(() => {
      refresh();
      connect();
    }, 2500);
  };
}
function render() {
  const list = $("#list"),
    term = $("#search").value.trim().toLowerCase(),
    filter = $("#filter").value;
  const matching = items.filter(
    (i) =>
      (!filter || i.status === filter) &&
      (i.name + " " + i.type).toLowerCase().includes(term),
  );
  $("#count").textContent = matching.length;
  const focus = document.activeElement.dataset.key;
  list.replaceChildren();
  for (const item of matching) {
    const row = $("#item").content.firstElementChild.cloneNode(true);
    row.querySelector("b").textContent = item.name;
    row.querySelector("span").textContent = item.type;
    const status = row.querySelector("select");
    options(status);
    status.value = item.status;
    status.dataset.state = item.status;
    status.ariaLabel = "Status of " + item.name;
    status.onchange = async () => {
      status.disabled = true;
      try {
        await api("items/" + item.id, "PUT", { ...item, status: status.value });
        refresh();
      } catch (e) {
        notice(e.message);
        render();
      }
    };
    const [change, remove] = row.querySelectorAll("button");
    change.onclick = () => edit(item);
    remove.ariaLabel = "Delete " + item.name;
    remove.onclick = () =>
      modal(
        "Delete equipment?",
        "Delete",
        async () => {
          await api("items/" + item.id, "DELETE");
          refresh();
        },
        () => {
          $("#fields").textContent = "Remove " + item.name + " permanently?";
        },
      );
    [status, change, remove].forEach(
      (control, i) => (control.dataset.key = item.id + "-" + i),
    );
    list.append(row);
  }
  if (focus)
    list
      .querySelector('[data-key="' + focus + '"]')
      ?.focus({ preventScroll: true });
  if (!matching.length)
    list.textContent = items.length
      ? "No matches. Try another name or status."
      : "No equipment yet. Add your first item above.";
}
$("#search").oninput = $("#filter").onchange = render;
function modal(title, label, save, setup) {
  $("#title").textContent = title;
  $("#fields").replaceChildren();
  $("#submit").textContent = label;
  $("#error").textContent = "";
  setup();
  form.onsubmit = async (e) => {
    e.preventDefault();
    $("#submit").disabled = true;
    try {
      await save(Object.fromEntries(new FormData(form)));
      dialog.close();
    } catch (e) {
      $("#error").textContent = e.message;
    } finally {
      $("#submit").disabled = false;
    }
  };
  dialog.showModal();
  $("#fields input")?.focus();
}
function field(name, label, value = "", max = 80) {
  const wrapper = document.createElement("label");
  wrapper.textContent = label;
  const input = document.createElement(name === "status" ? "select" : "input");
  if (name === "status") options(input);
  else {
    input.maxLength = max;
    if (name === "password") input.type = "password";
  }
  input.name = name;
  input.required = true;
  input.value = value;
  wrapper.append(input);
  $("#fields").append(wrapper);
}
function edit(item) {
  modal(
    item ? "Edit equipment" : "Add equipment",
    item ? "Save changes" : "Add equipment",
    async (data) => {
      await api(
        item ? "items/" + item.id : "items",
        item ? "PUT" : "POST",
        data,
      );
      refresh();
    },
    () => {
      field("name", "Name", item?.name);
      field("type", "Type", item?.type, 40);
      field("status", "Status", item?.status || states[0]);
    },
  );
}
function login(register) {
  const label = register ? "Create account" : "Sign in";
  modal(
    label,
    label,
    async (credentials) => {
      await api("login", "POST", { ...credentials, register });
      refresh();
    },
    () => {
      field("username", "Username", "", 24);
      field(
        "password",
        register ? "Password (8+ characters)" : "Password",
        "",
        128,
      );
    },
  );
}
$("#close").onclick = () => dialog.close();
$("#account").onclick = () => login(false);
$("#signup").onclick = () => login(true);
$("#action").onclick = async () => {
  try {
    await api("login", "POST", { username: "demo" });
    refresh();
  } catch (e) {
    notice(e.message);
  }
};
refresh();
