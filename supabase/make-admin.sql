-- Run after creating your user in Supabase > Authentication > Users.
-- Change the email to the one you used.
insert into public.admins (user_id)
select id from auth.users where email = 'YOUR-LOGIN-EMAIL'
returning user_id; -- no row returned = the email didn't match a user
