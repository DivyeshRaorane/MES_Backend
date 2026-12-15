import pool from "../../db/postgres.js";
import { getOrderedMandatoryParams } from "../../utils/mandatoryParams.js";



// for D to A1 conversion
function validateTopBottom(topValue, bottomValue, validator) {

  const hasTop = topValue !== null && topValue !== undefined && topValue !== '';
  const hasBottom = bottomValue !== null && bottomValue !== undefined && bottomValue !== '';

  if (!hasTop && !hasBottom) {
    return false;
  }

  if (hasTop && !validator(parseFloat(topValue))) {
    return false;
  }

  if (hasBottom && !validator(parseFloat(bottomValue))) {
    return false;
  }

  return true;
}

// for D to A1 conversion
function qualifiesForSecondaryProduct(measurement) {

  if (measurement.product_type !== 'G652D250') return false;

  const mac = parseFloat(measurement.mac_value);

  if (isNaN(mac) || mac >= 7.05) return false;

  return (
    validateTopBottom(
      measurement.cut_off_top,
      measurement.cut_off_bottom,
      value => value >= 1270 && value <= 1330
    ) &&

    validateTopBottom(
      measurement.mfd_1310_top,
      measurement.mfd_1310_bottom,
      value => value >= 8.80 && value <= 9.15
    ) &&

    validateTopBottom(
      measurement.secondary_coating_dia_top,
      measurement.secondary_coating_dia_bottom,
      value => value >= 237 && value <= 247
    ) &&

    validateTopBottom(
      measurement.fiber_curl_top,
      measurement.fiber_curl_bottom,
      value => value > 5
    ) &&

    validateTopBottom(
      measurement.clad_ovality_top,
      measurement.clad_ovality_bottom,
      value => value < 0.7
    )
  );

}

// for D to A1 conversion: MBend parameters (add all MBend parameters here)
const MBEND_FIELDS = [
  'm_1t_20mm_1550',
  'm_1t_20mm_1625',
  'm_10t_30mm_1625',
  'm_1t_32mm_1550'
];

// for D to A1 conversion
function hasMbendValues(measurement) {
  return MBEND_FIELDS.every(field => {
    const value = measurement[field];
    return value !== null && value !== undefined && value !== '';
  });
}

//For D to A1 Conversion
function validateMbend(measurement, gradeSpec) {

  for (const field of MBEND_FIELDS) {

    const measured = parseFloat(measurement[field]);

    const min = parseFloat(gradeSpec[`min_${field}`]);
    const max = parseFloat(gradeSpec[`max_${field}`]);

    if (!isNaN(min) && measured < min) {
      return false;
    }

    if (!isNaN(max) && measured > max) {
      return false;
    }
  }

  return true;
}


//For D to A1 Conversion


// Defined Top/Bottom Mapping Pairs for processing rules
const topBottomPairs = [
  { top: 'mfd_1310_top', bottom: 'mfd_1310_bottom' },
  { top: 'mfd_1550_top', bottom: 'mfd_1550_bottom' },
  { top: 'cut_off_top', bottom: 'cut_off_bottom' },
  { top: 'clad_dia_top', bottom: 'clad_dia_bottom' },
  { top: 'core_clad_concentricity_top', bottom: 'core_clad_concentricity_bottom' },
  { top: 'clad_ovality_top', bottom: 'clad_ovality_bottom' },
  { top: 'core_dia_top', bottom: 'core_dia_bottom' },
  { top: 'core_ovality_top', bottom: 'core_ovality_bottom' },
  { top: 'primary_coating_dia_top', bottom: 'primary_coating_dia_bottom' },
  { top: 'secondary_coating_dia_top', bottom: 'secondary_coating_dia_bottom' },
  { top: 'primary_coating_concentricity_top', bottom: 'primary_coating_concentricity_bottom' },
  { top: 'secondary_coating_concentricity_top', bottom: 'secondary_coating_concentricity_bottom' },
  { top: 'coating_ovality_top', bottom: 'coating_ovality_bottom' },
  { top: 'fiber_curl_top', bottom: 'fiber_curl_bottom' },
  { top: 'curl_defection_top', bottom: 'curl_defection_bottom' }
];

// MECH grades: grade name ends with MECH / mech / Mech (e.g. A2MECH, DMECH)
function isMechGrade(grade) {
  return (grade || '').toString().trim().slice(-4).toUpperCase() === 'MECH';
}

const isEmpty = (v) => (v === null || v === undefined || v === '');

// Base parameter name of a pair, e.g. clad_dia_top -> clad_dia
const pairBaseName = (pair) => pair.top.replace(/_top$/, '');

// Top/bottom rules apply ONLY to pairs where BOTH sides are mandatory for the grade.
// If only one side is mandatory, that side is a normal single parameter (no copy, no popup, no REW).
function getBothMandatoryPairs(mandatoryParams) {
  const set = new Set(mandatoryParams);
  return topBottomPairs.filter(pair => set.has(pair.top) && set.has(pair.bottom));
}

// Build the values to grade one tier with: the raw values, plus top<->bottom copy for
// BOTH-mandatory pairs where only one side was tested (when copying is allowed).
function buildTierSource(rawMeasurement, bothPairs, allowCopy) {
  const source = { ...rawMeasurement };
  const borrowed = new Map(); // field -> copied value

  if (allowCopy) {
    for (const pair of bothPairs) {
      const topVal = rawMeasurement[pair.top];
      const bottomVal = rawMeasurement[pair.bottom];

      if (isEmpty(bottomVal) && !isEmpty(topVal)) {
        source[pair.bottom] = topVal;
        borrowed.set(pair.bottom, topVal);
      } else if (isEmpty(topVal) && !isEmpty(bottomVal)) {
        source[pair.top] = bottomVal;
        borrowed.set(pair.top, bottomVal);
      }
    }
  }

  return { source, borrowed };
}

// Check one value against a tier's min/max for that field
function checkRange(value, tier, field) {
  const measured = parseFloat(value);
  const min = parseFloat(tier[`min_${field}`]);
  const max = parseFloat(tier[`max_${field}`]);
  const pass = (isNaN(min) || measured >= min) && (isNaN(max) || measured <= max);
  return {
    pass,
    measured,
    allowed_range: `[${isNaN(min) ? '-∞' : min} to ${isNaN(max) ? '+∞' : max}]`
  };
}

// Gate run before MECH grades (when no normal grade passed).
// Checks the REAL (not copied) top/bottom values of every BOTH-mandatory pair against
// the reference (loosest normal) grade:
//   - one side tested and it fails          -> TEST_OTHER_SIDE
//   - both tested, one passes, one fails    -> REW
//   - both tested and both fail             -> no stop, go to MECH
// If any other (non-pair) mandatory parameter fails the reference grade, testing the
// other side cannot rescue a normal grade, so the gate is skipped and MECH is checked.
function runTopBottomGate(rawMeasurement, refTier, mandatoryParams, previousTierFailures, totalChecksPerformed) {
  const bothPairs = getBothMandatoryPairs(mandatoryParams);
  if (bothPairs.length === 0) return null;

  const pairFields = new Set(bothPairs.flatMap(p => [p.top, p.bottom]));

  for (const param of mandatoryParams) {
    if (pairFields.has(param)) continue;
    if (!checkRange(rawMeasurement[param], refTier, param).pass) return null;
  }

  const testOtherSide = [];
  const rew = [];

  for (const pair of bothPairs) {
    const sides = ['top', 'bottom'].map(side => {
      const field = pair[side];
      const tested = !isEmpty(rawMeasurement[field]);
      const result = tested ? checkRange(rawMeasurement[field], refTier, field) : null;
      return { side, field, tested, value: tested ? result.measured : null, pass: tested && result.pass, allowed_range: checkRange(null, refTier, field).allowed_range };
    });
    const [top, bottom] = sides;

    if (top.tested !== bottom.tested) {
      const tested = top.tested ? top : bottom;
      const other = top.tested ? bottom : top;
      if (!tested.pass) {
        testOtherSide.push({
          parameter: pairBaseName(pair),
          tested_side: tested.side,
          tested_field: tested.field,
          tested_value: tested.value,
          allowed_range: tested.allowed_range,
          test_side: other.side,
          test_field: other.field
        });
      }
    } else if (top.tested && bottom.tested && top.pass !== bottom.pass) {
      rew.push({
        parameter: pairBaseName(pair),
        failed_side: top.pass ? 'bottom' : 'top',
        top: { field: top.field, value: top.value, result: top.pass ? 'PASS' : 'FAIL', allowed_range: top.allowed_range },
        bottom: { field: bottom.field, value: bottom.value, result: bottom.pass ? 'PASS' : 'FAIL', allowed_range: bottom.allowed_range }
      });
    }
  }

  const base = {
    matched_grade: null,
    matched_priority: null,
    reference_grade: refTier.grade,
    metrics: { total_checks_performed: totalChecksPerformed },
    missing_parameters: [],
    failure_details: null,
    previous_failures: previousTierFailures
  };

  // Ask for the missing side first: the new value may change the result
  if (testOtherSide.length > 0) {
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    return {
      status: 'TEST_OTHER_SIDE',
      ...base,
      message: testOtherSide
        .map(p => `${p.tested_field} value ${p.tested_value} failed ${p.allowed_range}. Please test ${cap(p.test_side)}.`)
        .join(' '),
      pairs: testOtherSide
    };
  }

  if (rew.length > 0) {
    return {
      status: 'REW',
      ...base,
      message: rew
        .map(p => `${p.parameter}: Top ${p.top.result} (${p.top.value}), Bottom ${p.bottom.result} (${p.bottom.value}).`)
        .join(' ') + ' Bobbin to REW.',
      pairs: rew
    };
  }

  return null;
}

// Helper: is qc_entry_temp.status 'RETEST' (OTDR retest pending)? Uses the already-loaded row.
function isRetestRequired(measurementRow) {
  const status = (measurementRow?.status || '').toString().trim().toUpperCase();
  const retest_remark = (measurementRow?.remark || '').toString().trim().toUpperCase();

  return {
    isRetest: status === 'RETEST',
    remark: retest_remark
  };
}

// Length window step (km): fiber_length is rounded down to a multiple of this
const LENGTH_STEP = 2.1;
const round3 = (v) => Math.round(v * 1000) / 1000;

// Checks optical_length against fiber_length (PT length), from bobbin_entries.
//   floor_length = fiber_length rounded DOWN to a multiple of 2.1 (e.g. 50.6 -> 50.4)
//   optical_length <  floor_length         -> LENGTH_REW (no spec is checked)
//   optical_length >= floor_length + 2.1   -> LENGTH_REW (no spec is checked)
//   otherwise                              -> null (continue normal grading)
// Either length missing -> MISSING_DATA.

const LOWER_LIMIT_M = -50;   // pass if diff >= -50
const UPPER_LIMIT_M = 400;   // REW if diff >= 400

function checkLengthWindow(fiberLengthRaw, opticalLengthRaw) {
  // ...same MISSING_DATA validation as before...

  const ptLength = parseFloat(fiberLengthRaw);
  const opticalLength = parseFloat(opticalLengthRaw);

  // difference in metres, rounded to kill floating-point noise
  const diffM = Math.round((opticalLength - ptLength) * 1000);

  const below = diffM < LOWER_LIMIT_M;
  const above = diffM >= UPPER_LIMIT_M;
  if (!below && !above) return null;   // PASS

  return {
    status: 'LENGTH_REW',
    matched_grade: null,
    matched_priority: null,
    metrics: { total_checks_performed: 0 },
    missing_parameters: [],
    failure_details: null,
    message: below
      ? `Optical length ${opticalLength} is ${Math.abs(diffM)} m shorter than PT length ${ptLength} (limit ${LOWER_LIMIT_M} m). Send to REW or FAIL.`
      : `Optical length ${opticalLength} is ${diffM} m longer than PT length ${ptLength} (limit ${UPPER_LIMIT_M} m). Send to REW or FAIL.`,
    length_check: {
      fiber_length: ptLength,
      optical_length: opticalLength,
      difference_m: diffM,
      lower_limit_m: LOWER_LIMIT_M,
      upper_limit_m: UPPER_LIMIT_M,
      result: below ? 'BELOW_LOWER_LIMIT' : 'ABOVE_UPPER_LIMIT'
    }
  };
}

// function checkLengthWindow(fiberLengthRaw, opticalLengthRaw) {
//   const missing = [];
//   if (isEmpty(fiberLengthRaw) || isNaN(parseFloat(fiberLengthRaw))) missing.push('fiber_length');
//   if (isEmpty(opticalLengthRaw) || isNaN(parseFloat(opticalLengthRaw))) missing.push('optical_length');

//   if (missing.length > 0) {
//     return {
//       status: 'MISSING_DATA',
//       matched_grade: null,
//       matched_priority: null,
//       metrics: { total_checks_performed: 0 },
//       missing_parameters: missing,
//       failure_details: null,
//       message: `Length check needs ${missing.join(' and ')} in bobbin_entries.`
//     };
//   }

//   const fiberLength = parseFloat(fiberLengthRaw);
//   const opticalLength = parseFloat(opticalLengthRaw);

//   // Small epsilon so exact multiples (e.g. 50.4 / 2.1 = 23.999999...) are not floored one step down
//   const floorLength = round3(Math.floor(fiberLength / LENGTH_STEP + 1e-9) * LENGTH_STEP);
//   const upperLength = round3(floorLength + LENGTH_STEP);

//   const below = opticalLength < floorLength;
//   const above = opticalLength >= upperLength;
//   if (!below && !above) return null;

//   return {
//     status: 'LENGTH_REW',
//     matched_grade: null,
//     matched_priority: null,
//     metrics: { total_checks_performed: 0 },
//     missing_parameters: [],
//     failure_details: null,
//     message: below
//       ? `Optical length ${opticalLength} is less than floor length ${floorLength} (fiber length ${fiberLength}). Send to REW or FAIL.`
//       : `Optical length ${opticalLength} is greater than or equal to ${upperLength} (floor length ${floorLength} + ${LENGTH_STEP}, fiber length ${fiberLength}). Send to REW or FAIL.`,
//     length_check: {
//       fiber_length: fiberLength,
//       optical_length: opticalLength,
//       floor_length: floorLength,
//       upper_length: upperLength,
//       result: below ? 'BELOW_FLOOR' : 'ABOVE_UPPER'
//     }
//   };
// }

// Find which bobbin MBend must be tested on (same rule as mbend_copy.service.js)
async function findMbendSampleBobbin(client, bobbinNo) {
  const ptRes = await client.query(
    `SELECT spool_id, start_length, is_sample, full_mbend
     FROM pt_entry WHERE bobbin_no = $1 LIMIT 1`,
    [bobbinNo]
  );

  if (ptRes.rows.length === 0) return { sample_bobbin_no: null, sample_fid: null, is_self: false };

  const current = ptRes.rows[0];

  // This bobbin itself must be MBend tested
  if (current.is_sample === true || current.full_mbend === true) {
    return { sample_bobbin_no: bobbinNo, sample_fid: null, is_self: true };
  }

  const sampleRes = await client.query(
    `SELECT bobbin_no, fid FROM pt_entry
     WHERE spool_id = $1 AND is_sample = true AND start_length < $2
     ORDER BY start_length DESC LIMIT 1`,
    [current.spool_id, parseFloat(current.start_length) || 0]
  );

  if (sampleRes.rows.length === 0) return { sample_bobbin_no: null, sample_fid: null, is_self: false };

  return {
    sample_bobbin_no: sampleRes.rows[0].bobbin_no,
    sample_fid: sampleRes.rows[0].fid,
    is_self: false
  };
}

// 3. Core Validation Engine Function
export async function validateBobbinQC(bobbinNo) {
  
  const client = await pool.connect();

  try {
    // A. Fetch the measured data for the bobbin
    const measurementQuery = `SELECT * FROM qc_entry_temp WHERE bobbin_no = $1;`;
    const measurementRes = await client.query(measurementQuery, [bobbinNo]);

    if (measurementRes.rows.length === 0) {
      return { status: 'ERROR', message: `Bobbin ${bobbinNo} not found.` };
    }

    // Stop here if this bobbin is marked for OTDR retest
    const retestInfo = isRetestRequired(measurementRes.rows[0]);
    if (retestInfo.isRetest) {
      return { 
        status: 'ERROR', 
        message: `This bobbin Need To Retest on OTDR${retestInfo.remark ? ` - Reason: ${retestInfo.remark}` : ''}` 
      };
    }


    const measurement = measurementRes.rows[0];
    const product_type = measurement.product_type;
    
    const bobbinRes = await client.query(
    `SELECT fiber_color, fiber_length, optical_length
     FROM bobbin_entries
     WHERE bobbin_no = $1`,
    [bobbinNo]
);


if (bobbinRes.rows.length === 0) {
    return {
        status: "ERROR",
        message: `Bobbin ${bobbinNo} not found in bobbin_entries`
    };
}

    // Length check BEFORE any spec: optical_length must lie in [floor, floor + 2.1)
    // where floor = fiber_length (PT length) rounded down to a multiple of 2.1.
    const lengthResult = checkLengthWindow(bobbinRes.rows[0].fiber_length, bobbinRes.rows[0].optical_length);
    if (lengthResult) return lengthResult;

const fiberColor = (bobbinRes.rows[0].fiber_color || "").trim().toUpperCase();

let fiber_type;

if (fiberColor === "NATURAL") {
    fiber_type = "NATURAL";
}
else if (fiberColor.startsWith("RM ")) {
    fiber_type = "RING_MARK";
}
else {
    fiber_type = "COLORED";
}


    const SECONDARY_PRODUCT_TYPE_FOR_LOW_MAC = 'G657A1250C';

    // Fetch D-to-A1 conversion flag from app_config table (dynamic user control)
    const d2a1ConfigRes = await client.query(
      `SELECT config_value FROM app_config WHERE config_key = $1`,
      ['enable_d_to_a1_conversion']
    );
    const enableDtoA1Conversion = d2a1ConfigRes.rows.length > 0
      ? d2a1ConfigRes.rows[0].config_value === 'true'
      : false;

    const useDualProductTypeSpecs = enableDtoA1Conversion
      ? qualifiesForSecondaryProduct(measurement)
      : false;


  
    // NOTE: mandatory parameters are now resolved PER TIER (per product_type + grade)
    // after the spec tiers are loaded - see "mandatoryByTier" below.


    const fullCheckQuery = `Select full_check from pt_entry where bobbin_no = $1;`;
    const fullCheckRes = await client.query(fullCheckQuery, [bobbinNo]);
    const fullCheck = fullCheckRes.rows.length > 0 ? fullCheckRes.rows[0].full_check === true : false

    // Raw measured values. Top/bottom copy is now done PER GRADE (only for pairs where both
    // sides are mandatory for that grade) - see buildTierSource() in the tier loop.
    const rawMeasurement = { ...measurement };

    //For D to A1 Conversion



    //const macValueParsed = parseFloat(measurement['mac_value']);
    //  const useDualProductTypeSpecs = (product_type === 'G652D250' && !isNaN(macValueParsed) && macValueParsed < 7.05);

    // --------------------------------------------------------------------------

    // B. Fetch all active specifications for this product_type, sorted by priority (1 is best/strictest)
    let specsRes;
    if (useDualProductTypeSpecs) {
      // Result order: matcode='D' tiers first (priority 1,2,3...), then secondary matcode's tiers (priority 1,2,3...)
      const productTypeInOrder = [SECONDARY_PRODUCT_TYPE_FOR_LOW_MAC, product_type];
      const dualSpecsQuery = `
        SELECT * FROM qc_grade 
        WHERE product_type = ANY($1) AND Status = true AND color_type = $2
        ORDER BY array_position($1, product_type), priority ASC;
      `;
      specsRes = await client.query(dualSpecsQuery, [productTypeInOrder, fiber_type]);
    } else {
      const specsQuery = `
        SELECT * FROM qc_grade 
        WHERE product_type = $1 AND Status = true AND color_type = $2
        ORDER BY priority ASC;
      `;
      specsRes = await client.query(specsQuery, [product_type,fiber_type ]);
    }


    if (specsRes.rows.length === 0) {
      return { status: 'ERROR', message: `No active specification tiers found for product_type ${product_type}.` };
    }

    const specificationTiers = specsRes.rows;

    
    // Load mandatory parameters for every (product_type, grade) used by the tiers.
    // Each grade has its own mandatory list, so each tier is checked with its own list.
    const mandatoryKey = (pt, grade) =>
      `${(pt || '').toString().trim().toUpperCase()}|${(grade || '').toString().trim().toUpperCase()}`;

    const tierProductTypes = [...new Set(specificationTiers.map(t => t.product_type))];
    const mandatoryRes = await client.query(
      `SELECT product_type, grade, mandatory_params FROM grade_mandatory WHERE product_type = ANY($1);`,
      [tierProductTypes]
    );


    const mandatoryByTier = new Map();
    for (const row of mandatoryRes.rows) {
      // mandatory_params may be "param:priority" (checked in priority order) or the
      // legacy plain "param" list (checked in stored order). getOrderedMandatoryParams
      // returns the parameter names already sorted into the order they must be checked.
      mandatoryByTier.set(
        mandatoryKey(row.product_type, row.grade),
        getOrderedMandatoryParams(row.mandatory_params)
      );
    }

    let totalChecksPerformed = 0;
    let finalMatchedTier = null;
    let finalBorrowed = new Map();
    let firstMissingTier = null; // best grade skipped because a mandatory value is empty
    let validationFailureLog = null;
    const previousTierFailures = []; // failures of tiers checked before the matched tier (returned on PASSED only)

    // Top/bottom gate (runs once, before the first MECH grade, if no normal grade passed).
    // Reference = last (loosest) normal grade of the bobbin's own product_type that was checked.
    let gateDone = false;
    let gateRefTier = null;
    let gateRefParams = null;
    const runGateOnce = () => {
      // No normal grade of the bobbin's own product_type checked yet (e.g. a G657A1250C MECH
      // grade comes first in D->A1 mode): do NOT mark the gate done, so it still runs before
      // the bobbin's own MECH grades.
      if (!gateRefTier) return null;
      gateDone = true;
      return runTopBottomGate(rawMeasurement, gateRefTier, gateRefParams, previousTierFailures, totalChecksPerformed);
    };

    // C. OUTER LOOP: Iterate over each Priority Tier (Grade A+, Grade A, etc.)
    for (const tier of specificationTiers) {
      let tierPassed = true;

      const isMechTier = isMechGrade(tier.grade);

      // Before the first MECH grade: stop for "test other side" / REW if needed
      if (isMechTier && !gateDone && !finalMatchedTier) {
        const gateResult = runGateOnce();
        if (gateResult) return gateResult;
      }

      // Mandatory parameters belong to THIS tier's grade (not any other grade)
      const parametersToCheck = mandatoryByTier.get(mandatoryKey(tier.product_type, tier.grade));


      if (!parametersToCheck || parametersToCheck.length === 0) {
        return {
          status: 'ERROR',
          message: `No mandatory parameters configured for product_type ${tier.product_type}, grade ${tier.grade}.`
        };
      }

      // Copy top<->bottom only for pairs where BOTH sides are mandatory for this grade.
      // MECH grades and full_check bobbins never use copied values.
      const bothPairs = getBothMandatoryPairs(parametersToCheck);
      const { source, borrowed: tierBorrowed } = buildTierSource(
        rawMeasurement,
        bothPairs,
        !fullCheck && !isMechTier
      );

      // If any mandatory parameter of this tier is still missing (after top-bottom copy),
      // skip THIS grade only and try the next one (a lower grade may not need that parameter).
      // If no grade passes, MISSING_DATA is returned with the best skipped grade's missing list.
      const tierMissingParameters = parametersToCheck.filter(paramName => isEmpty(source[paramName]));

      if (tierMissingParameters.length > 0) {
        if (!firstMissingTier) {
          firstMissingTier = { grade: tier.grade, missing: tierMissingParameters };
        }
        previousTierFailures.push({
          grade_checked: tier.grade,
          priority: tier.priority,
          product_type: tier.product_type,
          failed_parameter: tierMissingParameters.join(', '),
          recommendation: 'Missing data – grade skipped'
        });
        continue;
      }

      // Remember the last normal grade of the bobbin's own product_type for the gate
      if (!isMechTier && tier.product_type === product_type) {
        gateRefTier = tier;
        gateRefParams = parametersToCheck;
      }

      // D. INNER LOOP: Check every single parameter against this tier's rules
      for (const paramName of parametersToCheck) {
        
        totalChecksPerformed++;

        const measuredValue = parseFloat(source[paramName]);
        const minAllowed = parseFloat(tier[`min_${paramName}`]);
        const maxAllowed = parseFloat(tier[`max_${paramName}`]);

        const passesMin = isNaN(minAllowed) || measuredValue >= minAllowed;
        const passesMax = isNaN(maxAllowed) || measuredValue <= maxAllowed;

        if (!passesMin || !passesMax) {
          tierPassed = false;

          // Only BOTH-mandatory pairs get top/bottom handling; a single mandatory side
          // is reported as a normal parameter.
          const pairForParam = bothPairs.find(p => p.top === paramName || p.bottom === paramName) || null;

          // If one side of this pair was borrowed, the failure should be attributed to
          // the side that was ACTUALLY measured (the source of truth), not to whichever
          // field happened to be checked first in parametersToCheck — and the
          // recommendation should point at the side that's genuinely missing.
          let effectiveFailedParameter = paramName;
          let notice;

          if (pairForParam) {
            const topBorrowed = tierBorrowed.has(pairForParam.top);
            const bottomBorrowed = tierBorrowed.has(pairForParam.bottom);

            if (topBorrowed) {
              effectiveFailedParameter = pairForParam.bottom; // bottom holds the real measurement
              notice = "Test from Top";
            } else if (bottomBorrowed) {
              effectiveFailedParameter = pairForParam.top; // top holds the real measurement
              notice = "Test from Bottom";
            } else {
              // Both sides were genuinely measured — no swap needed.
              notice = "Retest";
            }
          } else {
            notice = "Standard parameter mismatch";
          }

          // Recompute measured_value/allowed_range against the field we're actually
          // reporting (identical value to paramName's when borrowed, since that's the
          // whole point of borrowing — this just keeps the range tied to the right field).
          const reportedValue = parseFloat(source[effectiveFailedParameter]);
          const reportedMin = parseFloat(tier[`min_${effectiveFailedParameter}`]);
          const reportedMax = parseFloat(tier[`max_${effectiveFailedParameter}`]);

          validationFailureLog = {
            grade_checked: tier.grade,
            priority: tier.priority,
            failed_parameter: effectiveFailedParameter,
            measured_value: reportedValue,
            allowed_range: `[${isNaN(reportedMin) ? '-∞' : reportedMin} to ${isNaN(reportedMax) ? '+∞' : reportedMax}]`,
            recommendation: notice,
            ...(pairForParam && {
              top_value: `${source[pairForParam.top]} (${tierBorrowed.has(pairForParam.top) ? 'borrowed' : 'tested'})`,
              bottom_value: `${source[pairForParam.bottom]} (${tierBorrowed.has(pairForParam.bottom) ? 'borrowed' : 'tested'})`
            })
          };

          previousTierFailures.push({ ...validationFailureLog, product_type: tier.product_type });

          break;
        }
      }

      // if (tierPassed) {
      //   finalMatchedTier = tier;
      //   validationFailureLog = null;
      //   break;
      // }


      // For D to A1 Conversion
      if (tierPassed) {

        // Only apply MBend logic for secondary product
        if (
          useDualProductTypeSpecs &&
          tier.product_type === SECONDARY_PRODUCT_TYPE_FOR_LOW_MAC
        ) {

          // MBend not entered
          if (!hasMbendValues(measurement)) {

            const sample = await findMbendSampleBobbin(client, bobbinNo);

            return {
              status: "MBEND_REQUIRED",
              matched_grade: null,
              matched_priority: null,
              metrics: {
                total_checks_performed: totalChecksPerformed
              },
              message: `Bobbin qualifies for G657A1250. Please complete MBend testing(${sample.sample_bobbin_no || bobbinNo}).`
            };

          }

          // MBend entered but failed
          if (!validateMbend(measurement, tier)) {

            // Skip this tier and continue checking G652D250
            previousTierFailures.push({
              grade_checked: tier.grade,
              priority: tier.priority,
              product_type: tier.product_type,
              failed_parameter: 'MBEND',
              recommendation: 'MBend values out of range'
            });
            continue;
          }
        }

        // Normal success
        finalMatchedTier = tier;
        finalBorrowed = tierBorrowed;
        validationFailureLog = null;
        break;
      }

    }

    // No MECH grade was reached (none configured) and nothing passed: still run the gate
    if (!finalMatchedTier && !gateDone) {
      const gateResult = runGateOnce();
      if (gateResult) return gateResult;
    }

    // Nothing passed but some grade was skipped for missing data: testing the missing
    // parameters may let the bobbin pass that grade, so ask for them instead of FAILED.
    if (!finalMatchedTier && firstMissingTier) {
      return {
        status: 'MISSING_DATA',
        matched_grade: null,
        matched_priority: null,
        metrics: { total_checks_performed: totalChecksPerformed },
        missing_parameters: firstMissingTier.missing, // missing for the best grade that was skipped
        failure_details: null,
        previous_failures: previousTierFailures
      };
    }

    // E. Structure Final Result Payload
    // Copied top/bottom values are NOT saved here: saving them into qc_entry_temp would make them
    // look like real measurements on the next grading run. They are returned as borrowed_values.
    if (finalMatchedTier) {
      return {
        status: 'PASSED',
        matched_grade: finalMatchedTier.grade,
        matched_priority: finalMatchedTier.priority,
        metrics: { total_checks_performed: totalChecksPerformed },
        missing_parameters: [],
        failure_details: null,
        borrowed_values: [...finalBorrowed].map(([field, value]) => ({ field, value })), // copied top/bottom values used for the matched grade
        previous_failures: previousTierFailures // failures of higher-priority tiers checked before the matched grade
      };
    } else {
      return {
        status: 'FAILED',
        matched_grade: null,
        matched_priority: null,
        metrics: { total_checks_performed: totalChecksPerformed },
        missing_parameters: [],
        failure_details: validationFailureLog,
        previous_failures: previousTierFailures // all tiers that failed, in the order checked
      };
    }

  } catch (error) {
    console.error('Validation Script Runtime Exception:', error);
    return { status: 'CRITICAL_ERROR', message: error.message };
  } finally {
    client.release();
  }
}

// 4. Test Runner Routine execution
//async function runTests() {
//  console.log('--- Starting Wide QC Table Dynamic Top/Bottom Sync Tests --- \n');
//
//  const testBobbins = ['B-FAIL-01', 'B-FAIL-02', 'B-FAIL-03', 'B-FAIL-04', 'B-FAIL-05','B-PASS-APLUS','B-PASS-GRADEA','B-PASS-GRADEB','B-PASS-GRADEC'];
//
//  for (const bobbin of testBobbins) {
//    .log(`Evaluating Spool: ${bobbin}...`);
//    const report = await validateBobbinQC(bobbin);
//    console.log(JSON.stringify(report, null, 2));
//    console.log('\n-------------------------------------------------------\n');
//  }
//}
//
//runTests();