-- 6z.76: the CDP booklet each person follows. OP is the Operator booklet, FS the Field Specialist booklet.
-- NULL follows the position (Field Specialists and supervisors FS, everyone else OP).
ALTER TABLE competency_users ADD COLUMN cdp_track TEXT CHECK (cdp_track IS NULL OR cdp_track IN ('OP', 'FS'));
