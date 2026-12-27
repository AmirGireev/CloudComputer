// Remembers where the computer behind a fixed link can be reached right now.
import { createHash } from "node:crypto";

const MONTH = 30 * 24 * 60 * 60;
const say = (status, value = {}) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

async function store(...command) {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL, token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("The storage is not connected.");
  const answer = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(command) });
  if (!answer.ok) throw new Error(`The storage answered with ${answer.status}.`);
  return (await answer.json()).result;
}

export async function GET(request) {
  const id = new URL(request.url, "http://site").searchParams.get("id") ?? "";
  if (!/^[\w-]{16}$/.test(id)) return say(400);
  try {
    return say(200, { address: (await store("GET", `at:${id}`)) ?? "" });
  } catch (problem) {
    console.error(problem.message);
    return say(503);
  }
}

// The name of a link comes from its key, so nobody else can send its visitors somewhere else.
export async function PUT(request) {
  const text = await request.text();
  let body = null;
  try {
    if (text.length < 500) body = JSON.parse(text);
  } catch {}
  const { key, address } = body ?? {};
  if (typeof key !== "string" || !/^[\w-]{32,64}$/.test(key) || typeof address !== "string" || !/^https:\/\/[a-z0-9-]{1,80}\.trycloudflare\.com$/.test(address)) return say(400);
  try {
    await store("SET", `at:${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`, address, "EX", MONTH);
    return say(200);
  } catch (problem) {
    console.error(problem.message);
    return say(503);
  }
}
