  await db.prepare(`CREATE TABLE IF NOT EXISTS image_optimisations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stored_key TEXT NOT NULL UNIQUE,
    original_key TEXT NOT NULL,
    original_format TEXT NOT NULL,
    original_size_bytes INTEGER NOT NULL,
    optimized_size_bytes INTEGER NOT NULL,
    savings_bytes INTEGER NOT NULL,
    savings_percent INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
  )`).run()
