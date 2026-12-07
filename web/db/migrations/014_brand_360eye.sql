-- Brand: the master workspace shows as "360Eye" (was "Agneya"). Only the display name changes; the id stays 'agneya'.
-- Safe to run twice; leaves a renamed workspace alone.
update showrooms set name = '360Eye' where id = 'agneya' and name = 'Agneya';
