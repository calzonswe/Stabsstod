// Label for a payload field key in the conflict/history views (M18).
//
// `fieldLabels` holds i18n'd labels from the page. Nested keys use dots
// (`fis.fakta`); when only the top-level key has a label it is used as a
// prefix. Unknown fields fall back to the raw key so nothing is hidden.

export function fieldLabel(field: string, labels: Record<string, string>): string {
  if (labels[field]) return labels[field];
  const dot = field.indexOf('.');
  if (dot > 0) {
    const top = labels[field.slice(0, dot)];
    if (top) return `${top} › ${field.slice(dot + 1)}`;
  }
  return field;
}

// ISO UTC timestamps (as stored in payloads) are shown in the display zone,
// 24-hour clock, like every other time in the app.
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function fieldValueText(value: string, format: (iso: string) => string): string {
  if (ISO_UTC.test(value)) {
    const shown = format(value);
    if (shown) return shown;
  }
  return value;
}
