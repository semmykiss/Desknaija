alter table users
  drop column if exists signature,
  drop column if exists profile_color,
  drop column if exists locale,
  drop column if exists timezone,
  drop column if exists location,
  drop column if exists phone,
  drop column if exists bio,
  drop column if exists pronouns,
  drop column if exists display_name;
