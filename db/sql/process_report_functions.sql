/* =====================================================================
   PROCESS REPORT - store functions (PostgreSQL)           naming: fn_<name>_process

   Safe to re-run: every function is DROP IF EXISTS + CREATE. Read-only:
   none of these functions writes data.

   COMMON PARAMETERS (all optional, default NULL):
     p_from, p_to     date range. Either one may be omitted (open ended).
     p_preform_id     only this preform
     p_spool_id       only this spool
     p_bobbin_no      only the spool this bobbin belongs to (bobbin fn: only the bobbin)
     p_tower          only this draw tower (draw_entry.tower_no)
     p_pt_machine     only spools/bobbins that went through this PT machine
     p_mode           'ACTIVITY' (default) | 'COHORT'

   HOW THE DATE RANGE WORKS
     No dates                -> no date filter at all (full life of whatever is selected;
                                with no ids either, everything).
     Dates, ACTIVITY mode    -> every stage is counted on its OWN date:
                                  draw        draw_entry.entry_date
                                  draw flaws  draw_flaw_details.entry_date
                                  draw breaks draw_break_analysis.created_at
                                  PT          pt_entry.created_at
                                  PT flaws    pt_flaw_details.entry_date
                                  graded      bobbin_entries.final_grade_date
                                  pending QC  bobbin_entries.pt_date (bobbins with no grade yet)
                                  rewinding   rewinding_entry.entry_date
                                  coloring    coloring_entry.entry_date
                                  QC out      qc_out.out_date
                                  dispatch    bobbin_entries.dispatched_date
                                Rewinding/coloring/QC out/dispatch are attached to the
                                spool/preform of the bobbin they belong to (parent bobbin).
                                Only spools that had some activity in the range are returned.
     Dates, COHORT mode      -> take the spools DRAWN in the range (draw_entry.entry_date)
                                and follow them through every later stage with no date limit.

   UNITS: lengths are in the units stored in the tables (km).
   GRADE: qc_entry_temp.final_grade, else qc_entry_temp.temp_grade, else
          bobbin_entries.final_grade / temp_grade.
   REWOUND PARENTS: a bobbin that was graded REW and has been rewound
          (qc_entry_temp.is_rew_done = true) is left out of the grade totals, because
          its km now live in its child bobbin(s). This avoids counting the same fibre twice.
   ===================================================================== */


/* ---------------------------------------------------------------------
   1. fn_spool_process  - one row per spool (this is also the base used by
      fn_preform_process, fn_overview_process and fn_gradesummary_process)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_spool_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_spool_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id       varchar,
    spool_id         varchar,
    spool_fid        varchar,
    tower_no         varchar,
    draw_date        date,
    shift            varchar,
    spool_start_len  numeric,
    spool_end_len    numeric,
    -- draw
    draw_km          numeric,
    draw_end_scrap   numeric,
    draw_breaks      bigint,
    dflaw_count      bigint,
    dflaw_len        numeric,
    dflaw_cut        numeric,
    -- proof test
    pt_entries       bigint,
    pt_total_km      numeric,
    pt_good_km       numeric,
    pt_scrap_km      numeric,
    pt_bobbins       bigint,
    pt_breaks        bigint,
    pflaw_count      bigint,
    pflaw_len        numeric,
    pflaw_cut        numeric,
    pflaw_pending    bigint,
    -- QC grades
    gr_bobbins       bigint,
    gr_km            numeric,
    ok_bobbins       bigint,
    ok_km            numeric,
    rew_bobbins      bigint,
    rew_km           numeric,
    fail_bobbins     bigint,
    fail_km          numeric,
    pend_bobbins     bigint,
    pend_km          numeric,
    grade_km         jsonb,
    grade_bobbins    jsonb,
    -- rewinding (attached to the parent bobbin's spool)
    rew_entries      bigint,
    rew_parents      bigint,
    rew_children     bigint,
    rew_out_km       numeric,
    rew_scrap_km     numeric,
    -- coloring
    col_entries      bigint,
    col_bobbins      bigint,
    col_out_km       numeric,
    col_scrap_km     numeric,
    -- QC out / dispatch
    qo_bobbins       bigint,
    qo_km            numeric,
    dsp_bobbins      bigint,
    dsp_km           numeric
)
LANGUAGE plpgsql
STABLE
AS $$
#variable_conflict use_column
DECLARE
    v_range boolean := (p_from IS NOT NULL OR p_to IS NOT NULL);
    v_from  date    := COALESCE(p_from, DATE '1900-01-01');
    v_to    date    := COALESCE(p_to,   DATE '2999-12-31');
    v_coh   boolean := (UPPER(COALESCE(p_mode, 'ACTIVITY')) = 'COHORT');
    v_act   boolean;
    v_spool varchar := p_spool_id;
BEGIN
    v_act := v_range AND NOT v_coh;

    -- a bobbin selects its spool
    IF p_bobbin_no IS NOT NULL THEN
        SELECT be.spool_id INTO v_spool
        FROM public.bobbin_entries be
        WHERE be.bobbin_no = p_bobbin_no
        LIMIT 1;

        IF v_spool IS NULL THEN RETURN; END IF;
        IF p_spool_id IS NOT NULL AND p_spool_id <> v_spool THEN RETURN; END IF;
    END IF;

    RETURN QUERY
    WITH
    /* spools in scope (id / tower / machine filters; in COHORT mode also the draw date) */
    ss AS (
        SELECT de.spool_id, de.preform_id, de.spool_fid, de.tower_no, de.entry_date,
               de.shift, de.start_length, de.end_length, de.drawn_length,
               COALESCE(de.top_end_scrap, 0) + COALESCE(de.bottom_end_scrap, 0) AS end_scrap
        FROM public.draw_entry de
        WHERE (p_preform_id IS NULL OR de.preform_id = p_preform_id)
          AND (v_spool      IS NULL OR de.spool_id   = v_spool)
          AND (p_tower      IS NULL OR de.tower_no   = p_tower)
          AND (p_pt_machine IS NULL OR EXISTS (
                  SELECT 1 FROM public.pt_entry x
                  WHERE x.spool_id = de.spool_id AND x.pt_machine = p_pt_machine))
          AND (NOT (v_range AND v_coh) OR de.entry_date BETWEEN v_from AND v_to)
    ),
    /* draw breaks */
    dbrk AS (
        SELECT s.spool_id, COUNT(*) AS n
        FROM public.draw_break_analysis ba
        JOIN ss s ON s.spool_fid = ba.fiber_id
        WHERE (NOT v_act OR ba.created_at::date BETWEEN v_from AND v_to)
        GROUP BY s.spool_id
    ),
    /* draw flaws */
    dfl AS (
        SELECT d.spool_id, COUNT(*) AS n,
               COALESCE(SUM(d.defect_length), 0)  AS len,
               COALESCE(SUM(d.actual_cutting), 0) AS cut
        FROM public.draw_flaw_details d
        JOIN ss s ON s.spool_id = d.spool_id
        WHERE (NOT v_act OR d.entry_date BETWEEN v_from AND v_to)
        GROUP BY d.spool_id
    ),
    /* proof test (fid IS NULL = PT scrap, same rule the existing reports use) */
    pt AS (
        SELECT pe.spool_id,
               COUNT(*)                                                         AS entries,
               COALESCE(SUM(pe.pt_length), 0)                                   AS total_km,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NOT NULL), 0) AS good_km,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NULL), 0)     AS scrap_km,
               COUNT(*) FILTER (WHERE pe.fid IS NOT NULL)                       AS bobbins,
               COUNT(*) FILTER (WHERE pe.is_break = TRUE AND pe.fid IS NOT NULL) AS breaks
        FROM public.pt_entry pe
        JOIN ss s ON s.spool_id = pe.spool_id
        WHERE (p_pt_machine IS NULL OR pe.pt_machine = p_pt_machine)
          AND (NOT v_act OR pe.created_at::date BETWEEN v_from AND v_to)
        GROUP BY pe.spool_id
    ),
    /* PT flaws */
    pfl AS (
        SELECT f.spool_id, COUNT(*) AS n,
               COALESCE(SUM(f.defect_length), 0)  AS len,
               COALESCE(SUM(f.actual_cutting), 0) AS cut,
               COUNT(*) FILTER (WHERE UPPER(COALESCE(f.status, '')) = 'PENDING') AS pending
        FROM public.pt_flaw_details f
        JOIN ss s ON s.spool_id = f.spool_id
        WHERE (NOT v_act OR f.entry_date BETWEEN v_from AND v_to)
        GROUP BY f.spool_id
    ),
    /* every bobbin of the scoped spools with its grade */
    bb AS (
        SELECT be.spool_id, be.bobbin_no, be.fiber_length, be.pt_date, be.final_grade_date,
               COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                        NULLIF(be.final_grade, ''), NULLIF(be.temp_grade, '')) AS g,
               COALESCE(qt.is_rew_done, FALSE) AS consumed
        FROM public.bobbin_entries be
        JOIN ss s ON s.spool_id = be.spool_id
        LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
        WHERE (p_pt_machine IS NULL OR be.pt_machine_no = p_pt_machine)
    ),
    gr_g AS (
        SELECT b.spool_id, b.g, COUNT(*) AS n, COALESCE(SUM(b.fiber_length), 0) AS km
        FROM bb b
        WHERE b.g IS NOT NULL
          AND NOT b.consumed
          AND (NOT v_act OR b.final_grade_date::date BETWEEN v_from AND v_to)
        GROUP BY b.spool_id, b.g
    ),
    gr AS (
        SELECT g.spool_id,
               SUM(g.n)  AS n,  SUM(g.km) AS km,
               SUM(g.n)  FILTER (WHERE UPPER(g.g) NOT IN ('REW', 'FAIL')) AS ok_n,
               SUM(g.km) FILTER (WHERE UPPER(g.g) NOT IN ('REW', 'FAIL')) AS ok_km,
               SUM(g.n)  FILTER (WHERE UPPER(g.g) = 'REW')  AS rew_n,
               SUM(g.km) FILTER (WHERE UPPER(g.g) = 'REW')  AS rew_km,
               SUM(g.n)  FILTER (WHERE UPPER(g.g) = 'FAIL') AS fail_n,
               SUM(g.km) FILTER (WHERE UPPER(g.g) = 'FAIL') AS fail_km,
               jsonb_object_agg(g.g, ROUND(g.km, 3)) AS grade_km,
               jsonb_object_agg(g.g, g.n)            AS grade_n
        FROM gr_g g
        GROUP BY g.spool_id
    ),
    pend AS (
        SELECT b.spool_id, COUNT(*) AS n, COALESCE(SUM(b.fiber_length), 0) AS km
        FROM bb b
        WHERE b.g IS NULL
          AND (NOT v_act OR b.pt_date BETWEEN v_from AND v_to)
        GROUP BY b.spool_id
    ),
    /* rewinding: parent bobbin -> its spool */
    rw AS (
        SELECT pb.spool_id,
               COUNT(*)                                                         AS entries,
               COUNT(DISTINCT COALESCE(re.parent_bobbin_no, re.bobbin_no))       AS parents,
               COUNT(*) FILTER (WHERE NOT COALESCE(re.is_scrap, FALSE))         AS children,
               COALESCE(SUM(re.fiber_length) FILTER (WHERE NOT COALESCE(re.is_scrap, FALSE)), 0) AS out_km,
               COALESCE(SUM(re.fiber_length) FILTER (WHERE COALESCE(re.is_scrap, FALSE)), 0)     AS scrap_km
        FROM public.rewinding_entry re
        JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(re.parent_bobbin_no, re.bobbin_no)
        JOIN ss s ON s.spool_id = pb.spool_id
        WHERE (NOT v_act OR re.entry_date BETWEEN v_from AND v_to)
        GROUP BY pb.spool_id
    ),
    /* coloring: parent bobbin -> its spool */
    cl AS (
        SELECT pb.spool_id,
               COUNT(*)                                                         AS entries,
               COUNT(DISTINCT COALESCE(ce.parent_bobbin_no, ce.bobbin_no))      AS bobbins,
               COALESCE(SUM(ce.fiber_length) FILTER (WHERE NOT COALESCE(ce.is_scrap, FALSE)), 0) AS out_km,
               COALESCE(SUM(ce.fiber_length) FILTER (WHERE COALESCE(ce.is_scrap, FALSE)), 0)     AS scrap_km
        FROM public.coloring_entry ce
        JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(ce.parent_bobbin_no, ce.bobbin_no)
        JOIN ss s ON s.spool_id = pb.spool_id
        WHERE (NOT v_act OR ce.entry_date BETWEEN v_from AND v_to)
        GROUP BY pb.spool_id
    ),
    /* QC out */
    qo AS (
        SELECT be.spool_id, COUNT(*) AS n, COALESCE(SUM(q.fiber_length), 0) AS km
        FROM public.qc_out q
        JOIN public.bobbin_entries be ON be.bobbin_no = q.bobbin_no
        JOIN ss s ON s.spool_id = be.spool_id
        WHERE (NOT v_act OR q.out_date BETWEEN v_from AND v_to)
        GROUP BY be.spool_id
    ),
    /* dispatch */
    dsp AS (
        SELECT be.spool_id, COUNT(*) AS n, COALESCE(SUM(be.fiber_length), 0) AS km
        FROM public.bobbin_entries be
        JOIN ss s ON s.spool_id = be.spool_id
        WHERE be.dispatch_status = 'YES'
          AND (NOT v_act OR be.dispatched_date::date BETWEEN v_from AND v_to)
        GROUP BY be.spool_id
    )
    SELECT
        s.preform_id::varchar,
        s.spool_id::varchar,
        s.spool_fid::varchar,
        s.tower_no::varchar,
        s.entry_date,
        s.shift::varchar,
        s.start_length,
        s.end_length,
        -- draw: counted only when the draw date is inside the range (ACTIVITY mode)
        CASE WHEN NOT v_act OR s.entry_date BETWEEN v_from AND v_to
             THEN COALESCE(s.drawn_length, 0) ELSE 0 END::numeric,
        CASE WHEN NOT v_act OR s.entry_date BETWEEN v_from AND v_to
             THEN s.end_scrap ELSE 0 END::numeric,
        COALESCE(dbrk.n, 0)::bigint,
        COALESCE(dfl.n, 0)::bigint,
        COALESCE(dfl.len, 0)::numeric,
        COALESCE(dfl.cut, 0)::numeric,
        COALESCE(pt.entries, 0)::bigint,
        COALESCE(pt.total_km, 0)::numeric,
        COALESCE(pt.good_km, 0)::numeric,
        COALESCE(pt.scrap_km, 0)::numeric,
        COALESCE(pt.bobbins, 0)::bigint,
        COALESCE(pt.breaks, 0)::bigint,
        COALESCE(pfl.n, 0)::bigint,
        COALESCE(pfl.len, 0)::numeric,
        COALESCE(pfl.cut, 0)::numeric,
        COALESCE(pfl.pending, 0)::bigint,
        COALESCE(gr.n, 0)::bigint,
        ROUND(COALESCE(gr.km, 0), 3)::numeric,
        COALESCE(gr.ok_n, 0)::bigint,
        ROUND(COALESCE(gr.ok_km, 0), 3)::numeric,
        COALESCE(gr.rew_n, 0)::bigint,
        ROUND(COALESCE(gr.rew_km, 0), 3)::numeric,
        COALESCE(gr.fail_n, 0)::bigint,
        ROUND(COALESCE(gr.fail_km, 0), 3)::numeric,
        COALESCE(pend.n, 0)::bigint,
        ROUND(COALESCE(pend.km, 0), 3)::numeric,
        COALESCE(gr.grade_km, '{}'::jsonb),
        COALESCE(gr.grade_n,  '{}'::jsonb),
        COALESCE(rw.entries, 0)::bigint,
        COALESCE(rw.parents, 0)::bigint,
        COALESCE(rw.children, 0)::bigint,
        COALESCE(rw.out_km, 0)::numeric,
        COALESCE(rw.scrap_km, 0)::numeric,
        COALESCE(cl.entries, 0)::bigint,
        COALESCE(cl.bobbins, 0)::bigint,
        COALESCE(cl.out_km, 0)::numeric,
        COALESCE(cl.scrap_km, 0)::numeric,
        COALESCE(qo.n, 0)::bigint,
        COALESCE(qo.km, 0)::numeric,
        COALESCE(dsp.n, 0)::bigint,
        COALESCE(dsp.km, 0)::numeric
    FROM ss s
    LEFT JOIN dbrk ON dbrk.spool_id = s.spool_id
    LEFT JOIN dfl  ON dfl.spool_id  = s.spool_id
    LEFT JOIN pt   ON pt.spool_id   = s.spool_id
    LEFT JOIN pfl  ON pfl.spool_id  = s.spool_id
    LEFT JOIN gr   ON gr.spool_id   = s.spool_id
    LEFT JOIN pend ON pend.spool_id = s.spool_id
    LEFT JOIN rw   ON rw.spool_id   = s.spool_id
    LEFT JOIN cl   ON cl.spool_id   = s.spool_id
    LEFT JOIN qo   ON qo.spool_id   = s.spool_id
    LEFT JOIN dsp  ON dsp.spool_id  = s.spool_id
    WHERE NOT v_act
       OR s.entry_date BETWEEN v_from AND v_to
       OR dbrk.spool_id IS NOT NULL OR dfl.spool_id IS NOT NULL
       OR pt.spool_id   IS NOT NULL OR pfl.spool_id IS NOT NULL
       OR gr.spool_id   IS NOT NULL OR pend.spool_id IS NOT NULL
       OR rw.spool_id   IS NOT NULL OR cl.spool_id  IS NOT NULL
       OR qo.spool_id   IS NOT NULL OR dsp.spool_id IS NOT NULL
    ORDER BY s.preform_id, s.spool_fid, s.spool_id;
END;
$$;

COMMENT ON FUNCTION public.fn_spool_process(date, date, varchar, varchar, varchar, varchar, integer, varchar)
    IS 'Process report: one row per spool with draw, PT, flaw, QC grade, rewinding, coloring, QC-out and dispatch figures.';


/* ---------------------------------------------------------------------
   2. fn_preform_process - one row per preform (sum of its spools)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_preform_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_preform_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id      varchar,
    preform_weight  numeric,
    drawing_length  numeric,
    towers          text,
    spools          bigint,
    draw_km         numeric,
    draw_end_scrap  numeric,
    draw_breaks     bigint,
    dflaw_count     bigint,
    dflaw_cut       numeric,
    pt_total_km     numeric,
    pt_good_km      numeric,
    pt_scrap_km     numeric,
    pt_bobbins      bigint,
    pt_breaks       bigint,
    pflaw_count     bigint,
    pflaw_cut       numeric,
    pflaw_pending   bigint,
    gr_bobbins      bigint,
    gr_km           numeric,
    ok_bobbins      bigint,
    ok_km           numeric,
    rew_bobbins     bigint,
    rew_km          numeric,
    fail_bobbins    bigint,
    fail_km         numeric,
    pend_bobbins    bigint,
    pend_km         numeric,
    grade_km        jsonb,
    grade_bobbins   jsonb,
    rew_entries     bigint,
    rew_parents     bigint,
    rew_children    bigint,
    rew_out_km      numeric,
    rew_scrap_km    numeric,
    col_entries     bigint,
    col_bobbins     bigint,
    col_out_km      numeric,
    col_scrap_km    numeric,
    qo_bobbins      bigint,
    qo_km           numeric,
    dsp_bobbins     bigint,
    dsp_km          numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH b AS (
        SELECT * FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id,
                                              p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    gk AS (
        SELECT b.preform_id, e.key, SUM(e.value::numeric) AS v
        FROM b, jsonb_each_text(b.grade_km) e
        GROUP BY b.preform_id, e.key
    ),
    gn AS (
        SELECT b.preform_id, e.key, SUM(e.value::numeric) AS v
        FROM b, jsonb_each_text(b.grade_bobbins) e
        GROUP BY b.preform_id, e.key
    ),
    gk_p AS (SELECT preform_id, jsonb_object_agg(key, ROUND(v, 3)) AS j FROM gk GROUP BY preform_id),
    gn_p AS (SELECT preform_id, jsonb_object_agg(key, v)            AS j FROM gn GROUP BY preform_id),
    agg AS (
        SELECT b.preform_id,
               string_agg(DISTINCT b.tower_no, ', ' ORDER BY b.tower_no) AS towers,
               COUNT(*)                AS spools,
               SUM(b.draw_km)          AS draw_km,
               SUM(b.draw_end_scrap)   AS draw_end_scrap,
               SUM(b.draw_breaks)      AS draw_breaks,
               SUM(b.dflaw_count)      AS dflaw_count,
               SUM(b.dflaw_cut)        AS dflaw_cut,
               SUM(b.pt_total_km)      AS pt_total_km,
               SUM(b.pt_good_km)       AS pt_good_km,
               SUM(b.pt_scrap_km)      AS pt_scrap_km,
               SUM(b.pt_bobbins)       AS pt_bobbins,
               SUM(b.pt_breaks)        AS pt_breaks,
               SUM(b.pflaw_count)      AS pflaw_count,
               SUM(b.pflaw_cut)        AS pflaw_cut,
               SUM(b.pflaw_pending)    AS pflaw_pending,
               SUM(b.gr_bobbins)       AS gr_bobbins,
               SUM(b.gr_km)            AS gr_km,
               SUM(b.ok_bobbins)       AS ok_bobbins,
               SUM(b.ok_km)            AS ok_km,
               SUM(b.rew_bobbins)      AS rew_bobbins,
               SUM(b.rew_km)           AS rew_km,
               SUM(b.fail_bobbins)     AS fail_bobbins,
               SUM(b.fail_km)          AS fail_km,
               SUM(b.pend_bobbins)     AS pend_bobbins,
               SUM(b.pend_km)          AS pend_km,
               SUM(b.rew_entries)      AS rew_entries,
               SUM(b.rew_parents)      AS rew_parents,
               SUM(b.rew_children)     AS rew_children,
               SUM(b.rew_out_km)       AS rew_out_km,
               SUM(b.rew_scrap_km)     AS rew_scrap_km,
               SUM(b.col_entries)      AS col_entries,
               SUM(b.col_bobbins)      AS col_bobbins,
               SUM(b.col_out_km)       AS col_out_km,
               SUM(b.col_scrap_km)     AS col_scrap_km,
               SUM(b.qo_bobbins)       AS qo_bobbins,
               SUM(b.qo_km)            AS qo_km,
               SUM(b.dsp_bobbins)      AS dsp_bobbins,
               SUM(b.dsp_km)           AS dsp_km
        FROM b
        GROUP BY b.preform_id
    )
    SELECT a.preform_id,
           pa.preform_weight,
           pa.drawing_length,
           a.towers,
           a.spools,
           a.draw_km, a.draw_end_scrap, a.draw_breaks, a.dflaw_count, a.dflaw_cut,
           a.pt_total_km, a.pt_good_km, a.pt_scrap_km, a.pt_bobbins, a.pt_breaks,
           a.pflaw_count, a.pflaw_cut, a.pflaw_pending,
           a.gr_bobbins, a.gr_km, a.ok_bobbins, a.ok_km, a.rew_bobbins, a.rew_km,
           a.fail_bobbins, a.fail_km, a.pend_bobbins, a.pend_km,
           COALESCE(gk_p.j, '{}'::jsonb),
           COALESCE(gn_p.j, '{}'::jsonb),
           a.rew_entries, a.rew_parents, a.rew_children, a.rew_out_km, a.rew_scrap_km,
           a.col_entries, a.col_bobbins, a.col_out_km, a.col_scrap_km,
           a.qo_bobbins, a.qo_km, a.dsp_bobbins, a.dsp_km
    FROM agg a
    LEFT JOIN gk_p ON gk_p.preform_id = a.preform_id
    LEFT JOIN gn_p ON gn_p.preform_id = a.preform_id
    LEFT JOIN LATERAL (
        SELECT x.preform_weight, x.drawing_length
        FROM public.preform_accept x
        WHERE x.preform_id = a.preform_id
        ORDER BY x.acceptance_id DESC
        LIMIT 1
    ) pa ON TRUE
    ORDER BY a.preform_id;
$$;

COMMENT ON FUNCTION public.fn_preform_process(date, date, varchar, varchar, varchar, varchar, integer, varchar)
    IS 'Process report: one row per preform (totals of its spools) with grade-wise km as JSON.';


/* ---------------------------------------------------------------------
   3. fn_overview_process - ONE row of header totals for the whole selection
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_overview_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_overview_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preforms        bigint,
    spools          bigint,
    draw_km         numeric,
    draw_end_scrap  numeric,
    draw_breaks     bigint,
    dflaw_count     bigint,
    dflaw_cut       numeric,
    pt_total_km     numeric,
    pt_good_km      numeric,
    pt_scrap_km     numeric,
    pt_bobbins      bigint,
    pt_breaks       bigint,
    pflaw_count     bigint,
    pflaw_cut       numeric,
    pflaw_pending   bigint,
    gr_bobbins      bigint,
    gr_km           numeric,
    ok_bobbins      bigint,
    ok_km           numeric,
    rew_bobbins     bigint,
    rew_km          numeric,
    fail_bobbins    bigint,
    fail_km         numeric,
    pend_bobbins    bigint,
    pend_km         numeric,
    grade_km        jsonb,
    grade_bobbins   jsonb,
    rew_entries     bigint,
    rew_parents     bigint,
    rew_children    bigint,
    rew_out_km      numeric,
    rew_scrap_km    numeric,
    col_entries     bigint,
    col_bobbins     bigint,
    col_out_km      numeric,
    col_scrap_km    numeric,
    qo_bobbins      bigint,
    qo_km           numeric,
    dsp_bobbins     bigint,
    dsp_km          numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH b AS (
        SELECT * FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id,
                                              p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    gk AS (
        SELECT e.key, SUM(e.value::numeric) AS v
        FROM b, jsonb_each_text(b.grade_km) e GROUP BY e.key
    ),
    gn AS (
        SELECT e.key, SUM(e.value::numeric) AS v
        FROM b, jsonb_each_text(b.grade_bobbins) e GROUP BY e.key
    )
    SELECT
        COUNT(DISTINCT b.preform_id)::bigint,
        COUNT(*)::bigint,
        COALESCE(SUM(b.draw_km), 0),
        COALESCE(SUM(b.draw_end_scrap), 0),
        COALESCE(SUM(b.draw_breaks), 0)::bigint,
        COALESCE(SUM(b.dflaw_count), 0)::bigint,
        COALESCE(SUM(b.dflaw_cut), 0),
        COALESCE(SUM(b.pt_total_km), 0),
        COALESCE(SUM(b.pt_good_km), 0),
        COALESCE(SUM(b.pt_scrap_km), 0),
        COALESCE(SUM(b.pt_bobbins), 0)::bigint,
        COALESCE(SUM(b.pt_breaks), 0)::bigint,
        COALESCE(SUM(b.pflaw_count), 0)::bigint,
        COALESCE(SUM(b.pflaw_cut), 0),
        COALESCE(SUM(b.pflaw_pending), 0)::bigint,
        COALESCE(SUM(b.gr_bobbins), 0)::bigint,
        COALESCE(SUM(b.gr_km), 0),
        COALESCE(SUM(b.ok_bobbins), 0)::bigint,
        COALESCE(SUM(b.ok_km), 0),
        COALESCE(SUM(b.rew_bobbins), 0)::bigint,
        COALESCE(SUM(b.rew_km), 0),
        COALESCE(SUM(b.fail_bobbins), 0)::bigint,
        COALESCE(SUM(b.fail_km), 0),
        COALESCE(SUM(b.pend_bobbins), 0)::bigint,
        COALESCE(SUM(b.pend_km), 0),
        COALESCE((SELECT jsonb_object_agg(gk.key, ROUND(gk.v, 3)) FROM gk), '{}'::jsonb),
        COALESCE((SELECT jsonb_object_agg(gn.key, gn.v)           FROM gn), '{}'::jsonb),
        COALESCE(SUM(b.rew_entries), 0)::bigint,
        COALESCE(SUM(b.rew_parents), 0)::bigint,
        COALESCE(SUM(b.rew_children), 0)::bigint,
        COALESCE(SUM(b.rew_out_km), 0),
        COALESCE(SUM(b.rew_scrap_km), 0),
        COALESCE(SUM(b.col_entries), 0)::bigint,
        COALESCE(SUM(b.col_bobbins), 0)::bigint,
        COALESCE(SUM(b.col_out_km), 0),
        COALESCE(SUM(b.col_scrap_km), 0),
        COALESCE(SUM(b.qo_bobbins), 0)::bigint,
        COALESCE(SUM(b.qo_km), 0),
        COALESCE(SUM(b.dsp_bobbins), 0)::bigint,
        COALESCE(SUM(b.dsp_km), 0)
    FROM b;
$$;

COMMENT ON FUNCTION public.fn_overview_process(date, date, varchar, varchar, varchar, varchar, integer, varchar)
    IS 'Process report: one row of header totals for the selected range / preform / spool.';


/* ---------------------------------------------------------------------
   4. fn_gradesummary_process - km and bobbins per grade (plus PENDING)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_gradesummary_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_gradesummary_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    grade    text,
    bobbins  bigint,
    km       numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH b AS (
        SELECT * FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id,
                                              p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    gk AS (
        SELECT e.key AS grade, SUM(e.value::numeric) AS km
        FROM b, jsonb_each_text(b.grade_km) e GROUP BY e.key
    ),
    gn AS (
        SELECT e.key AS grade, SUM(e.value::numeric) AS n
        FROM b, jsonb_each_text(b.grade_bobbins) e GROUP BY e.key
    )
    SELECT gk.grade::text, COALESCE(gn.n, 0)::bigint, ROUND(gk.km, 3)
    FROM gk LEFT JOIN gn ON gn.grade = gk.grade
    UNION ALL
    SELECT 'PENDING'::text, COALESCE(SUM(b.pend_bobbins), 0)::bigint, ROUND(COALESCE(SUM(b.pend_km), 0), 3)
    FROM b
    ORDER BY 3 DESC;
$$;

COMMENT ON FUNCTION public.fn_gradesummary_process(date, date, varchar, varchar, varchar, varchar, integer, varchar)
    IS 'Process report: km and bobbin count per grade (PENDING = bobbins with no grade yet).';


/* ---------------------------------------------------------------------
   5. fn_bobbin_process - one row per bobbin of the selected spools
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_bobbin_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_bobbin_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id        varchar,
    spool_id          varchar,
    bobbin_no         varchar,
    fid               varchar,
    fiber_length      numeric,
    tower_no          integer,
    pt_machine_no     integer,
    drawn_date        date,
    pt_date           date,
    grade             varchar,
    final_grade_date  date,
    qc_status         varchar,
    rew_status        text,       -- NULL / REW PENDING / REW DONE
    parent_bobbin_no  varchar,    -- set when this bobbin was made by rewinding / coloring
    created_by        text,       -- REWINDING / COLORING / NULL (original PT bobbin)
    fiber_color       varchar,
    qc_out_date       date,
    dispatch_status   varchar,
    dispatched_date   date
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        be.preform_id::varchar,
        be.spool_id::varchar,
        be.bobbin_no::varchar,
        be.fid::varchar,
        be.fiber_length,
        be.tower_no,
        be.pt_machine_no,
        be.drawn_date,
        be.pt_date,
        COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                 NULLIF(be.final_grade, ''), NULLIF(be.temp_grade, ''))::varchar,
        be.final_grade_date::date,
        qt.status::varchar,
        CASE WHEN UPPER(COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                                 NULLIF(be.final_grade, ''), '')) = 'REW'
             THEN CASE WHEN COALESCE(qt.is_rew_done, FALSE) THEN 'REW DONE' ELSE 'REW PENDING' END
        END,
        COALESCE(rw.parent_bobbin_no, cl.parent_bobbin_no)::varchar,
        CASE WHEN rw.parent_bobbin_no IS NOT NULL THEN 'REWINDING'
             WHEN cl.parent_bobbin_no IS NOT NULL THEN 'COLORING' END,
        be.fiber_color::varchar,
        qo.out_date,
        be.dispatch_status::varchar,
        be.dispatched_date::date
    FROM (SELECT DISTINCT s.spool_id
          FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id,
                                       p_bobbin_no, p_tower, p_pt_machine, p_mode) s) sc
    JOIN public.bobbin_entries be ON be.spool_id = sc.spool_id
    LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
    LEFT JOIN LATERAL (
        SELECT r.parent_bobbin_no FROM public.rewinding_entry r
        WHERE r.bobbin_no = be.bobbin_no AND r.parent_bobbin_no IS NOT NULL
          AND r.parent_bobbin_no <> r.bobbin_no
        ORDER BY r.created_at LIMIT 1) rw ON TRUE
    LEFT JOIN LATERAL (
        SELECT c.parent_bobbin_no FROM public.coloring_entry c
        WHERE c.bobbin_no = be.bobbin_no AND c.parent_bobbin_no IS NOT NULL
          AND c.parent_bobbin_no <> c.bobbin_no
        ORDER BY c.created_at LIMIT 1) cl ON TRUE
    LEFT JOIN LATERAL (
        SELECT MAX(q.out_date) AS out_date FROM public.qc_out q
        WHERE q.bobbin_no = be.bobbin_no) qo ON TRUE
    WHERE (p_bobbin_no IS NULL OR be.bobbin_no = p_bobbin_no)
      AND (p_pt_machine IS NULL OR be.pt_machine_no = p_pt_machine)
    ORDER BY be.preform_id, be.spool_id, be.bobbin_no;
$$;

COMMENT ON FUNCTION public.fn_bobbin_process(date, date, varchar, varchar, varchar, varchar, integer, varchar)
    IS 'Process report: one row per bobbin of the selected spools with grade, rewind/coloring link, QC-out and dispatch.';


/* =====================================================================
   PART 2  - helper, trend, tower / PT machine views, traces, length map,
             Excel (export) functions
   Same parameters and date rules as Part 1.
   ===================================================================== */

/* ---------------------------------------------------------------------
   6. fn_scopespools_process - helper: the spools a selection refers to.
      (id / tower / PT-machine filters; COHORT mode also limits to spools drawn in the range)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_scopespools_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_scopespools_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    spool_id      varchar,
    preform_id    varchar,
    spool_fid     varchar,
    tower_no      varchar,
    entry_date    date,
    drawn_length  numeric,
    start_length  numeric,
    end_length    numeric
)
LANGUAGE sql
STABLE
AS $$
    SELECT de.spool_id::varchar, de.preform_id::varchar, de.spool_fid::varchar, de.tower_no::varchar,
           de.entry_date, de.drawn_length, de.start_length, de.end_length
    FROM public.draw_entry de
    WHERE (p_preform_id IS NULL OR de.preform_id = p_preform_id)
      AND (p_spool_id   IS NULL OR de.spool_id   = p_spool_id)
      AND (p_bobbin_no  IS NULL OR de.spool_id   = (SELECT be.spool_id FROM public.bobbin_entries be
                                                    WHERE be.bobbin_no = p_bobbin_no LIMIT 1))
      AND (p_tower      IS NULL OR de.tower_no   = p_tower)
      AND (p_pt_machine IS NULL OR EXISTS (
              SELECT 1 FROM public.pt_entry x
              WHERE x.spool_id = de.spool_id AND x.pt_machine = p_pt_machine))
      AND (NOT ((p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) = 'COHORT')
           OR de.entry_date BETWEEN COALESCE(p_from, DATE '1900-01-01') AND COALESCE(p_to, DATE '2999-12-31'));
$$;


/* ---------------------------------------------------------------------
   7. fn_daywise_process - one row per day (each stage on its own date)
      Default range when no dates are given: the last 30 days.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_daywise_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_daywise_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    day           date,
    draw_spools   bigint,
    draw_km       numeric,
    dflaw_cut     numeric,
    pt_bobbins    bigint,
    pt_good_km    numeric,
    pt_scrap_km   numeric,
    pflaw_cut     numeric,
    gr_bobbins    bigint,
    gr_km         numeric,
    rew_km        numeric,
    fail_km       numeric,
    rew_out_km    numeric,
    rew_scrap_km  numeric,
    col_out_km    numeric,
    qo_km         numeric,
    dsp_km        numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH rng AS (
        SELECT COALESCE(p_from, CURRENT_DATE - 29) AS lo, COALESCE(p_to, CURRENT_DATE) AS hi
    ),
    ss AS (
        SELECT * FROM public.fn_scopespools_process(NULL, NULL, p_preform_id, p_spool_id,
                                                    p_bobbin_no, p_tower, p_pt_machine, 'ACTIVITY')
    ),
    dr AS (
        SELECT s.entry_date AS d, COUNT(*) AS n, COALESCE(SUM(s.drawn_length), 0) AS km
        FROM ss s, rng WHERE s.entry_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    dfl AS (
        SELECT f.entry_date AS d, COALESCE(SUM(f.actual_cutting), 0) AS cut
        FROM public.draw_flaw_details f JOIN ss s ON s.spool_id = f.spool_id, rng
        WHERE f.entry_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    pt AS (
        SELECT pe.created_at::date AS d,
               COUNT(*) FILTER (WHERE pe.fid IS NOT NULL) AS bob,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NOT NULL), 0) AS good,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NULL), 0)     AS scrap
        FROM public.pt_entry pe JOIN ss s ON s.spool_id = pe.spool_id, rng
        WHERE pe.created_at::date BETWEEN rng.lo AND rng.hi
          AND (p_pt_machine IS NULL OR pe.pt_machine = p_pt_machine)
        GROUP BY 1
    ),
    pfl AS (
        SELECT f.entry_date AS d, COALESCE(SUM(f.actual_cutting), 0) AS cut
        FROM public.pt_flaw_details f JOIN ss s ON s.spool_id = f.spool_id, rng
        WHERE f.entry_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    gr AS (
        SELECT be.final_grade_date::date AS d,
               COUNT(*) AS n, COALESCE(SUM(be.fiber_length), 0) AS km,
               COALESCE(SUM(be.fiber_length) FILTER (WHERE UPPER(g.grade) = 'REW'),  0) AS rew,
               COALESCE(SUM(be.fiber_length) FILTER (WHERE UPPER(g.grade) = 'FAIL'), 0) AS fail
        FROM public.bobbin_entries be
        JOIN ss s ON s.spool_id = be.spool_id
        LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
        CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                                            NULLIF(be.final_grade, ''), NULLIF(be.temp_grade, '')) AS grade) g
        CROSS JOIN rng
        WHERE be.final_grade_date::date BETWEEN rng.lo AND rng.hi
          AND g.grade IS NOT NULL AND NOT COALESCE(qt.is_rew_done, FALSE)
          AND (p_pt_machine IS NULL OR be.pt_machine_no = p_pt_machine)
        GROUP BY 1
    ),
    rw AS (
        SELECT re.entry_date AS d,
               COALESCE(SUM(re.fiber_length) FILTER (WHERE NOT COALESCE(re.is_scrap, FALSE)), 0) AS out_km,
               COALESCE(SUM(re.fiber_length) FILTER (WHERE COALESCE(re.is_scrap, FALSE)), 0)     AS scrap_km
        FROM public.rewinding_entry re
        JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(re.parent_bobbin_no, re.bobbin_no)
        JOIN ss s ON s.spool_id = pb.spool_id, rng
        WHERE re.entry_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    cl AS (
        SELECT ce.entry_date AS d,
               COALESCE(SUM(ce.fiber_length) FILTER (WHERE NOT COALESCE(ce.is_scrap, FALSE)), 0) AS out_km
        FROM public.coloring_entry ce
        JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(ce.parent_bobbin_no, ce.bobbin_no)
        JOIN ss s ON s.spool_id = pb.spool_id, rng
        WHERE ce.entry_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    qo AS (
        SELECT q.out_date AS d, COALESCE(SUM(q.fiber_length), 0) AS km
        FROM public.qc_out q
        JOIN public.bobbin_entries be ON be.bobbin_no = q.bobbin_no
        JOIN ss s ON s.spool_id = be.spool_id, rng
        WHERE q.out_date BETWEEN rng.lo AND rng.hi GROUP BY 1
    ),
    dsp AS (
        SELECT be.dispatched_date::date AS d, COALESCE(SUM(be.fiber_length), 0) AS km
        FROM public.bobbin_entries be JOIN ss s ON s.spool_id = be.spool_id, rng
        WHERE be.dispatch_status = 'YES' AND be.dispatched_date::date BETWEEN rng.lo AND rng.hi GROUP BY 1
    )
    SELECT gs.d::date,
           COALESCE(dr.n, 0)::bigint,   COALESCE(dr.km, 0)::numeric,  COALESCE(dfl.cut, 0)::numeric,
           COALESCE(pt.bob, 0)::bigint, COALESCE(pt.good, 0)::numeric, COALESCE(pt.scrap, 0)::numeric,
           COALESCE(pfl.cut, 0)::numeric,
           COALESCE(gr.n, 0)::bigint,   ROUND(COALESCE(gr.km, 0), 3)::numeric,
           ROUND(COALESCE(gr.rew, 0), 3)::numeric, ROUND(COALESCE(gr.fail, 0), 3)::numeric,
           COALESCE(rw.out_km, 0)::numeric, COALESCE(rw.scrap_km, 0)::numeric,
           COALESCE(cl.out_km, 0)::numeric, COALESCE(qo.km, 0)::numeric, COALESCE(dsp.km, 0)::numeric
    FROM rng
    CROSS JOIN LATERAL generate_series(rng.lo::timestamp, rng.hi::timestamp, interval '1 day') AS gs(d)
    LEFT JOIN dr  ON dr.d  = gs.d::date
    LEFT JOIN dfl ON dfl.d = gs.d::date
    LEFT JOIN pt  ON pt.d  = gs.d::date
    LEFT JOIN pfl ON pfl.d = gs.d::date
    LEFT JOIN gr  ON gr.d  = gs.d::date
    LEFT JOIN rw  ON rw.d  = gs.d::date
    LEFT JOIN cl  ON cl.d  = gs.d::date
    LEFT JOIN qo  ON qo.d  = gs.d::date
    LEFT JOIN dsp ON dsp.d = gs.d::date
    ORDER BY gs.d;
$$;


/* ---------------------------------------------------------------------
   8. fn_tower_process - one row per draw tower
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_tower_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_tower_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    tower_no       varchar,
    preforms       bigint,
    spools         bigint,
    draw_km        numeric,
    draw_end_scrap numeric,
    draw_breaks    bigint,
    dflaw_count    bigint,
    dflaw_cut      numeric,
    pt_total_km    numeric,
    pt_good_km     numeric,
    pt_scrap_km    numeric,
    pt_bobbins     bigint,
    pt_breaks      bigint,
    pflaw_count    bigint,
    pflaw_cut      numeric,
    gr_bobbins     bigint,
    gr_km          numeric,
    ok_km          numeric,
    rew_km         numeric,
    fail_km        numeric,
    pend_bobbins   bigint,
    pend_km        numeric,
    grade_km       jsonb,
    grade_bobbins  jsonb,
    rew_out_km     numeric,
    rew_scrap_km   numeric,
    col_out_km     numeric,
    qo_km          numeric,
    dsp_km         numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH b AS (
        SELECT * FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id,
                                              p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    gk AS (SELECT b.tower_no, e.key, SUM(e.value::numeric) v FROM b, jsonb_each_text(b.grade_km) e GROUP BY 1, 2),
    gn AS (SELECT b.tower_no, e.key, SUM(e.value::numeric) v FROM b, jsonb_each_text(b.grade_bobbins) e GROUP BY 1, 2),
    gkj AS (SELECT gk.tower_no, jsonb_object_agg(gk.key, ROUND(gk.v, 3)) j FROM gk GROUP BY 1),
    gnj AS (SELECT gn.tower_no, jsonb_object_agg(gn.key, gn.v) j FROM gn GROUP BY 1)
    SELECT b.tower_no,
           COUNT(DISTINCT b.preform_id)::bigint, COUNT(*)::bigint,
           SUM(b.draw_km), SUM(b.draw_end_scrap), SUM(b.draw_breaks)::bigint,
           SUM(b.dflaw_count)::bigint, SUM(b.dflaw_cut),
           SUM(b.pt_total_km), SUM(b.pt_good_km), SUM(b.pt_scrap_km), SUM(b.pt_bobbins)::bigint, SUM(b.pt_breaks)::bigint,
           SUM(b.pflaw_count)::bigint, SUM(b.pflaw_cut),
           SUM(b.gr_bobbins)::bigint, SUM(b.gr_km), SUM(b.ok_km), SUM(b.rew_km), SUM(b.fail_km),
           SUM(b.pend_bobbins)::bigint, SUM(b.pend_km),
           COALESCE(gkj.j, '{}'::jsonb), COALESCE(gnj.j, '{}'::jsonb),
           SUM(b.rew_out_km), SUM(b.rew_scrap_km), SUM(b.col_out_km), SUM(b.qo_km), SUM(b.dsp_km)
    FROM b
    LEFT JOIN gkj ON gkj.tower_no = b.tower_no
    LEFT JOIN gnj ON gnj.tower_no = b.tower_no
    GROUP BY b.tower_no, gkj.j, gnj.j
    ORDER BY b.tower_no;
$$;


/* ---------------------------------------------------------------------
   9. fn_ptmachine_process - one row per PT machine
      PT figures come from pt_entry.pt_machine, grade / QC out / dispatch from
      bobbin_entries.pt_machine_no.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_ptmachine_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_ptmachine_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    pt_machine    integer,
    spools        bigint,
    pt_entries    bigint,
    pt_total_km   numeric,
    pt_good_km    numeric,
    pt_scrap_km   numeric,
    pt_bobbins    bigint,
    pt_breaks     bigint,
    gr_bobbins    bigint,
    gr_km         numeric,
    ok_km         numeric,
    rew_km        numeric,
    fail_km       numeric,
    pend_bobbins  bigint,
    pend_km       numeric,
    grade_km      jsonb,
    grade_bobbins jsonb,
    qo_km         numeric,
    dsp_km        numeric
)
LANGUAGE plpgsql
STABLE
AS $$
#variable_conflict use_column
DECLARE
    v_from  date    := COALESCE(p_from, DATE '1900-01-01');
    v_to    date    := COALESCE(p_to,   DATE '2999-12-31');
    v_act   boolean := (p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) <> 'COHORT';
BEGIN
    RETURN QUERY
    WITH ss AS (
        SELECT * FROM public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id,
                                                    p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    pt AS (
        SELECT pe.pt_machine AS m, COUNT(DISTINCT pe.spool_id) AS spools, COUNT(*) AS entries,
               COALESCE(SUM(pe.pt_length), 0) AS total_km,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NOT NULL), 0) AS good_km,
               COALESCE(SUM(pe.pt_length) FILTER (WHERE pe.fid IS NULL), 0)     AS scrap_km,
               COUNT(*) FILTER (WHERE pe.fid IS NOT NULL) AS bobbins,
               COUNT(*) FILTER (WHERE pe.is_break = TRUE AND pe.fid IS NOT NULL) AS breaks
        FROM public.pt_entry pe JOIN ss s ON s.spool_id = pe.spool_id
        WHERE (p_pt_machine IS NULL OR pe.pt_machine = p_pt_machine)
          AND (NOT v_act OR pe.created_at::date BETWEEN v_from AND v_to)
        GROUP BY pe.pt_machine
    ),
    bb AS (
        SELECT be.pt_machine_no AS m, be.fiber_length, be.pt_date, be.final_grade_date, be.dispatch_status, be.dispatched_date,
               COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                        NULLIF(be.final_grade, ''), NULLIF(be.temp_grade, '')) AS g,
               COALESCE(qt.is_rew_done, FALSE) AS consumed, be.bobbin_no
        FROM public.bobbin_entries be
        JOIN ss s ON s.spool_id = be.spool_id
        LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
        WHERE (p_pt_machine IS NULL OR be.pt_machine_no = p_pt_machine)
    ),
    gg AS (
        SELECT b.m, b.g, COUNT(*) n, COALESCE(SUM(b.fiber_length), 0) km
        FROM bb b
        WHERE b.g IS NOT NULL AND NOT b.consumed
          AND (NOT v_act OR b.final_grade_date::date BETWEEN v_from AND v_to)
        GROUP BY b.m, b.g
    ),
    gr AS (
        SELECT g.m, SUM(g.n) n, SUM(g.km) km,
               SUM(g.km) FILTER (WHERE UPPER(g.g) NOT IN ('REW', 'FAIL')) ok_km,
               SUM(g.km) FILTER (WHERE UPPER(g.g) = 'REW')  rew_km,
               SUM(g.km) FILTER (WHERE UPPER(g.g) = 'FAIL') fail_km,
               jsonb_object_agg(g.g, ROUND(g.km, 3)) gk, jsonb_object_agg(g.g, g.n) gn
        FROM gg g GROUP BY g.m
    ),
    pend AS (
        SELECT b.m, COUNT(*) n, COALESCE(SUM(b.fiber_length), 0) km
        FROM bb b WHERE b.g IS NULL AND (NOT v_act OR b.pt_date BETWEEN v_from AND v_to) GROUP BY b.m
    ),
    qo AS (
        SELECT b.m, COALESCE(SUM(q.fiber_length), 0) km
        FROM bb b JOIN public.qc_out q ON q.bobbin_no = b.bobbin_no
        WHERE (NOT v_act OR q.out_date BETWEEN v_from AND v_to) GROUP BY b.m
    ),
    dsp AS (
        SELECT b.m, COALESCE(SUM(b.fiber_length), 0) km
        FROM bb b WHERE b.dispatch_status = 'YES'
          AND (NOT v_act OR b.dispatched_date::date BETWEEN v_from AND v_to) GROUP BY b.m
    ),
    machines AS (
        SELECT m FROM pt UNION SELECT m FROM gr UNION SELECT m FROM pend UNION SELECT m FROM qo UNION SELECT m FROM dsp
    )
    SELECT mc.m::integer,
           COALESCE(pt.spools, 0)::bigint, COALESCE(pt.entries, 0)::bigint,
           COALESCE(pt.total_km, 0)::numeric, COALESCE(pt.good_km, 0)::numeric, COALESCE(pt.scrap_km, 0)::numeric,
           COALESCE(pt.bobbins, 0)::bigint, COALESCE(pt.breaks, 0)::bigint,
           COALESCE(gr.n, 0)::bigint, ROUND(COALESCE(gr.km, 0), 3)::numeric, ROUND(COALESCE(gr.ok_km, 0), 3)::numeric,
           ROUND(COALESCE(gr.rew_km, 0), 3)::numeric, ROUND(COALESCE(gr.fail_km, 0), 3)::numeric,
           COALESCE(pend.n, 0)::bigint, ROUND(COALESCE(pend.km, 0), 3)::numeric,
           COALESCE(gr.gk, '{}'::jsonb), COALESCE(gr.gn, '{}'::jsonb),
           COALESCE(qo.km, 0)::numeric, COALESCE(dsp.km, 0)::numeric
    FROM machines mc
    LEFT JOIN pt   ON pt.m   IS NOT DISTINCT FROM mc.m
    LEFT JOIN gr   ON gr.m   IS NOT DISTINCT FROM mc.m
    LEFT JOIN pend ON pend.m IS NOT DISTINCT FROM mc.m
    LEFT JOIN qo   ON qo.m   IS NOT DISTINCT FROM mc.m
    LEFT JOIN dsp  ON dsp.m  IS NOT DISTINCT FROM mc.m
    ORDER BY mc.m;
END;
$$;


/* ---------------------------------------------------------------------
   10. fn_rewindtrace_process - one row per rewinding step (parent -> child)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_rewindtrace_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_rewindtrace_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id        varchar,
    spool_id          varchar,
    parent_bobbin_no  varchar,
    parent_length     numeric,
    parent_grade      varchar,
    child_bobbin_no   varchar,
    child_length      numeric,
    child_grade       varchar,
    is_scrap          boolean,
    rew_type          varchar,
    rew_reason        varchar,
    machine_no        integer,
    operator          varchar,
    entry_date        date,
    remark            text
)
LANGUAGE sql
STABLE
AS $$
    SELECT ss.preform_id, ss.spool_id,
           pb.bobbin_no::varchar, pb.fiber_length,
           COALESCE(NULLIF(pq.final_grade, ''), NULLIF(pq.temp_grade, ''), NULLIF(pb.final_grade, ''), NULLIF(pb.temp_grade, ''))::varchar,
           CASE WHEN NOT COALESCE(re.is_scrap, FALSE) AND re.parent_bobbin_no IS NOT NULL THEN re.bobbin_no END::varchar,
           re.fiber_length,
           COALESCE(NULLIF(cq.final_grade, ''), NULLIF(cq.temp_grade, ''), NULLIF(cb.final_grade, ''), NULLIF(cb.temp_grade, ''))::varchar,
           COALESCE(re.is_scrap, FALSE),
           re.rew_type::varchar, re.rew_reason::varchar, re.machine_no, re.operator::varchar, re.entry_date, re.remark
    FROM public.rewinding_entry re
    JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(re.parent_bobbin_no, re.bobbin_no)
    JOIN public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id, p_bobbin_no, p_tower, p_pt_machine, p_mode) ss
         ON ss.spool_id = pb.spool_id
    LEFT JOIN public.qc_entry_temp pq ON pq.bobbin_no = pb.bobbin_no
    LEFT JOIN public.bobbin_entries cb ON cb.bobbin_no = re.bobbin_no
         AND NOT COALESCE(re.is_scrap, FALSE) AND re.parent_bobbin_no IS NOT NULL
    LEFT JOIN public.qc_entry_temp cq ON cq.bobbin_no = cb.bobbin_no
    WHERE (NOT ((p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) <> 'COHORT')
           OR re.entry_date BETWEEN COALESCE(p_from, DATE '1900-01-01') AND COALESCE(p_to, DATE '2999-12-31'))
    ORDER BY re.entry_date, re.rewinding_id;
$$;


/* ---------------------------------------------------------------------
   11. fn_coloringtrace_process - one row per coloring step
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_coloringtrace_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_coloringtrace_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id        varchar,
    spool_id          varchar,
    parent_bobbin_no  varchar,
    parent_length     numeric,
    parent_grade      varchar,
    child_bobbin_no   varchar,
    child_length      numeric,
    child_grade       varchar,
    is_scrap          boolean,
    original_color    varchar,
    current_color     varchar,
    color_batch_code  varchar,
    machine_no        integer,
    operator          varchar,
    die_change        varchar,
    entry_date        date,
    remark            text
)
LANGUAGE sql
STABLE
AS $$
    SELECT ss.preform_id, ss.spool_id,
           pb.bobbin_no::varchar, pb.fiber_length,
           COALESCE(NULLIF(pq.final_grade, ''), NULLIF(pq.temp_grade, ''), NULLIF(pb.final_grade, ''), NULLIF(pb.temp_grade, ''))::varchar,
           CASE WHEN NOT COALESCE(ce.is_scrap, FALSE) AND ce.parent_bobbin_no IS NOT NULL THEN ce.bobbin_no END::varchar,
           ce.fiber_length,
           COALESCE(NULLIF(cq.final_grade, ''), NULLIF(cq.temp_grade, ''), NULLIF(cb.final_grade, ''), NULLIF(cb.temp_grade, ''))::varchar,
           COALESCE(ce.is_scrap, FALSE),
           ce.original_color::varchar, ce.current_color::varchar, ce.color_batch_code::varchar,
           ce.machine_no, ce.operator::varchar, ce.die_change::varchar, ce.entry_date, ce.remark
    FROM public.coloring_entry ce
    JOIN public.bobbin_entries pb ON pb.bobbin_no = COALESCE(ce.parent_bobbin_no, ce.bobbin_no)
    JOIN public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id, p_bobbin_no, p_tower, p_pt_machine, p_mode) ss
         ON ss.spool_id = pb.spool_id
    LEFT JOIN public.qc_entry_temp pq ON pq.bobbin_no = pb.bobbin_no
    LEFT JOIN public.bobbin_entries cb ON cb.bobbin_no = ce.bobbin_no
         AND NOT COALESCE(ce.is_scrap, FALSE) AND ce.parent_bobbin_no IS NOT NULL
    LEFT JOIN public.qc_entry_temp cq ON cq.bobbin_no = cb.bobbin_no
    WHERE (NOT ((p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) <> 'COHORT')
           OR ce.entry_date BETWEEN COALESCE(p_from, DATE '1900-01-01') AND COALESCE(p_to, DATE '2999-12-31'))
    ORDER BY ce.entry_date, ce.colouring_id;
$$;


/* ---------------------------------------------------------------------
   12. fn_lengthmap_process - segments for the length bars
       level PREFORM : one SPOOL segment per spool along the preform
                       (draw_entry.start_length .. end_length)
       level SPOOL   : PT_GOOD / PT_SCRAP segments along the spool
                       (pt_entry.start_length .. end_length) and
                       DRAW_FLAW / PT_FLAW markers (pos1 .. pos2)
       ref_len = length of the whole bar (preform: last spool end; spool: drawn length).
       start/end are NULL for old rows that never had positions stored.
       Not date filtered: a bar always shows the whole preform / spool.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_lengthmap_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_lengthmap_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id  varchar,
    spool_id    varchar,
    level       varchar,
    seg_type    varchar,
    label       varchar,
    bobbin_no   varchar,
    grade       varchar,
    start_len   numeric,
    end_len     numeric,
    seg_len     numeric,
    ref_len     numeric
)
LANGUAGE sql
STABLE
AS $$
    WITH ss AS (
        SELECT * FROM public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id,
                                                    p_bobbin_no, p_tower, p_pt_machine, p_mode)
    ),
    pref AS (
        SELECT s.preform_id, MAX(s.end_length) AS total FROM ss s GROUP BY s.preform_id
    )
    SELECT s.preform_id, s.spool_id, 'PREFORM'::varchar AS level, 'SPOOL'::varchar AS seg_type,
           s.spool_fid::varchar AS label, NULL::varchar AS bobbin_no, NULL::varchar AS grade,
           s.start_length AS start_len, s.end_length AS end_len, s.drawn_length AS seg_len, p.total AS ref_len
    FROM ss s JOIN pref p ON p.preform_id = s.preform_id

    UNION ALL
    SELECT s.preform_id, s.spool_id, 'SPOOL', CASE WHEN pe.fid IS NULL THEN 'PT_SCRAP' ELSE 'PT_GOOD' END,
           COALESCE(pe.bobbin_no, 'scrap')::varchar, pe.bobbin_no::varchar,
           COALESCE(NULLIF(qt.final_grade, ''), NULLIF(qt.temp_grade, ''),
                    NULLIF(be.final_grade, ''), NULLIF(be.temp_grade, ''))::varchar,
           pe.start_length, pe.end_length, pe.pt_length, s.drawn_length
    FROM ss s
    JOIN public.pt_entry pe ON pe.spool_id = s.spool_id
    LEFT JOIN public.bobbin_entries be ON be.bobbin_no = pe.bobbin_no
    LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = pe.bobbin_no

    UNION ALL
    SELECT s.preform_id, s.spool_id, 'SPOOL', 'DRAW_FLAW', COALESCE(f.reason, 'draw flaw')::varchar,
           NULL, NULL, f.pos1, f.pos2, COALESCE(f.actual_cutting, f.defect_length), s.drawn_length
    FROM ss s JOIN public.draw_flaw_details f ON f.spool_id = s.spool_id

    UNION ALL
    SELECT s.preform_id, s.spool_id, 'SPOOL', 'PT_FLAW', COALESCE(f.reason, 'PT flaw')::varchar,
           NULL, NULL, f.pos1, f.pos2, COALESCE(f.actual_cutting, f.defect_length), s.drawn_length
    FROM ss s JOIN public.pt_flaw_details f ON f.spool_id = s.spool_id

    ORDER BY 1, 2, 3 DESC, 8 NULLS LAST;
$$;


/* ---------------------------------------------------------------------
   13. fn_exportbobbin_process - EXCEL: one row per bobbin + ALL QC columns
       qc = every non-null column of qc_entry_temp as JSON (picks up new
       columns automatically); the backend turns the keys into Excel columns.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_exportbobbin_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_exportbobbin_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id        varchar,
    spool_id          varchar,
    bobbin_no         varchar,
    fid               varchar,
    fiber_length      numeric,
    tower_no          integer,
    pt_machine_no     integer,
    drawn_date        date,
    pt_date           date,
    grade             varchar,
    final_grade_date  date,
    qc_status         varchar,
    rew_status        text,
    parent_bobbin_no  varchar,
    created_by        text,
    fiber_color       varchar,
    qc_out_date       date,
    dispatch_status   varchar,
    dispatched_date   date,
    qc                jsonb
)
LANGUAGE sql
STABLE
AS $$
    SELECT b.preform_id, b.spool_id, b.bobbin_no, b.fid, b.fiber_length, b.tower_no, b.pt_machine_no,
           b.drawn_date, b.pt_date, b.grade, b.final_grade_date, b.qc_status, b.rew_status,
           b.parent_bobbin_no, b.created_by, b.fiber_color, b.qc_out_date, b.dispatch_status, b.dispatched_date,
           COALESCE(jsonb_strip_nulls(to_jsonb(qt) - 'bobbin_no' - 'bobbin_fid'), '{}'::jsonb)
    FROM public.fn_bobbin_process(p_from, p_to, p_preform_id, p_spool_id, p_bobbin_no, p_tower, p_pt_machine, p_mode) b
    LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = b.bobbin_no;
$$;


/* ---------------------------------------------------------------------
   14. fn_exportspoolqc_process - EXCEL: per spool, average / min / max of every
       numeric QC parameter over its bobbins (qc_entry_temp), as JSON.
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_exportspoolqc_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_exportspoolqc_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id       varchar,
    spool_id         varchar,
    bobbins_total    bigint,
    bobbins_with_qc  bigint,
    qc_avg           jsonb,
    qc_min           jsonb,
    qc_max           jsonb
)
LANGUAGE sql
STABLE
AS $$
    WITH sc AS (
        SELECT DISTINCT s.spool_id, s.preform_id
        FROM public.fn_spool_process(p_from, p_to, p_preform_id, p_spool_id, p_bobbin_no, p_tower, p_pt_machine, p_mode) s
    ),
    bq AS (
        SELECT be.spool_id, be.bobbin_no, qt.bobbin_no AS qc_bobbin, to_jsonb(qt) AS j
        FROM public.bobbin_entries be
        JOIN sc ON sc.spool_id = be.spool_id
        LEFT JOIN public.qc_entry_temp qt ON qt.bobbin_no = be.bobbin_no
        WHERE (p_pt_machine IS NULL OR be.pt_machine_no = p_pt_machine)
    ),
    cnt AS (
        SELECT bq.spool_id, COUNT(*) AS total, COUNT(bq.qc_bobbin) AS with_qc FROM bq GROUP BY bq.spool_id
    ),
    kv AS (
        SELECT bq.spool_id, e.key, (e.value #>> '{}')::numeric AS v
        FROM bq, LATERAL jsonb_each(bq.j) e
        WHERE bq.j IS NOT NULL AND jsonb_typeof(e.value) = 'number'
    ),
    agg AS (
        SELECT kv.spool_id, kv.key, AVG(kv.v) a, MIN(kv.v) mn, MAX(kv.v) mx FROM kv GROUP BY kv.spool_id, kv.key
    ),
    js AS (
        SELECT agg.spool_id,
               jsonb_object_agg(agg.key, ROUND(agg.a, 4)) AS avg_j,
               jsonb_object_agg(agg.key, agg.mn) AS min_j,
               jsonb_object_agg(agg.key, agg.mx) AS max_j
        FROM agg GROUP BY agg.spool_id
    )
    SELECT sc.preform_id::varchar, sc.spool_id::varchar, cnt.total, cnt.with_qc,
           COALESCE(js.avg_j, '{}'::jsonb), COALESCE(js.min_j, '{}'::jsonb), COALESCE(js.max_j, '{}'::jsonb)
    FROM sc
    JOIN cnt ON cnt.spool_id = sc.spool_id
    LEFT JOIN js ON js.spool_id = sc.spool_id
    ORDER BY sc.preform_id, sc.spool_id;
$$;


/* ---------------------------------------------------------------------
   15. fn_exportflaw_process - EXCEL: one row per draw / PT flaw
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_exportflaw_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_exportflaw_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    stage          varchar,
    preform_id     varchar,
    spool_id       varchar,
    tower_no       varchar,
    reason         text,
    pos1           numeric,
    pos2           numeric,
    defect_length  numeric,
    actual_cutting numeric,
    status         varchar,
    flaw_remark    text,
    entry_date     date
)
LANGUAGE sql
STABLE
AS $$
    WITH w AS (
        SELECT ((p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) <> 'COHORT') AS act,
               COALESCE(p_from, DATE '1900-01-01') AS lo, COALESCE(p_to, DATE '2999-12-31') AS hi
    ),
    ss AS (
        SELECT * FROM public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id,
                                                    p_bobbin_no, p_tower, p_pt_machine, p_mode)
    )
    SELECT 'DRAW'::varchar, s.preform_id, s.spool_id, s.tower_no, f.reason, f.pos1::numeric, f.pos2::numeric,
           f.defect_length, f.actual_cutting, NULL::varchar, NULL::text, f.entry_date
    FROM public.draw_flaw_details f JOIN ss s ON s.spool_id = f.spool_id CROSS JOIN w
    WHERE NOT w.act OR f.entry_date BETWEEN w.lo AND w.hi
    UNION ALL
    SELECT 'PT', s.preform_id, s.spool_id, s.tower_no, f.reason, f.pos1::numeric, f.pos2::numeric,
           f.defect_length, f.actual_cutting, f.status::varchar, f.flaw_remark, f.entry_date
    FROM public.pt_flaw_details f JOIN ss s ON s.spool_id = f.spool_id CROSS JOIN w
    WHERE NOT w.act OR f.entry_date BETWEEN w.lo AND w.hi
    ORDER BY 1, 2, 3, 12;
$$;


/* ---------------------------------------------------------------------
   16. fn_exportbreak_process - EXCEL: one row per draw / PT break
       draw_break_analysis.fiber_id = draw spool FID, pt_break_analysis.fiber_id = PT fid
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_exportbreak_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_exportbreak_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    stage            varchar,
    preform_id       varchar,
    spool_id         varchar,
    tower_no         varchar,
    fiber_id         varchar,
    machine_no       integer,
    break_length     numeric,
    break_type       varchar,
    break_category   varchar,
    main_break_type  varchar,
    sub_reason       varchar,
    next_sub_reason  varchar,
    break_remark     text,
    break_date       date
)
LANGUAGE sql
STABLE
AS $$
    WITH w AS (
        SELECT ((p_from IS NOT NULL OR p_to IS NOT NULL) AND UPPER(COALESCE(p_mode, 'ACTIVITY')) <> 'COHORT') AS act,
               COALESCE(p_from, DATE '1900-01-01') AS lo, COALESCE(p_to, DATE '2999-12-31') AS hi
    ),
    ss AS (
        SELECT * FROM public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id,
                                                    p_bobbin_no, p_tower, p_pt_machine, p_mode)
    )
    SELECT 'DRAW'::varchar, s.preform_id, s.spool_id, s.tower_no, ba.fiber_id::varchar, ba.machine_no, ba.break_length,
           ba.break_type::varchar, ba.break_category::varchar, ba.main_break_type::varchar,
           ba.sub_reason::varchar, ba.next_sub_reason::varchar, ba.break_remark, ba.created_at::date
    FROM public.draw_break_analysis ba JOIN ss s ON s.spool_fid = ba.fiber_id CROSS JOIN w
    WHERE NOT w.act OR ba.created_at::date BETWEEN w.lo AND w.hi
    UNION ALL
    SELECT 'PT', s.preform_id, s.spool_id, s.tower_no, pb.fiber_id::varchar, pb.machine_no, pb.break_length,
           pb.break_type::varchar, pb.break_category::varchar, pb.main_break_type::varchar,
           pb.sub_reason::varchar, pb.next_sub_reason::varchar, pb.break_remark, pb.created_at::date
    FROM public.pt_break_analysis pb
    JOIN public.pt_entry pe ON pe.fid = pb.fiber_id
    JOIN ss s ON s.spool_id = pe.spool_id
    CROSS JOIN w
    WHERE NOT w.act OR pb.created_at::date BETWEEN w.lo AND w.hi
    ORDER BY 1, 2, 3, 14;
$$;


/* ---------------------------------------------------------------------
   17. fn_preformbar_process - ONLY the preform-level bars (one row per spool
       along its preform) + the planned drawing length, for a bar on every
       preform row. Much lighter than fn_lengthmap_process.
       plan_len = preform_accept.drawing_length (planned drawable length, same unit as drawn km)
   --------------------------------------------------------------------- */
DROP FUNCTION IF EXISTS public.fn_preformbar_process(date, date, varchar, varchar, varchar, varchar, integer, varchar);

CREATE FUNCTION public.fn_preformbar_process(
    p_from       date    DEFAULT NULL,
    p_to         date    DEFAULT NULL,
    p_preform_id varchar DEFAULT NULL,
    p_spool_id   varchar DEFAULT NULL,
    p_bobbin_no  varchar DEFAULT NULL,
    p_tower      varchar DEFAULT NULL,
    p_pt_machine integer DEFAULT NULL,
    p_mode       varchar DEFAULT 'ACTIVITY'
)
RETURNS TABLE (
    preform_id  varchar,
    spool_id    varchar,
    label       varchar,
    tower_no    varchar,
    draw_date   date,
    start_len   numeric,
    end_len     numeric,
    seg_len     numeric,
    plan_len    numeric
)
LANGUAGE sql
STABLE
AS $$
    -- the whole preform is always shown (all its spools), for every preform that has
    -- at least one spool in the selection
    WITH sel AS (
        SELECT DISTINCT s.preform_id
        FROM public.fn_scopespools_process(p_from, p_to, p_preform_id, p_spool_id,
                                           p_bobbin_no, p_tower, p_pt_machine, p_mode) s
    )
    SELECT de.preform_id::varchar, de.spool_id::varchar, de.spool_fid::varchar, de.tower_no::varchar,
           de.entry_date, de.start_length, de.end_length, de.drawn_length,
           pa.drawing_length
    FROM sel
    JOIN public.draw_entry de ON de.preform_id = sel.preform_id
    LEFT JOIN LATERAL (
        SELECT x.drawing_length FROM public.preform_accept x
        WHERE x.preform_id = sel.preform_id ORDER BY x.acceptance_id DESC LIMIT 1
    ) pa ON TRUE
    ORDER BY de.preform_id, de.start_length NULLS LAST, de.spool_fid;
$$;
