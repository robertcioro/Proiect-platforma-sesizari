-- Harta publică: sesizările deja validate devin publice (regula nouă: publicare automată la validare).
-- Nu devin publice: cele noi (nevalidate), respinse, redirecționate, îmbinate,
-- sau închise fără să fi fost vreodată rezolvate.
UPDATE reports r SET is_public = true
WHERE r.duplicate_of IS NULL
  AND (
    r.status IN ('validated', 'assigned', 'in_progress', 'resolved')
    OR (r.status = 'closed' AND EXISTS (
      SELECT 1 FROM report_status_history h WHERE h.report_id = r.id AND h.to_status = 'resolved'
    ))
  );
--> statement-breakpoint
-- Interogarea hărții publice: doar sesizările publice ale unei primării, cele mai noi întâi.
CREATE INDEX reports_public_map_idx ON reports (institution_id, created_at) WHERE is_public;
