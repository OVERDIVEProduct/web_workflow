-- OVERDRIVE V4.2 S14 accepts fresh empty databases only.
-- Historical databases must be reviewed independently; this file changes no data.
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='S14 fresh initialization only; existing database upgrade is not available';
