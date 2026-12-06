INSERT INTO translations (lang, label, title, message, status, position) VALUES
  ('en','English','Hello World','Hello, World!','approved',0),
  ('ja','日本語','こんにちは世界','こんにちは、世界！','approved',1),
  ('zh','中文','你好，世界','你好，世界！','approved',2),
  ('vi','Tiếng Việt','Xin chào, thế giới','Xin chào, thế giới!','approved',3),
  ('km','ភាសាខ្មែរ','សួស្តី ពិភពលោក','សួស្តី ពិភពលោក!','approved',4),  -- see decision 1
  ('es','Español','Hola, mundo','¡Hola, mundo!','approved',5),
  ('fr','Français','Bonjour, le monde','Bonjour, le monde !','approved',6),
  ('de','Deutsch','Hallo, Welt','Hallo, Welt!','approved',7)
ON CONFLICT DO NOTHING;
