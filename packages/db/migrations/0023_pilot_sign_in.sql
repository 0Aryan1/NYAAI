-- Sign-in by email list (the pilot): a person whose email is on the API's lists (ALLOWED_EMAILS, and the library
-- editor and admin lists) may sign in with any Google account. Their first sign-in makes their account in the pilot
-- college; every sign-in sets their role from the lists, so leaving the editor list makes them a teacher again.
-- Domain sign-ins (a college's own domain) keep the invite path (auth_accept_invite).
--
-- auth_admit(email, name, google sub, role, pilot college name):
--  - makes the shared library's college (the one global_college() reads) and the pilot college if missing;
--  - makes the user, an accepted invite (the record of who let them in) and their profile, when there is no user;
--  - otherwise sets their role when the lists changed it. A removed user stays removed (the API refuses them).
-- Runs as its owner (security definer, the migrations' role), which users_guard lets change a role; execute is the
-- API role's only, like the other sign-in helpers.
create function auth_admit(p_email citext, p_name text, p_google_sub text, p_role user_role, p_college text)
returns table (id uuid, college_id uuid, role user_role, status text, name text)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_college uuid;
  v_user uuid;
begin
  insert into colleges (name, slug, is_global) values ('Shared library', 'global', true) on conflict do nothing;
  select c.id into v_college from colleges c where c.slug = 'pilot';
  if v_college is null then
    insert into colleges (name, slug) values (p_college, 'pilot')
      on conflict on constraint colleges_slug_key do nothing returning colleges.id into v_college;
    if v_college is null then select c.id into v_college from colleges c where c.slug = 'pilot'; end if;
  end if;

  select u.id into v_user from users u where u.email = p_email;
  if v_user is null then
    insert into users (college_id, email, name, google_sub, role)
      values (v_college, p_email, p_name, p_google_sub, p_role)
      on conflict (email) do nothing;
    insert into invite_allowlist (college_id, email, role, accepted_at)
      values (v_college, p_email, p_role, now())
      -- The constraint by name: inside this function, college_id is also the name of a result column.
      on conflict on constraint invite_allowlist_college_id_email_key
      do update set role = excluded.role, accepted_at = coalesce(invite_allowlist.accepted_at, now());
    insert into teacher_profiles (owner_id, college_id)
      select u.id, u.college_id from users u where u.email = p_email
      on conflict (owner_id) do nothing;
  else
    update users set role = p_role where users.id = v_user and users.role is distinct from p_role;
  end if;
  return query select u.id, u.college_id, u.role, u.status, u.name from users u where u.email = p_email;
end $$;

revoke execute on function auth_admit(citext, text, text, user_role, text) from public, nyaai_worker, nyaai_library;
grant  execute on function auth_admit(citext, text, text, user_role, text) to nyaai_app;
