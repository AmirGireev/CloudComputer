// Sends requests to the host and turns its errors into readable messages.
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined || raw ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error("The host computer cannot be reached. Check that Cloud-PC is still running there.");
  }
  const value = await response.json().catch(() => null);
  if (!response.ok || value?.error) throw Object.assign(new Error(value?.error ?? "Something went wrong."), { status: response.status, stale: value?.stale === true });
  return value as T;
}

export const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : String(problem));
