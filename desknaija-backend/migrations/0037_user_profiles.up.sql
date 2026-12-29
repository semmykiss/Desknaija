-- Full self-service user profiles: editable personal details, appearance
-- accent and reply signature alongside the existing avatar_url / title /
-- availability columns. Additive only; every column is nullable.

alter table users
  add column if not exists display_name varchar(120),
  add column if not exists pronouns varchar(40),
  add column if not exists bio varchar(600),
  add column if not exists phone varchar(40),
  add column if not exists location varchar(120),
  add column if not exists timezone varchar(80),
  add column if not exists locale varchar(20),
  add column if not exists profile_color varchar(20),
  add column if not exists signature varchar(1000);
