// Why the server refused a password, in words (see passwordPolicyViolations
// in apps/api/src/auth.ts for the codes).
import type { TFunction } from 'i18next';

const RULES = [
  'too_short',
  'missing_letter',
  'missing_digit',
  'same_as_username',
  'same_as_current',
] as const;

/** The broken rules as text; empty when the answer is not about the password rules. */
export function passwordRuleTexts(body: unknown, t: TFunction): string[] {
  const { error, details } = (body ?? {}) as { error?: unknown; details?: unknown };
  if (error !== 'password_policy' || !Array.isArray(details)) return [];
  return RULES.filter((r) => details.includes(r)).map((r) => t(`auth.passwordRule.${r}`));
}
