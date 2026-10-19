-- Protecția datelor (GDPR): ștergerea datelor personale ale cetățenilor (la cerere sau după
-- perioada de păstrare) și curățarea datelor tehnice vechi. Drepturi de ștergere ÎNGUSTE:
-- politicile „RESTRICTIVE” se adaugă izolării pe instituție (ambele trebuie respectate).

GRANT DELETE ON report_supporters, email_verifications, notifications TO sesizo_app;
--> statement-breakpoint

-- Poze: aplicația poate șterge doar pozele trimise de cetățean (nu pe cele „înainte/după” ale echipei).
GRANT DELETE ON attachments TO sesizo_app;
--> statement-breakpoint
CREATE POLICY delete_citizen_photos_only ON attachments AS RESTRICTIVE FOR DELETE
  USING (kind = 'citizen');
--> statement-breakpoint

-- Notițe: doar cele scrise de cetățean (comentariul la „nemulțumit”), nu notițele personalului.
GRANT DELETE ON report_notes TO sesizo_app;
--> statement-breakpoint
CREATE POLICY delete_citizen_notes_only ON report_notes AS RESTRICTIVE FOR DELETE
  USING (author_user_id IS NULL);
--> statement-breakpoint

-- Căutarea sesizărilor după emailul cetățeanului (cereri de acces/ștergere).
CREATE INDEX reports_reporter_email_idx ON reports (institution_id, lower(reporter_email))
  WHERE reporter_email IS NOT NULL;
