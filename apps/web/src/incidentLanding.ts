// Where an incident opens for a role: the staff leadership and the decision
// maker get the overview, everyone else their function's own page.
const OVERVIEW_ROLES = new Set(['chief_of_staff', 'deputy_chief', 'decision_maker']);

export function opensOverview(role: string): boolean {
  return OVERVIEW_ROLES.has(role);
}

export function incidentLanding(incidentId: string, role: string): string {
  return `/incidents/${incidentId}/${opensOverview(role) ? 'dashboard' : 'home'}`;
}
