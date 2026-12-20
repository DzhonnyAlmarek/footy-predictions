-- Separate manual migration. Review grants and constraints before rollout.
-- No backfill. Run under the application's migration owner, never from a request.
BEGIN;
CREATE TABLE cutover_auth.kickoff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id bigint NOT NULL,
  actor_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  old_kickoff timestamptz,
  new_kickoff timestamptz NOT NULL,
  old_deadline timestamptz,
  effective_deadline timestamptz NOT NULL,
  prior_status text NOT NULL,
  historical boolean NOT NULL,
  prior_version text NOT NULL
);
REVOKE ALL ON cutover_auth.kickoff_audit FROM PUBLIC;

CREATE FUNCTION cutover_auth.correct_kickoff(
  mid bigint, actor uuid, expected_version text, start_at timestamptz,
  confirmed boolean, initial_assignment boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  fixture footy_cutover.matches%ROWTYPE;
  version_before text;
  version_after text;
  cutoff timestamptz;
  checked_at timestamptz;
  historical boolean;
  scored boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM footy_cutover.profiles WHERE id=actor AND role='admin') THEN
    RETURN jsonb_build_object('error','forbidden');
  END IF;
  SELECT * INTO fixture FROM footy_cutover.matches WHERE id=mid FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM cutover_auth.test_matches WHERE match_id=mid) THEN
    RETURN jsonb_build_object('error','missing');
  END IF;
  SELECT xmin::text INTO version_before FROM footy_cutover.matches WHERE id=mid;
  IF version_before IS DISTINCT FROM expected_version THEN
    RETURN jsonb_build_object('error','stale');
  END IF;
  IF start_at IS NULL OR NOT isfinite(start_at) OR initial_assignment IS NULL
      OR fixture.status IS NULL OR fixture.status NOT IN ('scheduled','finished') THEN
    RETURN jsonb_build_object('error','invalid_schedule');
  END IF;
  checked_at := clock_timestamp();
  cutoff := coalesce(fixture.deadline_at, fixture.kickoff_at);
  scored := fixture.status='finished' OR fixture.home_score IS NOT NULL OR fixture.away_score IS NOT NULL
    -- Unplayed fixtures have two NOT NULL penalty counters defaulting to zero.
    OR coalesce(fixture.home_penalty_goals,0) <> 0 OR coalesce(fixture.away_penalty_goals,0) <> 0
    OR EXISTS (SELECT 1 FROM footy_cutover.points_ledger WHERE match_id=mid)
    OR EXISTS (SELECT 1 FROM footy_cutover.match_scores WHERE match_id=mid);

  IF initial_assignment THEN
    -- First-time scheduling is the only operation allowed to create a deadline.
    IF fixture.kickoff_at IS NOT NULL OR cutoff IS NOT NULL OR fixture.pending_kickoff_date IS NULL
      OR scored OR start_at <= checked_at
      OR EXISTS (SELECT 1 FROM footy_cutover.predictions WHERE match_id=mid) THEN
      RETURN jsonb_build_object('error','cannot_assign');
    END IF;
    cutoff := start_at;
    historical := false;
    UPDATE footy_cutover.matches SET kickoff_at=start_at,deadline_at=cutoff,pending_kickoff_date=NULL
      WHERE id=mid RETURNING xmin::text INTO version_after;
  ELSE
    IF fixture.kickoff_at IS NULL OR fixture.pending_kickoff_date IS NOT NULL THEN
      RETURN jsonb_build_object('error','invalid_schedule');
    END IF;
    IF start_at = fixture.kickoff_at THEN
      RETURN jsonb_build_object('error','unchanged');
    END IF;
    IF fixture.kickoff_at <= checked_at AND cutoff > checked_at THEN
      RETURN jsonb_build_object('error','constraint_conflict');
    END IF;
    IF scored AND start_at > checked_at THEN
      RETURN jsonb_build_object('error','scored_future');
    END IF;
    -- Never let an open prediction window extend beyond a corrected start.
    -- For closed historical records the actual cutoff remains part of history.
    IF start_at < cutoff AND cutoff > checked_at THEN
      RETURN jsonb_build_object('error','before_deadline');
    END IF;
    historical := scored OR fixture.kickoff_at <= checked_at OR cutoff <= checked_at OR start_at <= checked_at;
    IF historical AND confirmed IS NOT TRUE THEN
      RETURN jsonb_build_object('error','confirm_history');
    END IF;
    IF fixture.deadline_at IS NULL THEN
      -- Freeze the previously implicit cutoff without moving it.
      UPDATE footy_cutover.matches SET kickoff_at=start_at,deadline_at=fixture.kickoff_at
        WHERE id=mid RETURNING xmin::text INTO version_after;
    ELSE
      UPDATE footy_cutover.matches SET kickoff_at=start_at
        WHERE id=mid RETURNING xmin::text INTO version_after;
    END IF;
  END IF;
  IF version_after IS NULL OR NOT EXISTS (
    SELECT 1 FROM footy_cutover.matches m
    WHERE m.id=mid AND m.kickoff_at=start_at AND m.deadline_at=cutoff
      AND m.status=fixture.status
      AND (to_jsonb(m) - ARRAY['kickoff_at','deadline_at','pending_kickoff_date','updated_at'])
        = (to_jsonb(fixture) - ARRAY['kickoff_at','deadline_at','pending_kickoff_date','updated_at'])
  ) THEN RAISE EXCEPTION 'kickoff invariants violated'; END IF;
  INSERT INTO cutover_auth.kickoff_audit
    (match_id,actor_id,old_kickoff,new_kickoff,old_deadline,effective_deadline,prior_status,historical,prior_version)
    VALUES(mid,actor,fixture.kickoff_at,start_at,fixture.deadline_at,cutoff,fixture.status,historical,version_before);
  RETURN jsonb_build_object('ok',true,'match_id',mid::text,'kickoff_at',start_at,
    'deadline_at',cutoff,'version',version_after,'historical',historical);
EXCEPTION WHEN check_violation THEN
  RETURN jsonb_build_object('error','constraint_conflict');
END;
$$;
REVOKE ALL ON FUNCTION cutover_auth.correct_kickoff(bigint,uuid,text,timestamptz,boolean,boolean) FROM PUBLIC;
-- If the runtime role differs from the owner, grant it only EXECUTE, audit INSERT
-- and necessary access to the existing tables after reviewing the deployed roles.
COMMIT;
