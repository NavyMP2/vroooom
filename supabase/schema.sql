-- VROOOOM : classement + comptes sur invitation.
-- À coller UNE FOIS dans Supabase > SQL Editor > Run. Relançable sans risque.
-- 1) Remplace REMPLACE_PAR_TON_EMAIL (ligne ci-dessous) par l'email de ton compte admin.
-- 2) Désactive "Confirm email" dans Authentication > Providers > Email (sinon les amis doivent confirmer par mail).
-- 3) Crée ton compte admin dans le jeu (sans code) AVANT de partager l'adresse du jeu.

create table if not exists public.app_config (admin_email text not null);
truncate public.app_config;
insert into public.app_config values ('REMPLACE_PAR_TON_EMAIL');

create table if not exists public.profiles (
  id uuid primary key,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,16}$'),
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));

create table if not exists public.admins (user_id uuid primary key);

create table if not exists public.invite_codes (
  code text primary key,
  created_at timestamptz not null default now(),
  used_by uuid,
  used_at timestamptz
);

create table if not exists public.best_scores (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  score int not null check (score between 0 and 500000),
  updated_at timestamptz not null default now()
);

-- Aucun accès direct aux tables : tout passe par les fonctions ci-dessous.
alter table public.app_config enable row level security;
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.invite_codes enable row level security;
alter table public.best_scores enable row level security;
revoke all on public.app_config, public.profiles, public.admins, public.invite_codes, public.best_scores from anon, authenticated;

-- Inscription : refusée sans code d'invitation valide (sauf l'email admin). Vérifié côté base, donc impossible à contourner.
create or replace function public.before_signup() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c text := upper(trim(coalesce(new.raw_user_meta_data->>'invite_code', '')));
  u text := trim(coalesce(new.raw_user_meta_data->>'username', ''));
begin
  if u !~ '^[A-Za-z0-9_]{3,16}$' then raise exception 'Pseudo invalide (3 à 16 lettres, chiffres ou _)'; end if;
  if exists (select 1 from profiles where lower(username) = lower(u)) then raise exception 'Pseudo déjà pris'; end if;
  if lower(new.email) = lower((select admin_email from app_config limit 1)) then return new; end if;
  update invite_codes set used_by = new.id, used_at = now() where code = c and used_by is null;
  if not found then raise exception 'Code d''invitation invalide ou déjà utilisé'; end if;
  return new;
end $$;

create or replace function public.after_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, username) values (new.id, trim(new.raw_user_meta_data->>'username'));
  if lower(new.email) = lower((select admin_email from app_config limit 1)) then
    insert into admins values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists vroom_before_signup on auth.users;
create trigger vroom_before_signup before insert on auth.users for each row execute function public.before_signup();
drop trigger if exists vroom_after_signup on auth.users;
create trigger vroom_after_signup after insert on auth.users for each row execute function public.after_signup();

-- Vérification "amicale" avant inscription (messages d'erreur clairs). La vraie protection est le trigger.
create or replace function public.check_signup(p_username text, p_code text, p_email text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if trim(coalesce(p_username, '')) !~ '^[A-Za-z0-9_]{3,16}$' then return 'Pseudo invalide (3 à 16 lettres, chiffres ou _)'; end if;
  if exists (select 1 from profiles where lower(username) = lower(trim(p_username))) then return 'Pseudo déjà pris'; end if;
  if lower(coalesce(p_email, '')) = lower((select admin_email from app_config limit 1)) then return null; end if;
  if not exists (select 1 from invite_codes where code = upper(trim(coalesce(p_code, ''))) and used_by is null) then
    return 'Code d''invitation invalide ou déjà utilisé';
  end if;
  return null;
end $$;

create or replace function public.is_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;

-- Réservé à l'admin : créer / lister / supprimer des codes d'invitation.
create or replace function public.create_invite() returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not is_admin() then raise exception 'Réservé à l''admin'; end if;
  c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into invite_codes (code) values (c);
  return c;
end $$;

create or replace function public.list_invites() returns table (code text, created_at timestamptz, used_by_name text, used_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Réservé à l''admin'; end if;
  return query select i.code, i.created_at, p.username, i.used_at
    from invite_codes i left join profiles p on p.id = i.used_by order by i.created_at desc limit 100;
end $$;

create or replace function public.delete_invite(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Réservé à l''admin'; end if;
  delete from invite_codes where invite_codes.code = upper(trim(p_code)) and used_by is null;
end $$;

-- Scores : on ne garde que le meilleur de chaque joueur. Pas d'anti-triche : c'est un jeu entre amis.
create or replace function public.submit_score(p_score int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if p_score is null or p_score < 0 or p_score > 500000 then raise exception 'Score invalide'; end if;
  insert into best_scores (user_id, score) values (auth.uid(), p_score)
  on conflict (user_id) do update set score = greatest(best_scores.score, excluded.score), updated_at = now();
end $$;

create or replace function public.leaderboard() returns table (rank bigint, username text, score int, me boolean)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  return query
    select r.rk, r.name, r.sc, r.uid = auth.uid()
    from (select b.user_id as uid, p.username as name, b.score as sc, rank() over (order by b.score desc) as rk
          from best_scores b join profiles p on p.id = b.user_id) r
    where r.rk <= 20 or r.uid = auth.uid() order by r.rk, r.name;
end $$;

revoke all on function public.check_signup(text, text, text), public.is_admin(), public.create_invite(), public.list_invites(),
  public.delete_invite(text), public.submit_score(int), public.leaderboard() from public;
grant execute on function public.check_signup(text, text, text) to anon, authenticated;
grant execute on function public.is_admin(), public.create_invite(), public.list_invites(), public.delete_invite(text),
  public.submit_score(int), public.leaderboard() to authenticated;
