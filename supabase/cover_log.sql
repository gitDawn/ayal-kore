-- האיל הקורא: מעקב אחרי כריכות שנוספו מתמונות ("כריכה מתוך תמונה")
-- לכל כריכה שנשמרה: מתי, לאיזה ספר, עותק של הכריכה עצמה, ותמונת המקור שממנה נחתכה.
-- רק אנשי צוות רואים ומוסיפים. מריצים פעם אחת ב-SQL Editor. אפשר להריץ שוב בלי נזק.

create table if not exists public.cover_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  book_key text not null,
  title text not null,
  author text,
  cover_path text,           -- עותק של הכריכה שנשמרה, במאגר cover-photos
  photo_path text,           -- תמונת המקור (מוקטנת), במאגר cover-photos
  corners jsonb,             -- פינות הכריכה בתמונה, אם נמצאו או תוקנו
  site_path text             -- קובץ הכריכה במאגר covers ברגע השמירה
);

create index if not exists cover_log_created on public.cover_log (created_at desc);

alter table public.cover_log enable row level security;

drop policy if exists "staff reads cover log" on public.cover_log;
create policy "staff reads cover log" on public.cover_log
  for select to authenticated using (public.is_staff());

drop policy if exists "staff adds to cover log" on public.cover_log;
create policy "staff adds to cover log" on public.cover_log
  for insert to authenticated with check (public.is_staff());

drop policy if exists "staff deletes from cover log" on public.cover_log;
create policy "staff deletes from cover log" on public.cover_log
  for delete to authenticated using (public.is_staff());

-- מאגר פרטי (לא ציבורי) לתמונות המקור ולעותקי הכריכות, עד 3 מגה לתמונה
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cover-photos', 'cover-photos', false, 3145728, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = 3145728,
  allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

drop policy if exists "staff uploads cover photos" on storage.objects;
create policy "staff uploads cover photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'cover-photos' and public.is_staff());

drop policy if exists "staff reads cover photos" on storage.objects;
create policy "staff reads cover photos" on storage.objects
  for select to authenticated using (bucket_id = 'cover-photos' and public.is_staff());

drop policy if exists "staff deletes cover photos" on storage.objects;
create policy "staff deletes cover photos" on storage.objects
  for delete to authenticated using (bucket_id = 'cover-photos' and public.is_staff());
