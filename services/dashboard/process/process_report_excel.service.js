import ExcelJS from "exceljs";
import { runProcessFunction, getQcColumnOrderS } from "./process_report.service.js";

/**
 * Full Process Report workbook (server side).
 *
 * Sheets: Summary, Day-wise, Preform-wise, Spool-wise (+ QC averages), Bobbin-wise (+ all QC
 * parameters), Tower-wise, PT machine-wise, Rewind trace, Coloring trace, Flaws, Breaks,
 * Length map (cell-based bars).
 * All numbers come from the fn_*_process store functions; this file only lays them out.
 */

const HEAD_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
const HEAD_FONT = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
const THIN = { style: "thin", color: { argb: "FFCBD5E1" } };
const BORDER = { top: THIN, bottom: THIN, left: THIN, right: THIN };

const n = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Write a header + rows table at row 1 (or `startRow`). */
const addTable = (ws, headers, rows, { startRow = 1, numFmt = "#,##0.000", freeze = true } = {}) => {
  const hr = ws.getRow(startRow);
  headers.forEach((h, i) => {
    const c = hr.getCell(i + 1);
    c.value = h;
    c.fill = HEAD_FILL;
    c.font = HEAD_FONT;
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = BORDER;
  });
  hr.height = 30;

  rows.forEach((r, ri) => {
    const row = ws.getRow(startRow + 1 + ri);
    r.forEach((v, ci) => {
      const c = row.getCell(ci + 1);
      c.value = v === undefined ? null : v;
      c.font = { size: 9 };
      c.border = BORDER;
      if (typeof v === "number") {
        c.numFmt = Number.isInteger(v) ? "#,##0" : numFmt;
        c.alignment = { horizontal: "right" };
      }
    });
  });

  // widths
  headers.forEach((h, ci) => {
    let max = String(h).length;
    for (let i = 0; i < Math.min(rows.length, 200); i++) {
      const v = rows[i][ci];
      const len = v == null ? 0 : String(v).length;
      if (len > max) max = len;
    }
    ws.getColumn(ci + 1).width = Math.min(Math.max(max + 2, 9), 34);
  });

  if (freeze) ws.views = [{ state: "frozen", ySplit: startRow, xSplit: 1 }];
  if (rows.length) {
    ws.autoFilter = {
      from: { row: startRow, column: 1 },
      to: { row: startRow + rows.length, column: headers.length },
    };
  }
};

const gradeKeys = (rows) => {
  const tot = new Map();
  rows.forEach((r) => Object.entries(r.grade_km || {}).forEach(([g, km]) => tot.set(g, (tot.get(g) || 0) + Number(km))));
  return [...tot.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
};

const STAGE_COLS = [
  ["Drawn km", "draw_km"], ["Draw end scrap", "draw_end_scrap"], ["Draw flaw cut km", "dflaw_cut"],
  ["PT total km", "pt_total_km"], ["PT good km", "pt_good_km"], ["PT scrap km", "pt_scrap_km"],
  ["PT bobbins", "pt_bobbins"], ["PT breaks", "pt_breaks"], ["PT flaw cut km", "pflaw_cut"],
  ["Graded bobbins", "gr_bobbins"], ["Graded km", "gr_km"], ["OK km", "ok_km"], ["REW km", "rew_km"], ["Fail km", "fail_km"],
  ["QC pending bobbins", "pend_bobbins"], ["QC pending km", "pend_km"],
  ["Rewound km", "rew_out_km"], ["Rewind scrap km", "rew_scrap_km"], ["Colored km", "col_out_km"],
  ["QC out bobbins", "qo_bobbins"], ["QC out km", "qo_km"], ["Dispatched bobbins", "dsp_bobbins"], ["Dispatched km", "dsp_km"],
];

const stageVals = (r, cols = STAGE_COLS) => cols.map(([, k]) => (k in r ? n(r[k]) : null));
const stageHeads = (cols = STAGE_COLS) => cols.map(([h]) => h);
const present = (rows, cols = STAGE_COLS) => (rows.length ? cols.filter(([, k]) => k in rows[0]) : cols);

/* ───────────────────────── length map (cell bars) ───────────────────────── */
const BAR_CELLS = 100;
const BAR_START_COL = 4; // D
const SPOOL_BLOCK_FILLS = ["FF3B82F6", "FF60A5FA"];
const FILL = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const SEG_COLORS = { PT_GOOD: "FF10B981", PT_SCRAP: "FFEF4444", DRAW_FLAW: "FFF59E0B", PT_FLAW: "FFDC2626" };
const GRADE_REW = "FFF59E0B";

const cellRange = (start, end, ref) => {
  if (start == null || end == null || !ref || Number(ref) <= 0) return null;
  let a = Math.floor((Number(start) / Number(ref)) * BAR_CELLS);
  let b = Math.ceil((Number(end) / Number(ref)) * BAR_CELLS) - 1;
  a = Math.max(0, Math.min(BAR_CELLS - 1, a));
  b = Math.max(a, Math.min(BAR_CELLS - 1, b));
  return [a, b];
};

const paintBar = (ws, rowNo, [a, b], argb, label, fontColor = "FFFFFFFF") => {
  const c1 = BAR_START_COL + a;
  const c2 = BAR_START_COL + b;
  for (let c = c1; c <= c2; c++) ws.getCell(rowNo, c).fill = FILL(argb);
  if (label && c2 - c1 >= 2) {
    try {
      ws.mergeCells(rowNo, c1, rowNo, c2);
    } catch {
      return; // overlapping segment (bad source data): keep the colour, skip the label
    }
    const cell = ws.getCell(rowNo, c1);
    cell.value = label;
    cell.font = { size: 7, bold: true, color: { argb: fontColor } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  }
};

const buildLengthMap = (wb, segs) => {
  const ws = wb.addWorksheet("Length map");
  ws.getColumn(1).width = 18;
  ws.getColumn(2).width = 12;
  ws.getColumn(3).width = 10;
  for (let i = 0; i < BAR_CELLS; i++) ws.getColumn(BAR_START_COL + i).width = 1.15;

  ws.getCell("A1").value = "Preform / spool length map";
  ws.getCell("A1").font = { bold: true, size: 13 };
  ws.getCell("A2").value =
    "Each bar is 100 cells wide = the full length of the preform (spools) or of the spool (bobbins). " +
    "Spool bar: green = good bobbin, orange = REW bobbin, red = PT scrap. Flaw row: orange = draw flaw, dark red = PT flaw.";
  ws.getCell("A2").font = { size: 9, italic: true };

  // group by preform -> spool
  const byPreform = new Map();
  segs.forEach((s) => {
    if (!byPreform.has(s.preform_id)) byPreform.set(s.preform_id, { spools: [], spoolSegs: new Map() });
    const p = byPreform.get(s.preform_id);
    if (s.level === "PREFORM") p.spools.push(s);
    else {
      if (!p.spoolSegs.has(s.spool_id)) p.spoolSegs.set(s.spool_id, []);
      p.spoolSegs.get(s.spool_id).push(s);
    }
  });

  let r = 4;
  let rowsWritten = 0;
  const MAX_ROWS = 20000;

  for (const [preformId, p] of byPreform) {
    if (r > MAX_ROWS) {
      ws.getCell(r, 1).value = `… more preforms not shown (limit ${MAX_ROWS} rows) — narrow the filters`;
      break;
    }
    p.spools.sort((a, b) => (n(a.start_len) ?? 1e12) - (n(b.start_len) ?? 1e12));
    const total = p.spools.length ? n(p.spools[0].ref_len) : null;

    // preform bar
    ws.getCell(r, 1).value = preformId;
    ws.getCell(r, 1).font = { bold: true, size: 10 };
    ws.getCell(r, 2).value = total;
    ws.getCell(r, 2).numFmt = "#,##0.0";
    ws.getCell(r, 3).value = "km";
    p.spools.forEach((s, i) => {
      const rg = cellRange(s.start_len, s.end_len, total);
      if (rg) paintBar(ws, r, rg, SPOOL_BLOCK_FILLS[i % 2], String(s.label || "").slice(-1));
    });
    if (!p.spools.some((s) => s.start_len != null)) ws.getCell(r, BAR_START_COL).value = "positions not available";
    ws.getRow(r).height = 16;
    r++;

    // each spool
    for (const sp of p.spools) {
      const segsOfSpool = (p.spoolSegs.get(sp.spool_id) || []);
      const ref = n(sp.seg_len);
      ws.getCell(r, 1).value = `  ${sp.label || sp.spool_id}`;
      ws.getCell(r, 1).font = { size: 9 };
      ws.getCell(r, 2).value = ref;
      ws.getCell(r, 2).numFmt = "#,##0.0";
      ws.getCell(r, 3).value = "bobbins";
      ws.getCell(r + 1, 3).value = "flaws";
      ws.getCell(r + 1, 3).font = { size: 8, italic: true };

      let anyBar = false;
      segsOfSpool
        .filter((s) => s.seg_type === "PT_GOOD" || s.seg_type === "PT_SCRAP")
        .forEach((s) => {
          const rg = cellRange(s.start_len, s.end_len, ref);
          if (!rg) return;
          anyBar = true;
          const isRew = String(s.grade || "").toUpperCase() === "REW";
          const color = s.seg_type === "PT_SCRAP" ? SEG_COLORS.PT_SCRAP : isRew ? GRADE_REW : SEG_COLORS.PT_GOOD;
          paintBar(ws, r, rg, color, s.seg_type === "PT_SCRAP" ? "scrap" : String(s.bobbin_no || "").slice(-4));
        });
      if (!anyBar) ws.getCell(r, BAR_START_COL).value = segsOfSpool.length ? "positions not available" : "no PT yet";
      ws.getCell(r, BAR_START_COL).font = { size: 8, italic: true };

      segsOfSpool
        .filter((s) => s.seg_type === "DRAW_FLAW" || s.seg_type === "PT_FLAW")
        .forEach((s) => {
          const rg = cellRange(s.start_len, s.end_len ?? s.start_len, ref);
          if (!rg) return;
          const [a, b] = rg;
          for (let c = a; c <= b; c++) {
            const cell = ws.getCell(r + 1, BAR_START_COL + c);
            // PT flaw wins over draw flaw when they overlap
            if (!cell.fill || s.seg_type === "PT_FLAW") cell.fill = FILL(SEG_COLORS[s.seg_type]);
          }
        });
      ws.getRow(r).height = 14;
      ws.getRow(r + 1).height = 6;
      r += 2;
      rowsWritten += 2;
    }
    r++; // gap between preforms
  }

  ws.views = [{ state: "frozen", ySplit: 3, xSplit: 3 }];
  return rowsWritten;
};

/* ───────────────────────────── main entry ───────────────────────────── */
export const buildProcessReportWorkbook = async (f) => {
  const [
    overview, grades, daywise, preforms, spools, spoolQc, bobbins, towers, machines,
    rewind, coloring, flaws, breaks, lengthmap, qcOrder,
  ] = await Promise.all([
    runProcessFunction("overview", f),
    runProcessFunction("grade", f),
    runProcessFunction("daywise", f),
    runProcessFunction("preform", f),
    runProcessFunction("spool", f),
    runProcessFunction("exportspoolqc", f),
    runProcessFunction("exportbobbin", f),
    runProcessFunction("tower", f),
    runProcessFunction("ptmachine", f),
    runProcessFunction("rewind", f),
    runProcessFunction("coloring", f),
    runProcessFunction("exportflaw", f),
    runProcessFunction("exportbreak", f),
    runProcessFunction("lengthmap", f),
    getQcColumnOrderS(),
  ]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "MES System";
  wb.created = new Date();

  /* Summary */
  {
    const ws = wb.addWorksheet("Summary");
    const o = overview[0] || {};
    ws.getCell("A1").value = "Process Report";
    ws.getCell("A1").font = { bold: true, size: 16, color: { argb: "FF003399" } };
    const range = f.from || f.to ? `${f.from || "…"} to ${f.to || "…"}` : "All dates";
    const info = [
      ["Date range", range],
      ["Mode", f.mode === "COHORT" ? "Cohort (spools drawn in range, followed through all stages)" : "Activity (each stage on its own date)"],
      ["Preform", f.preform_id || "All"], ["Spool", f.spool_id || "All"], ["Bobbin", f.bobbin_no || "All"],
      ["Tower", f.tower || "All"], ["PT machine", f.pt_machine ?? "All"],
      ["Generated", new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })],
    ];
    info.forEach((row, i) => {
      ws.getCell(3 + i, 1).value = row[0];
      ws.getCell(3 + i, 1).font = { bold: true };
      ws.getCell(3 + i, 2).value = row[1];
    });
    const startRow = 3 + info.length + 1;
    const kv = [
      ["Preforms", n(o.preforms)], ["Spools", n(o.spools)],
      ...stageHeads(present([o])).map((h, i) => [h, stageVals(o, present([o]))[i]]),
    ];
    addTable(ws, ["Measure", "Value"], kv, { startRow, freeze: false });
    const gRow = startRow + kv.length + 3;
    ws.getCell(gRow - 1, 1).value = "Grade-wise";
    ws.getCell(gRow - 1, 1).font = { bold: true, size: 11 };
    addTable(ws, ["Grade", "Bobbins", "Km"], grades.map((g) => [g.grade, n(g.bobbins), n(g.km)]), { startRow: gRow, freeze: false });
    ws.getColumn(1).width = 26;
    ws.getColumn(2).width = 40;
    ws.getColumn(3).width = 14;
  }

  /* Day-wise */
  {
    const ws = wb.addWorksheet("Day-wise");
    const cols = [
      ["Day", "day"], ["Draw spools", "draw_spools"], ["Drawn km", "draw_km"], ["Draw flaw cut km", "dflaw_cut"],
      ["PT bobbins", "pt_bobbins"], ["PT good km", "pt_good_km"], ["PT scrap km", "pt_scrap_km"], ["PT flaw cut km", "pflaw_cut"],
      ["Graded bobbins", "gr_bobbins"], ["Graded km", "gr_km"], ["REW km", "rew_km"], ["Fail km", "fail_km"],
      ["Rewound km", "rew_out_km"], ["Rewind scrap km", "rew_scrap_km"], ["Colored km", "col_out_km"],
      ["QC out km", "qo_km"], ["Dispatched km", "dsp_km"],
    ];
    addTable(ws, cols.map(([h]) => h), daywise.map((r) => cols.map(([, k]) => (k === "day" ? r[k] : n(r[k])))));
  }

  /* Preform-wise */
  {
    const ws = wb.addWorksheet("Preform-wise");
    const gk = gradeKeys(preforms);
    const cols = present(preforms);
    addTable(
      ws,
      ["Preform", "Towers", "Spools", "Preform weight", ...stageHeads(cols), ...gk.map((g) => `Grade ${g} km`)],
      preforms.map((r) => [
        r.preform_id, r.towers, n(r.spools), n(r.preform_weight), ...stageVals(r, cols),
        ...gk.map((g) => n(r.grade_km?.[g])),
      ])
    );
  }

  /* Spool-wise + QC averages */
  {
    const ws = wb.addWorksheet("Spool-wise");
    const gk = gradeKeys(spools);
    const cols = present(spools);
    const qcBySpool = new Map(spoolQc.map((q) => [q.spool_id, q]));
    const qcKeys = new Set();
    spoolQc.forEach((q) => Object.keys(q.qc_avg || {}).forEach((k) => qcKeys.add(k)));
    const orderedQc = [...qcOrder.filter((k) => qcKeys.has(k)), ...[...qcKeys].filter((k) => !qcOrder.includes(k)).sort()];

    addTable(
      ws,
      ["Preform", "Spool", "Spool FID", "Tower", "Draw date", ...stageHeads(cols), ...gk.map((g) => `Grade ${g} km`),
        "Bobbins", "Bobbins with QC", ...orderedQc.map((k) => `AVG ${k}`)],
      spools.map((r) => {
        const q = qcBySpool.get(r.spool_id);
        return [
          r.preform_id, r.spool_id, r.spool_fid, r.tower_no, r.draw_date, ...stageVals(r, cols),
          ...gk.map((g) => n(r.grade_km?.[g])),
          n(q?.bobbins_total), n(q?.bobbins_with_qc),
          ...orderedQc.map((k) => n(q?.qc_avg?.[k])),
        ];
      }),
      { numFmt: "#,##0.000" }
    );
  }

  /* Bobbin-wise + ALL QC parameters */
  {
    const ws = wb.addWorksheet("Bobbin-wise");
    const qcKeys = new Set();
    bobbins.forEach((b) => Object.keys(b.qc || {}).forEach((k) => qcKeys.add(k)));
    const orderedQc = [...qcOrder.filter((k) => qcKeys.has(k)), ...[...qcKeys].filter((k) => !qcOrder.includes(k)).sort()];
    addTable(
      ws,
      ["Preform", "Spool", "Bobbin", "FID", "Length km", "Tower", "PT machine", "Drawn date", "PT date", "Grade",
        "Graded on", "QC status", "REW status", "Parent bobbin", "Made by", "Color", "QC out", "Dispatch", "Dispatched on",
        ...orderedQc],
      bobbins.map((b) => [
        b.preform_id, b.spool_id, b.bobbin_no, b.fid, n(b.fiber_length), n(b.tower_no), n(b.pt_machine_no), b.drawn_date,
        b.pt_date, b.grade, b.final_grade_date, b.qc_status, b.rew_status, b.parent_bobbin_no, b.created_by, b.fiber_color,
        b.qc_out_date, b.dispatch_status, b.dispatched_date,
        ...orderedQc.map((k) => {
          const v = b.qc?.[k];
          return typeof v === "number" ? v : v ?? null;
        }),
      ]),
      { numFmt: "#,##0.000" }
    );
  }

  /* Tower-wise */
  {
    const ws = wb.addWorksheet("Tower-wise");
    const gk = gradeKeys(towers);
    const cols = [["Preforms", "preforms"], ["Spools", "spools"], ...present(towers)];
    addTable(ws, ["Tower", ...stageHeads(cols), ...gk.map((g) => `Grade ${g} km`)],
      towers.map((r) => [r.tower_no, ...stageVals(r, cols), ...gk.map((g) => n(r.grade_km?.[g]))]));
  }

  /* PT machine-wise */
  {
    const ws = wb.addWorksheet("PT machine-wise");
    const gk = gradeKeys(machines);
    const cols = [["Spools", "spools"], ["PT entries", "pt_entries"], ...present(machines)];
    addTable(ws, ["PT machine", ...stageHeads(cols), ...gk.map((g) => `Grade ${g} km`)],
      machines.map((r) => [r.pt_machine, ...stageVals(r, cols), ...gk.map((g) => n(r.grade_km?.[g]))]));
  }

  /* Rewind trace */
  addTable(
    wb.addWorksheet("Rewind trace"),
    ["Preform", "Spool", "Parent bobbin", "Parent km", "Parent grade", "Child bobbin", "Child / scrap km", "Child grade",
      "Scrap", "Type", "Reason", "Machine", "Operator", "Date", "Remark"],
    rewind.map((r) => [r.preform_id, r.spool_id, r.parent_bobbin_no, n(r.parent_length), r.parent_grade, r.child_bobbin_no,
      n(r.child_length), r.child_grade, r.is_scrap ? "Yes" : "No", r.rew_type, r.rew_reason, n(r.machine_no), r.operator, r.entry_date, r.remark])
  );

  /* Coloring trace */
  addTable(
    wb.addWorksheet("Coloring trace"),
    ["Preform", "Spool", "Parent bobbin", "Parent km", "Parent grade", "Child bobbin", "Child / scrap km", "Child grade",
      "Scrap", "From color", "To color", "Batch", "Machine", "Operator", "Die change", "Date", "Remark"],
    coloring.map((r) => [r.preform_id, r.spool_id, r.parent_bobbin_no, n(r.parent_length), r.parent_grade, r.child_bobbin_no,
      n(r.child_length), r.child_grade, r.is_scrap ? "Yes" : "No", r.original_color, r.current_color, r.color_batch_code,
      n(r.machine_no), r.operator, r.die_change, r.entry_date, r.remark])
  );

  /* Flaws */
  addTable(
    wb.addWorksheet("Flaws"),
    ["Stage", "Preform", "Spool", "Tower", "Reason", "Pos 1", "Pos 2", "Defect length", "Cut length", "Status", "Remark", "Date"],
    flaws.map((r) => [r.stage, r.preform_id, r.spool_id, r.tower_no, r.reason, n(r.pos1), n(r.pos2), n(r.defect_length),
      n(r.actual_cutting), r.status, r.flaw_remark, r.entry_date])
  );

  /* Breaks */
  addTable(
    wb.addWorksheet("Breaks"),
    ["Stage", "Preform", "Spool", "Tower", "Fiber ID", "Machine", "Break length", "Type", "Category", "Main type",
      "Sub reason", "Next sub reason", "Remark", "Date"],
    breaks.map((r) => [r.stage, r.preform_id, r.spool_id, r.tower_no, r.fiber_id, n(r.machine_no), n(r.break_length),
      r.break_type, r.break_category, r.main_break_type, r.sub_reason, r.next_sub_reason, r.break_remark, r.break_date])
  );

  /* Length map */
  buildLengthMap(wb, lengthmap);

  return wb;
};
