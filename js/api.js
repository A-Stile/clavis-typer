import { API_BASE } from "./config.js";

async function request(pathname, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${pathname}`, {
      method,
      credentials: "include",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new Error("Leaderboard service is unreachable.");
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(
      "Leaderboard needs the Node server. Start it with `npm start` or set the API URL in js/config.js.",
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Leaderboard returned an unreadable response.");
  }
  if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status}).`);
  return payload;
}

export const api = {
  get: (pathname) => request(pathname),
  post: (pathname, body) => request(pathname, { method: "POST", body }),
};
