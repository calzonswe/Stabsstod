// Remembers why the service worker could not be registered, so the Account
// page can show it (see OfflineDiagnostic). Listeners are told when the error
// arrives after the page has already looked.
let registrationError: string | null = null;
const listeners = new Set<(message: string | null) => void>();

export function setSwRegistrationError(message: string | null): void {
  registrationError = message;
  listeners.forEach((fn) => fn(message));
}

export function getSwRegistrationError(): string | null {
  return registrationError;
}

export function subscribeSwRegistrationError(fn: (message: string | null) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
