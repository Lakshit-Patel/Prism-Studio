CREATE TABLE sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, updated INTEGER NOT NULL, remote TEXT);
--> statement-breakpoint
CREATE TABLE turns (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL, model TEXT NOT NULL, ratio TEXT NOT NULL,
  source TEXT, remote TEXT, state TEXT NOT NULL, snapshot TEXT, created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX timeline ON turns(chat,created);
--> statement-breakpoint
CREATE UNIQUE INDEX one_active_per_chat ON turns(chat)
  WHERE state IN ('submitting','running','waiting');
--> statement-breakpoint
CREATE TABLE images (
  id TEXT PRIMARY KEY, turn TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  remote TEXT NOT NULL, mime TEXT NOT NULL, UNIQUE(turn,remote)
);
--> statement-breakpoint
CREATE TABLE attempts (who TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
