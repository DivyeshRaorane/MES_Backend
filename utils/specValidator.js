/**
 * Shared Spec Validation Engine
 *
 * Tests a single bobbin against one spec_master row, using the SAME rules as the
 * customer-allocation engine (services/customer_allocation/customer_allocation.service.js):
 *   1. Match filter  — pt_strain, product_type, preform_vendor_id, coating_type, colour
 *   2. QC limits     — min_/max_ comparison for the spec's mandatory parameters
 *   3. Minimum length — optical-length / allocation_ratio rule
 *
 * This file is standalone so it can be reused (e.g. packing) without modifying the
 * production customer-allocation service. Keep the rules here in step with that engine.
 */

import { getEffectiveLength } from "./opticalLengthHelper.js";

// Top/Bottom pairs — if bottom is null but top has value, use top value for comparison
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

// Apply top/bottom copy logic to QC data (same as qc_grade / allocation engine)
export function applyTopBottomCopy(qcData) {
    for (const pair of topBottomPairs) {
        const topVal = qcData[pair.top];
        const bottomVal = qcData[pair.bottom];
        if ((bottomVal === null || bottomVal === undefined || bottomVal === '') &&
            (topVal !== null && topVal !== undefined && topVal !== '')) {
            qcData[pair.bottom] = topVal;
        }
    }
    return qcData;
}

/**
 * Match filter — does this bobbin belong to this spec?
 * Mirrors the eligibility filter in runAllocationS.
 * @returns {{ matched: boolean, reason: string|null }}
 */
export function matchBobbinToSpec(bobbin, spec) {
    const specStrains = (spec.pt_strain || '')
        .split(',').map(v => v.trim()).filter(v => v.length > 0);
    const specVendorIds = (spec.preform_vendor_id || '')
        .split(',').map(v => v.trim()).filter(v => v.length > 0);
    const specCoatingTypes = (spec.coating_type || '')
        .split(',').map(v => v.trim().toUpperCase()).filter(v => v.length > 0);

    if (specStrains.length > 0 && !specStrains.includes(String(bobbin.pt_strain))) {
        return { matched: false, reason: `PT strain "${bobbin.pt_strain}" is not allowed by this spec` };
    }
    if (spec.product_type && bobbin.product_type !== spec.product_type) {
        return { matched: false, reason: `Product type "${bobbin.product_type}" does not match spec (${spec.product_type})` };
    }
    if (specVendorIds.length > 0 && !specVendorIds.includes(String(bobbin.preform_vendor_id))) {
        return { matched: false, reason: `Preform vendor is not allowed by this spec` };
    }
    if (specCoatingTypes.length > 0 && !specCoatingTypes.includes((bobbin.coating_type || '').trim().toUpperCase())) {
        return { matched: false, reason: `Coating type "${bobbin.coating_type}" is not allowed by this spec` };
    }

    // Colour logic — derive type/colour from fiber_color, compare to spec
    const fiberValue = (bobbin.fiber_color || '').trim().toUpperCase();
    let bobbinColorType = '';
    let bobbinColor = '';

    if (fiberValue === 'NATURAL') {
        bobbinColorType = 'NATURAL';
        bobbinColor = 'NATURAL';
    } else if (fiberValue.startsWith('RM ')) {
        bobbinColorType = 'RM';
        bobbinColor = fiberValue.substring(3).trim();   // RM RED -> RED
    } else {
        bobbinColorType = 'COLORED';
        bobbinColor = fiberValue;                       // RED -> RED
    }

    if (spec.color_type && bobbinColorType !== spec.color_type.toUpperCase()) {
        return { matched: false, reason: `Fiber type "${bobbinColorType}" does not match spec (${spec.color_type})` };
    }
    if (spec.fiber_color_name && bobbinColor !== spec.fiber_color_name.toUpperCase()) {
        return { matched: false, reason: `Fiber colour "${bobbinColor}" does not match spec (${spec.fiber_color_name})` };
    }

    return { matched: true, reason: null };
}

/**
 * QC limit test — compares the spec's mandatory parameters against the QC row.
 * If mandatoryParams is empty, the QC test is BYPASSED (passes).
 * @returns {{ passed: boolean, failedParam: object|null, checked: number }}
 */
export function checkQcLimits(qcData, spec, mandatoryParams) {
    // No mandatory params → bypass QC parameter testing entirely
    if (!Array.isArray(mandatoryParams) || mandatoryParams.length === 0) {
        return { passed: true, failedParam: null, checked: 0 };
    }

    applyTopBottomCopy(qcData);

    // Only check params that are mandatory AND have at least one limit defined on the spec
    const paramsToCheck = [];
    for (const paramName of mandatoryParams) {
        const minVal = spec[`min_${paramName}`];
        const maxVal = spec[`max_${paramName}`];

        if (minVal !== null && minVal !== undefined) {
            paramsToCheck.push({ paramName, min: parseFloat(minVal), max: maxVal !== null && maxVal !== undefined ? parseFloat(maxVal) : null });
        } else if (maxVal !== null && maxVal !== undefined) {
            paramsToCheck.push({ paramName, min: null, max: parseFloat(maxVal) });
        }
    }

    for (const param of paramsToCheck) {
        const qcValue = qcData ? qcData[param.paramName] : undefined;

        if (qcValue === null || qcValue === undefined) {
            return { passed: false, checked: paramsToCheck.length, failedParam: { parameter: param.paramName, qc_value: null, min: param.min, max: param.max, reason: 'QC value is NULL' } };
        }

        const numVal = parseFloat(qcValue);

        if (param.min !== null && numVal < param.min) {
            return { passed: false, checked: paramsToCheck.length, failedParam: { parameter: param.paramName, qc_value: numVal, min: param.min, max: param.max, reason: 'Below minimum' } };
        }
        if (param.max !== null && numVal > param.max) {
            return { passed: false, checked: paramsToCheck.length, failedParam: { parameter: param.paramName, qc_value: numVal, min: param.min, max: param.max, reason: 'Exceeds maximum' } };
        }
    }

    return { passed: true, failedParam: null, checked: paramsToCheck.length };
}

/**
 * Minimum length test — only runs when the spec has an allocation_ratio.
 * Mirrors the optical-length allocation check in runAllocationS.
 * @returns {{ passed: boolean, reason?: string, optical_length?: number|null, effective_length?: number|null, required_minimum_length?: number|null }}
 */
export function checkMinimumLength(bobbin, qcData, spec) {
    const allocationRatio = spec.allocation_ratio ? parseFloat(spec.allocation_ratio) : null;
    if (!allocationRatio) {
        return { passed: true };
    }

    const minimumLength = spec.minimum_length ? parseFloat(spec.minimum_length) : null;

    const rawOpticalLength = (bobbin.optical_length !== null && bobbin.optical_length !== undefined)
        ? bobbin.optical_length
        : (qcData ? qcData.optical_length : null);

    const opticalLength = rawOpticalLength !== null && rawOpticalLength !== undefined
        ? parseFloat(rawOpticalLength)
        : null;

    const effectiveLength = getEffectiveLength(opticalLength, allocationRatio);

    if (effectiveLength === null) {
        return { passed: false, reason: 'Below Minimum Allocation Length', optical_length: opticalLength, effective_length: null, required_minimum_length: minimumLength };
    }
    if (minimumLength && effectiveLength < minimumLength) {
        return { passed: false, reason: 'Below Minimum Allocation Length', optical_length: opticalLength, effective_length: effectiveLength, required_minimum_length: minimumLength };
    }

    return { passed: true, effective_length: effectiveLength };
}

/**
 * Full per-bobbin spec test: match filter → QC limits → minimum length.
 * Stops at the first failing gate.
 * @returns {{ passed: boolean, fail: object|null }}
 */
export function validateBobbinAgainstSpec(bobbin, qcData, spec, mandatoryParams) {
    const match = matchBobbinToSpec(bobbin, spec);
    if (!match.matched) {
        return { passed: false, fail: { type: 'match', reason: match.reason } };
    }

    const qc = checkQcLimits(qcData, spec, mandatoryParams);
    if (!qc.passed) {
        return { passed: false, fail: { type: 'qc', ...qc.failedParam } };
    }

    const len = checkMinimumLength(bobbin, qcData, spec);
    if (!len.passed) {
        return {
            passed: false,
            fail: {
                type: 'length',
                reason: len.reason,
                optical_length: len.optical_length,
                effective_length: len.effective_length,
                required_minimum_length: len.required_minimum_length,
            },
        };
    }

    return { passed: true, fail: null };
}
