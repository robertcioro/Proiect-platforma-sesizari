-- Instituția internă „Platformă”: aici stau conturile super_admin (proprietarul platformei).
-- Nelistată: nu apare în portalul public. Sesiunile, invitațiile și jurnalul de audit ale
-- super-adminilor sunt izolate (RLS) exact ca ale oricărei instituții.
INSERT INTO institutions (id, slug, name, is_listed)
VALUES ('00000000-0000-4000-8000-000000000001', 'platforma', 'Platformă', false)
ON CONFLICT (id) DO NOTHING;
