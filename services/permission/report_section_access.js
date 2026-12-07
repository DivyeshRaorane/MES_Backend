import { getEffectivePermissions } from './permission.service.js';

/**
 * Report section access — one place that decides which report sections a
 * user may see, for BOTH normal (dynamic) reports and function reports.
 *
 * Rule: a user sees every report of a section when they hold that section's
 * permission. Department does not matter. Admin sees every section.
 *
 *   permission           normal-report section_key            function-report section
 *   draw.reports         DRAW_MANAGEMENT                      Draw
 *   pt.reports           PROOF_TESTING                        Proof Testing
 *   quality.reports      QUALITY, QC                          Quality
 *   qa.reports           QUALITY_ASSURANCE, QA                Quality Assurance
 *   fg.reports           FINISH_GOODS, FG, DISPATCH           Finish Goods
 *   dynamicreports.view  DYNAMIC_REPORTS, GENERAL             General
 *
 * Permissions are read from the DB on every call, so a grant/revoke applies
 * immediately without re-login.
 */
export const REPORT_SECTION_ACCESS = [
    { permission: 'draw.reports',        dynamicKeys: ['DRAW_MANAGEMENT'],             functionSections: ['Draw'] },
    { permission: 'pt.reports',          dynamicKeys: ['PROOF_TESTING'],               functionSections: ['Proof Testing'] },
    { permission: 'quality.reports',     dynamicKeys: ['QUALITY', 'QC'],               functionSections: ['Quality'] },
    { permission: 'qa.reports',          dynamicKeys: ['QUALITY_ASSURANCE', 'QA'],     functionSections: ['Quality Assurance'] },
    { permission: 'fg.reports',          dynamicKeys: ['FINISH_GOODS', 'FG', 'DISPATCH'], functionSections: ['Finish Goods'] },
    { permission: 'dynamicreports.view', dynamicKeys: ['DYNAMIC_REPORTS', 'GENERAL'],  functionSections: ['General'] },
];

/** Normalisers used for every comparison (keys are upper-case, function sections lower-case). */
export const normDynamicKey = (key) => String(key ?? '').trim().toUpperCase();
export const normFunctionSection = (section) => String(section ?? '').trim().toLowerCase();

export const isAdminUser = (user) => String(user?.role || '').toLowerCase() === 'admin';

/**
 * Resolve what report sections the user can open.
 *
 * @returns {Promise<{ all: boolean, dynamicKeys: Set<string>, functionSections: Set<string> }>}
 *   all = true for admin (every section). Otherwise the allowed normal-report
 *   section keys (upper-case) and function-report sections (lower-case).
 */
export const getReportAccess = async (user) => {
    if (isAdminUser(user)) {
        return { all: true, dynamicKeys: new Set(), functionSections: new Set() };
    }

    const empId = user?.emp_id;
    const permissions = empId ? await getEffectivePermissions(empId) : [];
    const granted = new Set(permissions);

    const dynamicKeys = new Set();
    const functionSections = new Set();
    for (const entry of REPORT_SECTION_ACCESS) {
        if (!granted.has(entry.permission)) continue;
        entry.dynamicKeys.forEach((k) => dynamicKeys.add(normDynamicKey(k)));
        entry.functionSections.forEach((s) => functionSections.add(normFunctionSection(s)));
    }

    return { all: false, dynamicKeys, functionSections };
};

/** True when the user may see a function report stored with these sections. */
export const canSeeFunctionSections = (access, sectionIds = []) =>
    access.all || sectionIds.some((s) => access.functionSections.has(normFunctionSection(s)));
