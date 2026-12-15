/* =====================================================================
   PROCESS REPORT - store functions  (run this whole file; safe to re-run)

   The report is selected by DRAW date: every spool whose draw_entry.entry_date is
   in [p_from, p_to] is in the report, and everything else follows from those spools
   no matter on which date its PT / QC was done.

     fn_processspool_process(from, to [, full_preform])    one row per spool  (draw / PT / QC amounts + yields)
     fn_processbobbin_process(from, to [, full_preform])   one row per bobbin (grade, positions, all qc_entry parameters)
     fn_processsegment_process(from, to [, full_preform])  draw flaws and PT scrap with positions (for the Length view)

   full_preform (default false): when true the report is still SELECTED by draw date, but every spool of
     each preform that had any draw in the range is returned in full, regardless of each spool's own draw
     date. Used by the Preform-wise view so a preform drawn across several days is shown whole.

   Rules
     * Bobbins created by rewinding (rewinding_entry child, not scrap) are NOT counted.
     * Draw yield = (drawn_length - SUM(draw_flaw_details.defect_length)) / drawn_length * 100
     * PT yield   = (SUM(pt_entry.pt_length) - SUM(pt_length where it is scrap)) / SUM(pt_length) * 100
     *   scrap = pt_entry rows with fid IS NULL AND bobbin_no IS NULL AND at least one scrap flag set
     *           (multiple_end OR scratch OR pt_scrap OR ztmd OR doc)
     * QC yield   = (SUM(bobbin_entries.fiber_length) - SUM(fiber_length where final_grade = 'FAIL'))
                    / SUM(fiber_length) * 100
     * Preform length (km) = preform weight (kg) * 37   (1 kg = 37 km)
     * Positions are km along the preform: spool start_length (draw_entry) + pt_entry.start_length
   ===================================================================== */

/* ---------------------------------------------------------------------
   1. fn_processspool_process
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_processspool_process(date, date);
DROP FUNCTION IF EXISTS public.fn_processspool_process(date, date, boolean);

CREATE FUNCTION public.fn_processspool_process(
    p_from         date DEFAULT NULL,
    p_to           date DEFAULT NULL,
    p_full_preform boolean DEFAULT false   -- true: whole preform (every spool of any preform drawn in the range), regardless of each spool's draw date
)
RETURNS TABLE (
    spool_id       varchar,
    spool_fid      varchar,
    preform_id     varchar,
    tower_no       varchar,
    draw_date      date,
    drawn_length   numeric,
    start_len      numeric,
    end_len        numeric,
    preform_weight numeric,
    preform_km     numeric,
    draw_flaw_len  numeric,
    pt_total_len   numeric,
    pt_scrap_len   numeric,
    qc_total_len   numeric,
    qc_fail_len    numeric,
    bobbins        integer,
    qc_bobbins     integer,
    draw_yield     numeric,
    pt_yield       numeric,
    qc_yield       numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH pf AS (   -- preforms that had any draw in the range (only used when p_full_preform)
        SELECT DISTINCT de.preform_id
        FROM public.draw_entry de
        WHERE (p_from IS NULL OR de.entry_date >= p_from)
          AND (p_to   IS NULL OR de.entry_date <= p_to)
    ),
    d AS (
        SELECT de.spool_id, de.spool_fid, de.preform_id, de.tower_no, de.entry_date,
               de.drawn_length, de.start_length, de.end_length
        FROM public.draw_entry de
        WHERE CASE
                WHEN p_full_preform
                    THEN de.preform_id IN (SELECT preform_id FROM pf)
                ELSE (p_from IS NULL OR de.entry_date >= p_from)
                 AND (p_to   IS NULL OR de.entry_date <= p_to)
              END
    ),
    fl AS (
        SELECT f.spool_id, SUM(COALESCE(f.defect_length, 0)) AS len
        FROM public.draw_flaw_details f
        WHERE f.spool_id IN (SELECT spool_id FROM d)
        GROUP BY f.spool_id
    ),
    pt AS (
        SELECT p.spool_id,
               SUM(COALESCE(p.pt_length, 0)) AS tot,
               SUM(CASE WHEN p.fid IS NULL AND p.bobbin_no IS NULL
                         AND (COALESCE(p.multiple_end, false) OR COALESCE(p.scratch, false)
                           OR COALESCE(p.pt_scrap, false) OR COALESCE(p.ztmd, false) OR COALESCE(p.doc, false))
                        THEN COALESCE(p.pt_length, 0) ELSE 0 END) AS scrap
        FROM public.pt_entry p
        WHERE p.spool_id IN (SELECT spool_id FROM d)
        GROUP BY p.spool_id
    ),
    kids AS (   -- bobbins created by rewinding: not counted
        SELECT DISTINCT r.bobbin_no
        FROM public.rewinding_entry r
        WHERE r.bobbin_no IS NOT NULL
          AND COALESCE(r.is_scrap, false) = false
          AND r.parent_bobbin_no IS NOT NULL
          AND r.bobbin_no <> r.parent_bobbin_no
    ),
    bb AS (
        SELECT b.spool_id,
               COUNT(*)::int AS n,
               COUNT(q.bobbin_no)::int AS nq,
               SUM(COALESCE(b.fiber_length, 0)) AS tot,
               SUM(CASE WHEN b.final_grade = 'FAIL' THEN COALESCE(b.fiber_length, 0) ELSE 0 END) AS fail
        FROM public.bobbin_entries b
        LEFT JOIN kids k ON k.bobbin_no = b.bobbin_no
        LEFT JOIN public.qc_entry q ON q.bobbin_no = b.bobbin_no
        WHERE b.spool_id IN (SELECT spool_id FROM d)
          AND k.bobbin_no IS NULL
        GROUP BY b.spool_id
    )
    SELECT d.spool_id::varchar, d.spool_fid::varchar, d.preform_id::varchar, d.tower_no::varchar,
           d.entry_date,
           d.drawn_length, d.start_length, d.end_length,
           pa.preform_weight,
           ROUND(pa.preform_weight * 37, 2),
           COALESCE(fl.len, 0),
           COALESCE(pt.tot, 0), COALESCE(pt.scrap, 0),
           COALESCE(bb.tot, 0), COALESCE(bb.fail, 0),
           COALESCE(bb.n, 0), COALESCE(bb.nq, 0),
           CASE WHEN COALESCE(d.drawn_length, 0) > 0
                THEN ROUND((d.drawn_length - COALESCE(fl.len, 0)) / d.drawn_length * 100, 2) END,
           CASE WHEN COALESCE(pt.tot, 0) > 0
                THEN ROUND((pt.tot - pt.scrap) / pt.tot * 100, 2) END,
           CASE WHEN COALESCE(bb.tot, 0) > 0
                THEN ROUND((bb.tot - bb.fail) / bb.tot * 100, 2) END
    FROM d
    LEFT JOIN fl ON fl.spool_id = d.spool_id
    LEFT JOIN pt ON pt.spool_id = d.spool_id
    LEFT JOIN bb ON bb.spool_id = d.spool_id
    LEFT JOIN LATERAL (
        SELECT x.preform_weight FROM public.preform_accept x
        WHERE x.preform_id = d.preform_id ORDER BY x.acceptance_id DESC LIMIT 1
    ) pa ON TRUE
    ORDER BY d.entry_date, d.preform_id, d.start_length NULLS LAST, d.spool_fid;
$$;


/* ---------------------------------------------------------------------
   2. fn_processbobbin_process
      qc = every numeric column of qc_entry as one json object (key = column name),
           so a new QC parameter appears without changing this function.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_processbobbin_process(date, date);
DROP FUNCTION IF EXISTS public.fn_processbobbin_process(date, date, boolean);

CREATE FUNCTION public.fn_processbobbin_process(
    p_from         date DEFAULT NULL,
    p_to           date DEFAULT NULL,
    p_full_preform boolean DEFAULT false   -- true: whole preform (every spool of any preform drawn in the range), regardless of each spool's draw date
)
RETURNS TABLE (
    bobbin_no    varchar,
    fid          varchar,
    spool_id     varchar,
    preform_id   varchar,
    tower_no     varchar,
    draw_date    date,
    fiber_length numeric,
    final_grade  varchar,
    pt_machine   integer,
    pt_date      date,
    pt_length    numeric,
    pt_start     numeric,
    pt_end       numeric,
    pos_start    numeric,
    pos_end      numeric,
    has_qc       boolean,
    qc           jsonb
)
LANGUAGE sql
STABLE
AS $$
    WITH pf AS (   -- preforms that had any draw in the range (only used when p_full_preform)
        SELECT DISTINCT de.preform_id
        FROM public.draw_entry de
        WHERE (p_from IS NULL OR de.entry_date >= p_from)
          AND (p_to   IS NULL OR de.entry_date <= p_to)
    ),
    d AS (
        SELECT de.spool_id, de.preform_id, de.tower_no, de.entry_date, de.start_length
        FROM public.draw_entry de
        WHERE CASE
                WHEN p_full_preform
                    THEN de.preform_id IN (SELECT preform_id FROM pf)
                ELSE (p_from IS NULL OR de.entry_date >= p_from)
                 AND (p_to   IS NULL OR de.entry_date <= p_to)
              END
    ),
    kids AS (
        SELECT DISTINCT r.bobbin_no
        FROM public.rewinding_entry r
        WHERE r.bobbin_no IS NOT NULL
          AND COALESCE(r.is_scrap, false) = false
          AND r.parent_bobbin_no IS NOT NULL
          AND r.bobbin_no <> r.parent_bobbin_no
    )
    SELECT b.bobbin_no::varchar, b.fid::varchar, b.spool_id::varchar, d.preform_id::varchar,
           d.tower_no::varchar, d.entry_date,
           b.fiber_length, b.final_grade::varchar, b.pt_machine_no, b.pt_date,
           pe.pt_length, pe.start_length, pe.end_length,
           CASE WHEN d.start_length IS NOT NULL AND pe.start_length IS NOT NULL
                THEN d.start_length + pe.start_length END,
           CASE WHEN d.start_length IS NOT NULL AND pe.end_length IS NOT NULL
                THEN d.start_length + pe.end_length END,
           (q.bobbin_no IS NOT NULL),
           COALESCE((
               SELECT jsonb_object_agg(e.key, e.value)
               FROM jsonb_each(to_jsonb(q)) e
               WHERE jsonb_typeof(e.value) = 'number'
           ), '{}'::jsonb)
    FROM public.bobbin_entries b
    JOIN d ON d.spool_id = b.spool_id
    LEFT JOIN kids k ON k.bobbin_no = b.bobbin_no
    LEFT JOIN public.qc_entry q ON q.bobbin_no = b.bobbin_no
    LEFT JOIN LATERAL (
        SELECT p.pt_length, p.start_length, p.end_length
        FROM public.pt_entry p
        WHERE p.bobbin_no = b.bobbin_no AND p.fid IS NOT NULL
        ORDER BY p.pt_entry_id
        LIMIT 1
    ) pe ON TRUE
    WHERE k.bobbin_no IS NULL
    ORDER BY d.entry_date, d.preform_id, d.start_length NULLS LAST, b.spool_id, pe.start_length NULLS LAST, b.bobbin_no;
$$;


/* ---------------------------------------------------------------------
   3. fn_processsegment_process
      DRAW_FLAW : draw_flaw_details  (pos1/pos2 inside the spool)
      PT_SCRAP  : pt_entry rows with no fid, no bobbin_no and a scrap flag (multiple_end / scratch / pt_scrap / ztmd / doc)
      start_pos/end_pos are km along the PREFORM (spool start + position in the spool)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_processsegment_process(date, date);
DROP FUNCTION IF EXISTS public.fn_processsegment_process(date, date, boolean);

CREATE FUNCTION public.fn_processsegment_process(
    p_from         date DEFAULT NULL,
    p_to           date DEFAULT NULL,
    p_full_preform boolean DEFAULT false   -- true: whole preform (every spool of any preform drawn in the range), regardless of each spool's draw date
)
RETURNS TABLE (
    seg_type   varchar,
    spool_id   varchar,
    preform_id varchar,
    start_pos  numeric,
    end_pos    numeric,
    seg_len    numeric,
    cut_len    numeric,   -- DRAW_FLAW: actual_cutting (defect_length + 100m); PT_SCRAP: NULL
    note       varchar
)
LANGUAGE sql
STABLE
AS $$
    WITH pf AS (   -- preforms that had any draw in the range (only used when p_full_preform)
        SELECT DISTINCT de.preform_id
        FROM public.draw_entry de
        WHERE (p_from IS NULL OR de.entry_date >= p_from)
          AND (p_to   IS NULL OR de.entry_date <= p_to)
    ),
    d AS (
        SELECT de.spool_id, de.preform_id, de.start_length
        FROM public.draw_entry de
        WHERE CASE
                WHEN p_full_preform
                    THEN de.preform_id IN (SELECT preform_id FROM pf)
                ELSE (p_from IS NULL OR de.entry_date >= p_from)
                 AND (p_to   IS NULL OR de.entry_date <= p_to)
              END
    )
    SELECT 'DRAW_FLAW'::varchar, f.spool_id::varchar, d.preform_id::varchar,
           CASE WHEN d.start_length IS NOT NULL AND f.pos1 IS NOT NULL THEN d.start_length + f.pos1 END,
           CASE WHEN d.start_length IS NOT NULL AND f.pos2 IS NOT NULL THEN d.start_length + f.pos2 END,
           f.defect_length,
           COALESCE(f.actual_cutting, COALESCE(f.defect_length, 0) + 0.1),
           LEFT(f.reason, 100)::varchar
    FROM public.draw_flaw_details f
    JOIN d ON d.spool_id = f.spool_id
    UNION ALL
    SELECT 'PT_SCRAP'::varchar, p.spool_id::varchar, d.preform_id::varchar,
           CASE WHEN d.start_length IS NOT NULL AND p.start_length IS NOT NULL THEN d.start_length + p.start_length END,
           CASE WHEN d.start_length IS NOT NULL AND p.end_length IS NOT NULL THEN d.start_length + p.end_length END,
           p.pt_length,
           NULL::numeric,
           LEFT(COALESCE(p.pt_scrap_reason, p.rejection_reason, ''), 100)::varchar
    FROM public.pt_entry p
    JOIN d ON d.spool_id = p.spool_id
    WHERE p.fid IS NULL AND p.bobbin_no IS NULL
      AND (COALESCE(p.multiple_end, false) OR COALESCE(p.scratch, false)
        OR COALESCE(p.pt_scrap, false) OR COALESCE(p.ztmd, false) OR COALESCE(p.doc, false));
$$;
