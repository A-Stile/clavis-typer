import { ApiError, configureStorage, handleApi } from "../../server.js";
import { createBlobStorage } from "../../server/blob-storage.js";

configureStorage(createBlobStorage());

function requestIp(headers) {
  const forwarded = String(headers["x-forwarded-for"] || "");
  return (
    String(headers["x-nf-client-connection-ip"] || "").trim() ||
    forwarded.split(",")[0].trim() ||
    "unknown"
  );
}

export default async function handler(request) {
  const url = new URL(request.url);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  const headers = Object.fromEntries(request.headers.entries());
  const secure =
    String(headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https" ||
    url.protocol === "https:";
  const body =
    request.method === "GET" || request.method === "HEAD" ? "" : await request.text();

  try {
    const result = await handleApi({
      method: request.method,
      pathname: url.pathname,
      searchParams: url.searchParams,
      headers,
      body,
      ip: requestIp(headers),
      secure,
      sameSite: "Lax",
    });

    const responseHeaders = new Headers(result.headers || {});
    if (result.status === 204) {
      return new Response(null, { status: 204, headers: responseHeaders });
    }
    if (!responseHeaders.has("Content-Type")) {
      responseHeaders.set("Content-Type", "application/json; charset=utf-8");
    }
    return new Response(JSON.stringify(result.body ?? null), {
      status: result.status,
      headers: responseHeaders,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error("clavis api error", error);
    return Response.json({ error: "server error" }, { status: 500 });
  }
}

export const config = {
  path: "/api/*",
};
