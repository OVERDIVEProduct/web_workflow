CREATE USER IF NOT EXISTS
  'overdrive_app'@'localhost'
  IDENTIFIED BY '0000';

GRANT ALL PRIVILEGES
  ON overdrive.*
  TO 'overdrive_app'@'localhost';

FLUSH PRIVILEGES;