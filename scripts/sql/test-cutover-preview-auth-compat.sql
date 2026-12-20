-- Synthetic regression suite: verify preview auth migration is additive and idempotent.
DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM information_schema.columns
   WHERE table_schema='cutover_auth'
     AND table_name='participant_credentials'
     AND column_name='must_change_password'
     AND data_type='boolean' AND is_nullable='NO'
     AND column_default IN ('false','false::boolean')
 ) THEN
   RAISE EXCEPTION 'Missing or incompatible must_change_password flag';
 END IF;
 IF (SELECT count(*) FROM cutover_auth.participant_credentials)<>1 OR
    NOT EXISTS (SELECT 1 FROM cutover_auth.participant_credentials
       WHERE user_id='00000000-0000-4000-8000-000000000101'
         AND enabled=true
         AND password_salt=decode('1234','hex')
         AND password_hash=decode('abcd','hex')
         AND must_change_password=false) THEN
   RAISE EXCEPTION 'Preview migration modified credentials';
 END IF;
 IF (SELECT count(*) FROM cutover_auth.participant_sessions)<>1 OR
    NOT EXISTS (SELECT 1 FROM cutover_auth.participant_sessions
       WHERE session_hash=decode(repeat('aa',32),'hex')
         AND revoked_at IS NULL AND expires_at>now()) THEN
   RAISE EXCEPTION 'Preview migration changed sessions';
 END IF;
 IF (SELECT count(*) FROM footy_cutover.predictions)<>1 OR
    NOT EXISTS (SELECT 1 FROM footy_cutover.predictions
       WHERE match_id=445 AND home_pred=1 AND away_pred=0) THEN
   RAISE EXCEPTION 'Preview migration changed predictions';
 END IF;
END $$;
