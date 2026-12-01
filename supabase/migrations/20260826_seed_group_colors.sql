-- Applied once to the owner's account. The user id and names here are placeholders.
-- Group identity colours (DESIGN.md).
--
-- Eight of the nine groups shared #8B5CF6: CreateGroupDialog defaulted to it and
-- the picker was never touched, so in the combined allocation view the #2 and #3
-- largest items rendered identically. Groups and categories appear side by side
-- in that list, so these hues are placed in the widest gaps of the category ring.
-- Groups also sit at lower lightness and saturation than categories, so the class
-- reads as a family rather than as more categories.

BEGIN;

WITH palette(grp_name, hex) AS (VALUES
  ('Trip one', '#9BC841'),
  ('Fixed', '#C5C841'),
  ('Gifting', '#71C841'),
  ('Gym', '#C85841'),
  ('Insurance', '#C84152'),
  ('Phone', '#4197C8'),
  ('Trip two', '#414BC8'),
  ('Birthday', '#41BFC8'),
  ('Family', '#C87F41')
)
UPDATE transaction_groups g
   SET color = p.hex, updated_at = now()
  FROM palette p
 WHERE g.name = p.grp_name
   AND g.user_id = '00000000-0000-0000-0000-000000000000';

COMMIT;

-- Expect 9 rows, n = 1 on every line.
SELECT color, count(*) AS n, string_agg(name, ', ') AS groups
  FROM transaction_groups
 WHERE user_id = '00000000-0000-0000-0000-000000000000'
 GROUP BY color ORDER BY n DESC, color;
