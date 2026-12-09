/**
 * Mandatory parameters helper (grade_mandatory.mandatory_params)
 *
 * Storage format (comma separated text):
 *   New (priority) format : "avg_lsa_atn_1310:1,mfd_1310_top:2,cut_off_top:3"
 *   Legacy format         : "avg_lsa_atn_1310,mfd_1310_top,cut_off_top"
 *
 * Priority is a positive integer. A lower number is checked first.
 * Both formats are supported so existing rows keep working:
 *   - If at least one token carries a ":<priority>", the list is sorted by priority.
 *   - If no token carries a priority, the original left-to-right order is kept
 *     (this is exactly the old behaviour).
 */

const PRIORITY_SEPARATOR = ':';

/**
 * Split one stored token into { name, priority, hasPriority }.
 * "cut_off_top:3" -> { name: 'cut_off_top', priority: 3, hasPriority: true }
 * "cut_off_top"   -> { name: 'cut_off_top', priority: null, hasPriority: false }
 */
function parseToken(rawToken) {
  const token = (rawToken || '').trim();
  if (!token) return null;

  const sepIndex = token.indexOf(PRIORITY_SEPARATOR);
  if (sepIndex === -1) {
    return { name: token, priority: null, hasPriority: false };
  }

  const name = token.slice(0, sepIndex).trim();
  const priorityPart = token.slice(sepIndex + 1).trim();

  // Only treat it as a priority if the part after ":" is a clean positive integer.
  if (/^\d+$/.test(priorityPart)) {
    return { name, priority: parseInt(priorityPart, 10), hasPriority: true };
  }

  // Malformed (e.g. "name:" or "name:abc") -> keep the whole thing as a name,
  // validation (below) is responsible for rejecting it at save time.
  return { name, priority: null, hasPriority: false };
}

/**
 * Parse the stored mandatory_params text into tokens, preserving original index.
 * @returns {{name:string, priority:number|null, hasPriority:boolean, index:number}[]}
 */
export function parseMandatoryTokens(rawText) {
  return (rawText || '')
    .split(',')
    .map(parseToken)
    .filter(Boolean)
    .map((tok, index) => ({ ...tok, index }));
}

/**
 * Return the ordered list of parameter NAMES to check, sorted by priority when
 * priorities are present, otherwise in original order. This is what the grading
 * engine consumes; it never sees the priority numbers.
 *
 * @param {string} rawText
 * @returns {string[]}
 */
export function getOrderedMandatoryParams(rawText) {
  const tokens = parseMandatoryTokens(rawText);
  const anyPriority = tokens.some(t => t.hasPriority);

  if (!anyPriority) {
    // Legacy rows: keep insertion order exactly as before.
    return tokens.map(t => t.name).filter(Boolean);
  }

  // Priority rows: sort by priority (tokens missing a priority go last),
  // using original index as a stable tie-breaker.
  const sorted = [...tokens].sort((a, b) => {
    const pa = a.hasPriority ? a.priority : Number.POSITIVE_INFINITY;
    const pb = b.hasPriority ? b.priority : Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    return a.index - b.index;
  });

  return sorted.map(t => t.name).filter(Boolean);
}

/**
 * Validate the mandatory_params text before saving.
 *
 * Rules:
 *   - Each parameter must have a name.
 *   - When priorities are used they must be positive integers, and
 *     NO TWO PARAMETERS MAY SHARE THE SAME PRIORITY NUMBER.
 *   - Priorities are optional and may be mixed: parameters with a priority are
 *     checked first (in number order), parameters without one are checked
 *     afterwards (in stored order).
 *   - The same parameter name must not appear twice.
 *   - An empty list is allowed (clears the mandatory params).
 *   - A legacy list (no priorities at all) is allowed for backward compatibility.
 *
 * @param {string} rawText
 * @returns {{ valid: boolean, error: string|null, params: {name:string, priority:number|null}[] }}
 */
export function validateMandatoryParams(rawText) {
  const text = (rawText || '').trim();

  if (text === '') {
    return { valid: true, error: null, params: [] };
  }

  const rawSegments = text.split(',').map(s => s.trim()).filter(s => s !== '');
  const tokens = rawSegments.map(parseToken);

  // Reject a malformed priority such as "name:" or "name:abc".
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    if (seg.includes(PRIORITY_SEPARATOR) && !tokens[i].hasPriority) {
      return {
        valid: false,
        error: `Invalid priority for "${seg}". Use the form "parameter:number" with a positive whole number.`,
        params: []
      };
    }
    if (!tokens[i].name) {
      return { valid: false, error: `A parameter name is missing in "${seg}".`, params: [] };
    }
  }

  // Duplicate parameter names.
  const names = tokens.map(t => t.name);
  const dupName = names.find((n, i) => names.indexOf(n) !== i);
  if (dupName) {
    return { valid: false, error: `Parameter "${dupName}" is listed more than once.`, params: [] };
  }

  const withPriority = tokens.filter(t => t.hasPriority);

  // No priorities at all is allowed. Parameters are then checked in stored order.
  if (withPriority.length === 0) {
    return { valid: true, error: null, params: tokens.map(t => ({ name: t.name, priority: null })) };
  }

  // Mixing is allowed: parameters that have a priority are checked first in number
  // order, parameters without a priority are checked afterwards in stored order.

  // Priorities (only those given) must be >= 1.
  const badPriority = withPriority.find(t => t.priority < 1);
  if (badPriority) {
    return {
      valid: false,
      error: `Priority for "${badPriority.name}" must be 1 or greater.`,
      params: []
    };
  }

  // No duplicate priority numbers — one number cannot belong to two parameters.
  const priorities = withPriority.map(t => t.priority);
  const dupPriority = priorities.find((p, i) => priorities.indexOf(p) !== i);
  if (dupPriority !== undefined) {
    const sharing = withPriority.filter(t => t.priority === dupPriority).map(t => t.name);
    return {
      valid: false,
      error: `Priority ${dupPriority} is used by more than one parameter (${sharing.join(', ')}). Each parameter needs a unique priority.`,
      params: []
    };
  }

  return { valid: true, error: null, params: tokens.map(t => ({ name: t.name, priority: t.priority })) };
}
