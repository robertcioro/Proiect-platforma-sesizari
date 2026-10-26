-- Sesizările existente au fost trimise cu emailul confirmat prin cod (fluxul vechi):
-- le marcăm ca fiind confirmate la momentul trimiterii.
UPDATE reports SET email_confirmed_at = created_at WHERE email_confirmed_at IS NULL;
