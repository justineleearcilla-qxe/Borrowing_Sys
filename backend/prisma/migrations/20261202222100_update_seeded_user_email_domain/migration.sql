DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('admin@school.edu', 'admin@my.cspc.edu.ph'),
      ('maria.student@school.edu', 'maria.student@my.cspc.edu.ph'),
      ('david.faculty@school.edu', 'david.faculty@my.cspc.edu.ph')
    ) AS email_pairs(old_email, new_email)
    JOIN "User" old_user ON old_user."email" = email_pairs.old_email
    JOIN "User" new_user ON new_user."email" = email_pairs.new_email
  ) THEN
    RAISE EXCEPTION 'Cannot migrate seeded users: a new CSPC email address already exists.';
  END IF;

  UPDATE "User" AS u
  SET "email" = CASE u."email"
    WHEN 'admin@school.edu' THEN 'admin@my.cspc.edu.ph'
    WHEN 'maria.student@school.edu' THEN 'maria.student@my.cspc.edu.ph'
    WHEN 'david.faculty@school.edu' THEN 'david.faculty@my.cspc.edu.ph'
  END
  WHERE u."email" IN (
    'admin@school.edu',
    'maria.student@school.edu',
    'david.faculty@school.edu'
  );
END $$;
