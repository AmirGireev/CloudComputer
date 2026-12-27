// Finds the computer behind a fixed link, says who is coming and opens it.
const [id, token] = location.hash.slice(1).split(".");
const title = document.querySelector("h1"), text = document.querySelector("p"), form = document.querySelector("form");
const place = `pass.${id}`;
let pass = read() ?? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replaceAll("+", "-").replaceAll("/", "_");
let address = "";

function read() {
  try {
    return localStorage.getItem(place);
  } catch {
    return null;
  }
}

function show(heading, more = "", asking = false) {
  title.textContent = heading;
  text.textContent = more;
  text.hidden = !more;
  if (asking && form.hidden) setTimeout(() => form.elements.name.focus());
  form.hidden = !asking;
}

function enter() {
  try {
    localStorage.setItem(place, pass);
  } catch {}
  const door = Object.assign(document.createElement("form"), { method: "post", action: `${address}/welcome/in`, hidden: true });
  for (const [name, value] of Object.entries({ token, pass })) door.append(Object.assign(document.createElement("input"), { name, value }));
  document.body.append(door);
  door.submit();
}

async function knock(name) {
  const known = await fetch(`/api/at?id=${id}`).then((answer) => answer.json(), () => ({}));
  address = known.address ?? "";
  const answer = address && await fetch(`${address}/welcome`, { method: "POST", body: JSON.stringify({ token, pass, name }) }).catch(() => null);
  if (!answer) return false;
  const { name: pc, known: friend, error } = await answer.json();
  if (!answer.ok) show(answer.status === 403 ? "Not right now" : "Link not valid", error);
  else if (friend) enter();
  else show(`Join ${pc}`, "Nothing is installed on your device.", true);
  return true;
}

async function wait() {
  while (!await knock()) {
    show("Offline right now", "This page opens the PC as soon as it is back.");
    do await new Promise((done) => {
      setTimeout(done, 15_000);
      document.addEventListener("visibilitychange", done, { once: true });
    });
    while (document.hidden);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  if (!await knock(form.elements.name.value)) void wait();
  button.disabled = false;
});
addEventListener("hashchange", () => location.reload());
addEventListener("pageshow", (event) => event.persisted && location.reload());

if (/^[\w-]{16}$/.test(id) && /^[\w-]{20,60}$/.test(token ?? "")) void wait();
else show("Link not valid", "Ask for the link again. It may have been cut off.");
