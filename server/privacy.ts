import { Problem } from './actions.ts'
import type { Policy } from './security.ts'

// Supplemental detector. Text can still contain unrecognized identifying information.
const identifiers = [
  /\b(?:mrn|medical record(?: number)?|patient (?:id|number)|ssn|dob)\s*[:#=-]?\s*[a-z0-9./-]{3,}/gi,
  /\b(?:patient(?: name)?|name)\s*[:=]\s*[^\n,;]{1,90}/gi,
  /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi,
  /\b\d{3}[- ]?\d{2}[- ]?\d{4}\b/g,
  /(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g,
  /\b(?:19|20)\d\d[-/]\d\d?[-/]\d\d?\b|\b\d\d?[-/]\d\d?[-/]\d{2,4}\b/g,
]
export function protect(text: string, mode: Policy['privacy']) {
  if (mode === 'off') return text
  const masked = identifiers.reduce((s, re) => s.replace(re, '[REDACTED]'), text)
  if (text !== masked && mode === 'block')
    throw new Problem('A possible identifier was detected. Remove it or use local analysis.', 422)
  return masked
}
