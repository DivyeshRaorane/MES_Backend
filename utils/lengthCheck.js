// Length-mismatch check for Dispatch Scan.
// Mirrors the active checkLengthWindow in services/qc_entry/qc_grade.service.js
// (optical_length vs PT fiber_length, both from bobbin_entries, in km).
//
//   diffM = round((optical_length - fiber_length) * 1000)   // km -> metres
//   diffM <  -50   -> optical too SHORT   -> mismatch
//   diffM >= 400   -> optical too LONG    -> mismatch
//   either length missing / non-numeric   -> mismatch (cannot verify)
//   otherwise                             -> null (OK)

export const LENGTH_LOWER_LIMIT_M = -50;   // optical may be up to 50 m shorter
export const LENGTH_UPPER_LIMIT_M = 400;   // optical must be < 400 m longer

const isEmpty = (v) => v === null || v === undefined || v === "";

/**
 * @returns null when the lengths are OK, otherwise a mismatch descriptor:
 *   { reason:'short'|'long'|'missing', diff_m, direction, fiber_length,
 *     optical_length, lower_limit_m, upper_limit_m, message }
 */
export function checkLengthMismatch(fiberLengthRaw, opticalLengthRaw) {
  const ptMissing = isEmpty(fiberLengthRaw) || Number.isNaN(parseFloat(fiberLengthRaw));
  const opticalMissing = isEmpty(opticalLengthRaw) || Number.isNaN(parseFloat(opticalLengthRaw));

  // Missing length is treated as a mismatch (cannot verify → block).
  if (ptMissing || opticalMissing) {
    const miss = [];
    if (ptMissing) miss.push("PT length (fiber_length)");
    if (opticalMissing) miss.push("optical length");
    return {
      reason: "missing",
      diff_m: null,
      direction: null,
      fiber_length: ptMissing ? null : parseFloat(fiberLengthRaw),
      optical_length: opticalMissing ? null : parseFloat(opticalLengthRaw),
      lower_limit_m: LENGTH_LOWER_LIMIT_M,
      upper_limit_m: LENGTH_UPPER_LIMIT_M,
      message: `Cannot verify length — ${miss.join(" and ")} is missing. Send to REW or FAIL.`,
    };
  }

  const pt = parseFloat(fiberLengthRaw);
  const optical = parseFloat(opticalLengthRaw);
  const diffM = Math.round((optical - pt) * 1000); // metres, rounded to kill float noise

  const below = diffM < LENGTH_LOWER_LIMIT_M;
  const above = diffM >= LENGTH_UPPER_LIMIT_M;
  if (!below && !above) return null; // OK — within the window

  return {
    reason: below ? "short" : "long",
    diff_m: diffM,
    direction: below ? "short" : "long",
    fiber_length: pt,
    optical_length: optical,
    lower_limit_m: LENGTH_LOWER_LIMIT_M,
    upper_limit_m: LENGTH_UPPER_LIMIT_M,
    message: below
      ? `Optical length ${optical} km is ${Math.abs(diffM)} m shorter than PT length ${pt} km (limit ${LENGTH_LOWER_LIMIT_M} m). Send to REW or FAIL.`
      : `Optical length ${optical} km is ${diffM} m longer than PT length ${pt} km (limit ${LENGTH_UPPER_LIMIT_M} m). Send to REW or FAIL.`,
  };
}
