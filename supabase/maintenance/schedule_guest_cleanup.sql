-- Run explicitly after protecting the catalog. Vault secrets are supplied by the operator.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ begin
  if not exists(select from vault.decrypted_secrets where name='guest_cleanup_url' and decrypted_secret like 'https://%/functions/v1/cleanup-guests')
    or not exists(select from vault.decrypted_secrets where name='guest_cleanup_token' and length(trim(decrypted_secret))>0) then
    raise exception 'Set guest_cleanup_url and guest_cleanup_token in Supabase Vault first';
  end if;
end $$;
select cron.schedule('supadopa-guest-cleanup','*/15 * * * *',$job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='guest_cleanup_url'),
    headers := jsonb_build_object('Content-Type','application/json','x-maintenance-token',
      (select decrypted_secret from vault.decrypted_secrets where name='guest_cleanup_token')),
    body := '{}'::jsonb, timeout_milliseconds := 30000
  );
$job$);
