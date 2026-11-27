/**
 * Hosts that hand the app a cancellation signal per request (ForgeBase functions) register it
 * here under a random id, which the in-process request carries in a private header. The id is
 * unguessable and the header is overwritten on every incoming request, so clients can't spoof it.
 */
export const INVOCATION_HEADER = "x-rawface-invocation";

const signals = new Map<string, AbortSignal>();

export function registerInvocationSignal(id: string, signal: AbortSignal): void {
  signals.set(id, signal);
}

export function releaseInvocationSignal(id: string): void {
  signals.delete(id);
}

export function invocationSignal(headerValue: string | string[] | undefined): AbortSignal | undefined {
  return typeof headerValue === "string" ? signals.get(headerValue) : undefined;
}
