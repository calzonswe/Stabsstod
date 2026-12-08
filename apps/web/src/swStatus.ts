// Remembers why the service worker could not be registered, so the Account
// page can show it (see OfflineDiagnostic).
let registrationError: string | null = null;

export function setSwRegistrationError(message: string | null): void {
  registrationError = message;
}

export function getSwRegistrationError(): string | null {
  return registrationError;
}
