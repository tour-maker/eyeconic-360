-- Generation extras: was the result pasted back onto the original, and the raw model output. Safe to run twice.
alter table generations add column if not exists pasted_back boolean;
alter table generations add column if not exists raw_image_id uuid references images(id);
