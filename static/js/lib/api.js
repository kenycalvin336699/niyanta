/*
  Talking to the server.

  Every change carries the security token (X-CSRF-Token). If the token is
  stale, for example after the server restarted, we fetch a new one and
  quietly try once more.
*/

let token = "";

// The app fills these in so this file does not need to know about screens.
export const hooks = {
  session: async () => {},
  signedOut: () => {},
  passwordChange: () => {},
};

export class ApiError extends Error {
  constructor(status, data) {
    super((data && data.error) || "Something went wrong. Please try again.");
    this.status = status;
    this.code = (data && data.code) || "";
    this.data = data || {};
  }
}

export function setToken(value) {
  token = value || "";
}

export async function api(method, path, body, options = {}) {
  const headers = { Accept: "application/json" };
  let payload;
  if (options.raw !== undefined) {
    payload = options.raw;
    headers["Content-Type"] = options.contentType || "application/octet-stream";
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  if (method !== "GET") headers["X-CSRF-Token"] = token;

  let response;
  try {
    response = await fetch(path, { method, headers, body: payload, credentials: "same-origin" });
  } catch (problem) {
    throw new ApiError(0, { error: "Could not reach the server. Check your connection and try again.", code: "offline" });
  }

  let data = {};
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (problem) {
      data = {};
    }
  }
  if (response.ok) return data;

  if (data.code === "csrf" && !options.retried) {
    await hooks.session();
    return api(method, path, body, Object.assign({}, options, { retried: true }));
  }
  if (response.status === 401 && data.code === "login_required") hooks.signedOut();
  if (response.status === 403 && data.code === "password_change_required") hooks.passwordChange();
  throw new ApiError(response.status, data);
}

export const get = (path) => api("GET", path);
export const post = (path, body) => api("POST", path, body === undefined ? {} : body);
export const put = (path, body) => api("PUT", path, body === undefined ? {} : body);
export const patch = (path, body) => api("PATCH", path, body === undefined ? {} : body);
export const del = (path) => api("DELETE", path, {});

export function query(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, value);
  }
  const text = search.toString();
  return text ? "?" + text : "";
}
