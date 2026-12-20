import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { AuthProvider, MoodleSessionCredentials } from "./auth/auth-provider.js";
import { validateCredentials } from "./auth/credentials.js";
import { MoodleAuthError, MoodleError, MoodleNetworkError, MoodleSessionKeyError } from "./errors.js";
import { decodeMoodleResponses } from "./response.js";

export interface MoodleClientOptions {
  baseUrl: string;
  authProvider: AuthProvider;
  timeoutMs?: number;
}

export interface MoodleCall<TArgs = unknown> { method: string; args: TArgs; }

export const ANNOUNCEMENTS_PAGE_SIZE = 10;

export type MaterialType = "resource" | "folder" | "page" | "url";

export function isMaterialType(type: string): type is MaterialType {
  return type === "resource" || type === "folder" || type === "page" || type === "url";
}

const responseError = () => new MoodleError("Moodle returned an invalid or oversized response", "MOODLE_RESPONSE_ERROR");
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;
const attachmentSizeError = () => new MoodleError("Announcement attachments are limited to 100 MiB", "ATTACHMENT_TOO_LARGE");

export class MoodleClient {
  readonly baseUrl: string;
  private readonly authProvider: AuthProvider;
  private readonly timeoutMs: number;

  constructor(options: MoodleClientOptions) {
    let base: URL;
    try { base = new URL(options.baseUrl); } catch {
      throw new MoodleError("Invalid Moodle base URL", "INVALID_CONFIG");
    }
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
      throw new MoodleError("Invalid Moodle base URL", "INVALID_CONFIG");
    }
    this.baseUrl = base.toString().replace(/\/$/, "");
    this.authProvider = options.authProvider;
    this.timeoutMs = options.timeoutMs ?? 5000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > 2147483647) {
      throw new MoodleError("Invalid Moodle request timeout", "INVALID_CONFIG");
    }
  }

  async call<TArgs, TResult>(method: string, args: TArgs): Promise<TResult> {
    return (await this.callBatch<TArgs, TResult>([{ method, args }]))[0];
  }

  /** Results follow request order. The first per-call error rejects the whole batch. */
  async callBatch<TArgs = unknown, TResult = unknown>(requests: MoodleCall<TArgs>[]): Promise<TResult[]> {
    if (!requests.length) return [];
    if (requests.length > 50 || requests.some(request => !/^[a-z][a-z0-9_]{0,127}$/.test(request.method))) {
      throw new MoodleError("A Moodle batch must contain at most 50 valid method names", "INVALID_REQUEST");
    }
    return this.withAuthRetry(async (credentials) => {
      const { response, body } = await this.send(`/lib/ajax/service.php?sesskey=${encodeURIComponent(credentials.sesskey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(requests.map((request, index) => ({ index, methodname: request.method, args: request.args }))),
      }, credentials);
      let parsed: unknown;
      try { parsed = JSON.parse(body); } catch {
        if (!response.ok) throw this.httpError(response.status);
        if (/id=["']page-login-index["']/.test(body)) throw this.loginError();
        throw responseError();
      }
      // Moodle can return meaningful JSON errors even with a non-2xx HTTP status.
      const data = decodeMoodleResponses(parsed, requests.length, credentials);
      if (!response.ok) throw this.httpError(response.status);
      return data as TResult[];
    });
  }

  getAssignmentIndex(courseId: number): Promise<string> {
    return this.getPage("/mod/assign/index.php", courseId, "course ID");
  }

  getCoursePage(courseId: number): Promise<string> {
    return this.getPage("/course/view.php", courseId, "course ID");
  }

  getAssignmentPage(courseModuleId: number): Promise<string> {
    return this.getPage("/mod/assign/view.php", courseModuleId, "course module ID");
  }

  getForumPage(courseModuleId: number, page: number): Promise<string> {
    if (!Number.isSafeInteger(page) || page < 0) throw new MoodleError("Invalid forum page", "INVALID_REQUEST");
    return this.getPage("/mod/forum/view.php", courseModuleId, "course module ID", { page: String(page), s: String(ANNOUNCEMENTS_PAGE_SIZE) });
  }

  getMaterialPage(type: MaterialType, courseModuleId: number): Promise<string> {
    if (!isMaterialType(type)) throw new MoodleError("Unsupported Moodle material type", "INVALID_REQUEST");
    const options = type === "resource" || type === "url" ? { forceview: "1" } : undefined;
    return this.getPage(`/mod/${type}/view.php`, courseModuleId, "course module ID", options);
  }

  async downloadAttachment(fileUrl: string, destination: string): Promise<number> {
    const endpoint = new URL(`${this.baseUrl}/pluginfile.php`);
    const url = new URL(fileUrl);
    if (url.origin !== endpoint.origin || url.username || url.password ||
      (url.pathname !== endpoint.pathname && !url.pathname.startsWith(`${endpoint.pathname}/`))) {
      throw new MoodleError("Invalid Moodle attachment URL", "INVALID_REQUEST");
    }
    url.searchParams.set("forcedownload", "1");

    return this.withAuthRetry(credentials => this.withRequestTimeout(async signal => {
      const response = await this.request(url, {}, credentials, signal);
      if (!response.ok) throw this.httpError(response.status);
      if (response.status !== 200 || !response.body ||
        !/^attachment(?:;|$)/i.test(response.headers.get("content-disposition") ?? "")) {
        throw responseError();
      }
      if (Number(response.headers.get("content-length")) > MAX_ATTACHMENT_BYTES) throw attachmentSizeError();
      let size = 0;
      await pipeline(
        response.body,
        async function* (chunks: AsyncIterable<Uint8Array>) {
          for await (const chunk of chunks) {
            size += chunk.byteLength;
            if (size > MAX_ATTACHMENT_BYTES) throw attachmentSizeError();
            yield chunk;
          }
        },
        createWriteStream(destination, { flags: "wx", mode: 0o600 }),
        { signal },
      );
      return size;
    }));
  }

  private async getPage(path: string, id: number, label = "course ID", options?: Record<string, string>): Promise<string> {
    if (!Number.isSafeInteger(id) || id <= 0) throw new MoodleError(`Invalid ${label}`, "INVALID_REQUEST");
    return this.withAuthRetry(async (credentials) => {
      const query = new URLSearchParams({ id: String(id), ...options });
      const { response, body } = await this.send(`${path}?${query}`, { headers: { Accept: "text/html" } }, credentials, true);
      if (!response.ok) throw this.httpError(response.status);
      if (/id=["']page-login-index["']/.test(body)) throw this.loginError();
      return body;
    });
  }

  private async withAuthRetry<T>(fn: (credentials: MoodleSessionCredentials) => Promise<T>): Promise<T> {
    const credentials = await this.credentials();
    try {
      return await fn(credentials);
    } catch (error) {
      if (
        (error instanceof MoodleAuthError || error instanceof MoodleSessionKeyError) &&
        typeof this.authProvider.invalidate === "function"
      ) {
        this.authProvider.invalidate(credentials);
        const fresh = await this.credentials();
        if (fresh.session !== credentials.session || fresh.sesskey !== credentials.sesskey) {
          return await fn(fresh);
        }
      }
      throw error;
    }
  }

  private async credentials(): Promise<MoodleSessionCredentials> {
    const credentials = await this.authProvider.getCredentials();
    validateCredentials(credentials);
    return credentials;
  }

  private loginError(): MoodleAuthError {
    return new MoodleAuthError("Sign in to the LMS, refresh LMS_MOODLE_SESSION and LMS_MOODLE_SESSKEY together, then restart the MCP server");
  }

  private httpError(status: number): MoodleError {
    return new MoodleError(`Moodle HTTP request failed (${status})`, "MOODLE_HTTP_ERROR");
  }

  private async request(url: string | URL, init: RequestInit, credentials: MoodleSessionCredentials, signal: AbortSignal): Promise<Response> {
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Cookie: `MoodleSession=${credentials.session}` },
      redirect: "manual", signal,
    });
    if ([301, 302, 303, 307, 308, 401].includes(response.status)) throw this.loginError();
    return response;
  }

  private send(path: string, init: RequestInit, credentials: MoodleSessionCredentials, expectedHtml = false): Promise<{ response: Response; body: string }> {
    return this.withRequestTimeout(async signal => {
      const response = await this.request(`${this.baseUrl}${path}`, init, credentials, signal);
      if (expectedHtml && response.ok && (!response.headers.get("content-type")?.toLowerCase().includes("text/html") ||
        /^attachment\b/i.test(response.headers.get("content-disposition") ?? ""))) {
        throw responseError();
      }
      if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) throw responseError();
      const reader = response.body?.getReader();
      if (!reader) return { response, body: "" };
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_RESPONSE_BYTES) throw responseError();
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      return { response, body: Buffer.concat(chunks).toString("utf8") };
    });
  }

  private async withRequestTimeout<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await read(controller.signal);
    } catch (error: unknown) {
      if (error instanceof MoodleError) throw error;
      if (controller.signal.aborted) throw new MoodleNetworkError("Moodle request timed out", "NETWORK_TIMEOUT");
      throw new MoodleNetworkError("Network error communicating with Moodle", "NETWORK_ERROR");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}
