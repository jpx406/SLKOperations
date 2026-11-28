-- 6z.75: one list of people for Competency and Career Development, kept in SLK Ops Users & Roles. Every active
-- user is a Competency user unless an admin left them out (left_out = 1). The grade sets the CDP path, so only the
-- step start date is stored. notes is the register's free note about the person.
ALTER TABLE competency_users ADD COLUMN step_start TEXT;
ALTER TABLE competency_users ADD COLUMN notes TEXT;
ALTER TABLE competency_users ADD COLUMN left_out INTEGER NOT NULL DEFAULT 0 CHECK (left_out IN (0,1));
