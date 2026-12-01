ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_phone_number_key;
CREATE INDEX IF NOT EXISTS profiles_by_contact_phone
  ON public.profiles(phone_number) WHERE phone_number IS NOT NULL;
