/**
 * Errors that map directly to an HTTP response. `code` is a stable machine-readable
 * identifier the iOS app switches on; `message` is safe to show to the user.
 */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (code: string, message: string, details?: Record<string, unknown>) =>
  new HttpError(400, code, message, details);
export const unauthorized = (message = "Please sign in again.") => new HttpError(401, "unauthorized", message);
export const forbidden = (code: string, message: string) => new HttpError(403, code, message);
export const notFound = (message = "Not found.") => new HttpError(404, "not_found", message);
