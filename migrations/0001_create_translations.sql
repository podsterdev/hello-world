CREATE TABLE IF NOT EXISTS translations (
  lang       TEXT    NOT NULL PRIMARY KEY
             CHECK (length(lang) BETWEEN 2 AND 35
                    AND lang = lower(lang)
                    AND lang NOT GLOB '*[^a-z0-9-]*'
                    AND substr(lang, 1, 1) <> '-'
                    AND substr(lang, -1, 1) <> '-'
                    AND instr(lang, '--') = 0),
  label      TEXT    NOT NULL CHECK (length(trim(label))   > 0),  -- native name for the picker
  title      TEXT    NOT NULL CHECK (length(trim(title))   > 0),
  message    TEXT    NOT NULL CHECK (length(trim(message)) > 0),
  status     TEXT    NOT NULL DEFAULT 'proposed'
             CHECK (status IN ('approved', 'proposed')),
  position   INTEGER NOT NULL UNIQUE CHECK (position >= 0),       -- picker + wildcard order
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (lang <> 'en' OR (status = 'approved' AND position = 0))   -- PDR-0001 fallback
) STRICT;

CREATE TRIGGER IF NOT EXISTS translations_touch_updated_at
AFTER UPDATE ON translations FOR EACH ROW WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE translations SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE lang = NEW.lang;
END;

CREATE TRIGGER IF NOT EXISTS translations_keep_en
BEFORE DELETE ON translations FOR EACH ROW WHEN OLD.lang = 'en'
BEGIN
  SELECT RAISE(ABORT, 'en is the fallback locale and cannot be deleted');
END;
